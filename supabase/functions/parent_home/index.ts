import { createClient } from "npm:@supabase/supabase-js@2";
import { loadParentSavedChildren } from "./saved_children.ts";
import { isAllowedParentPushEndpoint } from "./push_endpoint.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function response(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}


function normalise(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function comparisonNormalise(value: string): string {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
}

function compactName(value: string): string {
  return comparisonNormalise(value).replace(/\s+/g, "");
}

function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 1) return 2;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(current[j - 1] + 1, previous[j] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return previous[b.length];
}

function possibleNameMatch(submitted: string, rejected: string): string | null {
  const a = comparisonNormalise(submitted), b = comparisonNormalise(rejected);
  if (!a || !b) return null;
  if (a === b) return "normalised_exact";
  const at = a.split(" "), bt = b.split(" ");
  if ([...at].sort().join(" ") === [...bt].sort().join(" ")) return "name_order_variation";
  const initialExpansion = (shorter: string[], longer: string[]) => {
    let i = 0;
    for (const token of longer) {
      if (i < shorter.length && token === shorter[i]) i++;
      else if (token.length !== 1) return false;
    }
    return i === shorter.length;
  };
  if (initialExpansion(at, bt) || initialExpansion(bt, at)) return "middle_initial_variation";
  const ac = compactName(submitted), bc = compactName(rejected);
  if (Math.min(ac.length, bc.length) >= 5 && editDistance(ac, bc) <= 1) return "minor_spelling_variation";
  return null;
}

async function derivePinHash(pin: string, saltBase64: string): Promise<string> {
  const salt = Uint8Array.from(atob(saltBase64), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: 210000, hash: "SHA-256" }, key, 256);
  return Array.from(new Uint8Array(bits)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}


async function writeSecurityAudit(
  db: any,
  eventType: string,
  outcome: string,
  severity: string,
  actorReference: number | null,
  details: Record<string, unknown> = {},
) {
  try {
    const { error } = await db.from("system_admin_audit_log").insert({
      source_system: "match_availability_parent_portal",
      severity,
      event_type: eventType,
      outcome,
      actor_type: "parent",
      actor_reference: actorReference === null ? null : String(actorReference),
      details,
    });
    if (error) console.error("Security audit write failed:", error.message);
  } catch (error) {
    console.error("Security audit write failed:", error);
  }
}

async function checkRejectedParentMatch(supabase: any, parentName: string, parentAccessId: number | null) {
  const normalisedName = normalise(parentName);
  const { data: clearance, error: clearanceError } = await supabase.from("match_parent_registration_name_clearances")
    .select("id").eq("normalised_name", normalisedName).gt("expires_at", new Date().toISOString()).is("consumed_at", null).limit(1).maybeSingle();
  if (clearanceError) throw new Error("Unable to verify account registration");
  if (clearance) return null;

  let reviewedAt: string | null = null;
  if (parentAccessId !== null) {
    const { data: existing, error: existingError } = await supabase.from("match_parent_access")
      .select("id,rejected_name_reviewed_at").eq("id", parentAccessId).maybeSingle();
    if (existingError || !existing) throw new Error("Unable to apply account review");
    reviewedAt = existing.rejected_name_reviewed_at ?? null;
  }

  const { data: entries, error } = await supabase.from("match_parent_rejected_register")
    .select("id,parent_name,reason,created_at").eq("active", true)
    .order("created_at", { ascending: false });
  if (error) throw new Error("Unable to verify account registration");
  const matches = (entries ?? [])
    .filter((entry: any) => !reviewedAt || new Date(entry.created_at).getTime() > new Date(reviewedAt).getTime())
    .map((entry: any) => ({ ...entry, match_type: possibleNameMatch(parentName, entry.parent_name) }))
    .filter((entry: any) => entry.match_type !== null);
  if (!matches.length) return null;

  const registerEntry = matches[0];
  if (parentAccessId !== null) {
    const { data: existing, error: existingError } = await supabase.from("match_parent_access")
      .select("id,review_blocked_at").eq("id", parentAccessId).maybeSingle();
    if (existingError || !existing) throw new Error("Unable to apply account review");
    if (!existing.review_blocked_at) {
      const now = new Date().toISOString();
      const { error: updateError } = await supabase.from("match_parent_access").update({
        review_blocked_at: now,
        review_block_reason: "Possible match against the rejected-parent register; Admin review required.",
        review_register_id: registerEntry.id,
      }).eq("id", parentAccessId);
      if (updateError) throw new Error("Unable to apply account review");
      const { error: historyError } = await supabase.from("match_parent_verification_history").insert({
        parent_access_id: parentAccessId, action: "rejected_register_match",
        previous_status: "pending", new_status: "pending",
        reason: "Possible rejected-parent name match; temporary block pending Admin review.",
        rejected_register_id: registerEntry.id,
        details: { matched_register_entry_id: registerEntry.id, match_type: registerEntry.match_type },
      });
      if (historyError) throw new Error("Unable to record account review history");
      const { error: reviewError } = await supabase.from("match_parent_registration_reviews").insert({
        submitted_parent_name: parentName.trim(), rejected_register_id: registerEntry.id,
        status: "pending", linked_parent_access_id: parentAccessId,
      });
      if (reviewError) throw new Error("Unable to record account registration review");
    }
  }
  return registerEntry;
}

