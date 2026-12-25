import { isAllowedParentPushEndpoint } from "../supabase/functions/parent_home/push_endpoint.ts";

const cases: Array<[string, boolean]> = [
  ["https://fcm.googleapis.com/fcm/send/example", true],
  ["https://updates.push.services.mozilla.com/wpush/v2/example", true],
  ["https://web.push.apple.com/example", true],
  ["https://abc.notify.windows.com/wpush/v1/example", true],
  ["http://fcm.googleapis.com/fcm/send/example", false],
  ["https://fcm.googleapis.com.evil.example/send/example", false],
  ["https://127.0.0.1/private", false],
  ["https://localhost/private", false],
  ["https://user@fcm.googleapis.com/send/example", false],
  ["https://fcm.googleapis.com:8443/send/example", false],
  ["https://fcm.googleapis.com/send/example#fragment", false],
];

Deno.test("parent push endpoints are restricted to trusted HTTPS push services", () => {
  for (const [value, expected] of cases) {
    const actual = isAllowedParentPushEndpoint(new URL(value));
    if (actual !== expected) throw new Error(`Unexpected endpoint validation for ${value}: ${actual}`);
  }
});
