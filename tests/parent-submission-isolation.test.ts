import { assertEquals } from "jsr:@std/assert@1";
import { handleRequest } from "../supabase/functions/manage_submission/handler.ts";

async function sha256(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map(x => x.toString(16).padStart(2, "0")).join("");
}

function fakeDatabase(submissions: any[], availability: any[]) {
  const calls: any[] = [];
  const db: any = {
    from(table: string) {
      return {
        select() { return this; },
        eq(column: string, value: unknown) { calls.push({ table, column, value }); this.filter = { column, value }; return this; },
        not() { return this; },
        order() { return this; },
        async maybeSingle() { return ({
          data: submissions.find(row => row.edit_token_hash === this.filter?.value) ?? null,
          error: null,
        }); },
        insert: async () => ({ error: null }),
        then(resolve: any, reject: any) {
          const rows = availability.filter(row =>
            row.submission_id === this.filter?.value
          );
          return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
        },
        filter: null as any,
      };
    },
    rpc: async (_name: string, _args: unknown) => ({ data: false, error: null }),
  };
  return { db, calls };
}

const tokenA = "A".repeat(40);
const tokenB = "B".repeat(40);

const submissions = [
  { id: 101, edit_token_hash: await sha256(tokenA), parent_name: "Parent A", parent_contact: "a@example.test", family_id: null, last_updated_by_parent_id: null, match_fixtures: { status: "open", response_deadline: null } },
  { id: 202, edit_token_hash: await sha256(tokenB), parent_name: "Parent B", parent_contact: "b@example.test", family_id: null, last_updated_by_parent_id: null, match_fixtures: { status: "open", response_deadline: null } },
];
const availability = [
  { id: 1, submission_id: 101, child_name: "Child A", availability: "available" },
  { id: 2, submission_id: 202, child_name: "Child B", availability: "unavailable" },
];

Deno.test("each edit token loads only its own submission children", async () => {
  for (const [token, expectedId, forbiddenName] of [
    [tokenA, 101, "Child B"],
    [tokenB, 202, "Child A"],
  ] as const) {
    const { db, calls } = fakeDatabase(submissions, availability);
    const response = await handleRequest(
      new Request("https://test.invalid", { method: "POST", body: JSON.stringify({ action: "load", edit_token: token }) }),
      { createClient: (() => db) as any, getEnv: () => "test" },
    );
    const payload = await response.json();
    assertEquals(response.status, 200);
    assertEquals(payload.submission.id, expectedId);
    assertEquals(payload.submission.children.some((child: any) => child.child_name === forbiddenName), false);
    assertEquals(calls.some(call => call.table === "match_availability" && call.column === "submission_id" && call.value === expectedId), true);
  }
});

Deno.test("an unknown edit token cannot load a submission", async () => {
  const { db } = fakeDatabase(submissions, availability);
  const response = await handleRequest(
    new Request("https://test.invalid", { method: "POST", body: JSON.stringify({ action: "load", edit_token: "X".repeat(40) }) }),
    { createClient: (() => db) as any, getEnv: () => "test" },
  );
  assertEquals(response.status, 404);
});

Deno.test("an edit token cannot acquire a lock when the lock RPC denies it", async () => {
  const { db } = fakeDatabase(submissions, availability);
  const response = await handleRequest(
    new Request("https://test.invalid", { method: "POST", body: JSON.stringify({ action: "lock", edit_token: tokenA, lock_token: "L".repeat(40) }) }),
    { createClient: (() => db) as any, getEnv: () => "test" },
  );
  assertEquals(response.status, 409);
});

Deno.test("a closed fixture cannot be amended", async () => {
  const closedSubmission = {
    ...submissions[0],
    match_fixtures: { status: "closed", response_deadline: null },
  };
  const { db } = fakeDatabase([closedSubmission], availability);
  const response = await handleRequest(
    new Request("https://test.invalid", {
      method: "POST",
      body: JSON.stringify({
        action: "update",
        edit_token: tokenA,
        lock_token: "L".repeat(40),
        children: [{ id: 1, availability: "unavailable" }],
      }),
    }),
    { createClient: (() => db) as any, getEnv: () => "test" },
  );
  assertEquals(response.status, 410);
});

Deno.test("an update without a valid edit lock is rejected", async () => {
  const { db } = fakeDatabase(submissions, availability);
  let rpcCalled = false;
  db.rpc = async (name: string, args: any) => {
    rpcCalled = true;
    assertEquals(name, "parent_update_submission_availability");
    assertEquals(args.p_edit_token_hash, await sha256(tokenA));
    assertEquals(args.p_lock_token_hash, await sha256("X".repeat(40)));
    return { data: null, error: { message: "Editing session is no longer locked" } };
  };
  const response = await handleRequest(
    new Request("https://test.invalid", {
      method: "POST",
      body: JSON.stringify({
        action: "update",
        edit_token: tokenA,
        lock_token: "X".repeat(40),
        children: [{ id: 1, availability: "unavailable" }],
      }),
    }),
    { createClient: (() => db) as any, getEnv: () => "test" },
  );
  assertEquals(rpcCalled, true);
  assertEquals(response.status, 409);
});


Deno.test("database errors from availability updates are not exposed to parents", async () => {
  const { db } = fakeDatabase(submissions, availability);
  db.rpc = async () => ({
    data: null,
    error: { message: "relation private_internal_table does not exist; SQLSTATE 42P01" },
  });
  const response = await handleRequest(
    new Request("https://test.invalid", {
      method: "POST",
      body: JSON.stringify({
        action: "update",
        edit_token: tokenA,
        lock_token: "L".repeat(40),
        children: [{ id: 1, availability: "unavailable" }],
      }),
    }),
    { createClient: (() => db) as any, getEnv: () => "test" },
  );
  const payload = await response.json();
  assertEquals(response.status, 409);
  assertEquals(payload.error, "Unable to update your response. Please try again.");
  assertEquals(JSON.stringify(payload).includes("private_internal_table"), false);
  assertEquals(JSON.stringify(payload).includes("42P01"), false);
});