async function authenticateParent(supabase: any, parentName: string, pin: string, allowCreate: boolean) {
  const normalisedName = normalise(parentName);
  let { data: account, error } = await supabase.from("match_parent_access")
    .select("id,parent_name,pin_salt,pin_hash,failed_attempts,locked_until,verification_status,review_blocked_at")
    .eq("normalised_name", normalisedName).maybeSingle();
  if (error) throw new Error("Unable to verify account access");

  if (!account && allowCreate) {
    const possibleMatch = await checkRejectedParentMatch(supabase, parentName, null);
    if (possibleMatch) {
      const { data: review, error: reviewError } = await supabase.from("match_parent_registration_reviews")
        .insert({
          submitted_parent_name: parentName.trim(),
          rejected_register_id: possibleMatch.id,
          status: "pending",
        })
        .select("id").single();
      if (reviewError && reviewError.code !== "23505") throw new Error("Unable to record account registration review");
      await writeSecurityAudit(supabase, "parent_registration_review_blocked", "blocked", "warning", null, {
        rejected_register_id: possibleMatch.id,
        review_id: review?.id ?? null,
      });
      return { ok: false, status: 403, error: "We need to check your registration with the club before access can be created. Please contact a club administrator." };
    }
    const saltBytes = crypto.getRandomValues(new Uint8Array(16));
    const salt = btoa(String.fromCharCode(...saltBytes));
    const hash = await derivePinHash(pin, salt);
    const { data: created, error: createError } = await supabase.from("match_parent_access")
      .insert({ parent_name: parentName.trim(), normalised_name: normalisedName, pin_salt: salt, pin_hash: hash })
      .select("id,parent_name,pin_salt,pin_hash,failed_attempts,locked_until,verification_status,review_blocked_at").single();
    if (!createError && created) {
      const { data: clearance, error: clearanceError } = await supabase.from("match_parent_registration_name_clearances")
        .select("id").eq("normalised_name", normalisedName)
        .gt("expires_at", new Date().toISOString()).is("consumed_at", null).maybeSingle();
      if (clearanceError) throw new Error("Unable to verify registration clearance");
      if (clearance?.id) {
        const { data: consumed, error: consumeError } = await supabase.from("match_parent_registration_name_clearances")
          .update({ consumed_at: new Date().toISOString() }).eq("id", clearance.id)
          .is("consumed_at", null).select("id").maybeSingle();
        if (consumeError || !consumed) throw new Error("Unable to consume registration clearance");
        const reviewedAt = new Date().toISOString();
        const { error: reviewedError } = await supabase.from("match_parent_access")
          .update({ rejected_name_reviewed_at: reviewedAt }).eq("id", created.id);
        if (reviewedError) throw new Error("Unable to record registration clearance");
        created.rejected_name_reviewed_at = reviewedAt;
      }
      const { error: historyError } = await supabase.from("match_parent_verification_history").insert({
        parent_access_id: Number(created.id), action: "registered",
        new_status: "pending", reason: "Self-registration; awaiting club verification.",
      });
      if (historyError) throw new Error("Unable to record registration history");
      await writeSecurityAudit(supabase, "parent_account_registered", "success", "info", Number(created.id));
      await writeSecurityAudit(supabase, "parent_pin_verification", "success", "info", Number(created.id), { registration: true });
      return { ok: true, created: true, account: created };
    }
    const retry = await supabase.from("match_parent_access")
      .select("id,parent_name,pin_salt,pin_hash,failed_attempts,locked_until,verification_status,review_blocked_at")
      .eq("normalised_name", normalisedName).maybeSingle();
    if (retry.error || !retry.data) throw new Error("Unable to create your account. Please try again.");
    account = retry.data;
  }

  if (!account) {
    await writeSecurityAudit(supabase, "parent_pin_verification", "failed", "warning", null, { reason: "account_not_found" });
    return { ok: false, status: 401, error: "Account not found. Please return to the Club Portal and register first." };
  }
  if (account.locked_until && new Date(account.locked_until).getTime() > Date.now()) {
    await writeSecurityAudit(supabase, "parent_pin_verification", "blocked", "warning", Number(account.id), { reason: "account_locked" });
    return { ok: false, status: 429, error: "Too many incorrect PIN attempts. Please try again in 10 minutes." };
  }

  const verification = await verifyParentPinAtomically(supabase, account, pin);
  if (!verification.ok) return { ...verification, created: false };

  // Existing accounts are only flagged after the submitted PIN is verified.
  // This prevents anyone who merely knows a parent's name from blocking them.
  const possibleMatch = await checkRejectedParentMatch(supabase, parentName, Number(account.id));
  if (possibleMatch) {
    await writeSecurityAudit(supabase, "parent_access_review_required", "blocked", "warning", Number(account.id), {
      rejected_register_id: possibleMatch.id,
    });
    return { ok: false, status: 403, error: "Your registration is awaiting a club review. Please contact the club administrator." };
  }

  return { ...verification, created: false };
}

async function verifyParentPinAtomically(supabase: any, account: any, pin: string) {
  const suppliedHash = await derivePinHash(pin, account.pin_salt);
  const { data: result, error } = await supabase.rpc("verify_parent_pin_attempt", {
    p_parent_access_id: Number(account.id),
    p_supplied_hash: suppliedHash,
  });
  if (error || !result || typeof result.reason === "undefined" && result.ok !== true) {
    console.error("Parent PIN verification failed:", error?.message);
    throw new Error("Unable to verify account access");
  }
  if (result.ok === true) {
    return { ok: true, account: { ...account, verification_status: result.verification_status ?? account.verification_status ?? "pending" } };
  }
  const reason = result.reason;
  if (reason === "parent_rejected") {
    await writeSecurityAudit(supabase, "parent_access_rejected_login", "denied", "warning", Number(account.id), { reason });
    return { ok: false, status: 403, error: "Your account registration has been declined by the club. Please contact the club administrator if you believe this is incorrect." };
  }
  if (reason === "parent_review_required") {
    await writeSecurityAudit(supabase, "parent_access_review_required", "blocked", "warning", Number(account.id), { reason });
    return { ok: false, status: 403, error: "Your registration is awaiting a club review. Please contact the club administrator." };
  }
  const locked = reason === "five_failed_attempts";
  const blocked = reason === "account_locked";
  const outcome = locked ? "locked_out" : blocked ? "blocked" : "failed";
  const severity = locked ? "critical" : "warning";
  await writeSecurityAudit(supabase, "parent_pin_verification", outcome, severity, Number(account.id), {
    reason: locked ? "five_failed_attempts" : blocked ? "account_locked" : "incorrect_pin",
  });
  return {
    ok: false,
    status: locked || blocked ? 429 : 401,
    error: locked || blocked
      ? "Too many incorrect PIN attempts. Please try again in 10 minutes."
      : "That PIN is incorrect. Please try again.",
  };
}

async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function generateToken(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)))
    .map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function decryptToken(encryptedToken: string): Promise<string> {
  const secret = Deno.env.get("FIXTURE_TOKEN_ENCRYPTION_KEY");
  if (!secret) throw new Error("Fixture encryption key is missing");
  const rawKey = Uint8Array.from(atob(secret), (c) => c.charCodeAt(0));
  if (rawKey.length !== 32) throw new Error("Invalid fixture encryption key");
  const key = await crypto.subtle.importKey("raw", rawKey, { name: "AES-GCM" }, false, ["decrypt"]);
  const stored = JSON.parse(encryptedToken);
  const iv = Uint8Array.from(atob(stored.iv), (c) => c.charCodeAt(0));
  const ciphertext = Uint8Array.from(atob(stored.ciphertext), (c) => c.charCodeAt(0));
  const decrypted = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext);
  return new TextDecoder().decode(decrypted);
}


