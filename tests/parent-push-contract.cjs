const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

const home = read("supabase/functions/parent_home/index.ts");
const worker = read("supabase/functions/parent_push_dispatch/index.ts");
const sw = read("sw.js");
const checkInSw = read("club-check-in/service-worker.js");
const app = read("app.js");
const html = read("index.html");
const migration = read("supabase/migrations/20261225090000_parent_portal_push_notifications.sql");
const editorMigration = read("supabase/migrations/20261225092000_parent_push_editor_notifications.sql");

const authAt = home.indexOf("const parentAccess = await authenticateParent");
const statusAt = home.indexOf('body?.action === "parent_push_status"');
const saveAt = home.indexOf('body?.action === "save_parent_push_subscription"');
assert.ok(authAt >= 0 && statusAt > authAt, "Push status must be behind existing parent name/PIN authentication");
assert.ok(saveAt > authAt, "Device registration must be behind existing parent name/PIN authentication");
assert.ok(home.includes("Number(existing.parent_access_id) !== parentAccountId"), "A subscription owned by another parent must not be reassigned");
assert.ok(home.includes("isAllowedParentPushEndpoint(parsedEndpoint)"), "Subscription endpoints must be restricted to trusted push services");
const removeAt = home.indexOf('body?.action === "remove_parent_push_subscription"');
const removeEnd = home.indexOf('body?.action === "mark_announcement_read"', removeAt);
assert.ok(removeAt >= 0 && removeEnd > removeAt && !home.slice(removeAt, removeEnd).includes("enabled: false"), "Removing the last device must not silently change the account opt-in");
assert.ok(home.includes("parent_access_id: parentAccountId"), "Subscription ownership must be server-derived");
assert.ok(home.includes('body?.action === "set_parent_push_enabled"'), "Parent needs a simple account-level opt-out");

assert.ok(migration.includes("match_parent_saved_children") && migration.includes("age_group_id = p_age_group_id"), "Fixture routing must use saved-child age groups");
assert.ok(migration.includes("match_parent_family_members"), "Fixture routing must include active family-shared saved children");
assert.ok(migration.includes("parent_push_preferences") && migration.includes("pref.enabled = true"), "Both notification types must require opt-in");
assert.ok(migration.includes("source_type, source_id, recipient_parent_id, available_at"), "Announcements must be queued for their published_at time");
assert.ok(migration.includes("unique(event_key, recipient_parent_id)"), "Outbox must deduplicate per event and parent");
assert.ok(migration.includes("after insert on public.match_fixture_age_groups"), "Planner/manual fixtures must be handled after age-group links exist");
assert.ok(migration.includes("after insert or update of status, opposition"), "Published fixture updates must be queued");
assert.ok(migration.includes("after insert or update of status, published_at"), "New and scheduled club communications must be queued");
assert.ok(migration.includes("revoke all on public.parent_push_preferences"), "Parent push tables must not be directly exposed to public clients");

