// /trips/selkirk-2027/admin/ (rewritten here by vercel.json): the organiser's list of replies for
// The Borders Cup 2027, in reply order, with the running count, the reserve list and deposit status
// (card deposits read from Stripe, bank transfers marked by hand). ?csv=1 downloads the same as a spreadsheet.
// ?confirm=<email> (the link in the "says they've paid" email) asks to mark that golfer's deposit as paid.
// POST action=mark|unmark (email) sets or clears paid_manually. POST action=add adds a golfer by hand and
// sends NO emails (for people sorted out outside the form, e.g. already paid).
// Login: the browser's password box (any username, password TRIP_ADMIN_PASSWORD).

import { TRIP, esc, same, loadReplies, loadDeposits, merge, isGoing, updateReply, addReply, payRef } from "./_lib/trip.js";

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

  const back = (msg) => { res.setHeader("Location", `${TRIP.path}admin/?done=${encodeURIComponent(msg)}`); return res.status(303).send(""); };
  if (req.method === "POST") {
    // A form posted from another site would carry the browser's saved login, so only accept our own.
    const origin = req.headers.origin, hosts = [req.headers.host, req.headers["x-forwarded-host"]].filter(Boolean);
    let from = "";
    try { from = origin && origin !== "null" ? new URL(origin).host : ""; } catch { from = "?"; }
    if (from && !hosts.includes(from)) {
      console.error("trip admin: refused post from", origin, "host", hosts.join(", "));
      return res.status(403).send("Forbidden.");
    }
    const b = typeof req.body === "object" && req.body ? req.body : {};
    const action = String(b.action || ""), email = String(b.email || "").toLowerCase();
    if (action === "add") {
      const name = String(b.name || "").trim().replace(/\s+/g, " ").slice(0, 80);
      const addEmail = String(b.email || "").trim().toLowerCase().slice(0, 120);
      if (!name) return res.status(400).send("Please give a name. Go back and try again.");
      if (addEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addEmail)) return res.status(400).send("That email address doesn't look right. Go back and try again.");
      let out;
      try { out = await addReply({ name, email: addEmail, phone: String(b.phone || "").trim().slice(0, 40), notes: String(b.notes || "").trim().slice(0, 500), paid: b.paid === "yes" }); }
      catch (e) { console.error("trip admin add:", e); return res.status(500).send("Couldn't save. Please go back and try again."); }
      console.log("trip admin: add", out.r.email, out.existed ? "(already there)" : "");
      return back(out.existed ? `${out.r.name} is already on the list, so nothing was changed.` : `${name} has been added${b.paid === "yes" ? " and marked as paid" : ""}. No emails were sent.`);
    }
    if (!["mark", "unmark"].includes(action)) {
      console.error("trip admin: unknown action", typeof req.body, req.headers["content-type"]);
      return res.status(400).send("Unknown action.");
    }
    let r;
    try {
      r = await updateReply(email, (x) => {
        if (action === "mark") x.paid_manually = { at: new Date().toISOString(), amount: 50, by: "bank transfer" };
        else delete x.paid_manually;
      });
    } catch (e) { console.error("trip admin mark:", e); return res.status(500).send("Couldn't save. Please go back and try again."); }
    if (!r) return res.status(404).send("No reply from that email address.");
    console.log("trip admin:", action, email);
    return back(action === "mark" ? `${r.name}'s deposit is marked as paid.` : `${r.name} is no longer marked as paid.`);
  }

  let all, deposits = null, stripeError = "";
  try { ({ all } = await loadReplies()); }
  catch (e) { console.error("trip admin load:", e); return res.status(500).send("Couldn't read the replies. Check the Blob store."); }
  try { deposits = await loadDeposits({ fresh: true }); }
  catch (e) { console.error("trip admin stripe:", e); stripeError = String(e.message || e); }

  const { rows, unmatched } = merge(all, deposits || []);

  const markForm = (r, label, cls = "btn") => `<form method="post" class="inline"><input type="hidden" name="action" value="mark"><input type="hidden" name="email" value="${esc(r.email)}"><button class="${cls}">${label}</button></form>`;
  if (req.query.confirm) {
    const r = rows.find((x) => x.email === String(req.query.confirm).toLowerCase());
    const inner = !r ? "<p>There's no reply from that email address.</p>"
      : r.deposit ? `<p><b>${esc(r.name)}</b> is already marked as paid.</p>`
      : `<p>Have you checked your bank and found <b>£50</b> from <b>${esc(r.name)}</b> with the reference <b>${esc(payRef(r.name))}</b>?</p>${markForm(r, `Yes, mark ${esc(r.name)} as paid`)}`;
    res.setHeader("Content-Type", "text/html; charset=UTF-8");
    return res.status(200).send(page(`<h1>Mark deposit as paid</h1>${inner}<p style="margin-top:24px"><a href="${esc(TRIP.path)}admin/">Back to all replies</a></p>`));
  }
  const yes = rows.filter(isGoing);
  const no = rows.filter((r) => !isGoing(r));
  const paid = (r) => (r.deposit?.manual ? "Yes (marked by hand)" : deposits ? (r.deposit ? "Yes" : r.paid_claimed ? "Says paid, check bank" : "No") : "Unknown");

  if (req.query.csv) {
    const head = ["No.", "Name", "Email", "Phone", "Room-sharing request", "Notes", "Going / can't go", "Reserve", "Replied", "Deposit paid", "Amount (GBP)", "Paid at", "Name at Stripe", "Phone at Stripe", "Checkout session", "Payment intent"];
    const lines = [...yes, ...no].map((r, i) => {
      const g = isGoing(r), d = r.deposit;
      return [g ? i + 1 : "", r.name, r.email.includes("@") ? r.email : "", r.phone, r.share_with, r.notes, g ? "Going" : "Can't go", g && i >= TRIP.groupMax ? "Yes" : "",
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
    <td>${r.email.includes("@") ? `<a href="mailto:${esc(r.email)}">${esc(r.email)}</a>` : "<small>No email</small>"}${r.phone ? `<br>${esc(r.phone)}` : ""}</td><td>${esc(r.share_with)}</td><td>${esc(r.notes)}</td><td>${esc(day(r.date))}</td>
    <td>${r.deposit ? `<span class="paid">Paid £${r.deposit.amount.toFixed(2)}</span><br><small>${r.deposit.manual ? "marked by hand, not via Stripe<br>" : ""}${esc(stamp(r.deposit.paidAt))}${r.deposit.name && r.deposit.name !== r.name ? `<br>as “${esc(r.deposit.name)}”` : ""}</small>${r.deposit.manual ? `<br><form method="post" class="inline" onsubmit="return confirm('Mark ${esc(r.name)} as not paid?')"><input type="hidden" name="action" value="unmark"><input type="hidden" name="email" value="${esc(r.email)}"><button class="link">Undo</button></form>` : ""}`
      : `${r.paid_claimed ? `<span class="claim">Says paid, check bank</span><br><small>${esc(stamp(r.paid_claimed.at))}</small><br>` : deposits ? '<span class="unpaid">Not paid</span><br>' : "?<br>"}<small>Ref ${esc(payRef(r.name))}</small><br>${markForm(r, "Mark as paid", "btn small")}`}</td></tr>`;

  const done = req.query.done ? `<p class="done">${esc(String(req.query.done).slice(0, 200))}</p>` : "";
  res.setHeader("Content-Type", "text/html; charset=UTF-8");
  return res.status(200).send(page(`${done}
<h1>${esc(TRIP.title)}: replies</h1>
<p>In the order they replied. The first ${TRIP.groupMax} interested golfers have places; anyone after that is on the reserve list. Card deposits are read live from Stripe and matched by email address; bank transfers are marked by hand here.</p>
${stripeError ? `<p class="warn">Couldn't read deposits from Stripe: ${esc(stripeError)}</p>` : ""}
<div class="stats"><div><b>${yes.length} / ${TRIP.groupMax}</b>interested</div><div><b>${deposits ? paidCount : "?"}</b>deposits paid${deposits ? ` (£${paidTotal.toFixed(0)}${byHand ? `, ${byHand} marked by hand` : ""})` : ""}</div><div><b>${no.length}</b>can't go</div><div><b>${TRIP.open ? "Open" : "Closed"}</b>the form</div></div>
<p><a class="btn" href="?csv=1">Download as a spreadsheet (CSV)</a> &nbsp; <a href="${esc(TRIP.path)}">View the trip page</a></p>
<h2>Add a golfer by hand</h2>
<p>For golfers you've sorted out yourself. This adds them to the list <b>without sending any emails</b>. The email address is optional.</p>
<form method="post" class="addform"><input type="hidden" name="action" value="add">
  <label>Name<input name="name" required maxlength="80"></label>
  <label>Email (optional)<input name="email" type="email" maxlength="120"></label>
  <label>Phone (optional)<input name="phone" maxlength="40"></label>
  <label>Notes (optional)<input name="notes" maxlength="500"></label>
  <label class="tick"><input type="checkbox" name="paid" value="yes" checked> Deposit already paid</label>
  <button class="btn">Add to the list</button>
</form>
<h2>Interested (${yes.length})</h2>
${yes.length ? `<div class="table"><table><thead><tr><th>No.</th><th>Name</th><th>Contact</th><th>Sharing with</th><th>Notes</th><th>Replied</th><th>Deposit</th></tr></thead><tbody>${yes.map(tr).join("")}</tbody></table></div>` : "<p>No one yet.</p>"}
<h2>Can't go (${no.length})</h2>
${no.length ? `<div class="table"><table><thead><tr><th>Name</th><th>Email</th><th>Notes</th><th>Replied</th></tr></thead><tbody>${no.map((r) => `<tr><td>${esc(r.name)}</td><td>${esc(r.email)}</td><td>${esc(r.notes)}</td><td>${esc(day(r.date))}</td></tr>`).join("")}</tbody></table></div>` : "<p>No one.</p>"}
${unmatched.length ? `<h2>Payments with no matching reply (${unmatched.length})</h2><p>Paid with an email address that isn't on any reply.</p><div class="table"><table><thead><tr><th>Name at Stripe</th><th>Email</th><th>Amount</th><th>Paid at</th></tr></thead><tbody>${unmatched.map((d) => `<tr><td>${esc(d.name)}</td><td>${esc(d.email)}</td><td>£${d.amount.toFixed(2)}</td><td>${esc(stamp(d.paidAt))}</td></tr>`).join("")}</tbody></table></div>` : ""}
`));
}

const page = (inner) => `<!doctype html>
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
  .inline{display:inline;margin:0} .btn.small{padding:4px 12px;font-size:13px;margin-top:4px}
  button.btn{border:0;cursor:pointer;font:inherit} button.link{background:none;border:0;padding:0;color:var(--muted);text-decoration:underline;cursor:pointer;font-size:13px}
  .addform{display:flex;flex-wrap:wrap;gap:10px;align-items:end;background:var(--soft);padding:14px;border-radius:10px}
  .addform label{display:flex;flex-direction:column;font-size:13px;color:var(--muted);gap:4px} .addform input:not([type=checkbox]){font:inherit;padding:8px 10px;border:1px solid var(--line);border-radius:8px}
  .addform label.tick{flex-direction:row;align-items:center;font-size:15px;color:var(--ink);padding-bottom:10px}
  .claim{color:#b45309;font-weight:600} .done{background:#f0fdf4;border:1px solid #86efac;color:#166534;padding:10px 14px;border-radius:8px}
</style></head><body><main>
${inner}
</main></body></html>`;
