// /api/trip-cup: the Borders Cup leaderboard's data (/trips/selkirk-2027/cup/ reads this every minute).
// GET only: teams, captains, every match with its result, and the totals. Scores are entered at
// /trips/selkirk-2027/cup/admin/ (api/trip-cup-admin.js). See api/_lib/cup.js for storage.

import { loadCup, publicCup } from "./_lib/cup.js";

export default async function handler(req, res) {
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  if (req.method !== "GET") return res.status(405).json({ ok: false, error: "GET only" });
  try {
    const { cup } = await loadCup();
    // A short shared cache: a result shows within about 10 seconds, however many phones are watching.
    res.setHeader("Cache-Control", "public, max-age=0, s-maxage=10, stale-while-revalidate=20");
    return res.status(200).json({ ok: true, cup: publicCup(cup) });
  } catch (e) {
    console.error("trip cup load:", e);
    res.setHeader("Cache-Control", "no-store");
    return res.status(500).json({ ok: false, error: "Couldn't load the scores." });
  }
}
