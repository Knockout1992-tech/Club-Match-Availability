const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const app = read("app.js");
const html = read("index.html");
const css = read("style.css");
const worker = read("sw.js");
const home = read("supabase/functions/parent_home/index.ts");
const submit = read("supabase/functions/submit_availability/index.ts");
const family = read("supabase/functions/manage_parent_family/index.ts");
const calendar = read("supabase/functions/parent_calendar/index.ts");
const policy = read("policies/index.html");
const newMembers = read("new-members/index.html");

assert.ok(html.includes('data-parent-tab="communications"'));
assert.ok(html.includes('id="home-announcements-list"'));
assert.ok(html.includes('id="communications-announcements-list"'));
assert.ok(app.includes('params.get("communication")'));
assert.ok(app.includes("renderClubAnnouncements()"));
assert.ok(app.includes("markClubAnnouncementRead"));
assert.ok(app.includes("openCommunicationFromLink"));
assert.ok(app.includes('["home","communications","fixtures","account"]'));
assert.ok(css.includes("grid-template-columns:repeat(4,minmax(0,1fr))"));
assert.ok(worker.includes("rhrfc-parent-portal-shell-v6"));
assert.ok(home.includes('action === "mark_announcement_read"'));
assert.ok(home.includes("club_announcement_reads"));
assert.ok(home.includes("club_announcements"));
assert.ok(home.includes('createSignedUrl(attachment.storage_path, 60 * 60)'));
assert.ok(home.includes("announcements,"));

assert.ok(app.includes('aria-label="Open announcement image"'));
assert.ok(app.includes('const message=item.body&&String(item.body).trim()?'));
assert.ok(!app.includes("esc(file.file_name)"));
assert.ok(css.includes(".communication-attachments img{display:block;width:100%;height:auto;max-height:none;object-fit:contain"));

console.log("Parent Portal communications contract checks passed: home preview, full history, deep links, unread state and private attachments.");

assert.ok(app.includes("function getCurrentParentAnnouncements()"));
assert.ok(app.includes(".slice(0,2)"));
assert.ok(app.includes('section.className="communication-section "+className'));
assert.ok(app.includes('makeSection("Current announcements",current,true'));
assert.ok(app.includes('makeSection("Previous announcements",previous,false'));
assert.ok(app.includes('const previous=parentAnnouncements.filter(item=>item.status==="published"&&'));
assert.ok(css.includes(".communication-section-heading"));
assert.ok(css.includes(".communication-section[open] .communication-section-chevron"));

assert.ok(app.includes('<strong>Account pending verification</strong>'));
assert.ok(app.includes('<span>Account verified</span>'));
assert.ok(!app.includes("Parent account verified"));
assert.ok(!app.includes("Your parent account is awaiting approval"));


// Inclusive, role-neutral Club Portal wording. Internal database/API identifiers remain unchanged.
assert.ok(html.includes("<h2>Sign in</h2>"));
assert.ok(html.includes(">Your full name</label>"));
assert.ok(html.includes("MINI SECTION · CLUB PORTAL"));
for (const text of ["Parent sign in", "Parent Portal", "Parent / Guardian name", "SHARED PARENT ACCESS", "Delete parent account"]) {
  assert.ok(!html.includes(text), "Visible page copy must not include: " + text);
}
for (const text of ["Parent sign in", "Parent Home", "Parent Portal", "parent account", "other parent's", "being edited by a parent", "No other parents are linked"]) {
  assert.ok(!app.includes(text), "Visible application copy must not include: " + text);
}
for (const source of [home, submit, family, calendar]) {
  for (const text of [
    "Parent account not found",
    "This parent account",
    "Please enter your parent",
    "linked parent has already",
    "Ask the parent to send",
    "Unable to verify parent access"
  ]) {
    assert.ok(!source.includes(text), "User-facing service response must not include: " + text);
  }
}
assert.ok(policy.includes("Mini Section Club Portal"));
assert.ok(policy.includes("Club Portal accounts"));
assert.ok(!policy.includes("Parent Portal"));
assert.ok(!policy.includes("Parent or carer's name"));
assert.ok(!policy.includes("parents and carers"));
assert.ok(newMembers.includes("Back to the Club Portal"));
// RFU GMS instructions retain parent/guardian terminology where describing the RFU's own account requirement.
assert.ok(newMembers.includes("A parent or guardian must create their own adult RFU GMS account"));
