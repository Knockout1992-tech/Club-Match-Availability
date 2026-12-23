import { createParentHomeHandler } from "../supabase/functions/parent_home/index.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const secret = "local-parent-access-test-secret-at-least-32-bytes";
function base64Url(value: string) {
  return btoa(value).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
async function serviceRoleJwt() {
  const header = base64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = base64Url(JSON.stringify({
    iss: "supabase", role: "service_role", aud: "authenticated",
    iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600,
  }));
  const unsigned = header + "." + payload;
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(unsigned)));
  return unsigned + "." + base64Url(String.fromCharCode(...signature));
}

Deno.test("real Parent Home request path isolates same-name private submissions in PostgreSQL", async () => {
  const url = Deno.env.get("PARENT_ACCESS_POSTGREST_URL");
  if (!url) throw new Error("PARENT_ACCESS_POSTGREST_URL is required");
  const token = await serviceRoleJwt();
  const handler = createParentHomeHandler(undefined, (name) => {
    if (name === "SUPABASE_URL") return url;
    if (name === "SUPABASE_SERVICE_ROLE_KEY") return token;
    return undefined;
  });
  const request = (name: string, pin: string) => new Request("http://local.test", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ parent_name: name, parent_pin: pin, refresh: true }),
  });
  const [one, two, wrong] = await Promise.all([
    handler(request("Parent One", "111111")),
    handler(request("Parent Two", "222222")),
    handler(request("Parent One", "222222")),
  ]);
  const [oneText, twoText, wrongText] = await Promise.all([one.text(), two.text(), wrong.text()]);
  let oneBody: any, twoBody: any;
  try { oneBody = JSON.parse(oneText); } catch { oneBody = oneText; }
  try { twoBody = JSON.parse(twoText); } catch { twoBody = twoText; }
  if (one.status !== 200 || two.status !== 200) {
    throw new Error("Parent Home PostgREST requests failed: " + one.status + " / " + two.status +
      "; Parent One: " + JSON.stringify(oneBody) + "; Parent Two: " + JSON.stringify(twoBody));
  }
  const oneChildren = oneBody.fixtures?.[0]?.submission?.match_availability ?? [];
  const twoChildren = twoBody.fixtures?.[0]?.submission?.match_availability ?? [];
  if (oneBody.parent_access_id !== 101 || oneChildren.length !== 1 || oneChildren[0].child_name !== "Child One") {
    throw new Error("Parent One received a private response belonging to another parent with the same display name");
  }
  if (twoBody.parent_access_id !== 202 || twoChildren.length !== 1 || twoChildren[0].child_name !== "Child Two") {
    throw new Error("Parent Two did not receive only their own private response. Parent ID: " + twoBody.parent_access_id + "; child rows: " + JSON.stringify(twoChildren) + "; full response: " + JSON.stringify(twoBody));
  }
  if (JSON.stringify(oneBody).includes("Child Two") || JSON.stringify(twoBody).includes("Child One")) {
    throw new Error("Cross-parent child response data leaked through the real Parent Home request path");
  }
  if (wrong.status !== 401) throw new Error("A mismatched parent/PIN pair was not rejected: " + wrong.status + " " + wrongText);
  const db = createClient(url, token, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: submissions, error } = await db.from("match_submissions")
    .select("id,edit_token_hash").in("id", [7101,7102,7103]);
  if (error) throw new Error("Unable to verify edit-token state after Parent Home requests: " + error.message);
  const foreign = submissions?.find((row: any) => Number(row.id) === 7102);
  if (foreign?.edit_token_hash) throw new Error("Parent One's request rotated the same-name other parent's private edit token");
});
