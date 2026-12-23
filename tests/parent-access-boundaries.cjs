const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const home = read("supabase/functions/parent_home/index.ts");
const savedChildren = read("supabase/functions/parent_home/saved_children.ts");
const submit = read("supabase/functions/submit_availability/index.ts");
const manage = read("supabase/functions/manage_submission/handler.ts");
const family = read("supabase/functions/manage_parent_family/index.ts");
const calendar = read("supabase/functions/parent_calendar/index.ts");
const fixture = read("supabase/functions/get_fixture/index.ts");

// Parent Home: saved children are scoped to the signed-in account,
// with a separate family-scoped path for explicitly shared children.
assert.match(home, /loadParentSavedChildren\(supabase,\s*parentAccountId,\s*familyId\)/);
assert.match(savedChildren, /\.eq\("owner_parent_id",\s*parentAccountId\)/);
assert.match(savedChildren, /\.eq\("family_id",\s*familyId\)/);
assert.match(savedChildren, /\.eq\("active",\s*true\)/);
assert.match(home, /const ownSubmissions = submissions\.filter\(/);
assert.match(home, /Number\(s\.family_id\) === Number\(familyId\)/);
assert.match(home, /last_updated_by_parent_id/);
// Unexpected Parent Home failures must be surfaced as server errors.
assert.match(home, /Unable to load the Club Portal" \}, 500\)/);
assert.match(home, /Number\(s\.last_updated_by_parent_id\) === parentAccountId/);
assert.doesNotMatch(home, /normalise\(s\.parent_name\) === normalise\(parentName\)/);
assert.match(home, /for \(const submission of ownSubmissions\)/);

// New submissions: saved-child IDs must resolve to active records owned by
// this account or its authorised family, and submitted details must match.
assert.match(submit, /\.in\("id",\s*savedChildIds\)/);
assert.match(submit, /validateSavedChildSelections\(children, savedRecords \?\? \[\], parentAccountId, familyId\)/);
assert.match(savedChildren, /Number\(saved\.owner_parent_id\) === parentAccountId/);
assert.match(savedChildren, /Number\(saved\.family_id\) === Number\(familyId\)/);
assert.match(savedChildren, /saved\.active !== true/);
assert.match(savedChildren, /normaliseSavedChildValue\(saved\.child_name\) !== normaliseSavedChildValue\(child\.child_name\)/);
assert.match(submit, /\.eq\("public_token_hash",\s*fixtureHash\)/);

// Edit links: the supplied secret is hashed and used to locate exactly one
// submission; child rows are then restricted to that submission ID.
assert.match(manage, /\.eq\("edit_token_hash",\s*tokenHash\)/);
assert.match(manage, /if \(!submission\)/);
assert.match(manage, /\.eq\("submission_id",\s*submission\.id\)/);
assert.match(manage, /p_edit_token_hash:\s*tokenHash/);
assert.match(manage, /p_lock_token_hash:\s*await hashToken\(lockToken\)/);
assert.match(manage, /"parent_update_submission_availability"/);
// Database error details from the update RPC must never be returned to parent clients.
assert.match(manage, /"Unable to update your response\. Please try again\."/);
assert.doesNotMatch(manage, /:\s*updateError\?\.message\s*\|\|/);
// Unexpected edit/lock service failures must not be misreported as invalid client input.
assert.match(manage, /return response\(\{ error: "Unable to manage this submission" \}, 500\)/);
assert.doesNotMatch(manage, /return response\(\{ error: "Invalid request" \}, 400\)/);


// Legacy submissions must never be assigned to a family by display-name matching.
assert.match(family, /async function mergeFamilySubmissions\(db:any,familyId:number,joiningParentId:number\)/);
assert.match(family, /\.or\(\x60family_id\.eq\.\$\{familyId\},and\(family_id\.is\.null,last_updated_by_parent_id\.eq\.\$\{joiningParentId\}\)\x60\)/);
assert.match(family, /mergeFamilySubmissions\(db,familyId,Number\(parent\.id\)\)/);
assert.doesNotMatch(family, /names\.has\(normalise\(s\.parent_name\)\)/);
assert.match(family, /\.eq\("last_updated_by_parent_id",parentId\)\.is\("family_id",null\)/);
// Unexpected database/service failures are server errors, not client validation errors;
// internal exception messages must not be returned to parent clients.
assert.match(family, /return response\(\{error:"Unable to complete the family account request\. Please try again\."\},500\)/);
assert.match(family, /last_updated_by_parent_id:Number\(remainingMembers\[0\]\.parent_access_id\)/);
assert.match(family, /last_updated_by_parent_id:null,parent_name:"Former account holder"/);
assert.match(family, /\.eq\("family_id",familyId\)\.eq\("last_updated_by_parent_id",Number\(parent\.id\)\)/);
// Unlinking must revoke saved-child sharing as well as submission sharing.
assert.match(family, /let childSharingQuery=db\.from\("match_parent_saved_children"\)\.update\(\{family_id:null\}\)\.eq\("family_id",familyId\)/);
assert.match(family, /if\(remaining\.length>1\)childSharingQuery=childSharingQuery\.eq\("owner_parent_id",Number\(parent\.id\)\)/);
assert.match(family, /Unable to remove saved-child family sharing/);
assert.match(family, /if\(remaining\.length>1\)inviteRevokeQuery=inviteRevokeQuery\.eq\("invited_by_parent_id",Number\(parent\.id\)\)/);
assert.match(family, /if\(inviteRevokeError\)throw new Error\("Unable to revoke outstanding family invitations"\)/);
// Family management must use the authenticated account identity for ownership.
assert.match(family, /\.eq\("owner_parent_id",\s*Number\(parent\.id\)\)/);
assert.match(family, /savedRecord\.owner_parent_id\s*=\s*Number\(parent\.id\)/);

// The database edit RPC is the final authority for saved-child identity during edits.
// Keep both existing-row and newly-added-row ownership/family checks covered.
const editMigration = read("supabase/migrations/20261220130100_validate_saved_child_identity_on_parent_updates.sql");
assert.match(editMigration, /where id = v_child_id and submission_id = v_submission\.id/);
assert.match(editMigration, /v_saved\.owner_parent_id = v_submission\.last_updated_by_parent_id/);
assert.match(editMigration, /v_saved\.family_id = v_submission\.family_id/);
assert.match(editMigration, /where id = v_saved_child_id and active = true/);
assert.match(editMigration, /v_saved\.age_group_id <> v_existing\.age_group_id/);
assert.match(editMigration, /v_saved\.age_group_id <> v_age_group_id/);
assert.match(editMigration, /v_existing\.saved_child_id <> v_saved_child_id/);
assert.match(editMigration, /v_submission\.edit_lock_token_hash is distinct from p_lock_token_hash/);
assert.match(editMigration, /v_submission\.edit_lock_expires_at <= now\(\)/);
assert.match(editMigration, /set search_path to ''/);

// Caller-supplied identity fields must never determine ownership or family scope.
assert.match(submit, /const parentAccountId = Number\(parentAccess\.account\?\.id\)/);
assert.match(submit, /\.eq\("parent_access_id",\s*parentAccountId\)/);
assert.doesNotMatch(submit, /body\?\.(parent_access_id|family_id|owner_parent_id)/);
assert.match(home, /const parentAccountId = Number\(parentAccess\.account\.id\)/);
assert.match(home, /\.eq\("parent_access_id",\s*parentAccountId\)/);
assert.doesNotMatch(home, /body\?\.(parent_access_id|family_id|owner_parent_id)/);
assert.match(family, /const parent=auth\.account/);
assert.match(family, /familyFor\(db,Number\(parent\.id\)\)/);
assert.doesNotMatch(family, /body\?\.(parent_access_id|family_id|owner_parent_id)/);

// Database edit authority is bound to both the submission token and active lock.
assert.match(editMigration, /where edit_token_hash = p_edit_token_hash for update/);
assert.match(editMigration, /v_submission\.edit_lock_token_hash is distinct from p_lock_token_hash/);
assert.match(editMigration, /v_submission\.edit_lock_expires_at <= now\(\)/);
assert.match(editMigration, /set search_path to ''/);

// Calendar subscription rotation must fail closed if revocation fails; otherwise an old feed token remains live.
assert.match(calendar, /const \{ error: revokeError \} = await client\.from\("parent_calendar_subscriptions"\)\.update/);
// Unexpected fixture service failures are not client validation errors.
assert.match(fixture, /return response\(\{ error: "Unable to load fixture" \}, 500\)/);
assert.doesNotMatch(fixture, /return response\(\{ error: "Invalid request" \}, 400\)/);
assert.match(calendar, /if \(revokeError\) throw new Error\("Unable to replace the existing calendar subscription\."\)/);
assert.ok(calendar.indexOf("if (revokeError)") < calendar.indexOf("const raw = token()"));

// Registration clearance consumption and verification history are required writes.
// A failed or raced clearance consume must not be silently treated as successful.
assert.match(home, /if \(clearanceError\) throw new Error\("Unable to verify registration clearance"\)/);
assert.match(home, /if \(consumeError \|\| !consumed\) throw new Error\("Unable to consume registration clearance"\)/);
assert.match(home, /if \(reviewedError\) throw new Error\("Unable to record registration clearance"\)/);
assert.match(home, /if \(historyError\) throw new Error\("Unable to record registration history"\)/);
assert.match(submit, /if \(clearanceError\) throw new Error\("Unable to verify registration clearance"\)/);
assert.match(submit, /if \(consumeError \|\| !consumed\) throw new Error\("Unable to consume registration clearance"\)/);
assert.match(submit, /if \(reviewedError\) throw new Error\("Unable to record registration clearance"\)/);
assert.match(submit, /if \(historyError\) throw new Error\("Unable to record registration history"\)/);

 
// Failed availability inserts must check cleanup and retain the submission ID for one retry.
assert.match(submit, /const \{ error: cleanupError \} = await supabase[\s\S]*?\.from\("match_submissions"\)[\s\S]*?\.delete\(\)[\s\S]*?\.eq\("id", submission\.id\)/);
assert.match(submit, /Incomplete submission cleanup failed; retrying:/);
assert.match(submit, /if \(cleanupError\)[\s\S]*?throw new Error\("Unable to clean up incomplete submission"\)/);
assert.match(submit, /Submission cleanup failed:/);
assert.match(submit, /return response\(\{ error: "Unable to process submission" \}, 500\)/);
// The unexpected-failure path must remain a server error and any compensating
// cleanup must be limited to the submission created by this request.
assert.match(submit, /return response\(\{ error: "Unable to process submission" \}, 500\)/);
assert.match(submit, /\.delete\(\)[\s\S]*?\.eq\("id", submissionId\)/);
assert.match(submit, /console\.error\(\s*"Submission cleanup failed:",\s*cleanupError\.message,?\s*\)/);

// Account deletion must not succeed while a calendar token or linked identity history remains.
assert.match(family, /const \{error:calendarDeleteError\}=await db\.from\("parent_calendar_subscriptions"\)\.delete\(\)\.eq\("parent_access_id",parentId\)/);
assert.match(family, /if\(calendarDeleteError\)throw new Error\("Unable to revoke calendar subscriptions"\)/);
assert.match(family, /if\(verificationHistoryError\)throw new Error\("Unable to anonymise verification history"\)/);
assert.match(family, /if\(registrationReviewError\)throw new Error\("Unable to anonymise registration review history"\)/);
const deleteAccountStart = family.indexOf('if(action==="delete_account")');
const deleteAccountEnd = family.indexOf('if(action==="status")', deleteAccountStart);
const deleteAccount = family.slice(deleteAccountStart, deleteAccountEnd);
assert.ok(deleteAccountStart >= 0 && deleteAccountEnd > deleteAccountStart);
assert.ok(deleteAccount.indexOf("legacyInvitesAcceptedError") < deleteAccount.indexOf("memberDeleteError"),
  "family membership must remain available until family-scoped anonymisation and invitation cleanup have succeeded");
assert.ok(deleteAccount.indexOf("memberDeleteError") < deleteAccount.indexOf("calendarDeleteError"),
  "family cleanup must finish before final account-level revocation steps");





// Family merge failure-path guardrails. Every read/write in the merge loop must
// be checked before the next dependent operation; a failed merge must propagate
// to the handler's generic 500 response rather than report invitation success.
const mergeStart = family.indexOf("async function mergeFamilySubmissions(");
const mergeEnd = family.indexOf("\nexport function createManageParentFamilyHandler", mergeStart);
assert.ok(mergeStart >= 0 && mergeEnd > mergeStart, "family merge helper must remain independently identifiable");
const mergeHelper = family.slice(mergeStart, mergeEnd);
for (const errorName of [
  "rowsError", "childErr", "targetErr", "updateErr",
  "deleteChildError", "moveErr", "deleteErr", "familyErr"
]) {
  assert.match(mergeHelper, new RegExp("if\\s*\\(" + errorName + "\\)\\s*throw new Error"));
}
assert.match(mergeHelper, /Unable to inspect existing family responses/);
assert.match(mergeHelper, /Unable to combine linked family responses/);
assert.match(mergeHelper, /Unable to reconcile duplicate child response/);
assert.match(mergeHelper, /Unable to remove duplicate child response/);
assert.match(mergeHelper, /Unable to finish combining linked family responses/);
assert.match(mergeHelper, /Unable to enable shared fixture responses/);
const acceptInviteStart = family.indexOf('if(action==="accept_invite")');
const acceptInviteEnd = family.indexOf('if(action==="revoke_invite")', acceptInviteStart);
const acceptInvite = family.slice(acceptInviteStart, acceptInviteEnd);
assert.ok(acceptInviteStart >= 0 && acceptInviteEnd > acceptInviteStart);
assert.ok(acceptInvite.indexOf("await mergeFamilySubmissions") < acceptInvite.indexOf("return response({success:true,accepted:true})"),
  "invitation acceptance must not report success before family merge completes");
assert.match(acceptInvite, /await mergeFamilySubmissions\(db,familyId,Number\(parent\.id\)\)/);
assert.match(acceptInvite, /const tokenHash=await hashToken\(token\)/);
assert.match(acceptInvite, /\.eq\("token_hash",tokenHash\)\.maybeSingle\(\)/);
assert.match(acceptInvite, /if\(priorInvite\?\.accepted_at\)/);
assert.match(acceptInvite, /accepted_by_parent_id/);
assert.match(acceptInvite, /Number\(priorInvite\.accepted_by_parent_id\)!==Number\(parent\.id\)/);
assert.match(acceptInvite, /Number\(currentFamilyId\)!==acceptedFamilyId/);
assert.match(acceptInvite, /await mergeFamilySubmissions\(db,acceptedFamilyId,Number\(parent\.id\)\)/);
assert.match(acceptInvite, /parent_family_merge_recovered/);
assert.ok(acceptInvite.indexOf("priorInvite") < acceptInvite.indexOf('db.rpc("accept_parent_family_invitation"'),
  "consumed invitations must be checked for a same-member recovery before attempting a second acceptance");


console.log("Parent access source-contract checks passed.");
console.log("Scope: source guardrails only; this is not a live database, RLS, or end-to-end isolation test.");
