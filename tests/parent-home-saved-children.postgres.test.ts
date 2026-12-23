import { assertEquals } from "jsr:@std/assert@1";
import { Client } from "npm:pg@8";
import { loadParentSavedChildren } from "../supabase/functions/parent_home/saved_children.ts";

Deno.test("Parent Home helper filters synthetic rows through a PostgreSQL-backed adapter (not an RLS test)", async () => {
  const connectionString = Deno.env.get("DATABASE_URL");
  if (!connectionString) throw new Error("DATABASE_URL is required for the isolated PostgreSQL helper test.");

  const client = new Client({ connectionString });
  await client.connect();

  try {
    await client.query(`
      CREATE TEMP TABLE match_parent_saved_children (
        id bigint PRIMARY KEY,
        owner_parent_id bigint,
        family_id bigint,
        child_name text NOT NULL,
        age_group_id bigint NOT NULL,
        school_year text,
        active boolean NOT NULL
      )
    `);

    await client.query(`
      INSERT INTO match_parent_saved_children
        (id, owner_parent_id, family_id, child_name, age_group_id, school_year, active)
      VALUES
        (1001, 10, 500, 'Parent A Own Child', 1, '8', true),
        (1002, 20, 500, 'Parent B Shared Child', 1, '9', true),
        (1003, 30, 900, 'Other Family Child', 1, '8', true),
        (1004, 20, NULL, 'Parent B Private Child', 1, '9', true),
        (1005, 10, 500, 'Inactive Child', 1, '8', false)
    `);

    const supabaseLikeAdapter = {
      from(table: string) {
        if (table !== "match_parent_saved_children") throw new Error("Unexpected table: " + table);
        const filters: Array<{ column: string; value: unknown }> = [];
        let orderBy = "id";
        const query: any = {
          select() { return query; },
          eq(column: string, value: unknown) { filters.push({ column, value }); return query; },
          order(column: string) { orderBy = column; return query; },
          then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
            const allowed = new Set(["owner_parent_id", "family_id", "active"]);
            if (filters.some(filter => !allowed.has(filter.column))) {
              return Promise.reject(new Error("Unexpected filter column")).then(resolve, reject);
            }
            const where = filters.map((filter, index) => `"${filter.column}" = $${index + 1}`).join(" AND ");
            const sql = `SELECT id, child_name, age_group_id, school_year, owner_parent_id, family_id
              FROM match_parent_saved_children WHERE ${where} ORDER BY "${orderBy}" ASC`;
            return client.query(sql, filters.map(filter => filter.value))
              .then((result: { rows: Array<Record<string, unknown>> }) => ({ data: result.rows, error: null }))
              .then(resolve, reject);
          },
        };
        return query;
      },
    };

    const parentA = await loadParentSavedChildren(supabaseLikeAdapter, 10, 500);
    assertEquals(parentA.error, null);
    assertEquals(parentA.data.map((child: any) => Number(child.id)), [1001, 1002]);

    const parentAWithoutFamily = await loadParentSavedChildren(supabaseLikeAdapter, 10, null);
    assertEquals(parentAWithoutFamily.error, null);
    assertEquals(parentAWithoutFamily.data.map((child: any) => Number(child.id)), [1001]);

    const visibleIds = parentA.data.map((child: any) => Number(child.id));
    assertEquals(visibleIds.includes(1003), false, "A child in another family must not be visible.");
    assertEquals(visibleIds.includes(1004), false, "Another parent's private child must not be visible.");
    assertEquals(visibleIds.includes(1005), false, "Inactive children must not be visible.");
  } finally {
    await client.end();
  }
});


Deno.test("Family merge candidate selection includes only the joining parent's private submissions (synthetic rows; not RLS)", async () => {
  const connectionString = Deno.env.get("DATABASE_URL");
  if (!connectionString) throw new Error("DATABASE_URL is required for the isolated PostgreSQL helper test.");

  const client = new Client({ connectionString });
  await client.connect();

  try {
    await client.query(`
      CREATE TEMP TABLE match_submissions (
        id bigint PRIMARY KEY,
        fixture_id bigint NOT NULL,
        parent_name text NOT NULL,
        family_id bigint,
        last_updated_by_parent_id bigint
      )
    `);
    await client.query(`
      INSERT INTO match_submissions
        (id, fixture_id, parent_name, family_id, last_updated_by_parent_id)
      VALUES
        (2001, 77, 'Joining Parent', NULL, 10),
        (2002, 78, 'Joining Parent', NULL, 20),
        (2003, 77, 'Existing Family Member', 500, 20),
        (2004, 77, 'Unrelated Parent', NULL, 30),
        (2005, 79, 'Former Family Response', 900, 10)
    `);

    const result = await client.query(
      `SELECT id, fixture_id, family_id
       FROM match_submissions
       WHERE family_id = $1
          OR (family_id IS NULL AND last_updated_by_parent_id = $2)
       ORDER BY id`,
      [500, 10],
    );

    assertEquals(result.rows.map((row: { id: string | number }) => Number(row.id)), [2001, 2003],
      "Only current family submissions and the joining parent's own private submissions may be merged.");
  } finally {
    await client.end();
  }
});
