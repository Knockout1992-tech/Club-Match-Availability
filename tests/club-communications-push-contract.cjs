const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

const migration = read("supabase/migrations/20261226100000_club_communications_admin_push.sql");
const dispatcher = read("supabase/functions/role_push_dispatch/index.ts");
const subscriptions = read("supabase/functions/role_push_subscriptions/index.ts");
const roleSettings = read("club-check-in/js/role-push-notifications.js");
const notifications = read("club-check-in/js/notifications.js");
const auth = read("club-check-in/js/auth.js");

assert.ok(migration.includes("coach_notification_outbox"), "Existing Coach push outbox must remain intact");
assert.ok(migration.includes("'coach','dashboard','sent'"), "Existing Coach dashboard notifications must remain intact");
assert.ok(migration.includes("select v_dashboard_event_id,'admin',ura.person_id,'','push','queued'"), "Club Communications must queue a separate Admin push delivery");
assert.ok(migration.includes("ura.role_key='admin'"), "Admin push recipients must come from active role assignments");
assert.ok(dispatcher.includes('coach_club_communication_published: "club_communications"'), "Admin push must use the Club Communications preference category");
assert.ok(subscriptions.includes("club_communications: true"), "Admin subscription API must accept and default the Club Communications preference");
assert.ok(dispatcher.includes("event.payload?.communication_id"), "Admin push must retain the announcement destination");
assert.ok(roleSettings.includes('"club_communications", "Club communications"'), "Admins must be able to opt in/out of Club Communications push");
assert.ok(notifications.includes("storeClubCommunicationNotificationTarget"), "Push click must preserve a Club Communications destination");
assert.ok(notifications.includes("openPendingClubCommunicationNotification"), "Push click must open and highlight the correct announcement");
assert.ok(auth.includes("await openPendingClubCommunicationNotification()"), "A notification opened before sign-in must resume after Coach/Admin sign-in");

console.log("Club Communications Coach/Admin push contract checks passed.");
