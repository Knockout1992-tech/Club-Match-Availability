import {
  addDeliveredSubscriptionId,
  getUndeliveredSubscriptionIds,
  hasSuccessfulParentPushDelivery,
  shouldRetryParentPush,
  shouldSendParentPush,
} from "../supabase/functions/parent_push_dispatch/dispatch_rules.ts";

Deno.test("dispatch gate requires opt-in, eligible source and an active device", () => {
  if (!shouldSendParentPush(true, true, 1)) throw new Error("Eligible opted-in parent should receive push");
  if (shouldSendParentPush(false, true, 1)) throw new Error("Opted-out parent must not receive push");
  if (shouldSendParentPush(true, false, 1)) throw new Error("Ineligible source must not be sent");
  if (shouldSendParentPush(true, true, 0)) throw new Error("No-device parent must not be sent");
});

Deno.test("retry processing skips devices already delivered successfully", () => {
  const pending = getUndeliveredSubscriptionIds([11, 12, 13], [11, 13]);
  if (pending.join(",") !== "12") throw new Error(`Unexpected pending device IDs: ${pending.join(",")}`);
});

Deno.test("delivery retries stop at the configured maximum attempt count", () => {
  if (!shouldRetryParentPush(4)) throw new Error("Attempt four should still retry");
  if (shouldRetryParentPush(5)) throw new Error("Attempt five must be terminal");
  if (shouldRetryParentPush(0) || shouldRetryParentPush(-1)) throw new Error("Invalid attempts must not retry");
});

Deno.test("successful device checkpoints are idempotent", () => {
  const first = addDeliveredSubscriptionId([11], 12);
  const repeated = addDeliveredSubscriptionId(first, 12);
  if (first.join(",") !== "11,12") throw new Error(`Unexpected checkpoint: ${first.join(",")}`);
  if (repeated.join(",") !== "11,12") throw new Error(`Duplicate checkpoint: ${repeated.join(",")}`);
});

Deno.test("a rejected or expired endpoint is never counted as a successful delivery", () => {
  if (hasSuccessfulParentPushDelivery([])) throw new Error("No accepted device must not be marked sent");
  if (!hasSuccessfulParentPushDelivery([12])) throw new Error("An accepted device should count as delivered");
});
