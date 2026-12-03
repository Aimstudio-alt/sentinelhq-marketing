// /trips/selkirk-2027/admin/ (rewritten here by vercel.json): the organiser's list of replies for
// The Borders Cup 2027, in reply order, with the running count, the reserve list and deposit status
// from Stripe. ?csv=1 downloads the same as a spreadsheet. Read only: nothing is changed from here.
// Login: the browser's password box (any username, password TRIP_ADMIN_PASSWORD).

import { TRIP, esc, same, loadReplies, loadDeposits, merge, isGoing } from "./_lib/trip.js";

const day = (iso) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" }) : "");
const stamp = (iso) => (iso ? new Date(iso).toISOString().replace("T", " ").slice(0, 16) + " UTC" : "");

function authorised(req) {
  const m = /^Basic\s+(.+)$/i.exec(req.headers.authorization || "");
  if (!m || !process.env.TRIP_ADMIN_PASSWORD) return false;
  const pass = Buffer.from(m[1], "base64").toString("utf8").split(":").slice(1).join(":");
  return same(pass, process.env.TRIP_ADMIN_PASSWORD);
}

const csvCell = (v) => (/[",\r\n]/.test(String(v ?? "")) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? ""));

export default async function handler(req, res) {
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.setHeader("Cache-Control", "no-store");
  if (!authorised(req)) {
    res.setHeader("WWW-Authenticate", 'Basic realm="Borders Cup admin", charset="UTF-8"');
    return res.status(401).send("Please log in.");
  }

  let all, deposits = null, stripeError = "";
  try { ({ all } = await loadReplies()); }
  catch (e) { console.error("trip admin load:", e); return res.status(500).send("Couldn't read the replies. Check the Blob store."); }
  try { deposits = await loadDeposits({ fresh: true }); }
  catch (e) { console.error("trip admin stripe:", e); stripeError = String(e.message || e); }

  const { rows, unmatched } = merge(all, deposits || []);
  const yes = rows.filter(isGoing);
  const no = rows.filter((r) => !isGoing(r));
  const paid = (r) => (r.deposit?.manual ? "Yes (marked by hand)" : deposits ? (r.deposit ? "Yes" : "No") : "Unknown");

  if (req.query.csv) {
    const head = ["No.", "Name", "Email", "Phone", "Room-sharing request", "Notes", "Going / can't go", "Reserve", "Replied", "Deposit paid", "Amount (GBP)", "Paid at", "Name at Stripe", "Phone at Stripe", "Checkout session", "Payment intent"];
    const lines = [...yes, ...no].map((r, i) => {
      const g = isGoing(r), d = r.deposit;
      return [g ? i + 1 : "", r.name, r.email, r.phone, r.share_with, r.notes, g ? "Going" : "Can't go", g && i >= TRIP.groupMax ? "Yes" : "",
        day(r.date), paid(r), d ? d.amount.toFixed(2) : "", d ? stamp(d.paidAt) : "", d?.name, d?.phone, d?.session, d?.paymentIntent];
    });
    for (const d of unmatched) lines.push(["", "", d.email, "", "", "Payment with no matching reply", "", "", "", "Yes", d.amount.toFixed(2), stamp(d.paidAt), d.name, d.phone, d.session, d.paymentIntent]);
    res.setHeader("Content-Type", "text/csv; charset=UTF-8");
    res.setHeader("Content-Disposition", `attachment; filename="borders-cup-2027-${new Date().toISOString().slice(0, 10)}.csv"`);
    return res.status(200).send("﻿" + [head, ...lines].map((l) => l.map(csvCell).join(",")).join("\r\n") + "\r\n");
  }

  const paidCount = yes.filter((r) => r.deposit).length;
  const byHand = yes.filter((r) => r.deposit?.manual).length;
  const paidTotal = yes.reduce((t, r) => t + (r.deposit?.amount || 0), 0);
  const tr = (r, i) => `<tr${i >= TRIP.groupMax ? ' class="reserve"' : ""}>
    <td>${i + 1}${i >= TRIP.groupMax ? " <small>reserve</small>" : ""}</td><td><b>${esc(r.name)}</b>${r.show_name === false ? " <small>(name hidden on page)</small>" : ""}</td>
    <td><a href="mailto:${esc(r.email)}">${esc(r.email)}</a>${r.phone ? `<br>${esc(r.phone)}` : ""}</td><td>${esc(r.share_with)}</td><td>${esc(r.notes)}</td><td>${esc(day(r.date))}</td>
    <td>${r.deposit ? `<span class="paid">Paid £${r.deposit.amount.toFixed(2)}</span><br><small>${r.deposit.manual ? "marked by hand, not via Stripe<br>" : ""}${esc(stamp(r.deposit.paidAt))}${r.deposit.name && r.deposit.name !== r.name ? `<br>as “${esc(r.deposit.name)}”` : ""}</small>` : deposits ? '<span class="unpaid">Not paid</span>' : "?"}</td></tr>`;

  res.setHeader("Content-Type", "text/html; charset=UTF-8");
  return res.status(200).send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>Admin: ${esc(TRIP.title)}</title>
<style>
  :root{--ink:#1F252C;--muted:#56616D;--line:#DDE3E9;--soft:#F3F5F7;--ok:#166534;--no:#9a3412}
  body{margin:0;font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--ink);background:#fff}
  main{max-width:1200px;margin:0 auto;padding:24px 16px 48px}
  h1{font-size:24px;margin:0 0 4px} h2{font-size:18px;margin:32px 0 8px} p{margin:0 0 8px;color:var(--muted)}
  .stats{display:flex;flex-wrap:wrap;gap:12px;margin:16px 0}
  .stats div{background:var(--soft);border-radius:10px;padding:10px 16px} .stats b{display:block;font-size:22px;color:var(--ink)}
  .table{overflow-x:auto} table{border-collapse:collapse;width:100%;min-width:760px}
  th,td{text-align:left;vertical-align:top;padding:8px 10px;border-bottom:1px solid var(--line)} th{font-size:13px;color:var(--muted);font-weight:600}
  tr.reserve td{background:#fffbeb} small{color:var(--muted)} .paid{color:var(--ok);font-weight:600} .unpaid{color:var(--no)}
  .btn{display:inline-block;background:var(--ink);color:#fff;text-decoration:none;padding:10px 18px;border-radius:999px}
  .warn{background:#fef2f2;border:1px solid #fca5a5;color:#991b1b;padding:10px 14px;border-radius:8px}
</style></head><body><main>
<h1>${esc(TRIP.title)}: replies</h1>
<p>In the order they replied. The first ${TRIP.groupMax} interested golfers have places; anyone after that is on the reserve list. Deposits are read live from Stripe and matched by email address.</p>
${stripeError ? `<p class="warn">Couldn't read deposits from Stripe: ${esc(stripeError)}</p>` : ""}
<div class="stats"><div><b>${yes.length} / ${TRIP.groupMax}</b>interested</div><div><b>${deposits ? paidCount : "?"}</b>deposits paid${deposits ? ` (£${paidTotal.toFixed(0)}${byHand ? `, ${byHand} marked by hand` : ""})` : ""}</div><div><b>${no.length}</b>can't go</div><div><b>${TRIP.open ? "Open" : "Closed"}</b>the form</div></div>
<p><a class="btn" href="?csv=1">Download as a spreadsheet (CSV)</a> &nbsp; <a href="${esc(TRIP.path)}">View the trip page</a></p>
<h2>Interested (${yes.length})</h2>
${yes.length ? `<div class="table"><table><thead><tr><th>No.</th><th>Name</th><th>Contact</th><th>Sharing with</th><th>Notes</th><th>Replied</th><th>Deposit</th></tr></thead><tbody>${yes.map(tr).join("")}</tbody></table></div>` : "<p>No one yet.</p>"}
<h2>Can't go (${no.length})</h2>
${no.length ? `<div class="table"><table><thead><tr><th>Name</th><th>Email</th><th>Notes</th><th>Replied</th></tr></thead><tbody>${no.map((r) => `<tr><td>${esc(r.name)}</td><td>${esc(r.email)}</td><td>${esc(r.notes)}</td><td>${esc(day(r.date))}</td></tr>`).join("")}</tbody></table></div>` : "<p>No one.</p>"}
${unmatched.length ? `<h2>Payments with no matching reply (${unmatched.length})</h2><p>Paid with an email address that isn't on any reply.</p><div class="table"><table><thead><tr><th>Name at Stripe</th><th>Email</th><th>Amount</th><th>Paid at</th></tr></thead><tbody>${unmatched.map((d) => `<tr><td>${esc(d.name)}</td><td>${esc(d.email)}</td><td>£${d.amount.toFixed(2)}</td><td>${esc(stamp(d.paidAt))}</td></tr>`).join("")}</tbody></table></div>` : ""}
</main></body></html>`);
}
