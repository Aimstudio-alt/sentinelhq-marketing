// One-off: copy the Borders Cup 2027 replies from the Birtley handover (trip-master.csv) into the
// private Blob file the trip page uses (api/_lib/trip.js). Never overwrites: if the Blob file
// already exists it stops. The original trip-interest.json on the club's hosting is not touched.
//
//   node scripts/trip-seed.mjs <trip-master.csv>                  check and print what would be written
//   node scripts/trip-seed.mjs <trip-master.csv> --out file.json  write to a local file (testing)
//   BLOB_READ_WRITE_TOKEN=... node scripts/trip-seed.mjs <trip-master.csv> --upload
//
// Deposit columns aren't copied: paid status is read live from Stripe.

import fs from "node:fs";

const [csvPath, mode, outPath] = process.argv.slice(2);
if (!csvPath) { console.error("Usage: node scripts/trip-seed.mjs <trip-master.csv> [--out file.json | --upload]"); process.exit(1); }

function parseCsv(text) {
  const rows = []; let row = [], cell = "", q = false;
  text = text.replace(/^﻿/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows.filter((r) => r.some((c) => c !== ""));
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
}

const MONTHS = { Jan: "01", Feb: "02", Mar: "03", Apr: "04", May: "05", Jun: "06", Jul: "07", Aug: "08", Sep: "09", Oct: "10", Nov: "11", Dec: "12" };
const isoDay = (s) => { const m = /^(\d{1,2}) (\w{3}) (\d{4})$/.exec(s.trim()); if (!m) throw new Error(`Unreadable date: ${s}`); return `${m[3]}-${MONTHS[m[2]]}-${m[1].padStart(2, "0")}`; };

const all = {};
for (const r of parseCsv(fs.readFileSync(csvPath, "utf8"))) {
  const email = r["Email"].trim().toLowerCase();
  if (all[email]) throw new Error(`Duplicate email in CSV: ${email}`);
  all[email] = {
    name: r["Name"], email, phone: r["Phone"], share_with: r["Room-sharing request"], notes: r["Notes"],
    going: r["Going / can't go"] === "Going",
    show_name: true,                      // all 8 names were shown on the live page on 3 Dec 2026
    checked: r["On members list"] === "Yes",
    date: isoDay(r["Replied"]), new: false,
    seq: Number(r["No."]),                // the original reply order (the CSV has the day only, not the time)
    imported: "trip-master.csv, 3 Dec 2026",
  };
}
console.log(`${Object.keys(all).length} replies:`);
for (const r of Object.values(all)) console.log(`  ${r.seq}. ${r.name} <${r.email}> ${r.going ? "going" : "can't go"} ${r.date}`);

if (mode === "--out") {
  if (fs.existsSync(outPath)) { console.error(`${outPath} already exists; not overwriting.`); process.exit(1); }
  fs.writeFileSync(outPath, JSON.stringify(all, null, 2));
  console.log(`Wrote ${outPath}`);
} else if (mode === "--upload") {
  const { put, head, BlobNotFoundError } = await import("@vercel/blob");
  const { TRIP_BLOB_PATH } = await import("../api/_lib/trip.js");
  try { await head(TRIP_BLOB_PATH); console.error(`${TRIP_BLOB_PATH} already exists in Blob; not overwriting.`); process.exit(1); }
  catch (e) { if (!(e instanceof BlobNotFoundError)) throw e; }
  await put(TRIP_BLOB_PATH, JSON.stringify(all, null, 2), { access: "private", contentType: "application/json", addRandomSuffix: false, allowOverwrite: false });
  console.log(`Uploaded to Blob: ${TRIP_BLOB_PATH}`);
}
