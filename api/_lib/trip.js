// Shared code for The Borders Cup 2027 (private trip page at /trips/selkirk-2027/).
// Used by api/trip.js (the page's list and reply form) and api/trip-admin.js (the admin list).
//
// Replies: one private JSON file in Vercel Blob (TRIP_BLOB_PATH), keyed by email address, with the
// same fields as the original trip-interest.json. A second reply from the same email replaces the
// first. Seeded once from the handover's trip-master.csv (scripts/trip-seed.mjs).
// Deposits: paid by bank transfer (details emailed only, from env, never on the page). Earlier deposits
// came through a Stripe Payment Link, so the paid list is still read from Stripe (read only), matched by
// email, plus any reply marked paid_manually for bank transfers.
//
// Env: BLOB_READ_WRITE_TOKEN (Blob store), STRIPE_TRIP_READ_KEY (restricted key: Checkout Sessions Read + PaymentIntents Read),
//      TRIP_ADMIN_PASSWORD, RESEND_API_KEY, TRIP_BANK_NAME, TRIP_BANK_SORT_CODE, TRIP_BANK_ACCOUNT.
//      TRIP_STORE_FILE (local testing only): use this JSON file instead of Blob.

import fs from "node:fs/promises";
import crypto from "node:crypto";

export const TRIP = {
  title: "The Borders Cup 2027",
  path: "/trips/selkirk-2027/",
  site: "https://sentinelhq.co.uk",
  venue: "Woll Golf Course, New Woll Estate",
  groupMax: 16,
  open: true,
  paymentLink: "plink_1UiBY4DAZVfNpWtoYt9r7ID0",
  organiser: "hello@sentinelhq.co.uk",
};
export const TRIP_BLOB_PATH = "trips/selkirk-2027/signups.json";

export const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

// Constant-time compare, so the admin password can't be guessed a character at a time.
export function same(a, b) {
  const x = crypto.createHash("sha256").update(String(a ?? "")).digest();
  const y = crypto.createHash("sha256").update(String(b ?? "")).digest();
  return crypto.timingSafeEqual(x, y) && String(a ?? "") !== "";
}

/* ── Admin login (trip admin and cup admin) ─────────── */

// The browser's password box: any username, password TRIP_ADMIN_PASSWORD.
export function authorised(req) {
  const m = /^Basic\s+(.+)$/i.exec(req.headers.authorization || "");
  if (!m || !process.env.TRIP_ADMIN_PASSWORD) return false;
  const pass = Buffer.from(m[1], "base64").toString("utf8").split(":").slice(1).join(":");
  return same(pass, process.env.TRIP_ADMIN_PASSWORD);
}

// A form posted from another site would carry the browser's saved login, so only accept our own.
export function fromOurSite(req, label) {
  const origin = req.headers.origin, hosts = [req.headers.host, req.headers["x-forwarded-host"]].filter(Boolean);
  let from = "";
  try { from = origin && origin !== "null" ? new URL(origin).host : ""; } catch { from = "?"; }
  if (from && !hosts.includes(from)) { console.error(`${label}: refused post from`, origin, "host", hosts.join(", ")); return false; }
  return true;
}

/* ── Replies ─────────────────────────────────────────── */