assert.ok(worker.includes("shouldSendParentPush(") && worker.includes("preference?.enabled === true"), "Opt-out must be checked at dispatch time");
assert.ok(worker.includes('announcement.status !== "published"'), "Archived or unpublished communications must not be sent");
assert.ok(worker.includes("expires_at"), "Expired communications must not be sent");
assert.ok(worker.includes("delivered_subscription_ids"), "Retries must not duplicate successful device deliveries");
assert.ok(worker.includes("PARENT_PUSH_VAPID_PRIVATE_KEY"), "VAPID private key must remain server-side");
assert.ok(!/parent_push_preferences[\s\S]{0,180}update\(\{\s*enabled:\s*false/.test(worker), "No-device dispatch must not silently opt the parent out");
assert.ok(!worker.includes("child_name") && !worker.includes("parent_name"), "Push payloads must not contain child or parent names");
assert.ok(worker.includes("Fixture update") && worker.includes("announcement.title") && worker.includes("announcement.body"), "Announcement notifications must use the live title and body");
assert.ok(worker.includes('startsWith("announcement-update:")') && worker.includes('"Updated: "'), "Announcement edits must be identified as updates");
assert.ok(worker.includes("announcementPreview.length > 120") &&
    worker.includes('.replace(/<[^>]*>/g, " ")') &&
    worker.includes('.replace(/\\s+/g, " ")'),
    "Announcement previews must strip markup, normalize whitespace and truncate");
assert.ok(worker.includes("decryptFixtureToken") && worker.includes("FIXTURE_TOKEN_ENCRYPTION_KEY"), "Fixture push destinations must use the encrypted public fixture token");
assert.ok(worker.includes('notificationUrl = `/?fixture=${encodeURIComponent(fixtureToken)}`'), "Open fixture updates must deep-link to the matching Portal event");
assert.ok(worker.includes('item.source_type === "announcement" ? `/?communication=${encodeURIComponent(String(item.source_id))}` : notificationUrl'), "Fixture and communication pushes must retain their distinct deep links");

assert.ok(sw.includes('addEventListener("push"'), "Portal service worker must handle parent push events");
assert.ok(sw.includes('addEventListener("notificationclick"'), "Portal service worker must handle parent notification clicks");
assert.ok(sw.includes('clientUrl.pathname !== "/club-check-in"') &&
    sw.includes('!clientUrl.pathname.startsWith("/club-check-in/")'),
    "Parent notification clicks must never select a Club Check-In window");
assert.ok(sw.includes('const portalClient = windows.find(client =>') &&
    sw.includes('self.clients.openWindow(target.href)'),
    "Parent notification clicks must focus an existing Portal window or open a new Portal window");
assert.ok(sw.includes('target.pathname === "/club-check-in"') &&
    sw.includes('target.pathname.startsWith("/club-check-in/")'),
    "Parent notification destinations must not enter the Club Check-In route");
assert.ok(checkInSw.includes('const scope = new URL(self.registration.scope)') &&
    checkInSw.includes('client.url.startsWith(self.registration.scope)') &&
    checkInSw.includes('COACH_NOTIFICATION_OPEN'),
    "Coach notification clicks must remain inside the Check-In service-worker scope");
assert.ok(html.includes('id="parent-push-enabled"'), "Account page must expose one simple opt-in control");
assert.ok(app.includes('action:"save_parent_push_subscription"'), "UI must register the current device through the authenticated endpoint");
assert.ok(app.includes('action:"set_parent_push_enabled",enabled:false'), "UI must support opt-out");
assert.ok(home.includes("subscription_endpoint") && home.includes('deviceStatus = device.revoked_at ? "revoked" : "active"'), "PIN-authenticated status must identify this browser's subscription state");
assert.ok(home.includes('deviceStatus: "not_registered"') && home.includes('deviceStatus: "unknown"'), "Device status must distinguish absent endpoint records from omitted endpoint checks");
assert.ok(app.includes('Notification.permission') && app.includes('getRegistration("/")'), "Portal must inspect this browser's notification permission and local service-worker subscription");
assert.ok(app.includes('deviceStatus==="revoked"') && app.includes('await subscription.unsubscribe()'), "A provider-revoked local subscription must be replaced when the parent re-enables notifications");
assert.ok(app.includes("this browser has no registered push subscription") && app.includes("provider delivery is checked when a notification is sent"), "Portal must distinguish account opt-in from browser readiness and provider delivery");

assert.ok(app.includes('const host=el("communications-announcements-list")') &&
    app.includes('host?.querySelectorAll("[data-announcement-id]")') &&
    app.includes('if(section)section.open=true'),
    "Announcement deep links must expand the visible Communications card and open Previous announcements when needed");

assert.ok(migration.includes("parent_push_opt_in_future_announcements") && migration.includes("announcement.published_at > now()"), "Parents opting in after scheduling must still receive future announcements");
assert.ok(migration.includes("parent_push_subscription_saved") && migration.includes("on conflict (event_key, recipient_parent_id) do update"), "Device registration must re-queue eligible future announcements idempotently");
assert.ok(migration.includes("v_event_key := 'announcement:' || new.id::text;") && migration.includes("already-published announcement must never create a second push"), "Editing an already-published announcement must not create a second push");
assert.ok(migration.includes("event.event_type = 'cancelled'"), "Season Planner cancellation source must be recognised");
assert.ok(worker.includes("isCancellation") && worker.includes("has been cancelled"), "Manual and Season Planner cancellation alerts must be dispatched");
assert.ok(editorMigration.includes("drop trigger if exists trg_parent_push_fixture_changed") &&
    editorMigration.includes("drop trigger if exists trg_parent_push_fixture_group_added"),
    "Fixture edits and age-group changes must not auto-notify parents");
assert.ok(editorMigration.includes("enqueue_parent_fixture_push_update") &&
    editorMigration.includes("p_event_key not like 'fixture-update:%'"),
    "Fixture update notifications must use a unique editor-requested event key");
assert.ok(home.includes('body?.action === "send_fixture_notification"') &&
    home.includes('body?.action === "send_announcement_update"'),
    "Only the authenticated Parent Home endpoint may queue editor-requested fixture and announcement updates");

console.log("Parent push contract checks passed: PIN-authenticated ownership, saved-age-group fixture targeting, club-wide opt-in routing, deduplication, expiry, opt-out and generic payloads.");
