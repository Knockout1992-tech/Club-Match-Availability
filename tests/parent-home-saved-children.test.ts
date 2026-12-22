import { assertEquals } from "jsr:@std/assert@1";
import { loadParentSavedChildren, validateSavedChildSelections } from "../supabase/functions/parent_home/saved_children.ts";

const rows = [
  { id: 1, child_name: "Own Child", owner_parent_id: 10, family_id: 500, active: true },
  { id: 2, child_name: "Shared Child", owner_parent_id: 20, family_id: 500, active: true },
  { id: 3, child_name: "Other Family Child", owner_parent_id: 30, family_id: 900, active: true },
  { id: 4, child_name: "Inactive Child", owner_parent_id: 10, family_id: 500, active: false },
  { id: 5, child_name: "Private Child", owner_parent_id: 20, family_id: null, active: true },
];

function fakeDatabase() {
  return {
    from(table: string) {
      if (table !== "match_parent_saved_children") throw new Error("Unexpected table: " + table);
      const filters: Record<string, unknown> = {};
      const query: any = {
        select() { return query; },
        eq(column: string, value: unknown) { filters[column] = value; return query; },
        order() { return query; },
        then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
          const data = rows.filter(row => Object.entries(filters).every(([key, value]) =>
            (row as any)[key] === value
          ));
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        },
      };
      return query;
    },
  };
}

Deno.test("Parent Home returns own active children and active children explicitly shared with their family", async () => {
  const result = await loadParentSavedChildren(fakeDatabase(), 10, 500);
  assertEquals(result.error, null);
  assertEquals(result.data.map((child: any) => child.id), [1, 2]);
});

Deno.test("Parent Home without a family membership returns only the parent's own active children", async () => {
  const result = await loadParentSavedChildren(fakeDatabase(), 10, null);
  assertEquals(result.error, null);
  assertEquals(result.data.map((child: any) => child.id), [1]);
});

Deno.test("a different family's child and another parent's private child are never returned", async () => {
  const result = await loadParentSavedChildren(fakeDatabase(), 10, 500);
  const ids = result.data.map((child: any) => child.id);
  assertEquals(ids.includes(3), false);
  assertEquals(ids.includes(5), false);
  assertEquals(ids.includes(4), false);
});


const savedSelectionRecords = [
  { id: 11, owner_parent_id: 10, family_id: 500, child_name: "Parent A Child", age_group_id: 1, school_year: "8", active: true },
  { id: 22, owner_parent_id: 20, family_id: 500, child_name: "Parent B Child", age_group_id: 1, school_year: "9", active: true },
  { id: 33, owner_parent_id: 20, family_id: null, child_name: "Parent B Private Child", age_group_id: 1, school_year: "9", active: true },
  { id: 44, owner_parent_id: 30, family_id: 900, child_name: "Other Family Child", age_group_id: 1, school_year: "8", active: true },
  { id: 55, owner_parent_id: 10, family_id: 500, child_name: "Inactive Child", age_group_id: 1, school_year: "8", active: false },
];

Deno.test("submission accepts a parent's own saved child", () => {
  assertEquals(validateSavedChildSelections([
    { saved_child_id: 11, child_name: "Parent A Child", age_group_id: 1, school_year: "8" },
  ], savedSelectionRecords, 10, 500), true);
});

Deno.test("submission accepts a child explicitly shared within the same family", () => {
  assertEquals(validateSavedChildSelections([
    { saved_child_id: 22, child_name: "Parent B Child", age_group_id: 1, school_year: "9" },
  ], savedSelectionRecords, 10, 500), true);
});

Deno.test("submission rejects another parent's private child", () => {
  assertEquals(validateSavedChildSelections([
    { saved_child_id: 33, child_name: "Parent B Private Child", age_group_id: 1, school_year: "9" },
  ], savedSelectionRecords, 10, 500), false);
});

Deno.test("submission rejects a child belonging to another family", () => {
  assertEquals(validateSavedChildSelections([
    { saved_child_id: 44, child_name: "Other Family Child", age_group_id: 1, school_year: "8" },
  ], savedSelectionRecords, 10, 500), false);
});

Deno.test("submission rejects inactive or tampered saved-child details", () => {
  assertEquals(validateSavedChildSelections([
    { saved_child_id: 55, child_name: "Inactive Child", age_group_id: 1, school_year: "8" },
  ], savedSelectionRecords, 10, 500), false);
  assertEquals(validateSavedChildSelections([
    { saved_child_id: 11, child_name: "Different Child", age_group_id: 1, school_year: "8" },
  ], savedSelectionRecords, 10, 500), false);
});
