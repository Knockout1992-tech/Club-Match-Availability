import { createClient } from "npm:@supabase/supabase-js@2";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...cors, "Content-Type": "application/json" } });
const db = () => {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("Service unavailable");
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
};
const normalise = (v: string) => v.trim().toLowerCase().replace(/\s+/g, " ");
async function hashToken(token: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, "0")).join("");
}
function token() { return Array.from(crypto.getRandomValues(new Uint8Array(32))).map(b => b.toString(16).padStart(2, "0")).join(""); }
async function pinHash(pin: string, salt64: string) {
  const salt = Uint8Array.from(atob(salt64), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: 210000, hash: "SHA-256" }, key, 256);
  return Array.from(new Uint8Array(bits)).map(b => b.toString(16).padStart(2, "0")).join("");
}
async function authenticate(client: any, name: string, pin: string) {
  const { data: account, error } = await client.from("match_parent_access")
    .select("id,pin_salt,locked_until,disabled_at,verification_status,review_blocked_at").eq("normalised_name", normalise(name)).maybeSingle();
  if (error) return { ok: false, status: 500, error: "Unable to verify parent access." };
  if (!account || account.disabled_at) return { ok: false, status: 401, error: "Parent account not found or disabled." };
  if (account.locked_until && new Date(account.locked_until).getTime() > Date.now())
    return { ok: false, status: 429, error: "Too many incorrect PIN attempts. Please try again later." };
  if (account.verification_status === "rejected")
    return { ok: false, status: 403, error: "This parent account has been declined by the club. Please contact the club administrator." };
  if (account.review_blocked_at)
    return { ok: false, status: 403, error: "Your registration is awaiting a club review. Please contact the club administrator." };
  const supplied = await pinHash(pin, account.pin_salt);
  const { data: result, error: verifyError } = await client.rpc("verify_parent_pin_attempt", {
    p_parent_access_id: Number(account.id), p_supplied_hash: supplied,
  });
  if (verifyError || !result || (typeof result.reason === "undefined" && result.ok !== true)) return { ok: false, status: 500, error: "Unable to verify parent access." };
  if (result.ok !== true) {
    if (result.reason === "parent_rejected") return { ok: false, status: 403, error: "This parent account has been declined by the club. Please contact the club administrator." };
    if (result.reason === "parent_review_required") return { ok: false, status: 403, error: "Your registration is awaiting a club review. Please contact the club administrator." };
    const locked = result.reason === "account_locked" || result.reason === "five_failed_attempts";
    return { ok: false, status: locked ? 429 : 401,
      error: locked ? "Too many incorrect PIN attempts. Please try again later." : "That PIN is incorrect." };
  }
  return { ok: true, account };
}
function icsEscape(value: unknown) {
  return String(value ?? "").replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
}
function foldLine(line: string) {
  const parts: string[] = [];
  let current = "";
  for (const char of line) {
    if (new TextEncoder().encode(current + char).length > 73) { parts.push(current); current = " " + char; }
    else current += char;
  }
  parts.push(current);
  return parts.join("\r\n");
}
function dateOnly(value: string) { return value.replace(/-/g, ""); }
function timeValue(value: string) { return String(value).slice(0, 8).replace(/:/g, ""); }
function addDays(value: string) {
  const d = new Date(value + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
async function makeFeed(client: any) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const { data, error } = await client.from("season_planner_events")
    .select("id,season_id,age_group_id,event_date,event_type,title,start_time,end_time,venue,match_location,opposition,availability_enabled,updated_at,seasons!inner(is_current),age_groups!inner(active)")
    .eq("seasons.is_current", true).eq("age_groups.active", true).gte("event_date", today).order("event_date", { ascending: true });
  if (error) throw new Error("Unable to load club calendar.");
  const groups = new Map<string, any[]>();
  for (const e of data ?? []) {
    const key = [e.event_date,e.title,e.event_type,e.event_type === "match" ? (e.match_location || "home") : (e.match_location ?? ""),String(e.start_time ?? "").slice(0,5),String(e.end_time ?? "").slice(0,5),e.venue ?? "",e.notes ?? "",e.availability_enabled === true ? "on" : "off"].join("|");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(e);
  }
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const lines = ["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//Rushden and Higham RUFC//Mini Section Calendar//EN","CALSCALE:GREGORIAN","METHOD:PUBLISH","X-WR-CALNAME:Rushden & Higham RUFC - Mini Section","X-WR-TIMEZONE:Europe/London",
    "BEGIN:VTIMEZONE","TZID:Europe/London","BEGIN:DAYLIGHT","TZOFFSETFROM:+0000","TZOFFSETTO:+0100","TZNAME:BST","DTSTART:19700329T010000","RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU","END:DAYLIGHT","BEGIN:STANDARD","TZOFFSETFROM:+0100","TZOFFSETTO:+0000","TZNAME:GMT","DTSTART:19701025T020000","RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU","END:STANDARD","END:VTIMEZONE"];
  for (const items of groups.values()) {
    const e = items[0];
    const id = Math.min(...items.map(x => Number(x.id)));
    const modifiedMs = Math.max(...items.map(x => new Date(x.updated_at || (x.event_date + "T00:00:00Z")).getTime()).filter(Number.isFinite));
    const modified = new Date(Number.isFinite(modifiedMs) ? modifiedMs : Date.now()).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
    const cancelled = String(e.event_type).toLowerCase() === "cancelled";
    const title = e.event_type === "match" ? (e.opposition || e.title) : e.title;
    lines.push("BEGIN:VEVENT", "UID:mini-event-" + id + "@rhrufc.org", "DTSTAMP:" + stamp, "LAST-MODIFIED:" + modified,
      "SUMMARY:" + icsEscape(title || "Mini Section event"));
    if (e.start_time) {
      lines.push("DTSTART;TZID=Europe/London:" + dateOnly(e.event_date) + "T" + timeValue(e.start_time));
      if (e.end_time) lines.push("DTEND;TZID=Europe/London:" + dateOnly(e.event_date) + "T" + timeValue(e.end_time));
    } else {
      lines.push("DTSTART;VALUE=DATE:" + dateOnly(e.event_date), "DTEND;VALUE=DATE:" + dateOnly(addDays(e.event_date)));
    }
    if (e.venue) lines.push("LOCATION:" + icsEscape(e.venue));
    const description = [e.event_type === "match" ? (e.match_location === "away" ? "Away fixture" : "Home fixture") : String(e.event_type || "Club event").replace(/_/g, " "), "Rushden & Higham RUFC Mini Section"].join(" - ");
    lines.push("DESCRIPTION:" + icsEscape(description));
    if (cancelled) lines.push("STATUS:CANCELLED");
    else lines.push("STATUS:CONFIRMED");
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}
Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const client = db();
    if (req.method === "GET") {
      const raw = new URL(req.url).searchParams.get("token") || "";
      if (!/^[a-f0-9]{64}$/.test(raw)) return new Response("Not found", { status: 404 });
      const { data: sub, error } = await client.from("parent_calendar_subscriptions")
        .select("id").eq("token_hash", await hashToken(raw)).is("revoked_at", null).maybeSingle();
      if (error || !sub) return new Response("Not found", { status: 404 });
      await client.from("parent_calendar_subscriptions").update({ last_accessed_at: new Date().toISOString() }).eq("id", sub.id);
      const calendar = await makeFeed(client);
      return new Response(calendar, { status: 200, headers: {
        "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": 'inline; filename="rhrufc-mini-section.ics"',
        "Cache-Control": "no-store, no-cache, must-revalidate", "X-Content-Type-Options": "nosniff",
      }});
    }
    if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
    const body = await req.json();
    const name = typeof body.parent_name === "string" ? body.parent_name.trim() : "";
    const pin = typeof body.parent_pin === "string" ? body.parent_pin.trim() : "";
    if (!name || name.length > 100 || !/^\d{6}$/.test(pin)) return json({ error: "Enter your parent name and 6-digit PIN." }, 400);
    const auth = await authenticate(client, name, pin);
    if (!auth.ok) return json({ error: auth.error }, auth.status);
    const parentId = Number(auth.account.id);
    const action = body.action;
    if (action === "status") {
      const { data, error } = await client.from("parent_calendar_subscriptions").select("id,created_at")
        .eq("parent_access_id", parentId).is("revoked_at", null).maybeSingle();
      if (error) throw error;
      return json({ success: true, active: !!data, created_at: data?.created_at ?? null });
    }
    if (action === "revoke") {
      const { error } = await client.from("parent_calendar_subscriptions").update({ revoked_at: new Date().toISOString() })
        .eq("parent_access_id", parentId).is("revoked_at", null);
      if (error) throw error;
      return json({ success: true, active: false });
    }
    if (action === "create") {
      await client.from("parent_calendar_subscriptions").update({ revoked_at: new Date().toISOString() })
        .eq("parent_access_id", parentId).is("revoked_at", null);
      const raw = token();
      const { error } = await client.from("parent_calendar_subscriptions").insert({ parent_access_id: parentId, token_hash: await hashToken(raw) });
      if (error) throw error;
      const feedUrl = Deno.env.get("SUPABASE_URL")!.replace(/\/$/, "") + "/functions/v1/parent_calendar?token=" + raw;
      return json({ success: true, active: true, feed_url: feedUrl });
    }
    return json({ error: "Unknown action." }, 400);
  } catch (error) {
    console.error("parent_calendar error:", error);
    return json({ error: "Unable to manage the club calendar subscription." }, 500);
  }
});
