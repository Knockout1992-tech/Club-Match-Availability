import { createParentHomeHandler } from "../supabase/functions/parent_home/index.ts";

const salt = btoa("0123456789abcdef");
async function pinHash(pin: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: Uint8Array.from(atob(salt), c => c.charCodeAt(0)), iterations: 210000, hash: "SHA-256" }, key, 256);
  return Array.from(new Uint8Array(bits)).map(x => x.toString(16).padStart(2, "0")).join("");
}
const parents = [
  { id: 101, parent_name: "Parent One", normalised_name: "parent one", pin_salt: salt, pin_hash: await pinHash("111111"), failed_attempts: 0, locked_until: null, verification_status: "verified" },
  { id: 202, parent_name: "Parent Two", normalised_name: "parent two", pin_salt: salt, pin_hash: await pinHash("222222"), failed_attempts: 0, locked_until: null, verification_status: "verified" },
];
const fixtures = [{
  id: 55, opposition: "Test fixture", fixture_date: "2099-01-01", fixture_type: "home",
  kick_off_time: null, venue: null, venue_address: null, response_deadline: null,
  status: "open", public_token_encrypted: null, match_fixture_age_groups: [],
}];
const submissions = [
  { id: 501, fixture_id: 55, parent_name: "Parent One", family_id: null, last_updated_by_parent_id: 101, submitted_at: "2026-01-01", updated_at: "2026-01-01", edit_lock_expires_at: null, match_availability: [{ id: 1, child_name: "Child One", age_group_id: 1, school_year: "5", availability: "yes" }] },
  { id: 502, fixture_id: 55, parent_name: "Parent Two", family_id: null, last_updated_by_parent_id: 202, submitted_at: "2026-01-02", updated_at: "2026-01-02", edit_lock_expires_at: null, match_availability: [{ id: 2, child_name: "Child Two", age_group_id: 1, school_year: "6", availability: "no" }] },
  // Simulate a historical/edited display-name collision: ownership remains parent 202.
  // A name-only Parent Home lookup would expose this private child to Parent One.
  { id: 503, fixture_id: 55, parent_name: "Parent One", family_id: null, last_updated_by_parent_id: 202, submitted_at: "2026-01-03", updated_at: "2026-01-03", edit_lock_expires_at: null, match_availability: [{ id: 3, child_name: "Child Two Same Name", age_group_id: 1, school_year: "7", availability: "yes" }] },
];

function fakeClient() {
  return {
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name !== "verify_parent_pin_attempt") return { data: null, error: { message: "unexpected RPC" } };
      const parent = parents.find(p => p.id === Number(args.p_parent_access_id));
      return { data: parent && parent.pin_hash === args.p_supplied_hash ? { ok: true, verification_status: "verified" } : { ok: false, reason: "incorrect_pin" }, error: null };
    },
    storage: { from: () => ({ createSignedUrl: async () => ({ data: null, error: null }) }) },
    from(table: string) {
      const state: { filters: [string, unknown][]; operation: string } = { filters: [], operation: "select" };
      const query: any = {
        select() { state.operation = "select"; return query; },
        eq(column: string, value: unknown) { state.filters.push([column, value]); return query; },
        is(column: string, value: unknown) { state.filters.push([column, value]); return query; },
        gt(column: string, value: unknown) { state.filters.push([column, value]); return query; },
        in(column: string, value: unknown) { state.filters.push([column, value]); return query; },
        gte(column: string, value: unknown) { state.filters.push([column, value]); return query; },
        lte(column: string, value: unknown) { state.filters.push([column, value]); return query; },
        or(value: string) { state.filters.push(["or", value]); return query; },
        order() { return query; }, limit() { return query; },
        update() { state.operation = "update"; return query; },
        upsert() { state.operation = "upsert"; return query; },
        insert() { state.operation = "insert"; return query; },
        maybeSingle: async () => {
          if (table === "match_parent_access") {
            const name = state.filters.find(x => x[0] === "normalised_name")?.[1];
            const id = state.filters.find(x => x[0] === "id")?.[1];
            return { data: parents.find(p => name !== undefined ? p.normalised_name === name : p.id === Number(id)) ?? null, error: null };
          }
          if (table === "match_parent_family_members") return { data: null, error: null };
          return { data: null, error: null };
        },
        then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
          let data: any[] = [];
          if (table === "match_parent_saved_children") data = [];
          if (table === "age_groups") data = [];
          if (table === "match_fixtures") data = fixtures;
          if (table === "match_submissions") data = submissions;
          if (table === "season_event_fixture_links") data = [];
          if (table === "season_planner_events") data = [];
          if (table === "club_announcements") data = [];
          return Promise.resolve({ data: state.operation === "select" ? data : null, error: null }).then(resolve, reject);
        },
      };
      return query;
    },
  };
}

Deno.test("Parent Home request path returns only the authenticated parent's private submissions", async () => {
  const handler = createParentHomeHandler(
    () => fakeClient() as any,
    name => name === "SUPABASE_URL" ? "https://isolated.test" : "service-role-test-key",
  );
  const request = (name: string, pin: string) => new Request("https://local.test", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ parent_name: name, parent_pin: pin, refresh: true }),
  });
  const one = await handler(request("Parent One", "111111"));
  const two = await handler(request("Parent Two", "222222"));
  const oneBody = await one.json();
  const twoBody = await two.json();
  if (one.status !== 200 || two.status !== 200) throw new Error("Both authenticated Parent Home requests should succeed");
  const oneChildren = oneBody.fixtures[0]?.submission?.match_availability ?? [];
  const twoChildren = twoBody.fixtures[0]?.submission?.match_availability ?? [];
  if (oneBody.parent_access_id !== 101 || oneChildren.length !== 1 || oneChildren[0].child_name !== "Child One") {
    throw new Error("Parent One was shown another parent's private submission");
  }
  if (twoBody.parent_access_id !== 202 || twoChildren.length !== 1 || twoChildren[0].child_name !== "Child Two") {
    throw new Error("Parent Two was shown another parent's private submission");
  }
  if (JSON.stringify(oneBody).includes("Child Two") || JSON.stringify(oneBody).includes("Child Two Same Name") || JSON.stringify(twoBody).includes("Child One")) {
    throw new Error("Cross-parent child response data leaked through Parent Home, including a same-display-name historical row");
  }
  if (!JSON.stringify(twoBody).includes("Child Two Same Name")) {
    throw new Error("The owning parent could not retrieve their own historical response after a display-name collision");
  }
});

Deno.test("Parent Home rejects a valid parent's name paired with another parent's PIN", async () => {
  const handler = createParentHomeHandler(
    () => fakeClient() as any,
    name => name === "SUPABASE_URL" ? "https://isolated.test" : "service-role-test-key",
  );
  const response = await handler(new Request("https://local.test", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ parent_name: "Parent One", parent_pin: "222222" }),
  }));
  if (response.status !== 401) throw new Error("Mismatched parent PIN must be rejected");
});