async function encryptToken(token: string): Promise<string> {
  const secret = Deno.env.get("FIXTURE_TOKEN_ENCRYPTION_KEY");
  if (!secret) throw new Error("Fixture encryption key is missing");
  const rawKey = Uint8Array.from(atob(secret), (c) => c.charCodeAt(0));
  if (rawKey.length !== 32) throw new Error("Invalid fixture encryption key");
  const key = await crypto.subtle.importKey("raw", rawKey, { name: "AES-GCM" }, false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(token));
  return JSON.stringify({
    iv: btoa(String.fromCharCode(...iv)),
    ciphertext: btoa(String.fromCharCode(...new Uint8Array(ciphertext))),
  });
}

function eventToken(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)))
    .map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function syncCurrentSeasonEvents(supabase: any, today: string, selectedAgeGroupIds: number[] | null = null) {
  const { data: events, error } = await supabase
    .from("season_planner_events")
    .select("id,season_id,age_group_id,event_date,event_type,title,start_time,end_time,venue,match_location,opposition,notes,availability_enabled,seasons!inner(is_current)")
    .eq("seasons.is_current", true)
    .gte("event_date", today)
    .order("event_date", { ascending: true });
  if (error) throw new Error("Unable to load current season events: " + error.message);

  const grouped = new Map<string, any[]>();
  for (const event of events ?? []) {
    const key = [
      event.event_date, event.title, event.event_type, event.event_type === "match" ? (event.match_location || "home") : (event.match_location ?? ""),
      String(event.start_time ?? "").slice(0, 5), String(event.end_time ?? "").slice(0, 5),
      event.venue ?? "", event.notes ?? "", event.availability_enabled === true ? "on" : "off",
    ].join("|");
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key)?.push(event);
  }

  const syncedFixtureLinks: { fixture_id: number; event_ids: number[] }[] = [];
  for (const items of grouped.values()) {
    // Coaches synchronise only event groups containing one of their selected age groups.
    // Keep the full matching group together so shared fixtures retain every age-group link.
    if (selectedAgeGroupIds && !items.some((event) => selectedAgeGroupIds.includes(Number(event.age_group_id)))) continue;
    const first = items[0];
    const eventIds = items.map((x) => x.id);
    const groupIds = [...new Set(items.map((x) => x.age_group_id))];
    const eligible = first.availability_enabled === true &&
      !["holiday", "cancelled"].includes(first.event_type);

    const { data: links, error: linkReadError } = await supabase
      .from("season_event_fixture_links")
      .select("event_id,fixture_id")
      .in("event_id", eventIds);
    if (linkReadError) throw new Error("Unable to read event links: " + linkReadError.message);

    let fixtureId = links?.[0]?.fixture_id ?? null;
    const linkedFixtureIds: number[] = (links ?? []).map((x: any): number => Number(x.fixture_id));
    const duplicateFixtureIds = Array.from(new Set<number>(linkedFixtureIds)).filter((id) => id !== Number(fixtureId));
    if (duplicateFixtureIds.length) {
      const { error: duplicateCloseError } = await supabase.from("match_fixtures")
        .update({ status: "closed" }).in("id", duplicateFixtureIds).in("status", ["draft", "open"]);
      if (duplicateCloseError) throw new Error("Unable to close duplicate availability links");
    }
    let fixtureToken: string | null = null;

    if (!eligible) {
      if (fixtureId) {
        const { error: closeError } = await supabase.from("match_fixtures")
          .update({ status: "closed" }).eq("id", fixtureId).in("status", ["draft", "open"]);
        if (closeError) throw new Error("Unable to close disabled event: " + closeError.message);
      }
      continue;
    }

    const token = eventToken();
    const fixtureData = {
      opposition: first.event_type === "match" ? (first.opposition || first.title) : first.title,
      fixture_date: first.event_date,
      fixture_type: first.event_type === "match"
        ? (first.match_location === "away" ? "away" : "home")
        : first.event_type,
      kick_off_time: first.start_time,
      venue: first.venue,
      venue_address: null,
      response_deadline: null,
      season_id: first.season_id,
      status: "open",
    };

    if (fixtureId) {
      const { data: existing, error: existingError } = await supabase
        .from("match_fixtures")
        .select("id,public_token_encrypted,status")
        .eq("id", fixtureId).maybeSingle();
      if (existingError || !existing) throw new Error("Linked availability record is missing");
      const updateData: any = { ...fixtureData };
      if (existing.status !== "open") updateData.status = "open";
      const { error: updateError } = await supabase.from("match_fixtures")
        .update(updateData).eq("id", fixtureId);
      if (updateError) throw new Error("Unable to synchronise event: " + updateError.message);
    } else {
      const tokenHash = await hashToken(token);
      const encrypted = await encryptToken(token);
      const { data: created, error: createError } = await supabase
        .from("match_fixtures")
        .insert({ ...fixtureData, public_token_hash: tokenHash, public_token_encrypted: encrypted })
        .select("id").single();
      if (createError || !created) throw new Error("Unable to create event availability: " + (createError?.message ?? "unknown"));
      fixtureId = created.id;
      fixtureToken = token;
    }

    const { data: currentGroups, error: groupReadError } = await supabase
      .from("match_fixture_age_groups").select("age_group_id").eq("fixture_id", fixtureId);
    if (groupReadError) throw new Error("Unable to read event age groups: " + groupReadError.message);
    const currentGroupIds = (currentGroups ?? []).map((x: any) => Number(x.age_group_id)).sort((a: number,b: number)=>a-b);
    const targetGroupIds = groupIds.map(Number).sort((a: number,b: number)=>a-b);
    const { count: responseCount, error: countError } = await supabase
      .from("match_submissions").select("id", { count: "exact", head: true }).eq("fixture_id", fixtureId);
    if (countError) throw new Error("Unable to check existing responses: " + countError.message);
    if (Number(responseCount ?? 0) === 0 &&
      (currentGroupIds.length !== targetGroupIds.length || currentGroupIds.some((id: number,i: number)=>id!==targetGroupIds[i]))) {
      const { error: deleteGroupsError } = await supabase.from("match_fixture_age_groups").delete().eq("fixture_id", fixtureId);
      if (deleteGroupsError) throw new Error("Unable to update event age groups");
      const { error: insertGroupsError } = await supabase.from("match_fixture_age_groups")
        .insert(targetGroupIds.map((age_group_id: number)=>({fixture_id:fixtureId,age_group_id})));
      if (insertGroupsError) throw new Error("Unable to assign event age groups");
    }

    const missingLinks = eventIds.filter((id: number)=>!(links ?? []).some((x: any)=>Number(x.event_id)===Number(id)));
    if (missingLinks.length) {
      const { error: mapError } = await supabase.from("season_event_fixture_links")
        .upsert(missingLinks.map((event_id: number)=>({event_id,fixture_id: fixtureId})), { onConflict: "event_id" });
      if (mapError) throw new Error("Unable to link calendar event: " + mapError.message);
    }
    syncedFixtureLinks.push({ fixture_id: Number(fixtureId), event_ids: eventIds.map(Number) });
  }
  return syncedFixtureLinks;
}