// Returns { all, etag }: all is { email: reply }, etag is null when the file doesn't exist yet.
export async function loadReplies() {
  if (process.env.TRIP_STORE_FILE) {
    try { return { all: JSON.parse(await fs.readFile(process.env.TRIP_STORE_FILE, "utf8")), etag: "local" }; }
    catch (e) { if (e.code === "ENOENT") return { all: {}, etag: null }; throw e; }
  }
  const { get } = await import("@vercel/blob");
  const r = await get(TRIP_BLOB_PATH, { access: "private", useCache: false });
  if (!r) return { all: {}, etag: null };
  // get() can return a weak ETag (W/"…", when the file is sent compressed); put()'s ifMatch only accepts the strong form.
  return { all: JSON.parse(await new Response(r.stream).text()), etag: r.blob.etag.replace(/^W\//, "") };
}

// Writes only if the file hasn't changed since it was read (etag), so two replies at once can't
// overwrite each other. Throws BlobPreconditionFailedError if it has; the caller retries.
export async function saveReplies(all, etag) {
  const body = JSON.stringify(all, null, 2);
  if (process.env.TRIP_STORE_FILE) return fs.writeFile(process.env.TRIP_STORE_FILE, body);
  const { put } = await import("@vercel/blob");
  await put(TRIP_BLOB_PATH, body, {
    access: "private", contentType: "application/json", addRandomSuffix: false, cacheControlMaxAge: 60,
    ...(etag ? { ifMatch: etag } : { allowOverwrite: false }),
  });
}

/* Change one reply (fn gets it and edits it in place), retrying if someone else saved in between.
   Returns the updated reply, or null if there's no reply for that email (nothing is saved). */
export async function updateReply(email, fn) {
  const { BlobPreconditionFailedError } = process.env.TRIP_STORE_FILE ? {} : await import("@vercel/blob");
  for (let attempt = 0; ; attempt++) {
    const { all, etag } = await loadReplies();
    const r = all[String(email).toLowerCase()];
    if (!r) return null;
    fn(r);
    try { await saveReplies(all, etag); return r; }
    catch (e) { if (!(BlobPreconditionFailedError && e instanceof BlobPreconditionFailedError) || attempt >= 4) throw e; }
  }
}

/* Add a golfer by hand from the admin page, without any emails (e.g. someone who has already paid).
   Without an email address the reply is keyed "noemail-<name>". Returns { r, existed }: existed is true
   (and nothing is saved) if that key is already on the list. */
export async function addReply({ name, email, phone, notes, paid }) {
  const { BlobPreconditionFailedError } = process.env.TRIP_STORE_FILE ? {} : await import("@vercel/blob");
  const key = email ? String(email).toLowerCase() : "noemail-" + String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  for (let attempt = 0; ; attempt++) {
    const { all, etag } = await loadReplies();
    if (all[key]) return { r: all[key], existed: true };
    const now = new Date().toISOString();
    const seq = Math.max(0, ...Object.values(all).map((x) => x.seq || 0)) + 1;
    all[key] = { name, email: key, phone: phone || "", share_with: "", notes: notes || "", going: true, show_name: true,
      date: now, updated: now, seq, added_by_admin: true,
      ...(paid ? { paid_manually: { at: now, amount: 50, by: "already paid (added by hand)" } } : {}) };
    try { await saveReplies(all, etag); return { r: all[key], existed: false }; }
    catch (e) { if (!(BlobPreconditionFailedError && e instanceof BlobPreconditionFailedError) || attempt >= 4) throw e; }
  }
}

/* Replies in the order they came in (seq, then date). */
export const ordered = (all) => Object.values(all).sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || String(a.date).localeCompare(String(b.date)));
export const isGoing = (r) => r.going ?? true;

/* ── Deposits (Stripe, read only) ────────────────────── */

let paidCache = { at: 0, data: null };

// Every completed, paid Checkout Session of the deposit Payment Link: [{ email, name, phone, amount, paidAt, session, paymentIntent }].
export async function loadDeposits({ fresh = false } = {}) {
  if (!fresh && paidCache.data && Date.now() - paidCache.at < 60_000) return paidCache.data;
  const key = process.env.STRIPE_TRIP_READ_KEY;
  if (!key) throw new Error("STRIPE_TRIP_READ_KEY is not set");
  const out = [];
  let after = "";
  for (let page = 0; page < 20; page++) {
    // payment_intent is expanded for the time the payment went through (the session's own time is when checkout opened)
    const q = new URLSearchParams({ payment_link: TRIP.paymentLink, status: "complete", limit: "100", "expand[]": "data.payment_intent" });
    if (after) q.set("starting_after", after);
    const res = await fetch(`https://api.stripe.com/v1/checkout/sessions?${q}`, { headers: { Authorization: `Bearer ${key}` } });
    if (!res.ok) throw new Error(`Stripe ${res.status}: ${await res.text()}`);
    const json = await res.json();
    for (const s of json.data) {
      if (s.payment_status !== "paid") continue;
      const d = s.customer_details || {};
      const pi = s.payment_intent && typeof s.payment_intent === "object" ? s.payment_intent : null;
      out.push({
        email: String(d.email || "").toLowerCase(), name: d.name || "", phone: d.phone || "",
        amount: (s.amount_total || 0) / 100, paidAt: new Date((pi?.created || s.created) * 1000).toISOString(),
        session: s.id, paymentIntent: pi?.id || s.payment_intent || "",
      });
    }
    if (!json.has_more || !json.data.length) break;
    after = json.data[json.data.length - 1].id;
  }
  out.sort((a, b) => a.paidAt.localeCompare(b.paidAt));
  paidCache = { at: Date.now(), data: out };
  return out;
}

/* Replies with their deposit attached (matched by email), plus any payments that match no reply. */
export function merge(all, deposits) {
  const byEmail = new Map();
  for (const d of deposits) if (!byEmail.has(d.email)) byEmail.set(d.email, d);
  // A reply marked paid by hand (paid_manually: { at, amount }, e.g. cash) counts as paid unless Stripe has a real payment.
  const manual = (r) => (r.paid_manually ? { manual: true, amount: Number(r.paid_manually.amount ?? 50), paidAt: r.paid_manually.at, name: "", phone: "", session: "", paymentIntent: "" } : null);
  const rows = ordered(all).map((r) => ({ ...r, deposit: byEmail.get(String(r.email).toLowerCase()) || manual(r) }));
  const known = new Set(rows.map((r) => String(r.email).toLowerCase()));
  return { rows, unmatched: deposits.filter((d) => !known.has(d.email)) };
}

// Bank transfer reference: "BC27 " + surname, letters only, within the 18 characters UK banks allow.
export const payRef = (name) => ("BC27 " + (String(name).trim().split(/\s+/).pop() || "").replace(/[^A-Za-z]/g, "").toUpperCase()).slice(0, 18).trim();

// How to pay, for the golfer's email. Falls back to "we'll send the details" if the env isn't set.
function howToPay(r) {
  const { TRIP_BANK_NAME: name, TRIP_BANK_SORT_CODE: sort, TRIP_BANK_ACCOUNT: acct } = process.env;
  if (!name || !sort || !acct) return "<p>To secure your place, please pay your £50 deposit by bank transfer. We'll email you the bank details shortly.</p>";
  return "<p>To secure your place, please pay your £50 deposit by bank transfer by <strong>17 December 2026</strong>:</p>"
    + table({ "Account name": name, "Sort code": sort, "Account number": acct, Amount: "£50", Reference: payRef(r.name) })
    + "<p>Please use the reference so we can match your payment to you. The balance of £238 is due by 15 March 2027, to the same account with the same reference.</p>";
}

/* ── Emails (Resend) ─────────────────────────────────── */

const FROM = "The Borders Cup 2027 <noreply@sentinelhq.co.uk>";
const wrap = (inner) => `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#24211e;max-width:560px;">${inner}</div>`;
const table = (rows) => `<table style="border-collapse:collapse;font-size:14px;width:100%">${Object.entries(rows)
  .map(([k, v]) => `<tr><td style="padding:6px 12px 6px 0;color:#56616D;width:140px;vertical-align:top">${esc(k)}</td><td style="padding:6px 0;white-space:pre-wrap">${esc(v || "Not given")}</td></tr>`)
  .join("")}</table>`;

async function send(payload) {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${await res.text()}`);
}

/* Email the organiser, and send the golfer a confirmation (replies go to the organiser). As trip_notify on the old site. */
export async function notify(r, place, updated) {
  const url = TRIP.site + TRIP.path;
  const going = isGoing(r);
  const reserve = going && place > TRIP.groupMax;
  let subject, intro, rows;
  if (going) {
    subject = (updated ? "Scotland trip: updated reply from " : "Scotland trip: ") + r.name + (updated ? "" : " is interested");
    intro = `${esc(r.name)}${updated ? " has updated their reply and is interested" : " has said they're interested"} in ${esc(TRIP.title)}. That makes <strong>${place}</strong> interested${reserve ? " (reserve list)" : ""}.`;
    rows = { Name: r.name, Email: r.email, Phone: r.phone, "Sharing with": r.share_with, Notes: r.notes };
  } else {
    subject = `Scotland trip: ${r.name} can't go`;
    intro = `${esc(r.name)} has said they can't go on ${esc(TRIP.title)}${updated ? " (this replaces their earlier reply)" : ""}.`;
    rows = { Name: r.name, Email: r.email, Notes: r.notes };
  }
  const toOrganiser = send({
    from: FROM, to: [TRIP.organiser], reply_to: r.email, subject,
    html: wrap(`<p>${intro}</p>${table(rows)}<p><a href="${esc(url)}admin/">See all the replies</a></p>`),
  });
  const body = going
    ? `<p>Thanks for letting us know you're interested in <strong>${esc(TRIP.title)}</strong> at ${esc(TRIP.venue)}.${reserve ? ` The group is already at ${TRIP.groupMax}, so you're on the reserve list for now.` : ""}</p>`
      + (!reserve
        ? howToPay(r)
        : "<p>This is only an expression of interest, not a booking. We'll be in touch with the remaining details and how to pay the deposit.</p>")
    : `<p>Thanks for letting us know you can't make <strong>${esc(TRIP.title)}</strong>. We're sorry you'll miss it.</p>`
      + "<p>If things change and you'd like to come after all, you can reply again on the trip page.</p>";
  const toGolfer = send({
    from: FROM, to: [r.email], reply_to: TRIP.organiser,
    subject: (going ? "Thanks for your interest: " : "Thanks for letting us know: ") + TRIP.title,
    html: wrap(`<p>Hi ${esc(String(r.name).split(" ")[0])},</p>${body}`
      + `<p>If anything changes, just reply to this email. You can see the trip details at <a href="${esc(url)}">${esc(url)}</a>.</p>`
      + `<p>${esc(TRIP.title)}</p>`),
  });
  const results = await Promise.allSettled([toOrganiser, toGolfer]);
  for (const x of results) if (x.status === "rejected") console.error("trip email failed:", x.reason);
}

/* A golfer has ticked "I've paid my deposit": email the organiser to check the bank, with a link to mark it paid. */
export async function notifyPaidClaim(r) {
  const admin = `${TRIP.site}${TRIP.path}admin/`;
  await send({
    from: FROM, to: [TRIP.organiser], reply_to: r.email,
    subject: `Scotland trip: ${r.name} says they've paid their deposit`,
    html: wrap(`<p>${esc(r.name)} says they've sent their £50 deposit by bank transfer. Please check your bank for a payment with this reference:</p>`
      + table({ Name: r.name, Email: r.email, Reference: payRef(r.name), Amount: "£50" })
      + `<p>Once it's arrived:</p><p><a href="${esc(admin)}?confirm=${encodeURIComponent(r.email)}" style="display:inline-block;background:#1F252C;color:#fff;text-decoration:none;padding:10px 18px;border-radius:999px">Mark as paid</a></p>`
      + `<p style="color:#56616D;font-size:13px">If it hasn't arrived after a few days, just reply to this email to ask them.</p>`),
  });
}
