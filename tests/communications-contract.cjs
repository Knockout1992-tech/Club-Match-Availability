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