export function createParentHomeHandler(createClientFactory: typeof createClient = createClient, getEnv: (name: string) => string | undefined = (name) => Deno.env.get(name)) {
 return async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return response({ error: "Method not allowed" }, 405);

  try {
    const body = await req.json();

    if (body?.action === "sync_calendar") {
      const installationId = typeof body.installation_id === "string" ? body.installation_id.trim() : "";
      const seniorCode = typeof body.senior_code === "string" ? body.senior_code : "";
      const coachCode = typeof body.coach_code === "string" ? body.coach_code : "";
      const selectedAgeGroups = Array.isArray(body.selected_age_groups) ? body.selected_age_groups : [];
      if (!installationId || (!seniorCode && !coachCode)) return response({ error: "Access is required" }, 401);
      const url = getEnv("SUPABASE_URL");
      const key = getEnv("SUPABASE_SERVICE_ROLE_KEY");
      if (!url || !key) return response({ error: "Service unavailable" }, 500);
      const adminClient = createClientFactory(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
      const { data: personId, error: installationError } = await adminClient.rpc("verify_installation_access", {
        requested_installation_id: installationId
      });
      if (installationError || !personId) return response({ error: "Access denied" }, 401);

      let selectedAgeGroupIds: number[] | null = null;
      if (seniorCode) {
        const { data: seniorVerified, error: seniorError } = await adminClient.rpc("verify_access_code_for_installation", {
          supplied_code: seniorCode,
          code_type: "senior",
          supplied_installation_id: installationId
        });
        if (seniorError || seniorVerified !== true) return response({ error: "Invalid Senior access code" }, 401);
      } else {
        if (selectedAgeGroups.length === 0 || selectedAgeGroups.some((name: any) => typeof name !== "string")) {
          return response({ error: "Select your age groups before synchronising availability" }, 403);
        }
        const { data: coachVerified, error: coachError } = await adminClient.rpc("verify_access_code_for_installation", {
          supplied_code: coachCode,
          code_type: "coach",
          supplied_installation_id: installationId
        });
        if (coachError || coachVerified !== true) return response({ error: "Invalid Coach access code" }, 401);
        const { data: activeGroups, error: groupsError } = await adminClient
          .from("age_groups").select("id,age_group,display_name").eq("active", true);
        if (groupsError) return response({ error: "Unable to verify selected age groups" }, 500);
        selectedAgeGroupIds = (activeGroups ?? [])
          .filter((group: any) => selectedAgeGroups.includes(group.age_group) || selectedAgeGroups.includes(group.display_name))
          .map((group: any) => Number(group.id));
        if (selectedAgeGroupIds.length !== new Set(selectedAgeGroups).size) {
          return response({ error: "One or more selected age groups are no longer active" }, 403);
        }

        // Do not trust the age-group names supplied by the browser. Resolve the
        // individual Coach session and confirm every selected group is assigned.
        const { data: coachPersonId, error: coachPersonError } = await adminClient.rpc("get_authenticated_person_id", {
          supplied_credential: coachCode,
          required_access_role: "coach",
          supplied_installation_id: installationId
        });
        if (coachPersonError || !coachPersonId) {
          return response({ error: "Your Coach session is invalid" }, 401);
        }
        const { data: coachAssignments, error: coachAssignmentsError } = await adminClient
          .from("user_age_group_assignments")
          .select("age_group_id")
          .eq("person_id", coachPersonId);
        if (coachAssignmentsError) {
          return response({ error: "Unable to verify Coach age-group assignments" }, 500);
        }
        const assignedIds = new Set((coachAssignments ?? []).map((row: any) => Number(row.age_group_id)));
        if (selectedAgeGroupIds.some((id: number) => !assignedIds.has(id))) {
          return response({ error: "You can only synchronise availability for your assigned age groups" }, 403);
        }
      }

      const synced = await syncCurrentSeasonEvents(adminClient, new Intl.DateTimeFormat("en-CA", {
        timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit",
      }).format(new Date()), selectedAgeGroupIds);
      return response({ success: true, synced_fixture_count: synced.length, calendar_links: synced });
    }

    if (body?.action === "send_announcement_update" || body?.action === "send_fixture_notification") {
      const installationId = typeof body.installation_id === "string" ? body.installation_id.trim() : "";
      const seniorCode = typeof body.senior_code === "string" ? body.senior_code : "";
      const coachCode = typeof body.coach_code === "string" ? body.coach_code : "";
      if (!installationId || (!seniorCode && !coachCode)) return response({ error: "Access is required" }, 401);
      if (body.action === "send_announcement_update" && !seniorCode) return response({ error: "Only a Senior administrator can send club communication updates" }, 403);

      const url = getEnv("SUPABASE_URL");
      const key = getEnv("SUPABASE_SERVICE_ROLE_KEY");
      if (!url || !key) return response({ error: "Service unavailable" }, 500);
      const adminClient = createClientFactory(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
      const { data: personId, error: installationError } = await adminClient.rpc("verify_installation_access", {
        requested_installation_id: installationId
      });
      if (installationError || !personId) return response({ error: "Access denied" }, 401);

      let assignedAgeGroupIds: Set<number> | null = null;
      if (seniorCode) {
        const { data: seniorVerified, error: seniorError } = await adminClient.rpc("verify_access_code_for_installation", {
          supplied_code: seniorCode, code_type: "senior", supplied_installation_id: installationId
        });
        if (seniorError || seniorVerified !== true) return response({ error: "Invalid Senior access code" }, 401);
      } else {
        const { data: coachVerified, error: coachError } = await adminClient.rpc("verify_access_code_for_installation", {
          supplied_code: coachCode, code_type: "coach", supplied_installation_id: installationId
        });
        if (coachError || coachVerified !== true) return response({ error: "Invalid Coach access code" }, 401);
        const { data: coachPersonId, error: coachPersonError } = await adminClient.rpc("get_authenticated_person_id", {
          supplied_credential: coachCode, required_access_role: "coach", supplied_installation_id: installationId
        });
        if (coachPersonError || !coachPersonId) return response({ error: "Your Coach session is invalid" }, 401);
        const { data: assignments, error: assignmentsError } = await adminClient
          .from("user_age_group_assignments").select("age_group_id").eq("person_id", coachPersonId);
        if (assignmentsError) return response({ error: "Unable to verify Coach age-group assignments" }, 500);
        assignedAgeGroupIds = new Set((assignments ?? []).map((row: any) => Number(row.age_group_id)));
      }

      if (body.action === "send_announcement_update") {
        const announcementId = typeof body.announcement_id === "string" ? body.announcement_id.trim() : "";
        if (!/^[0-9a-f-]{36}$/i.test(announcementId)) return response({ error: "Invalid announcement" }, 400);
        const { data: announcement, error: announcementError } = await adminClient
          .from("club_announcements").select("id,status,published_at,expires_at")
          .eq("id", announcementId).maybeSingle();
        if (announcementError || !announcement || announcement.status !== "published" ||
            !announcement.published_at || new Date(announcement.published_at).getTime() > Date.now() ||
            (announcement.expires_at && new Date(announcement.expires_at).getTime() <= Date.now())) {
          return response({ error: "Only a currently published announcement can send an update" }, 409);
        }
        const { data: preferences, error: preferenceError } = await adminClient
          .from("parent_push_preferences").select("parent_access_id").eq("enabled", true);
        if (preferenceError) return response({ error: "Unable to load parent notification preferences" }, 500);
        const parentIds = [...new Set((preferences ?? []).map((row: any) => Number(row.parent_access_id)).filter(Boolean))];
        if (!parentIds.length) return response({ success: true, queued_count: 0 });
        const { data: subscriptions, error: subscriptionError } = await adminClient
          .from("parent_push_subscriptions").select("parent_access_id").in("parent_access_id", parentIds).is("revoked_at", null);
        if (subscriptionError) return response({ error: "Unable to load parent notification devices" }, 500);
        const subscribedIds = new Set((subscriptions ?? []).map((row: any) => Number(row.parent_access_id)));
        const deliveries = parentIds.filter(id => subscribedIds.has(id)).map(id => ({
          event_key: "announcement-update:" + announcementId + ":" + crypto.randomUUID(),
          source_type: "announcement", source_id: announcementId,
          recipient_parent_id: id, available_at: new Date().toISOString()
        }));
        if (!deliveries.length) return response({ success: true, queued_count: 0 });
        const { error: insertError } = await adminClient.from("parent_push_deliveries").insert(deliveries);
        if (insertError) return response({ error: "Unable to queue the announcement notification update" }, 500);
        return response({ success: true, queued_count: deliveries.length });
      }

      const fixtureId = Number(body.fixture_id);
      const ageGroupIds: number[] = Array.isArray(body.age_group_ids)
        ? [...new Set<number>(body.age_group_ids.map((value: unknown) => Number(value)).filter((id: number) => Number.isInteger(id) && id > 0))]
        : [];
      const notificationKind = body.notification_kind === "initial" ? "initial" : "update";
      if (!Number.isInteger(fixtureId) || fixtureId <= 0 || !ageGroupIds.length) {
        return response({ error: "A fixture and at least one affected age group are required" }, 400);
      }
      if (assignedAgeGroupIds && ageGroupIds.some(id => !assignedAgeGroupIds!.has(id))) {
        return response({ error: "You can only notify parents in your assigned age groups" }, 403);
      }
      const { data: fixture, error: fixtureError } = await adminClient
        .from("match_fixtures").select("id,status").eq("id", fixtureId).maybeSingle();
      if (fixtureError || !fixture || !["open", "cancelled", "closed"].includes(fixture.status)) {
        return response({ error: "The fixture is not available for a parent notification" }, 409);
      }
      const { data: links, error: linksError } = await adminClient
        .from("season_event_fixture_links").select("event_id").eq("fixture_id", fixtureId);
      if (linksError || !links?.length) return response({ error: "The fixture is not linked to a Season Planner event" }, 409);
      const eventIds = links.map((link: any) => Number(link.event_id));
      const { data: linkedEvents, error: linkedEventsError } = await adminClient
        .from("season_planner_events").select("id,age_group_id").in("id", eventIds);
      if (linkedEventsError || !(linkedEvents ?? []).some((event: any) => ageGroupIds.includes(Number(event.age_group_id)))) {
        return response({ error: "The fixture does not match the selected Season Planner age groups" }, 403);
      }
      const eventKey = "fixture-" + notificationKind + ":" + fixtureId + ":" + crypto.randomUUID();
      const { data: queuedCount, error: queueError } = await adminClient.rpc("enqueue_parent_fixture_push_update", {
        p_fixture_id: fixtureId, p_age_group_ids: ageGroupIds, p_event_key: eventKey
      });
      if (queueError) return response({ error: "Unable to queue the fixture notification" }, 500);
      return response({ success: true, queued_count: Number(queuedCount || 0) });
    }

    const parentName = typeof body?.parent_name === "string" ? body.parent_name.trim() : "";
    const parentPin = typeof body?.parent_pin === "string" ? body.parent_pin.trim() : "";
    if (!parentName || parentName.length > 100) return response({ error: "Please enter your name" }, 400);
    if (!/^\d{6}$/.test(parentPin)) return response({ error: "Please enter your 6-digit PIN" }, 400);

    const url = getEnv("SUPABASE_URL");
    const key = getEnv("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !key) return response({ error: "Service unavailable" }, 500);
    const supabase = createClientFactory(url, key, { auth: { autoRefreshToken: false, persistSession: false } });

    // Explicitly allow read-only callers (including live isolation tests) to refuse account creation.
    const allowCreate = body?.allow_create !== false;
    const parentAccess = await authenticateParent(supabase, parentName, parentPin, allowCreate);
    if (!parentAccess.ok) return response({ error: parentAccess.error }, parentAccess.status);
    if (!("account" in parentAccess)) return response({ error: "Unable to verify account access" }, 401);
    const parentAccountId = Number(parentAccess.account.id);

    if (body?.action === "parent_push_status") {
      const endpoint = typeof body.subscription_endpoint === "string" ? body.subscription_endpoint.trim() : "";
      let deviceStatus: "unknown" | "not_registered" | "active" | "revoked" = endpoint ? "not_registered" : "unknown";
      if (endpoint) {
        let parsedEndpoint: URL;
        try { parsedEndpoint = new URL(endpoint); } catch { return response({ error: "Invalid device subscription" }, 400); }
        if (!isAllowedParentPushEndpoint(parsedEndpoint) || endpoint.length > 2048) {
          return response({ error: "Invalid device subscription" }, 400);
        }
        const { data: device, error: deviceError } = await supabase.from("parent_push_subscriptions")
          .select("id,revoked_at").eq("parent_access_id", parentAccountId).eq("endpoint", endpoint).maybeSingle();
        if (deviceError) return response({ error: "Unable to verify this device subscription" }, 500);
        if (device) deviceStatus = device.revoked_at ? "revoked" : "active";
      }
      const [{ data: preference, error: preferenceError }, { data: subscriptions, error: subscriptionsError }] = await Promise.all([
        supabase.from("parent_push_preferences").select("enabled").eq("parent_access_id", parentAccountId).maybeSingle(),
        supabase.from("parent_push_subscriptions").select("id").eq("parent_access_id", parentAccountId).is("revoked_at", null),
      ]);
      if (preferenceError || subscriptionsError) return response({ error: "Unable to load notification settings" }, 500);
      return response({
        success: true,
        enabled: preference?.enabled === true,
        device_count: subscriptions?.length ?? 0,
        device_status: deviceStatus,
        vapid_public_key: getEnv("PARENT_PUSH_VAPID_PUBLIC_KEY") ?? null,
      });
    }

    if (body?.action === "set_parent_push_enabled") {
      if (body.enabled !== false) return response({ error: "Enable notifications by registering this device first" }, 400);
      const { error: preferenceError } = await supabase.from("parent_push_preferences").upsert({
        parent_access_id: parentAccountId, enabled: false, updated_at: new Date().toISOString(),
      }, { onConflict: "parent_access_id" });
      if (preferenceError) return response({ error: "Unable to update notification settings" }, 500);
      return response({ success: true, enabled: false });
    }

    if (body?.action === "save_parent_push_subscription") {
      const subscription = body.subscription;
      const endpoint = typeof subscription?.endpoint === "string" ? subscription.endpoint.trim() : "";
      const p256dh = typeof subscription?.keys?.p256dh === "string" ? subscription.keys.p256dh : "";
      const auth = typeof subscription?.keys?.auth === "string" ? subscription.keys.auth : "";
      let parsedEndpoint: URL;
      try { parsedEndpoint = new URL(endpoint); } catch { return response({ error: "Invalid device subscription" }, 400); }
      if (!isAllowedParentPushEndpoint(parsedEndpoint) || endpoint.length > 2048 ||
          !/^[A-Za-z0-9_-]{40,200}$/.test(p256dh) || !/^[A-Za-z0-9_-]{12,100}$/.test(auth)) {
        return response({ error: "Invalid device subscription" }, 400);
      }

      const { data: existing, error: existingError } = await supabase.from("parent_push_subscriptions")
        .select("id,parent_access_id").eq("endpoint", endpoint).maybeSingle();
      if (existingError) return response({ error: "Unable to save this device" }, 500);
      if (existing && Number(existing.parent_access_id) !== parentAccountId) {
        return response({ error: "This device subscription is already linked to another account" }, 409);
      }
      const now = new Date().toISOString();
      if (existing) {
        const { error: updateError } = await supabase.from("parent_push_subscriptions").update({
          p256dh, auth, last_seen_at: now, revoked_at: null,
        }).eq("id", existing.id).eq("parent_access_id", parentAccountId);
        if (updateError) return response({ error: "Unable to update this device" }, 500);
      } else {
        const { error: insertError } = await supabase.from("parent_push_subscriptions").insert({
          parent_access_id: parentAccountId, endpoint, p256dh, auth, last_seen_at: now,
        });
        if (insertError) return response({ error: "Unable to register this device" }, 500);
      }
      const { error: preferenceError } = await supabase.from("parent_push_preferences").upsert({
        parent_access_id: parentAccountId, enabled: true, updated_at: now,
      }, { onConflict: "parent_access_id" });
      if (preferenceError) return response({ error: "Device saved but notification preference could not be enabled" }, 500);
      return response({ success: true, enabled: true });
    }

    if (body?.action === "remove_parent_push_subscription") {
      const endpoint = typeof body.endpoint === "string" ? body.endpoint.trim() : "";
      if (!endpoint || endpoint.length > 2048) return response({ error: "Invalid device subscription" }, 400);
      const { error: revokeError } = await supabase.from("parent_push_subscriptions").update({
        revoked_at: new Date().toISOString(),
      }).eq("parent_access_id", parentAccountId).eq("endpoint", endpoint).is("revoked_at", null);
      if (revokeError) return response({ error: "Unable to remove this device" }, 500);
      return response({ success: true });
    }

    if (body?.action === "mark_announcement_read") {
      const announcementId = typeof body?.announcement_id === "string" ? body.announcement_id.trim() : "";
      if (!/^[0-9a-f-]{36}$/i.test(announcementId)) return response({ error: "Invalid announcement" }, 400);
      const { data: announcement, error: announcementError } = await supabase
        .from("club_announcements").select("id,status,published_at")
        .eq("id", announcementId).maybeSingle();
      if (announcementError || !announcement ||
          !["published", "archived"].includes(announcement.status) ||
          !announcement.published_at || new Date(announcement.published_at).getTime() > Date.now()) {
        return response({ error: "Announcement not found" }, 404);
      }
      const { error: readError } = await supabase.from("club_announcement_reads").upsert({
        announcement_id: announcementId,
        parent_access_id: parentAccountId,
        read_at: new Date().toISOString(),
      }, { onConflict: "announcement_id,parent_access_id", ignoreDuplicates: true });
      if (readError) return response({ error: "Unable to save announcement read status" }, 500);
      return response({ success: true });
    }
    const { data: familyMembership, error: familyMembershipError } = await supabase
      .from("match_parent_family_members").select("family_id").eq("parent_access_id", parentAccountId).maybeSingle();
    if (familyMembershipError) return response({ error: "Unable to load family access" }, 500);
    const familyId = familyMembership?.family_id ?? null;

    const savedChildrenResult = await loadParentSavedChildren(supabase, parentAccountId, familyId);
    if (savedChildrenResult.error) {
      return response({
        error: savedChildrenResult.scope === "family"
          ? "Unable to load shared children"
          : "Unable to load saved children",
      }, 500);
    }
    const savedChildren = savedChildrenResult.data;

    // Always use the currently active club age groups for Parent Home display.
    // This keeps age-group lists and "all age groups" detection in step with Senior settings.
    const { data: activeAgeGroups, error: ageGroupError } = await supabase
      .from("age_groups")
      .select("id,age_group,display_name,sort_order")
      .eq("active", true)
      .order("sort_order", { ascending: true });
    if (ageGroupError) {
      console.error("Age group lookup failed:", ageGroupError.message);
      return response({ error: "Unable to load club age groups" }, 500);
    }
    const activeAgeGroupIds = new Set((activeAgeGroups ?? []).map((x: any) => Number(x.id)));

    // Parent Home reads already-synchronised fixtures only.
    // Fixture creation and synchronisation are handled by the authorised Senior calendar.
    
    const { data: fixtures, error: fixtureError } = await supabase
      .from("match_fixtures")
      .select(`
        id, opposition, fixture_date, fixture_type, kick_off_time, venue,
        venue_address, response_deadline, status, public_token_encrypted,
        match_fixture_age_groups (
          age_group_id,
          age_groups ( id, age_group, display_name, sort_order )
        )
      `)
      .eq("status", "open")
      .order("fixture_date", { ascending: true });

    if (fixtureError) {
      console.error("Fixture lookup failed:", fixtureError.message);
      return response({ error: "Unable to load upcoming events" }, 500);
    }

    const now = Date.now();
    const today = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit",
    }).format(new Date());

    const upcoming = (fixtures ?? []).filter((f: any) =>
      f.fixture_date >= today &&
      (!f.response_deadline || new Date(f.response_deadline).getTime() > now)
    );

    const ids = upcoming.map((f: any) => f.id);
    let submissions: any[] = [];
    if (ids.length) {
      const { data, error } = await supabase
        .from("match_submissions")
        .select(`
          id, fixture_id, parent_name, family_id, last_updated_by_parent_id, submitted_at, updated_at, edit_lock_expires_at,
          match_availability ( id, child_name, age_group_id, school_year, availability )
        `)
        .in("fixture_id", ids);

      if (error) {
        console.error("Parent response lookup failed:", error.message);
        return response({ error: "Unable to load your saved responses" }, 500);
      }
      // Anonymised availability is retained in the database, but is not an
      // active parent response. Hide it from Parent Home summaries and editing.
      submissions = (data ?? [])
        .map((submission: any) => ({
          ...submission,
          match_availability: (submission.match_availability ?? []).filter(
            (child: any) => String(child.child_name ?? "").trim().toLowerCase() !== "anonymised child",
          ),
        }))
        .filter((submission: any) => submission.match_availability.length > 0);
    }

    // Current submissions are attributed to the authenticated parent ID.
    // Legacy rows without an owner ID are deliberately not claimed by name alone.
    const ownSubmissions = submissions.filter((s: any) =>
      familyId
        ? Number(s.family_id) === Number(familyId)
        : Number(s.last_updated_by_parent_id) === parentAccountId
    );

    // Reissue a private edit token only for submissions owned by this authenticated parent/family.
    const ownWithTokens = [];
    const refreshOnly = body?.refresh === true;
    for (const submission of ownSubmissions) {
      const editLocked = Boolean(
        submission.edit_lock_expires_at &&
        new Date(submission.edit_lock_expires_at).getTime() > Date.now()
      );

      if (refreshOnly || editLocked) {
        // Background refreshes and active parent edits must never rotate a private edit link.
        ownWithTokens.push({ ...submission, edit_token: null, edit_locked: editLocked });
        continue;
      }

      const editToken = generateToken();
      const { error } = await supabase
        .from("match_submissions")
        .update({ edit_token_hash: await hashToken(editToken) })
        .eq("id", submission.id);
      if (error) {
        console.error("Edit access refresh failed:", error.message);
        return response({ error: "Unable to retrieve one of your saved responses" }, 500);
      }
      ownWithTokens.push({ ...submission, edit_token: editToken, edit_locked: false });
    }

    const { data: linkedFixtureRows, error: linkedFixtureError } = await supabase
      .from("season_event_fixture_links").select("fixture_id");
    if (linkedFixtureError) {
      console.error("Calendar fixture link lookup failed:", linkedFixtureError.message);
      return response({ error: "Unable to load calendar availability links" }, 500);
    }
    const calendarFixtureIds = new Set((linkedFixtureRows ?? []).map((x: any) => Number(x.fixture_id)));

    const resultFixtures: any[] = [];
    for (const fixture of upcoming) {
      let fixtureToken: string | null = null;
      try {
        if (fixture.public_token_encrypted) fixtureToken = await decryptToken(fixture.public_token_encrypted);
      } catch (error) {
        console.error("Fixture token decryption failed:", fixture.id, error);
      }

      // Calendar fixtures are newly generated by the planner. If an older encryption
      // key left one unreadable, issue a fresh token and persist its matching hash.
      if (!fixtureToken && calendarFixtureIds.has(Number(fixture.id))) {
        try {
          const replacementToken = generateToken();
          const replacementHash = await hashToken(replacementToken);
          const replacementEncrypted = await encryptToken(replacementToken);
          const { error: tokenRepairError } = await supabase.from("match_fixtures")
            .update({
              public_token_hash: replacementHash,
              public_token_encrypted: replacementEncrypted,
            })
            .eq("id", fixture.id);
          if (tokenRepairError) throw tokenRepairError;
          fixtureToken = replacementToken;
        } catch (repairError) {
          console.error("Calendar fixture token repair failed:", fixture.id, repairError);
        }
      }

      const groups = (fixture.match_fixture_age_groups ?? [])
        .map((x: any) => x.age_groups).filter((x: any) => x && activeAgeGroupIds.has(Number(x.id)))
        .sort((a: any, b: any) => Number(a.sort_order ?? 999) - Number(b.sort_order ?? 999));
      resultFixtures.push({
        id: fixture.id,
        opposition: fixture.opposition,
        fixture_date: fixture.fixture_date,
        fixture_type: fixture.fixture_type,
        kick_off_time: fixture.kick_off_time,
        venue: fixture.venue,
        venue_address: fixture.venue_address,
        response_deadline: fixture.response_deadline,
        fixture_token: fixtureToken,
        age_groups: groups,
        submission: ownWithTokens.find((s: any) => s.fixture_id === fixture.id) ?? null,
      });
    }


    const { data: calendarRows, error: calendarError } = await supabase
      .from("season_planner_events")
      .select("id,season_id,age_group_id,event_date,event_type,title,start_time,end_time,venue,match_location,opposition,notes,availability_enabled,seasons!inner(is_current),age_groups(id,age_group,display_name,sort_order),season_event_fixture_links(fixture_id)")
      .eq("seasons.is_current", true)
      .gte("event_date", today)
      .order("event_date", { ascending: true });
    if (calendarError) {
      console.error("Calendar lookup failed:", calendarError.message);
      return response({ error: "Unable to load the season calendar" }, 500);
    }

    const eventGroups = new Map<string, any[]>();
    // Ignore calendar rows for age groups that have since been deactivated.
    for (const event of calendarRows ?? []) {
      if (!activeAgeGroupIds.has(Number(event.age_group_id))) continue;
      const key = [
        event.event_date, event.title, event.event_type, event.event_type === "match" ? (event.match_location || "home") : (event.match_location ?? ""),
        String(event.start_time ?? "").slice(0, 5), String(event.end_time ?? "").slice(0, 5),
        event.venue ?? "", event.notes ?? "", event.availability_enabled === true ? "on" : "off",
      ].join("|");
      if (!eventGroups.has(key)) eventGroups.set(key, []);
      eventGroups.get(key)?.push(event);
    }
    const calendarEvents = [...eventGroups.values()].map((items: any[]) => {
      const first = items[0];
      // This relationship is one-to-one (event_id is the primary key),
      // so PostgREST may return an object rather than an array.
      const linkedId = items.map((x: any) => {
        const relation = x.season_event_fixture_links;
        if (Array.isArray(relation)) return relation.find((link: any) => link?.fixture_id)?.fixture_id;
        return relation?.fixture_id ?? null;
      }).find(Boolean);
      const fixture = linkedId ? resultFixtures.find((x: any) => Number(x.id) === Number(linkedId)) ?? null : null;
      const ageGroupIds = [...new Set(items.map((x: any) => Number(x.age_group_id)))];
      const activeIds = (activeAgeGroups ?? []).map((x: any) => Number(x.id));
      const includesAllAgeGroups = activeIds.length > 0 &&
        activeIds.length === ageGroupIds.length &&
        activeIds.every((id: number) => ageGroupIds.includes(id));
      const orderedEventAgeGroups = includesAllAgeGroups
        ? activeAgeGroups
        : ageGroupIds.map((id: number) => items.find((x: any) => Number(x.age_group_id) === id)?.age_groups)
          .filter(Boolean)
          .sort((a: any, b: any) => Number(a.sort_order ?? 999) - Number(b.sort_order ?? 999));
      return {
        event_id: first.id,
        fixture_id: linkedId ? Number(linkedId) : null,
        event_date: first.event_date,
        event_type: first.event_type,
        title: first.title,
        opposition: first.opposition,
        match_location: first.match_location,
        start_time: first.start_time,
        end_time: first.end_time,
        venue: first.venue,
        notes: first.notes,
        availability_enabled: first.availability_enabled === true && !["holiday", "cancelled"].includes(first.event_type),
        age_group_ids: includesAllAgeGroups ? activeIds : ageGroupIds,
        age_groups: orderedEventAgeGroups,
        fixture,
        fixture_token: fixture?.fixture_token ?? null,
      };
    });


    // Whole-club communications are available to every authenticated Parent Portal account.
    // Drafts and future-scheduled announcements are never returned to parents.
    const { data: announcementRows, error: announcementsError } = await supabase
      .from("club_announcements")
      .select("id,title,body,status,priority,pinned,published_at,expires_at,archived_at")
      .in("status", ["published", "archived"])
      .lte("published_at", new Date().toISOString())
      .order("pinned", { ascending: false })
      .order("published_at", { ascending: false })
      .limit(200);
    if (announcementsError) {
      console.error("Club announcement lookup failed:", announcementsError.message);
      return response({ error: "Unable to load club communications" }, 500);
    }

    const announcementIds = (announcementRows ?? []).map((item: any) => item.id);
    let announcementReads: any[] = [];
    let announcementAttachments: any[] = [];
    if (announcementIds.length) {
      const [readsResult, attachmentsResult] = await Promise.all([
        supabase.from("club_announcement_reads")
          .select("announcement_id,read_at")
          .eq("parent_access_id", parentAccountId)
          .in("announcement_id", announcementIds),
        supabase.from("club_announcement_attachments")
          .select("id,announcement_id,file_name,content_type,file_size,storage_path")
          .in("announcement_id", announcementIds)
          .order("created_at", { ascending: true }),
      ]);
      if (readsResult.error || attachmentsResult.error) {
        return response({ error: "Unable to load club communication details" }, 500);
      }
      announcementReads = readsResult.data ?? [];
      announcementAttachments = attachmentsResult.data ?? [];
    }
    const readAtById = new Map(announcementReads.map((item: any) => [String(item.announcement_id), item.read_at]));
    const attachmentsByAnnouncement = new Map<string, any[]>();
    for (const attachment of announcementAttachments) {
      const { data: signed, error: signedError } = await supabase.storage
        .from("club-announcements").createSignedUrl(attachment.storage_path, 60 * 60);
      if (signedError || !signed?.signedUrl) continue;
      const key = String(attachment.announcement_id);
      if (!attachmentsByAnnouncement.has(key)) attachmentsByAnnouncement.set(key, []);
      attachmentsByAnnouncement.get(key)?.push({
        id: attachment.id,
        file_name: attachment.file_name,
        content_type: attachment.content_type,
        file_size: attachment.file_size,
        url: signed.signedUrl,
      });
    }
    const announcements = (announcementRows ?? []).map((item: any) => ({
      ...item,
      read_at: readAtById.get(String(item.id)) ?? null,
      attachments: attachmentsByAnnouncement.get(String(item.id)) ?? [],
    }));

    return response({
      success: true,
      parent_name: parentName,
      parent_access_id: parentAccountId,
      parent_verification_status: parentAccess.account.verification_status ?? "pending",
      fixtures: resultFixtures,
      calendar_events: calendarEvents,
      saved_children: savedChildren,
      age_groups: activeAgeGroups ?? [],
      announcements,
    });
  } catch (error) {
    console.error("Unexpected parent_home error:", error);
    return response({ error: "Unable to load the Club Portal" }, 500);
  }
};
}

if (import.meta.main) Deno.serve(createParentHomeHandler());
