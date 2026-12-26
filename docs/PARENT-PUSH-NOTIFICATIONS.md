# Parent Portal push notifications

## Agreed behaviour

- Fixture updates: send only to opted-in parent accounts with an active saved child (including family-shared saved children) in an affected fixture age group.
- Club communications: send to all opted-in parent accounts, independent of saved children.
- One account-level opt-in controls all registered devices. Turning it off suppresses queued delivery immediately.
- Keep the existing parent name + PIN authentication. Do not introduce a parent session/token redesign.
- Fixture push text remains generic and must not contain parent names, child names, or availability details.
- Club communication pushes use the published announcement title and a plain-text preview (maximum 120 characters). Update notifications are labelled **Updated:**. Parents should be aware that notification text may appear on a device lock screen; never include parent/child names or availability details in announcement content intended for notification preview.

## Implementation

- `parent_push_preferences`: account-level opt-in.
- `parent_push_subscriptions`: per-device Web Push endpoint and encryption keys, owned by the authenticated parent. Registration accepts only HTTPS endpoints from supported browser push services; device availability does not silently change the account-level opt-in.
- `parent_push_deliveries`: durable outbox, deduplicated by event key and parent.
- First fixture publication is explicitly queued by the Season Planner after its fixture and age-group links have synchronised. Subsequent fixture edits do not notify automatically; the editor must select **Send notification update**. The request targets both the previous and selected age groups, so removing a group still notifies affected families.
- Announcement triggers enqueue first publication, including future-scheduled announcements at their `published_at` time. Editing an already-published announcement does not notify automatically; the editor can select **Send notification update**. Draft saves never notify.
- `parent_push_dispatch` sends due items using VAPID and the `web-push` package. It rechecks opt-in and source eligibility immediately before delivery, revokes expired device endpoints, and tracks provider-accepted device deliveries across retries. HTTP 404/410 responses revoke the endpoint but are never counted as delivered; a delivery is marked `sent` only when at least one device has been accepted by the push provider. Provider status codes and subscription IDs are logged without exposing endpoint URLs or encryption keys.
- The Portal service worker displays the notification title and preview supplied by the dispatcher, and opens the Portal when tapped. Announcement links select the matching card in the Communications view, expand it, and open the Previous announcements section when the target is archived there. Because its root scope also contains `/club-check-in/`, its click handler must explicitly exclude Check-In windows and open a new Portal window when no Portal window exists. The Check-In worker remains restricted to its own `/club-check-in/` scope.
- Editor-requested fixture and announcement updates use unique outbox event keys, preserve existing recipient eligibility rules, and are rechecked by the dispatcher before delivery.

## Required server configuration before production

Configure these Edge Function secrets in the Supabase project:

- `PARENT_PUSH_VAPID_PUBLIC_KEY`
- `PARENT_PUSH_VAPID_PRIVATE_KEY`
- `PARENT_PUSH_VAPID_SUBJECT` (for example, a `mailto:` contact controlled by the club)

The public VAPID key is returned only to the PIN-authenticated Portal so the browser can subscribe. The private key is read only by the delivery worker.

A trusted scheduler must invoke `POST /functions/v1/parent_push_dispatch` at a short interval (recommended every 5 minutes), sending the Supabase service-role JWT in the Authorization header. The worker also verifies that the bearer value matches the server-side service-role key. Do not expose that key to the browser.

**This PR does not configure secrets, schedule the worker, apply the migration, deploy Edge Functions, or deploy the Portal.** Until those separately authorised setup steps are completed, the UI cannot register a working subscription and no push will be dispatched.

## Verification scope

The new contract test checks PIN-authenticated settings, server-derived ownership, saved-age-group targeting, club-wide routing, opt-out, deduplication, expiry, retry tracking, and generic payloads. Existing Parent A/B live isolation and synthetic access evidence are not changed or made prerequisites for this feature.


## Device health and recovery

- The Portal checks the current browser's PushManager subscription and notification permission separately from the account-level opt-in.
- The PIN-authenticated `parent_push_status` action can compare the browser's submitted endpoint against that parent's subscription record and returns only `active`, `revoked`, `not_registered`, or `unknown`; it never returns an endpoint.
- A browser subscription marked revoked by the dispatcher is renewed when the parent turns notifications on again: the old browser subscription is unsubscribed, a fresh subscription is created with the current VAPID public key, and the replacement is saved.
- A missing local browser subscription is shown as a device registration problem rather than incorrectly describing the account-level preference as proof this device is ready.
- Browser-side checks cannot prove that FCM will display a notification. Provider acceptance/rejection is recorded by the dispatcher when a push is attempted.
