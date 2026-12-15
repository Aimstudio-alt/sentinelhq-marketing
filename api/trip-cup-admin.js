// /trips/selkirk-2027/cup/admin/ (rewritten here by vercel.json): entering the Borders Cup scores.
// No login (the organiser asked for none): anyone with this link can enter scores, so it is never linked from
// the leaderboard or trip page. Made for a phone on the course.
//   Before the trip: captain and vice-captain, who plays in whose team (names from the trip's reply list) and handicaps,
//   then the players and tee time for each match.
//   On the day: one tap per result (Captain's team won / Halved / Vice-captain's team won), with the margin ("3&2") or an in-play note.
// POST action=match|teams|session. Every change saves and comes back to the same match.

import { TRIP, esc, fromOurSite, loadReplies, ordered, isGoing } from "./_lib/trip.js";
import { CUP_PATH, TEAMS, loadCup, updateCup, score, pts, groupOf } from "./_lib/cup.js";

const RESULTS = { cap: "Captain's team won", half: "Halved", vc: "Vice-captain's team won" };
const text = (v, max) => String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().replace(/\s+/g, " ").slice(0, max);

export default async function handler(req, res) {
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "POST") {
    if (!fromOurSite(req, "cup admin")) return res.status(403).send("Forbidden.");
    const b = typeof req.body === "object" && req.body ? req.body : {};
    const action = String(b.action || "");
    let msg = "", anchor = "";
    try {
      if (action === "match") {
        const sid = String(b.session || ""), i = Number(b.match);
        anchor = `${sid}-${i + 1}`;
        await updateCup((cup) => {
          const s = cup.sessions.find((x) => x.id === sid);
          const m = s?.matches[i];
          if (!m) throw Object.assign(new Error("no such match"), { status: 404 });
          // Matches that go out together share one tee time.
          const g = groupOf(s), first = i - (i % g);
          for (let k = first; k < first + g && k < s.matches.length; k++) s.matches[k].time = text(b.time, 10);
          for (const t of ["cap", "vc"]) m[t] = Array.from({ length: s.size }, (_, k) => text(b[`${t}${k}`], 80));
          m.margin = text(b.margin, 20);
          m.status = text(b.status, 40);
          const r = String(b.result || "keep");
          if (r === "none") m.result = "";
          else if (RESULTS[r]) m.result = r;
          if (m.result) m.status = ""; // finished, so the in-play note no longer applies
          msg = `${s.title} match ${i + 1} saved` + (RESULTS[r] ? `: ${RESULTS[r]}${m.margin ? " " + m.margin : ""}.` : r === "none" ? ", result cleared." : ".");
        });
      } else if (action === "teams") {
        await updateCup((cup) => {
          cup.captains = { cap: text(b.captain_cap, 80), vc: text(b.captain_vc, 80) };
          cup.holder = TEAMS[b.holder] ? String(b.holder) : "";
          const players = [];
          for (let k = 0; k < Math.min(Number(b.count) || 0, 60); k++) {
            const name = text(b[`name${k}`], 80), team = String(b[`team${k}`] || "");
            if (name && TEAMS[team] && !players.some((p) => p.name === name)) players.push({ name, team, hcp: text(b[`hcp${k}`], 5) });
          }
          cup.players = players;
        });
        msg = "Teams saved.";
        anchor = "teams";
      } else if (action === "session") {
        const sid = String(b.session || "");
        await updateCup((cup) => {
          const s = cup.sessions.find((x) => x.id === sid);
          if (!s) throw Object.assign(new Error("no such session"), { status: 404 });
          s.title = text(b.title, 30) || s.title;
          s.format = text(b.format, 30);
        });
        msg = "Session name saved.";
        anchor = sid;
      } else return res.status(400).send("Unknown action.");
    } catch (e) {
      if (e.status === 404) return res.status(404).send("That match doesn't exist. Go back and reload the page.");
      console.error("cup admin save:", e);
      return res.status(500).send("Couldn't save. Please go back and try again.");
    }
    console.log("cup admin:", msg);
    res.setHeader("Location", `${CUP_PATH}admin/?done=${encodeURIComponent(msg)}#${anchor}`);
    return res.status(303).send("");
  }

  let cup, golfers = [];
  try { ({ cup } = await loadCup()); }
  catch (e) { console.error("cup admin load:", e); return res.status(500).send("Couldn't read the scores. Check the Blob store."); }
  try { golfers = ordered((await loadReplies()).all).filter(isGoing).map((r) => r.name); }
  catch (e) { console.error("cup admin replies:", e); }

  const sc = score(cup);
  const roster = (team) => cup.players.filter((p) => p.team === team).map((p) => p.name);
  const pick = (team, field, current) => {
    const names = roster(team);
    if (current && !names.includes(current)) names.push(current);
    return `<select name="${field}" class="${team}"><option value="">Choose ${TEAMS[team].name} player</option>${names
      .map((n) => `<option${n === current ? " selected" : ""}>${esc(n)}</option>`).join("")}</select>`;
  };

  const matchForm = (s, m, i) => `
<form method="post" class="match ${m.result ? "r-" + m.result : ""}" id="${s.id}-${i + 1}">
  <input type="hidden" name="action" value="match"><input type="hidden" name="session" value="${s.id}"><input type="hidden" name="match" value="${i}">
  <button name="result" value="keep" class="enter" tabindex="-1" aria-hidden="true">Save</button>
  ${groupOf(s) > 1 && i % groupOf(s) === 0 ? `<p class="grouphead">Group ${i / groupOf(s) + 1}: matches ${i + 1} and ${i + 2} play together</p>` : ""}
  <div class="mhead"><b>Match ${i + 1}</b><label>${groupOf(s) > 1 ? "Group tee time" : "Tee time"} <input name="time" value="${esc(m.time)}" placeholder="9:30" inputmode="numeric" size="6"></label>
    <span class="now">${m.result ? esc(RESULTS[m.result]) + (m.margin ? " " + esc(m.margin) : "") : m.status ? "In play: " + esc(m.status) : "Not played yet"}</span></div>
  <div class="sides">
    <div>${m.cap.map((n, k) => pick("cap", `cap${k}`, n)).join("")}</div>
    <span class="vs">v</span>
    <div>${m.vc.map((n, k) => pick("vc", `vc${k}`, n)).join("")}</div>
  </div>
  <div class="notes">
    <label>Margin <input name="margin" value="${esc(m.margin)}" placeholder="3&amp;2, 1 UP" size="8"></label>
    <label>In play <input name="status" value="${esc(m.status)}" placeholder="2 up thru 9" size="12"></label>
  </div>
  <div class="results">
    <button name="result" value="cap" class="big cap${m.result === "cap" ? " on" : ""}">Captain's team won</button>
    <button name="result" value="half" class="big half${m.result === "half" ? " on" : ""}">Halved</button>
    <button name="result" value="vc" class="big vc${m.result === "vc" ? " on" : ""}">Vice-captain's team won</button>
  </div>
  <div class="small-actions"><button name="result" value="keep" class="plain">Save players, time and notes</button>${m.result ? '<button name="result" value="none" class="plain">Clear result</button>' : ""}</div>
</form>`;

  const sessionBlock = (s, i) => {
    const t = sc.sessions[i];
    return `<section class="session" id="${s.id}">
  <h2>${esc(s.title)}${s.format ? ` <small>${esc(s.format)}</small>` : ""} <span class="st"><span class="cap">${pts(t.cap) || 0}</span> : <span class="vc">${pts(t.vc) || 0}</span></span></h2>
  ${s.matches.map((m, k) => matchForm(s, m, k)).join("")}
  <details class="rename"><summary>Rename this session</summary>
    <form method="post"><input type="hidden" name="action" value="session"><input type="hidden" name="session" value="${s.id}">
      <label>Day <input name="title" value="${esc(s.title)}" maxlength="30"></label><label>Format <input name="format" value="${esc(s.format)}" maxlength="30"></label>
      <button class="plain">Save</button></form></details>
</section>`;
  };

  // Every golfer going on the trip, then anyone already in a team who isn't (e.g. renamed), then 3 spare rows.
  const names = [...new Set([...golfers, ...cup.players.map((p) => p.name)])];
  const byName = new Map(cup.players.map((p) => [p.name, p]));
  const rows = [...names.map((n) => ({ name: n, ...(byName.get(n) || {}) })), {}, {}, {}];
  const teamRow = (p, k) => `<tr><td>${p.name && golfers.includes(p.name) ? `${esc(p.name)}<input type="hidden" name="name${k}" value="${esc(p.name)}">` : `<input name="name${k}" value="${esc(p.name || "")}" placeholder="Another name" maxlength="80">`}</td>
    <td><select name="team${k}"><option value="">Not playing</option>${Object.entries(TEAMS).map(([id, t]) => `<option value="${id}"${p.team === id ? " selected" : ""}>${t.name}</option>`).join("")}</select></td>
    <td><input name="hcp${k}" value="${esc(p.hcp || "")}" inputmode="decimal" size="3" maxlength="5" aria-label="Handicap"></td></tr>`;
  const count = (team) => cup.players.filter((p) => p.team === team).length;

  const done = req.query.done ? `<p class="done">${esc(String(req.query.done).slice(0, 200))}</p>` : "";
  res.setHeader("Content-Type", "text/html; charset=UTF-8");
  return res.status(200).send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>Scores: ${esc(TRIP.title)}</title>
