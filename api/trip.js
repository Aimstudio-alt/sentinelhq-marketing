// /api/trip: the private trip page's data (/trips/selkirk-2027/).
//   GET: who's interested so far, in reply order, with deposit status.
//        Names only for golfers who agreed to show them; the rest are counted.
//   POST (JSON): the "I'm interested / can't go" form. One reply per email (a second replaces the
//        first), saved to Blob, then the organiser and the golfer are emailed.
//        With action "paid": the "I've paid my deposit" form. Notes the claim on the reply and emails
//        the organiser to check the bank (they confirm it from the admin page).
// See api/_lib/trip.js for storage, Stripe and env.

import { TRIP, loadReplies, saveReplies, ordered, isGoing, loadDeposits, merge, notify, updateReply, notifyPaidClaim } from "./_lib/trip.js";

// Someone else saved between our read and write (the Blob error's .name is plain "Error", so check the class).
const isConflict = async (e) => e instanceof (await import("@vercel/blob")).BlobPreconditionFailedError;

const EMAIL_RE = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[a-z]{2,}$/i;
const PHONE_RE = /^[0-9 +()\-]{7,20}$/;
const clean = (v, keepLines = false) =>
  typeof v === "string"
    ? v.replace(keepLines ? /[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f]/g : /[\u0000-\u001f\u007f]/g, " ").trim()
    : "";

export function validate(body) {
  const f = {
    reply: clean(body.reply),
    name: clean(body.name),
    email: clean(body.email).toLowerCase(),
    phone: clean(body.phone),
    share_with: clean(body.share_with),
    notes: clean(body.notes, true).replace(/\r\n?/g, "\n"),
    hide_name: body.hide_name === "yes" || body.hide_name === true,
  };
  const errors = {};
  if (!f.name || f.name.length > 100) errors.name = "Please enter your name.";
  if (!EMAIL_RE.test(f.email) || f.email.length > 150) errors.email = "Please enter a valid email address.";
  if (f.phone && !PHONE_RE.test(f.phone)) errors.phone = "Please enter a valid phone number, or leave it blank.";
  if (f.share_with.length > 200) errors.share_with = "Please keep this short.";
  if (f.notes.length > 2000) errors.notes = "Please keep your notes under 2,000 characters.";
  if (!["yes", "no"].includes(f.reply)) errors.reply = "Please say whether you're interested or can't go.";
  return { fields: f, errors };
}

/* What the page shows: going golfers in reply order, names only if shown, with paid status. */
export function publicList(all, deposits) {
  const { rows } = merge(all, deposits || []);
  const going = rows.filter(isGoing);
  return {
    count: going.length,
    groupMax: TRIP.groupMax,
    paidCount: deposits ? going.filter((r) => r.deposit).length : null,
    names: going.filter((r) => r.show_name !== false).map((r) => ({ name: r.name, paid: deposits ? !!r.deposit : null })),
    hidden: going.filter((r) => r.show_name === false).length,
  };
}

/* "I've paid my deposit by bank transfer". Matched to a reply by email; the organiser is emailed at most once a day each. */
async function paidClaim(body, res) {
  const email = clean(body.email).toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 150) return res.status(422).json({ error: "Please enter the email address you replied with." });
  if (body.confirm !== "yes" && body.confirm !== true) return res.status(422).json({ error: "Please tick the box to confirm you've made the payment." });
  let r, already = false, recent = false;
  try {
    const { all } = await loadReplies();
    const found = all[email];
    if (!found || !isGoing(found)) return res.status(404).json({ error: `We can't find a reply from that email address. Please use the same email you replied with, or email ${TRIP.organiser}.` });
    let deposits = [];
    try { deposits = await loadDeposits(); } catch (e) { console.error("trip deposits:", e); }
    already = !!merge({ [email]: found }, deposits).rows[0].deposit;
    recent = Date.now() - Date.parse(found.paid_claimed?.at || 0) < 24 * 3600e3;
    r = already || recent ? found : await updateReply(email, (x) => { x.paid_claimed = { at: new Date().toISOString() }; });
  } catch (e) {
    console.error("trip paid claim:", e);
    return res.status(502).json({ error: `Sorry, something went wrong. Please try again, or email ${TRIP.organiser}.` });
  }
  if (!already && !recent) {
    try { await notifyPaidClaim(r); } catch (e) { console.error("trip paid claim email:", e); }
  }
  return res.status(200).json({ ok: true, already, firstName: r.name.split(" ")[0] });
}

export default async function handler(req, res) {
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "GET") {
    try {
      const { all } = await loadReplies();
      let deposits = null;
      try { deposits = await loadDeposits(); } catch (e) { console.error("trip deposits:", e); }
      return res.status(200).json({ ok: true, open: TRIP.open, ...publicList(all, deposits) });
    } catch (e) {
      console.error("trip list:", e);
      return res.status(500).json({ error: "We couldn't load the list just now. Please try again shortly." });
    }
  }

  if (req.method !== "POST") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).json({ error: "Method not allowed." });
  }
  if (!/^application\/json\b/i.test(req.headers["content-type"] || "")) return res.status(400).json({ error: "Please send JSON." });
  const body = typeof req.body === "object" && req.body ? req.body : {};
  if (body.action === "paid") return paidClaim(body, res);
  if (!TRIP.open) return res.status(403).json({ error: "We're not taking any more replies for this trip." });

  const { fields: f, errors } = validate(body);
  if (Object.keys(errors).length) return res.status(422).json({ error: "Please check the highlighted fields and try again.", errors });

  // Honeypot: bots fill the hidden field. Pretend success, store and send nothing.
  if (body.website != null && String(body.website).trim()) {
    return res.status(200).json({ ok: true, going: f.reply === "yes", updated: false, place: 0, reserve: false, email: f.email });
  }

  const going = f.reply === "yes";
  let saved, updated, place;
  try {
    for (let attempt = 0; ; attempt++) {
      const { all, etag } = await loadReplies();
      const before = all[f.email];
      updated = !!before;
      const now = new Date().toISOString();
      const seq = before?.seq ?? Math.max(0, ...Object.values(all).map((r) => r.seq || 0)) + 1;
      all[f.email] = {
        ...before,   // keeps fields this form doesn't set (e.g. imported, checked on the copied Birtley replies)
        name: f.name, email: f.email, phone: f.phone, share_with: going ? f.share_with : "", notes: f.notes,
        going, show_name: !f.hide_name, date: before ? before.date : now, updated: now, new: true, seq,
      };
      try { await saveReplies(all, etag); saved = all[f.email]; place = going ? ordered(all).filter(isGoing).findIndex((r) => r.email === f.email) + 1 : 0; break; }
      catch (e) { if (!(await isConflict(e)) || attempt >= 4) throw e; }
    }
  } catch (e) {
    console.error("trip save:", e);
    return res.status(502).json({ error: `Sorry, we couldn't save your reply. Please try again, or email ${TRIP.organiser}.` });
  }

  await notify(saved, place, updated);
  const reserve = going && place > TRIP.groupMax;
  return res.status(200).json({ ok: true, going, updated, place, reserve, email: f.email, firstName: f.name.split(" ")[0] });
}
