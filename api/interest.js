// POST /api/interest: the homepage's GolfSentinel "Register your interest" form (#golfsentinel).
// Validates the request and emails it to hello@sentinelhq.co.uk via Resend, with reply-to set
// to the person who registered.
// Env: RESEND_API_KEY (required).

const FROM = "SentinelHQ <noreply@sentinelhq.co.uk>";
const TO = "hello@sentinelhq.co.uk";
const EMAIL_RE = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[a-z]{2,}$/i;

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
// Trim and strip control characters; current_system keeps its line breaks.
const clean = (v, keepLines = false) =>
  typeof v === "string"
    ? v.replace(keepLines ? /[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f]/g : /[\u0000-\u001f\u007f]/g, " ").trim()
    : "";

export function validate(body) {
  const f = {
    name: clean(body.name),
    club: clean(body.club),
    role: clean(body.role),
    email: clean(body.email),
    currentSystem: clean(body.current_system, true).replace(/\r\n?/g, "\n"),
  };
  const errors = [];
  if (!f.name || f.name.length > 200) errors.push("name");
  if (!f.club || f.club.length > 200) errors.push("club");
  if (!f.role || f.role.length > 200) errors.push("role");
  if (!EMAIL_RE.test(f.email) || f.email.length > 254) errors.push("email");
  if (f.currentSystem.length > 2000) errors.push("current_system");
  return { fields: f, errors };
}

async function send(payload) {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${await res.text()}`);
  return res.json();
}

function interestEmail(f) {
  const rows = [
    ["Name", f.name], ["Club", f.club], ["Role", f.role], ["Email", f.email],
    ["Current system", f.currentSystem || "Not given"],
  ];
  return {
    from: FROM,
    to: [TO],
    reply_to: f.email,
    subject: `GolfSentinel interest: ${f.club}`,
    text: `New GolfSentinel interest from sentinelhq.co.uk\n\n${rows.map(([k, v]) => `${k}: ${v}`).join("\n")}\n\nReply to this email to contact ${f.name} directly.`,
    html: `<div style="font-family:system-ui,-apple-system,sans-serif;max-width:560px;color:#1F252C">
<h2 style="font-size:18px;margin:0 0 16px">New GolfSentinel interest from sentinelhq.co.uk</h2>
<table style="border-collapse:collapse;font-size:14px;width:100%">${rows
      .map(([k, v]) => `<tr><td style="padding:6px 12px 6px 0;color:#56616D;width:140px;vertical-align:top">${esc(k)}</td><td style="padding:6px 0;white-space:pre-wrap">${esc(v)}</td></tr>`)
      .join("")}</table>
<p style="font-size:13px;color:#56616D;margin-top:20px">Reply to this email to contact ${esc(f.name)} directly.</p></div>`,
  };
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed." });
  }
  if (!/^application\/json\b/i.test(req.headers["content-type"] || "")) {
    return res.status(400).json({ error: "Please send JSON." });
  }
  const body = typeof req.body === "object" && req.body ? req.body : {};

  // Honeypot: bots fill the hidden field. Pretend success, send nothing.
  if (body.company_website != null && String(body.company_website).trim()) {
    return res.status(200).json({ ok: true });
  }

  const { fields, errors } = validate(body);
  if (errors.length) {
    return res.status(400).json({ error: "Please fill in your name, club, role and a valid email.", fields: errors });
  }
  if (!process.env.RESEND_API_KEY) {
    console.error("[interest] RESEND_API_KEY is not set");
    return res.status(500).json({ error: "Registration is temporarily unavailable." });
  }

  try {
    await send(interestEmail(fields));
  } catch (e) {
    console.error("[interest] email failed:", e.message);
    return res.status(502).json({ error: "We couldn't send your registration." });
  }
  return res.status(200).json({ ok: true });
}
