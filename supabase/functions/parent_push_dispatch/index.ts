import { withSupabase } from "npm:@supabase/server@1";
import webpush from "npm:web-push@3.6.7";
import { addDeliveredSubscriptionId, getUndeliveredSubscriptionIds, hasSuccessfulParentPushDelivery, shouldRetryParentPush, shouldSendParentPush } from "./dispatch_rules.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function decryptFixtureToken(encryptedToken: string): Promise<string> {
  const secret = Deno.env.get("FIXTURE_TOKEN_ENCRYPTION_KEY");
  if (!secret) throw new Error("Fixture token encryption key is not configured");
  const rawKey = Uint8Array.from(atob(secret), (character) => character.charCodeAt(0));
  if (rawKey.length !== 32) throw new Error("Invalid fixture token encryption key");
  const key = await crypto.subtle.importKey("raw", rawKey, { name: "AES-GCM" }, false, ["decrypt"]);
  const stored = JSON.parse(encryptedToken);
  const iv = Uint8Array.from(atob(stored.iv), (character) => character.charCodeAt(0));
  const ciphertext = Uint8Array.from(atob(stored.ciphertext), (character) => character.charCodeAt(0));
  const decrypted = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext);
  return new TextDecoder().decode(decrypted);
}



export default {
  fetch: withSupabase({ auth: "secret" }, async (req, ctx) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const client = ctx.supabaseAdmin;

    const publicKey = Deno.env.get("PARENT_PUSH_VAPID_PUBLIC_KEY") || "";
    const privateKey = Deno.env.get("PARENT_PUSH_VAPID_PRIVATE_KEY") || "";
    const subject = Deno.env.get("PARENT_PUSH_VAPID_SUBJECT") || "";
    if (!publicKey || !privateKey || !subject) return json({ error: "Parent push delivery is not configured" }, 503);
    webpush.setVapidDetails(subject, publicKey, privateKey);

    // Supabase Edge Function workers have a hard wall-clock ceiling below 10 minutes
    // (currently 150s on Free and 400s on paid plans). Keep this lease longer than
    // that ceiling so recovery cannot reclaim a job from a live worker.
    const staleBefore = new Date(Date.now() - 10 * 60_000).toISOString();
    const { error: recoverError } = await client.from("parent_push_deliveries")
      .update({ status: "pending", processing_started_at: null })
      .eq("status", "processing").lt("processing_started_at", staleBefore);
    if (recoverError) throw recoverError;

    const { data: due, error: dueError } = await client.from("parent_push_deliveries")
      .select("id,event_key,source_type,source_id,recipient_parent_id,attempts,delivered_subscription_ids")
      .eq("status", "pending").lte("available_at", new Date().toISOString())
      .order("available_at", { ascending: true }).limit(50);
    if (dueError) throw dueError;

    let sent = 0, skipped = 0, retried = 0, failed = 0;
    for (const item of due ?? []) {
      const { data: claimed, error: claimError } = await client.from("parent_push_deliveries")
        .update({ status: "processing", processing_started_at: new Date().toISOString(), attempts: Number(item.attempts || 0) + 1 })
        .eq("id", item.id).eq("status", "pending").select("id").maybeSingle();
      if (claimError) throw claimError;
      if (!claimed) continue;

      const finish = async (status: string, extra: Record<string, unknown> = {}) => {
        const { error } = await client.from("parent_push_deliveries").update({ status, processing_started_at: null, ...extra }).eq("id", item.id);
        if (error) throw error;
      };

      const { data: preference, error: preferenceError } = await client.from("parent_push_preferences")
        .select("enabled").eq("parent_access_id", item.recipient_parent_id).maybeSingle();
      if (preferenceError) throw preferenceError;

      let title = "Club update";
      let body = "There is a new update in the Club Portal.";
      let notificationUrl = "/";
      if (item.source_type === "fixture") {
        const { data: fixture, error } = await client.from("match_fixtures")
          .select("id,status,public_token_encrypted").eq("id", item.source_id).maybeSingle();
        if (error) throw error;
        let isCancellation = fixture?.status === "cancelled";
        if (fixture?.status === "closed") {
          const { data: links, error: linksError } = await client.from("season_event_fixture_links")
            .select("event_id").eq("fixture_id", fixture.id);
          if (linksError) throw linksError;
          const eventIds = (links ?? []).map((link: any) => link.event_id);
          if (eventIds.length) {
            const { data: cancellations, error: cancellationError } = await client.from("season_planner_events")
              .select("id").in("id", eventIds).eq("event_type", "cancelled").limit(1);
            if (cancellationError) throw cancellationError;
            isCancellation = (cancellations ?? []).length > 0;
          }
        }
        if (!fixture || (fixture.status !== "open" && !isCancellation)) {
          await finish("cancelled");
          skipped++;
          continue;
        }
        const { data: recipientEligible, error: eligibilityError } = await client.rpc(
          "parent_push_fixture_recipient_is_eligible",
          {
            p_parent_access_id: Number(item.recipient_parent_id),
            p_fixture_id: Number(fixture.id),
          },
        );
        if (eligibilityError) throw eligibilityError;
        if (recipientEligible !== true) {
          await finish("cancelled");
          skipped++;
          continue;
        }
        if (!isCancellation) {
          if (!fixture.public_token_encrypted) throw new Error("Fixture deep link token is missing");
          const fixtureToken = await decryptFixtureToken(fixture.public_token_encrypted);
          notificationUrl = `/?fixture=${encodeURIComponent(fixtureToken)}`;
        }
        title = "Fixture update";
        body = isCancellation
          ? "A fixture affecting your saved age group has been cancelled. Open the Club Portal for details."
          : "A fixture affecting your saved age group has been updated. Open the Club Portal for details.";
      } else {
        const { data: announcement, error } = await client.from("club_announcements")
          .select("id,status,title,body,published_at,expires_at").eq("id", item.source_id).maybeSingle();
        if (error) throw error;
        const now = Date.now();
        if (!announcement || announcement.status !== "published" ||
            !announcement.published_at || new Date(announcement.published_at).getTime() > now ||
            (announcement.expires_at && new Date(announcement.expires_at).getTime() <= now)) {
          await finish("cancelled");
          skipped++;
          continue;
        }
        const announcementTitle = String(announcement.title || "").replace(/\s+/g, " ").trim() || "Club communication";
        const isAnnouncementUpdate = String(item.event_key || "").startsWith("announcement-update:");
        title = `${isAnnouncementUpdate ? "Updated: " : ""}${announcementTitle}`.slice(0, 90);
        const announcementPreview = String(announcement.body || "")
          .replace(/<[^>]*>/g, " ")
          .replace(/&nbsp;/gi, " ")
          .replace(/&amp;/gi, "&")
          .replace(/&lt;/gi, "<")
          .replace(/&gt;/gi, ">")
          .replace(/&quot;/gi, '"')
          .replace(/&#39;/gi, "'")
          .replace(/\s+/g, " ")
          .trim();
        body = announcementPreview
          ? (announcementPreview.length > 120 ? `${announcementPreview.slice(0, 117).trimEnd()}…` : announcementPreview)
          : "Open the Club Portal to read this announcement.";
      }

      const { data: subscriptions, error: subscriptionError } = await client.from("parent_push_subscriptions")
        .select("id,endpoint,p256dh,auth").eq("parent_access_id", item.recipient_parent_id).is("revoked_at", null);
      if (subscriptionError) throw subscriptionError;
      if (!shouldSendParentPush(
        preference?.enabled === true,
        true,
        subscriptions?.length ?? 0,
      )) {
        // Device availability is separate from the parent's account-level opt-in.
        await finish("cancelled");
        skipped++;
        continue;
      }

      const alreadyDelivered = new Set<number>((item.delivered_subscription_ids ?? []).map(Number));
      const delivered = [...alreadyDelivered];
      const pendingSubscriptionIds = new Set(getUndeliveredSubscriptionIds(
        (subscriptions ?? []).map((sub: any) => Number(sub.id)),
        alreadyDelivered,
      ));
      let transientFailure = false;
      const permanentFailures: string[] = [];
      for (const sub of subscriptions ?? []) {
        if (!pendingSubscriptionIds.has(Number(sub.id))) continue;
        let providerResponse: any = null;
        try {
          providerResponse = await webpush.sendNotification(
            { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
            JSON.stringify({ title, body, url: item.source_type === "announcement" ? `/?communication=${encodeURIComponent(String(item.source_id))}` : notificationUrl }),
            { TTL: 86400, urgency: "high", timeout: 10_000 },
          );
          console.info("Parent push provider accepted:", {
            deliveryId: item.id,
            subscriptionId: sub.id,
            providerStatus: Number(providerResponse?.statusCode || 0),
          });
        } catch (sendError) {
          const statusCode = Number((sendError as any)?.statusCode || 0);
          const message = String((sendError as Error)?.message || sendError).slice(0, 240);
          if (statusCode === 404 || statusCode === 410) {
            const { error: revokeError } = await client.from("parent_push_subscriptions")
              .update({ revoked_at: new Date().toISOString() })
              .eq("id", sub.id).eq("parent_access_id", item.recipient_parent_id);
            if (revokeError) throw revokeError;
            permanentFailures.push(`subscription ${sub.id}: endpoint rejected (${statusCode})`);
            console.error("Parent push endpoint rejected:", { deliveryId: item.id, subscriptionId: sub.id, statusCode, message });
            // A 404/410 means the push service did not accept this delivery.
            // Revoke the dead endpoint, but never checkpoint it as delivered.
            continue;
          }
          transientFailure = true;
          permanentFailures.push(`subscription ${sub.id}: provider error ${statusCode || "unknown"} - ${message}`);
          console.error("Parent push send failed:", { deliveryId: item.id, subscriptionId: sub.id, statusCode, message });
          continue;
        }

        // Persist each provider-accepted device immediately. A worker crash later in this
        // delivery must not cause already-accepted pushes to be sent again.
        const checkpoint = addDeliveredSubscriptionId(delivered, Number(sub.id));
        const { data: saved, error: checkpointError } = await client.from("parent_push_deliveries")
          .update({ delivered_subscription_ids: checkpoint })
          .eq("id", item.id).eq("status", "processing").select("id").maybeSingle();
        if (checkpointError) throw checkpointError;
        if (!saved) throw new Error("Parent push delivery lease was lost before progress could be saved");
        delivered.splice(0, delivered.length, ...checkpoint);
      }

      if (transientFailure && shouldRetryParentPush(Number(item.attempts || 0) + 1)) {
        const delayMinutes = Math.min(60, 2 ** (Number(item.attempts || 0) + 1));
        await finish("pending", {
          delivered_subscription_ids: delivered,
          available_at: new Date(Date.now() + delayMinutes * 60_000).toISOString(),
        });
        retried++;
      } else if (transientFailure) {
        await finish("failed", {
          delivered_subscription_ids: delivered,
          last_error: (permanentFailures.join("; ") || "Maximum delivery attempts reached").slice(0, 1000),
        });
        failed++;
      } else if (hasSuccessfulParentPushDelivery(delivered)) {
        await finish("sent", {
          delivered_subscription_ids: delivered,
          sent_at: new Date().toISOString(),
          last_error: permanentFailures.length ? permanentFailures.join("; ").slice(0, 1000) : null,
        });
        sent++;
      } else {
        await finish("failed", {
          delivered_subscription_ids: delivered,
          last_error: (permanentFailures.join("; ") || "No push provider accepted this notification").slice(0, 1000),
        });
        failed++;
      }
    }

    return json({ success: true, processed: (due ?? []).length, sent, skipped, retried, failed });
  } catch (error) {
    console.error("parent_push_dispatch error:", error);
    return json({ error: "Unable to process parent push notifications" }, 500);
  }
  }),
};