<style>
  :root{--ink:#1F252C;--muted:#56616D;--line:#DDE3E9;--soft:#F3F5F7;--cap:#0B4EA2;--vc:#C8102E;--half:#5b5652}
  *{box-sizing:border-box} body{margin:0;font:16px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;color:var(--ink);background:var(--soft)}
  main{max-width:760px;margin:0 auto;padding:16px 12px 64px}
  h1{font-size:22px;margin:0 0 4px} h2{font-size:19px;margin:28px 0 10px;display:flex;align-items:baseline;gap:8px;flex-wrap:wrap} h2 small{color:var(--muted);font-weight:400;font-size:15px}
  p{margin:0 0 8px;color:var(--muted)} a{color:var(--ink)}
  .cap{color:var(--cap)} .vc{color:var(--vc)} .st{margin-left:auto;font-variant-numeric:tabular-nums}
  .total{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;background:#fff;border-radius:12px;padding:12px 16px;margin:12px 0;text-align:center}
  .total b{display:block;font-size:40px;line-height:1.1;font-variant-numeric:tabular-nums} .total span{font-size:14px;color:var(--muted)}
  .done{background:#f0fdf4;border:1px solid #86efac;color:#166534;padding:10px 14px;border-radius:8px}
  .match{background:#fff;border-radius:12px;padding:12px;margin:0 0 12px;border-left:6px solid var(--line);scroll-margin-top:12px}
  .match.r-cap{border-left-color:var(--cap)} .match.r-vc{border-left-color:var(--vc)} .match.r-half{border-left-color:var(--half)}
  .match:target{box-shadow:0 0 0 3px #facc15}
  .mhead{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px;margin-bottom:8px} .mhead label{font-size:14px;color:var(--muted)}
  .now{margin-left:auto;font-size:14px;font-weight:600}
  .sides{display:grid;grid-template-columns:1fr auto 1fr;gap:8px;align-items:center} .vs{color:var(--muted)}
  .sides div{display:flex;flex-direction:column;gap:6px}
  select,input{font:inherit;font-size:16px;padding:8px;border:1px solid var(--line);border-radius:8px;background:#fff;min-width:0;max-width:100%}
  select.cap{border-color:#9db8dc} select.vc{border-color:#e8a2ad}
  .notes{display:flex;flex-wrap:wrap;gap:8px 14px;margin:10px 0} .notes label{font-size:14px;color:var(--muted);display:flex;align-items:center;gap:6px}
  .results{display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px}
  button{font:inherit;cursor:pointer} .big{border:2px solid;border-radius:10px;padding:14px 6px;font-weight:600;background:#fff;min-height:52px}
  .big.cap{border-color:var(--cap);color:var(--cap)} .big.vc{border-color:var(--vc);color:var(--vc)} .big.half{border-color:var(--half);color:var(--half)}
  .big.on{color:#fff} .big.cap.on{background:var(--cap)} .big.vc.on{background:var(--vc)} .big.half.on{background:var(--half)}
  .small-actions{display:flex;flex-wrap:wrap;gap:12px;margin-top:10px}
  .plain{background:none;border:0;padding:4px 0;color:var(--muted);text-decoration:underline;font-size:14px}
  .rename{margin:-4px 0 0;font-size:14px;color:var(--muted)} .rename form{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:8px}
  .teams{background:#fff;border-radius:12px;padding:12px;margin-top:8px}
  .teams table{width:100%;border-collapse:collapse} .teams td{padding:5px 4px;border-bottom:1px solid var(--line)}
  .teams th{text-align:left;font-size:13px;color:var(--muted);font-weight:600;padding:4px}
  .caps{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:12px} .caps label{display:flex;flex-direction:column;font-size:14px;color:var(--muted);gap:4px}
  .holder{display:flex;flex-direction:column;font-size:14px;color:var(--muted);gap:4px;margin-bottom:12px}
  .grouphead{margin:-2px 0 8px;font-size:13px;font-weight:600;color:var(--ink);text-transform:uppercase;letter-spacing:.04em}
  .save{background:var(--ink);color:#fff;border:0;border-radius:999px;padding:12px 22px;margin-top:12px;font-weight:600}
  details>summary{cursor:pointer}
  /* First button in each match form, so pressing Enter in a box saves without picking a winner. */
  .enter{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}
  @media (max-width:420px){.big{font-size:14px} .sides{grid-template-columns:1fr} .vs{text-align:center}}
</style></head><body><main>
${done}
<h1>${esc(TRIP.title)}: scores</h1>
<p><a href="${esc(CUP_PATH)}">Open the leaderboard</a> &nbsp; <a href="${esc(TRIP.path)}admin/">Trip admin</a></p>
<div class="total"><div class="cap"><b>${pts(sc.cap) || 0}</b><span>Captain${cup.captains.cap ? ": " + esc(cup.captains.cap) : ""}</span></div><span>${pts(sc.toWin)} to win${sc.holder ? `<br>${TEAMS[sc.holder].name} keeps it on ${pts(sc.toRetain)}` : ""}</span><div class="vc"><b>${pts(sc.vc) || 0}</b><span>Vice-captain${cup.captains.vc ? ": " + esc(cup.captains.vc) : ""}</span></div></div>
<details id="teams"${cup.players.length ? "" : " open"}><summary><b>Teams, captain and vice-captain</b> <small>(Captain ${count("cap")}, Vice-captain ${count("vc")})</small></summary>
<form method="post" class="teams"><input type="hidden" name="action" value="teams"><input type="hidden" name="count" value="${rows.length}">
  <div class="caps"><label class="cap">Captain<input name="captain_cap" value="${esc(cup.captains.cap)}" maxlength="80"></label><label class="vc">Vice-captain<input name="captain_vc" value="${esc(cup.captains.vc)}" maxlength="80"></label></div>
  <label class="holder">Holders (keep the Cup on a tie)<select name="holder"><option value="">None: first year, a tie is shared</option>${Object.entries(TEAMS).map(([id, t]) => `<option value="${id}"${cup.holder === id ? " selected" : ""}>${t.name}</option>`).join("")}</select></label>
  <p>Put each golfer in a team. The players for each match are then chosen from these lists. Handicap is optional.</p>
  <table><thead><tr><th>Golfer</th><th>Team</th><th>Hcp</th></tr></thead><tbody>${rows.map(teamRow).join("")}</tbody></table>
  <button class="save">Save teams</button>
</form></details>
${cup.sessions.map(sessionBlock).join("")}
</main></body></html>`);
}
