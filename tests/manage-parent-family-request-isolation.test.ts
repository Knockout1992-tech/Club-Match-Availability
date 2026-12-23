import { createManageParentFamilyHandler } from "../supabase/functions/manage_parent_family/index.ts";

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
const memberships = [
  { family_id: 1001, parent_access_id: 101, joined_at: "2026-01-01", linked_parent: { parent_name: "Parent One" } },
  { family_id: 2002, parent_access_id: 202, joined_at: "2026-01-02", linked_parent: { parent_name: "Parent Two" } },
];

function fakeClient() {
  return {
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name !== "verify_parent_pin_attempt") return { data: null, error: { message: "unexpected RPC" } };
      const parent = parents.find(p => p.id === Number(args.p_parent_access_id));
      return { data: parent && parent.pin_hash === args.p_supplied_hash ? { ok: true, verification_status: "verified" } : { ok: false, reason: "incorrect_pin" }, error: null };
    },
    from(table: string) {
      const state: { filters: [string, unknown][]; operation: string } = { filters: [], operation: "select" };
      const query: any = {
        select() { state.operation = "select"; return query; },
        eq(column: string, value: unknown) { state.filters.push([column, value]); return query; },
        is(column: string, value: unknown) { state.filters.push([column, value]); return query; },
        gt(column: string, value: unknown) { state.filters.push([column, value]); return query; },
        order() { return query; },
        update() { state.operation = "update"; return query; },
        insert() { state.operation = "insert"; return query; },
        delete() { state.operation = "delete"; return query; },
        maybeSingle: async () => {
          if (table === "match_parent_access") {
            const name = state.filters.find(x => x[0] === "normalised_name")?.[1];
            return { data: parents.find(p => p.normalised_name === name) ?? null, error: null };
          }
          if (table === "match_parent_family_members") {
            const id = Number(state.filters.find(x => x[0] === "parent_access_id")?.[1]);
            const member = memberships.find(x => x.parent_access_id === id);
            return { data: member ? { family_id: member.family_id } : null, error: null };
          }
          return { data: null, error: null };
        },
        then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
          let data: unknown[] = [];
          if (table === "match_parent_family_members") {
            const familyId = Number(state.filters.find(x => x[0] === "family_id")?.[1]);
            data = memberships.filter(x => x.family_id === familyId);
          }
          if (table === "match_parent_family_invitations") data = [];
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        },
      };
      return query;
    },
  };
}

Deno.test("authenticated parent requests only receive their own family membership", async () => {
  const handler = createManageParentFamilyHandler(
    () => fakeClient() as any,
    name => name === "SUPABASE_URL" ? "https://isolated.test" : "service-role-test-key",
  );

  const one = await handler(new Request("https://local.test", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "status", parent_name: "Parent One", parent_pin: "111111" }),
  }));
  const two = await handler(new Request("https://local.test", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "status", parent_name: "Parent Two", parent_pin: "222222" }),
  }));

  const oneBody = await one.json();
  const twoBody = await two.json();
  if (one.status !== 200 || two.status !== 200) throw new Error("Both valid parent sessions should succeed");
  if (oneBody.members.length !== 1 || oneBody.members[0].parent_name !== "Parent One") {
    throw new Error("Parent One received another family's membership");
  }
  if (twoBody.members.length !== 1 || twoBody.members[0].parent_name !== "Parent Two") {
    throw new Error("Parent Two received another family's membership");
  }
  if (JSON.stringify(oneBody).includes("Parent Two") || JSON.stringify(twoBody).includes("Parent One")) {
    throw new Error("Cross-family parent data leaked between authenticated requests");
  }
});

Deno.test("a parent cannot authenticate as another parent using their own PIN", async () => {
  const handler = createManageParentFamilyHandler(
    () => fakeClient() as any,
    name => name === "SUPABASE_URL" ? "https://isolated.test" : "service-role-test-key",
  );
  const response = await handler(new Request("https://local.test", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "status", parent_name: "Parent One", parent_pin: "222222" }),
  }));
  if (response.status !== 401) throw new Error("Mismatched parent PIN must be rejected");
});
