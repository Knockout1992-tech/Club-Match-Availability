export async function loadParentSavedChildren(
  supabase: any,
  parentAccountId: number,
  familyId: number | null,
) {
  const { data: ownedSavedChildren, error: ownedError } = await supabase
    .from("match_parent_saved_children")
    .select("id,child_name,age_group_id,school_year,owner_parent_id,family_id")
    .eq("owner_parent_id", parentAccountId)
    .eq("active", true)
    .order("child_name", { ascending: true });
  if (ownedError) return { data: [], error: ownedError, scope: "owned" };

  let familySavedChildren: any[] = [];
  if (familyId !== null) {
    const { data, error } = await supabase
      .from("match_parent_saved_children")
      .select("id,child_name,age_group_id,school_year,owner_parent_id,family_id")
      .eq("family_id", familyId)
      .eq("active", true)
      .order("child_name", { ascending: true });
    if (error) return { data: [], error, scope: "family" };
    familySavedChildren = data ?? [];
  }

  const savedChildren = [...new Map([...(ownedSavedChildren ?? []), ...familySavedChildren]
    .map((child: any) => [Number(child.id), child])).values()]
    .sort((a: any, b: any) => a.child_name.localeCompare(b.child_name));

  return { data: savedChildren, error: null, scope: null };
}


export function validateSavedChildSelections(
  children: any[],
  savedRecords: any[],
  parentAccountId: number,
  familyId: number | null,
): boolean {
  for (const child of children.filter((item: any) =>
    item.saved_child_id !== undefined && item.saved_child_id !== null
  )) {
    const saved = savedRecords.find((item: any) =>
      Number(item.id) === Number(child.saved_child_id)
    );
    const belongsToParent = saved && Number(saved.owner_parent_id) === parentAccountId;
    const belongsToFamily = saved && familyId !== null &&
      Number(saved.family_id) === Number(familyId);
    if (!saved || saved.active !== true || (!belongsToParent && !belongsToFamily) ||
        normaliseSavedChildValue(saved.child_name) !== normaliseSavedChildValue(child.child_name) ||
        Number(saved.age_group_id) !== Number(child.age_group_id) ||
        normaliseSavedChildValue(saved.school_year || "") !== normaliseSavedChildValue(child.school_year || "")) {
      return false;
    }
  }
  return true;
}

function normaliseSavedChildValue(value: string): string {
  return value.trim().toLowerCase().replace(/\\s+/g, " ");
}
