// The Borders Cup 2027 leaderboard: the captain's team v the vice-captain's team, three sessions (Friday pairs, Saturday pairs,
// Sunday singles), one point a match, a half each for a halved match. Half the points plus a half wins
// outright; on a tie the holders (last year's winners, if set) keep the Cup, as in the Ryder Cup.
// Used by api/trip-cup.js (the public JSON the leaderboard page reads) and api/trip-cup-admin.js (entering scores).
//
// Stored as one private JSON file in the same Blob store as the trip replies (CUP_BLOB_PATH), separate from
// them, so nothing here can touch the reply list or deposits.
// Env: BLOB_READ_WRITE_TOKEN. TRIP_CUP_FILE (local testing only): use this JSON file instead of Blob.

import fs from "node:fs/promises";
import { TRIP } from "./trip.js";

export const CUP_BLOB_PATH = "trips/selkirk-2027/cup.json";
export const CUP_PATH = `${TRIP.path}cup/`;

export const TEAMS = {
  cap: { name: "Captain's team", role: "Captain" },
  vc: { name: "Vice-captain's team", role: "Vice-captain" },
};

const blankMatch = (size) => ({ time: "", cap: Array(size).fill(""), vc: Array(size).fill(""), result: "", margin: "", status: "" });
const session = (id, title, format, size, count, group = 1) => ({ id, title, format, size, group, matches: Array.from({ length: count }, () => blankMatch(size)) });

// A fresh cup: 4 pairs matches on Friday and Saturday, 8 singles on Sunday (16 points, 8½ to win).
export const emptyCup = () => ({
  captains: { cap: "", vc: "" }, // the captain's and vice-captain's names
  holder: "", // "cap" | "vc" | "": who holds the Cup (keeps it on a tie). None in the first year, when a tie is shared.
  players: [], // [{ name, team: "cap"|"vc", hcp: "" }]
  sessions: [
    session("fri", "Friday", "Pairs", 2, 4),
    session("sat", "Saturday", "Pairs", 2, 4),
    session("sun", "Sunday", "Singles", 1, 8, 2), // 8 singles played in 4 groups of four: two matches per group, one tee time
  ],
  updated: null,
});

/* ── Storage ─────────────────────────────────────────── */

// Returns { cup, etag }: etag is null when the file doesn't exist yet (cup is then a fresh one).
export async function loadCup() {
  if (process.env.TRIP_CUP_FILE) {
    try { return { cup: JSON.parse(await fs.readFile(process.env.TRIP_CUP_FILE, "utf8")), etag: "local" }; }
    catch (e) { if (e.code === "ENOENT") return { cup: emptyCup(), etag: null }; throw e; }
  }
  const { get } = await import("@vercel/blob");
  const r = await get(CUP_BLOB_PATH, { access: "private", useCache: false });
  if (!r) return { cup: emptyCup(), etag: null };
  // get() can return a weak ETag; put()'s ifMatch only accepts the strong form (see trip.js).
  return { cup: JSON.parse(await new Response(r.stream).text()), etag: r.blob.etag.replace(/^W\//, "") };
}

async function saveCup(cup, etag) {
  const body = JSON.stringify(cup, null, 2);
  if (process.env.TRIP_CUP_FILE) return fs.writeFile(process.env.TRIP_CUP_FILE, body);
  const { put } = await import("@vercel/blob");
  await put(CUP_BLOB_PATH, body, {
    access: "private", contentType: "application/json", addRandomSuffix: false, cacheControlMaxAge: 60,
    ...(etag ? { ifMatch: etag } : { allowOverwrite: false }),
  });
}

/* Change the cup (fn edits it in place), retrying if someone else saved in between, e.g. two
   people entering results at once. Returns the saved cup. */
export async function updateCup(fn) {
  const { BlobPreconditionFailedError } = process.env.TRIP_CUP_FILE ? {} : await import("@vercel/blob");
  for (let attempt = 0; ; attempt++) {
    const { cup, etag } = await loadCup();
    fn(cup);
    cup.updated = new Date().toISOString();
    try { await saveCup(cup, etag); return cup; }
    catch (e) {
      const conflict = BlobPreconditionFailedError && e instanceof BlobPreconditionFailedError;
      // A first save races another first save: the file now exists, so read it and go again.
      const exists = !etag && /already exists/i.test(String(e?.message));
      if (!(conflict || exists) || attempt >= 4) throw e;
    }
  }
}

// How many matches go out together (share a tee time): 2 for Sunday's singles in fourballs, else 1.
export const groupOf = (s) => s.group || (s.id === "sun" ? 2 : 1);

/* ── Scoring ─────────────────────────────────────────── */

export const pointsFor = (m) => ({
  cap: m.result === "cap" ? 1 : m.result === "half" ? 0.5 : 0,
  vc: m.result === "vc" ? 1 : m.result === "half" ? 0.5 : 0,
});

// Totals overall and per session, the points on offer, the target to win outright and to retain.
// winner: who has the Cup for certain (won outright, or the holders have reached half and can't be passed);
// retained is true when that's the holders keeping it on a tie or better.
export function score(cup) {
  const sessions = cup.sessions.map((s) => {
    const t = { cap: 0, vc: 0 };
    for (const m of s.matches) { const p = pointsFor(m); t.cap += p.cap; t.vc += p.vc; }
    return { id: s.id, ...t, played: s.matches.filter((m) => m.result).length, total: s.matches.length };
  });
  const cap = sessions.reduce((a, s) => a + s.cap, 0), vc = sessions.reduce((a, s) => a + s.vc, 0);
  const available = sessions.reduce((a, s) => a + s.total, 0);
  const toWin = available / 2 + 0.5, toRetain = available / 2;
  const holder = TEAMS[cup.holder] ? cup.holder : "";
  const by = { cap, vc };
  const outright = cap >= toWin ? "cap" : vc >= toWin ? "vc" : "";
  const retained = !outright && holder && by[holder] >= toRetain;
  return { cap, vc, available, toWin, toRetain, holder, sessions, winner: outright || (retained ? holder : ""), retained: Boolean(retained) };
}

// 3.5 -> "3½", 0.5 -> "½", 4 -> "4"
export const pts = (n) => (n % 1 ? (Math.floor(n) || "") + "½" : String(n));

// What the leaderboard page gets: the cup with totals, and each player's handicap beside their name.
export function publicCup(cup) {
  const hcp = new Map(cup.players.map((p) => [p.name, p.hcp]));
  return {
    title: TRIP.title,
    teams: TEAMS,
    captains: cup.captains,
    holder: TEAMS[cup.holder] ? cup.holder : "",
    sessions: cup.sessions.map((s) => ({
      id: s.id, title: s.title, format: s.format, group: groupOf(s),
      matches: s.matches.map((m) => ({
        time: m.time, result: m.result, margin: m.margin, status: m.status,
        cap: m.cap.filter(Boolean).map((name) => ({ name, hcp: hcp.get(name) ?? "" })),
        vc: m.vc.filter(Boolean).map((name) => ({ name, hcp: hcp.get(name) ?? "" })),
      })),
    })),
    score: score(cup),
    updated: cup.updated,
  };
}
