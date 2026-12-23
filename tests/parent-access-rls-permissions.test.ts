import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import { Client } from "npm:pg@8";

/**
 * Mirrors the deployed parent-data permission posture:
 * RLS enabled, no anon/authenticated table grants, no policies.
 * Uses disposable PostgreSQL objects only; never connects to production.
 */
Deno.test("anon and authenticated roles cannot read or mutate parent/child records", async () => {
  const connectionString = Deno.env.get("DATABASE_URL");
  if (!connectionString) throw new Error("DATABASE_URL is required.");

  const client = new Client({ connectionString });
  await client.connect();
  const schema = "parent_boundary_rls_test";

  try {
    await client.query("DROP SCHEMA IF EXISTS " + schema + " CASCADE");
    await client.query("CREATE SCHEMA " + schema);
    await client.query(`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
      END $$;
    `);
    await client.query(`
      CREATE TABLE ${schema}.parent_records (
        id integer primary key,
        parent_id integer not null,
        child_name text not null
      );
      ALTER TABLE ${schema}.parent_records ENABLE ROW LEVEL SECURITY;
      INSERT INTO ${schema}.parent_records VALUES
        (1, 101, 'Synthetic child A'),
        (2, 202, 'Synthetic child B');
      REVOKE ALL ON SCHEMA ${schema} FROM PUBLIC, anon, authenticated;
      REVOKE ALL ON ${schema}.parent_records FROM PUBLIC, anon, authenticated;
    `);

    const posture = await client.query(`
      SELECT c.relrowsecurity AS rls_enabled,
        has_table_privilege('anon', c.oid, 'SELECT') AS anon_select,
        has_table_privilege('anon', c.oid, 'INSERT') AS anon_insert,
        has_table_privilege('authenticated', c.oid, 'SELECT') AS authenticated_select,
        has_table_privilege('authenticated', c.oid, 'UPDATE') AS authenticated_update,
        (SELECT count(*) FROM pg_policies p
          WHERE p.schemaname = '${schema}' AND p.tablename = 'parent_records') AS policy_count
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = '${schema}' AND c.relname = 'parent_records'
    `);
    assertEquals(posture.rows[0].rls_enabled, true);
    assertEquals(posture.rows[0].anon_select, false);
    assertEquals(posture.rows[0].anon_insert, false);
    assertEquals(posture.rows[0].authenticated_select, false);
    assertEquals(posture.rows[0].authenticated_update, false);
    assertEquals(Number(posture.rows[0].policy_count), 0);

    for (const role of ["anon", "authenticated"]) {
      await client.query("SET ROLE " + role);
      await assertRejects(
        () => client.query("SELECT * FROM " + schema + ".parent_records"),
        Error,
        "permission denied",
        role + " must not read parent records directly",
      );
      await assertRejects(
        () => client.query("UPDATE " + schema + ".parent_records SET child_name = 'tampered' WHERE id = 2"),
        Error,
        "permission denied",
        role + " must not alter another parent's child record",
      );
      await client.query("RESET ROLE");
    }

    // The privileged server-side role can read the synthetic fixture, proving
    // the test is exercising grants/RLS rather than an empty test table.
    const privileged = await client.query("SELECT parent_id, child_name FROM " + schema + ".parent_records ORDER BY id");
    assertEquals(privileged.rows.map((row: { parent_id: number }) => row.parent_id), [101, 202]);
  } finally {
    await client.query("RESET ROLE");
    await client.query("DROP SCHEMA IF EXISTS " + schema + " CASCADE");
    await client.end();
  }
});
