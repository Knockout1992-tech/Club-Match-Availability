import { createManageParentFamilyHandler, getAccountDeletionSubmissions, mergeFamilySubmissions } from "../supabase/functions/manage_parent_family/index.ts";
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


Deno.test("account deletion selects only the authenticated parent's private submissions when names collide", async () => {
  const url = Deno.env.get("PARENT_ACCESS_POSTGREST_URL");
  if (!url) throw new Error("PARENT_ACCESS_POSTGREST_URL is required");
  const token = await serviceRoleJwt();
  const db = createClient(url, token, { auth: { autoRefreshToken: false, persistSession: false } });
  const rows = await getAccountDeletionSubmissions(db, 101, null);
  const ids = rows.map((row: any) => Number(row.id));
  if (!ids.includes(7201) || ids.includes(7202)) {
    throw new Error("Account deletion ownership selection was wrong; returned submission IDs: " + JSON.stringify(ids));
  }
});

Deno.test("family account deletion scope excludes same-name parents outside that family", async () => {
  const url = Deno.env.get("PARENT_ACCESS_POSTGREST_URL");
  if (!url) throw new Error("PARENT_ACCESS_POSTGREST_URL is required");
  const token = await serviceRoleJwt();
  const db = createClient(url, token, { auth: { autoRefreshToken: false, persistSession: false } });
  const rows = await getAccountDeletionSubmissions(db, 101, 1001);
  const ids = rows.map((row: any) => Number(row.id));
  if (!ids.includes(7301) || ids.includes(7302)) {
    throw new Error("Family account deletion selected a same-name private submission outside the family; returned IDs: " + JSON.stringify(ids));
  }
});

Deno.test("family merge only absorbs the joining parent's private responses, never same-name accounts", async () => {
  const url = Deno.env.get("PARENT_ACCESS_POSTGREST_URL");
  if (!url) throw new Error("PARENT_ACCESS_POSTGREST_URL is required");
  const token = await serviceRoleJwt();
  const db = createClient(url, token, { auth: { autoRefreshToken: false, persistSession: false } });
  await mergeFamilySubmissions(db, 1001, 101);
  const { data, error } = await db.from("match_submissions")
    .select("id,family_id,last_updated_by_parent_id").in("id", [7001,7002]);
  if (error) throw new Error("Unable to verify merged submission ownership: " + error.message);
  const joiningParent = data?.find((row: any) => Number(row.id) === 7001);
  const sameNameOtherParent = data?.find((row: any) => Number(row.id) === 7002);
  if (Number(joiningParent?.family_id) !== 1001) {
    throw new Error("Joining parent's own private submission was not linked to the family");
  }
  if (sameNameOtherParent?.family_id !== null || Number(sameNameOtherParent?.last_updated_by_parent_id) !== 303) {
    throw new Error("A different parent with the same display name was incorrectly merged into the family");
  }
  const { data: foreignRows, error: foreignError } = await db.from("match_availability")
    .select("child_name").eq("submission_id", 7002);
  if (foreignError || foreignRows?.[0]?.child_name !== "Other Parent Child") {
    throw new Error("Another parent's child response was moved or altered during family merge");
  }
});

Deno.test("real PostgREST + PostgreSQL: two parent identities cannot read each other's family", async () => {
  const url = Deno.env.get("PARENT_ACCESS_POSTGREST_URL");
  if (!url) throw new Error("PARENT_ACCESS_POSTGREST_URL is required");
  const token = await serviceRoleJwt();
  const probe = await fetch(url + "/match_parent_access?select=id&normalised_name=eq.parent%20one", {
    headers: { apikey: token, authorization: "Bearer " + token },
  });
  const probeBody = await probe.text();
  if (!probe.ok) throw new Error("PostgREST parent table probe failed (" + probe.status + "): " + probeBody); console.log("Direct PostgREST parent probe:", probeBody);
  const rpcProbe = await fetch(url + "/rpc/verify_parent_pin_attempt", {
    method: "POST",
    headers: { apikey: token, authorization: "Bearer " + token, "content-type": "application/json" },
    body: JSON.stringify({
      p_parent_access_id: 101,
      p_supplied_hash: "0ab30096b0aaff88e02ebc3392619cc86ee6ecf846afe2356df46633e6560d19",
    }),
  });
  const rpcBody = await rpcProbe.text();
  if (!rpcProbe.ok) throw new Error("PostgREST PIN RPC probe failed (" + rpcProbe.status + "): " + rpcBody);
  const diagnosticClient = createClient(url, token, { auth: { autoRefreshToken: false, persistSession: false } });
  const diagnosticQuery = await diagnosticClient.from("match_parent_access")
    .select("id,parent_name,pin_salt,pin_hash,failed_attempts,locked_until")
    .eq("normalised_name", "parent one").maybeSingle();
  console.log("Supabase-js lookup diagnostic:", {
    data: diagnosticQuery.data,
    errorType: typeof diagnosticQuery.error,
    errorKeys: diagnosticQuery.error ? Object.getOwnPropertyNames(diagnosticQuery.error) : [],
    errorString: String(diagnosticQuery.error),
    errorMessage: diagnosticQuery.error?.message,
    errorCode: diagnosticQuery.error?.code,
  });
  const handler = createManageParentFamilyHandler(undefined, (name) => {
    if (name === "SUPABASE_URL") return url;
    if (name === "SUPABASE_SERVICE_ROLE_KEY") return token;
    return undefined;
  });
  const request = (name: string, pin: string) => new Request("http://local.test", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "status", parent_name: name, parent_pin: pin }),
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
    throw new Error("Real database requests failed: " + one.status + " / " + two.status +
      "; Parent One: " + JSON.stringify(oneBody) + "; Parent Two: " + JSON.stringify(twoBody) +
      "; Wrong PIN: " + wrong.status + " " + wrongText);
  }
  if (oneBody.members.length !== 1 || oneBody.members[0].parent_name !== "Parent One") {
    throw new Error("Parent One received another parent's family membership");
  }
  if (twoBody.members.length !== 1 || twoBody.members[0].parent_name !== "Parent Two") {
    throw new Error("Parent Two received another parent's family membership");
  }
  if (JSON.stringify(oneBody).includes("Parent Two") || JSON.stringify(twoBody).includes("Parent One")) {
    throw new Error("Cross-family data leaked between real database requests");
  }
  if (wrong.status !== 401) throw new Error("A mismatched parent/PIN pair was not rejected");
});
