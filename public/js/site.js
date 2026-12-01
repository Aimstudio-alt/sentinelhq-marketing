/* SentinelHQ site script: tabs, booking calendar, forms, floating button, legal tabs. No dependencies. */
(function () {
  "use strict";
  document.documentElement.classList.add("js");
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------- How it works tabs ---------- */
  var tabs = Array.prototype.slice.call(document.querySelectorAll('.how [role="tab"]'));
  function selectTab(i, focus) {
    tabs.forEach(function (t, n) {
      var on = n === i;
      t.setAttribute("aria-selected", on ? "true" : "false");
      t.tabIndex = on ? 0 : -1;
      var p = document.getElementById(t.getAttribute("aria-controls"));
      if (p) { p.hidden = !on; if (on && !reduce) { p.classList.remove("fade"); void p.offsetWidth; p.classList.add("fade"); } }
    });
    document.querySelectorAll(".stage [data-stage]").forEach(function (s) {
      s.hidden = s.getAttribute("data-stage") !== String(i + 1);
    });
    if (focus) tabs[i].focus();
  }
  tabs.forEach(function (t, i) {
    t.addEventListener("click", function () { selectTab(i); });
    t.addEventListener("keydown", function (e) {
      var k = e.key, n = null;
      if (k === "ArrowRight" || k === "ArrowDown") n = (i + 1) % tabs.length;
      if (k === "ArrowLeft" || k === "ArrowUp") n = (i - 1 + tabs.length) % tabs.length;
      if (k === "Home") n = 0;
      if (k === "End") n = tabs.length - 1;
      if (n !== null) { e.preventDefault(); selectTab(n, true); }
    });
  });

  /* ---------- Helpers ---------- */
  function post(url, data) {
    return fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) })
      .then(function (r) {
        if (r.ok) return r;
        return r.json().catch(function () { return {}; }).then(function (d) {
          var err = new Error("bad status");
          if (r.status === 400 && d && d.error) err.apiError = d.error;
          throw err;
        });
      });
  }
  function formData(form) {
    var o = {};
    Array.prototype.forEach.call(form.elements, function (el) { if (el.name) o[el.name] = (el.value || "").trim(); });
    return o;
  }
  function setStatus(el, msg, kind) { el.textContent = msg; el.className = "status" + (kind ? " " + kind : ""); }
  function firstInvalid(form) {
    var bad = null;
    Array.prototype.forEach.call(form.querySelectorAll("input[required]:not([type=hidden]),textarea[required]"), function (el) {
      var v = el.value.trim();
      var ok = v !== "" && (el.type !== "email" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) &&
        (el.type !== "tel" || /^[+()\d\s.-]{7,25}$/.test(v));
      el.setAttribute("aria-invalid", ok ? "false" : "true");
      if (!ok && !bad) bad = el;
    });
    return bad;
  }

  /* ---------- GolfSentinel register interest ---------- */
  var interest = document.getElementById("interest-form");
  if (interest) {
    interest.addEventListener("submit", function (e) {
      e.preventDefault();
      var status = interest.querySelector(".status");
      var bad = firstInvalid(interest);
      if (bad) { setStatus(status, "Please fill in your name, club, role and a valid email.", "err"); bad.focus(); return; }
      var btn = interest.querySelector("button[type=submit]");
      btn.disabled = true; setStatus(status, "Sending…");
      post("/api/interest/", formData(interest)).then(function () {
        interest.reset();
        setStatus(status, "Thanks, you're on the list. We'll be in touch about GolfSentinel.", "ok");
      }).catch(function () {
        setStatus(status, "Sorry, that didn't send. Please try again or email hello@sentinelhq.co.uk.", "err");
      }).then(function () { btn.disabled = false; });
    });
  }

  /* ---------- Booking calendar ----------
     Same availability as the previous site: UK time whatever the visitor's timezone, weekdays from
     tomorrow up to 45 days ahead, calls on the hour at 10, 11, 12, 14, 15 and 16, with the same
     fully booked days and taken times, plus England bank holidays closed. /api/book/ enforces the
     hard rules (weekday, 10:00 to 16:00 UK time, in the future, within 120 days). */
  var cal = document.getElementById("cal");
  if (cal) {
    var monthEl = document.getElementById("cal-month"), timesEl = document.getElementById("times"),
        hint = document.getElementById("cal-hint"), dateIn = document.getElementById("bk-date"),
        timeIn = document.getElementById("bk-time"), prev = document.getElementById("cal-prev"),
        next = document.getElementById("cal-next"), bookStatus = document.getElementById("book-status");
    var HOURS = [10, 11, 12, 14, 15, 16];
    var DAYS_AHEAD = 45;
    var CLOSED = ["2026-12-25", "2026-12-28", "2027-01-01", "2027-03-26", "2027-03-29"];
    var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    var DAYNAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    var pad = function (n) { return String(n).padStart(2, "0"); };
    var key = function (y, m, d) { return y + "-" + pad(m + 1) + "-" + pad(d); };
    var dayLabel = function (y, m, d) { return DAYNAMES[new Date(Date.UTC(y, m, d, 12)).getUTCDay()] + " " + d + " " + MONTHS[m] + " " + y; };
    function ukParts(date, opts) {
      var o = { timeZone: "Europe/London" }, r = {};
      for (var k in opts) o[k] = opts[k];
      new Intl.DateTimeFormat("en-GB", o).formatToParts(date).forEach(function (x) { r[x.type] = x.value; });
      return r;
    }
    // The moment UK clocks read y-m-d h:00 (GMT or BST).
    function ukInstant(y, m, d, h) {
      var guess = Date.UTC(y, m, d, h);
      var offset = (+ukParts(new Date(guess), { hour: "2-digit", hourCycle: "h23" }).hour - h + 24) % 24;
      return new Date(guess - offset * 3600000);
    }
    var t = ukParts(new Date(), { year: "numeric", month: "numeric", day: "numeric" });
    var today = { y: +t.year, m: +t.month - 1, d: +t.day };
    var avail = {}, lastMonth = { y: today.y, m: today.m };
    for (var i = 1; i <= DAYS_AHEAD; i++) {
      var day = new Date(Date.UTC(today.y, today.m, today.d + i, 12)), dow = day.getUTCDay();
      if (dow === 0 || dow === 6 || (i * 3) % 7 === 0) continue; // weekdays; some days fully booked
      var y = day.getUTCFullYear(), m = day.getUTCMonth(), d = day.getUTCDate();
      if (CLOSED.indexOf(key(y, m, d)) >= 0) continue;
      var hours = HOURS.filter(function (h, idx) { return (i + idx) % 4 !== 0; }); // some times taken
      avail[key(y, m, d)] = { y: y, m: m, d: d, hours: hours };
      lastMonth = { y: y, m: m };
    }
    var view = { y: today.y, m: today.m }, picked = null;

    function render() {
      Array.prototype.slice.call(cal.querySelectorAll("button,.pad")).forEach(function (b) { b.remove(); });
      monthEl.textContent = MONTHS[view.m] + " " + view.y;
      var lead = (new Date(Date.UTC(view.y, view.m, 1, 12)).getUTCDay() + 6) % 7;
      for (var p = 0; p < lead; p++) { var s = document.createElement("span"); s.className = "pad"; cal.appendChild(s); }
      var days = new Date(Date.UTC(view.y, view.m + 1, 0, 12)).getUTCDate();
      for (var n = 1; n <= days; n++) {
        var k = key(view.y, view.m, n), slot = avail[k], b = document.createElement("button");
        b.type = "button"; b.textContent = n;
        b.setAttribute("aria-label", dayLabel(view.y, view.m, n) + (slot ? "" : ", unavailable"));
        if (slot) {
          b.className = "open"; b.setAttribute("aria-pressed", dateIn.value === k ? "true" : "false");
          b.addEventListener("click", pickDay.bind(null, slot, b));
        } else { b.disabled = true; }
        cal.appendChild(b);
      }
      prev.disabled = view.y === today.y && view.m === today.m;
      next.disabled = view.y > lastMonth.y || (view.y === lastMonth.y && view.m >= lastMonth.m);
    }
    function pickDay(slot, btn) {
      cal.querySelectorAll("button.open").forEach(function (b) { b.setAttribute("aria-pressed", "false"); });
      btn.setAttribute("aria-pressed", "true");
      picked = slot; dateIn.value = key(slot.y, slot.m, slot.d); timeIn.value = "";
      timesEl.innerHTML = "";
      var label = dayLabel(slot.y, slot.m, slot.d);
      slot.hours.forEach(function (h) {
        var tb = document.createElement("button"), hh = pad(h) + ":00";
        tb.type = "button"; tb.textContent = hh; tb.setAttribute("aria-pressed", "false");
        tb.addEventListener("click", function () {
          timesEl.querySelectorAll("button").forEach(function (x) { x.setAttribute("aria-pressed", "false"); });
          tb.setAttribute("aria-pressed", "true"); timeIn.value = hh;
          setStatus(bookStatus, "Booking " + label + " at " + hh + " UK time.");
        });
        timesEl.appendChild(tb);
      });
      hint.textContent = "Times for " + label + ", UK time.";
      setStatus(bookStatus, "Now pick a time.");
    }
    function shift(delta) { var x = new Date(Date.UTC(view.y, view.m + delta, 1)); view = { y: x.getUTCFullYear(), m: x.getUTCMonth() }; render(); }
    prev.addEventListener("click", function () { shift(-1); });
    next.addEventListener("click", function () { shift(1); });
    render();

    var book = document.getElementById("book-form");
    book.addEventListener("submit", function (e) {
      e.preventDefault();
      if (!picked || !dateIn.value || !timeIn.value) {
        setStatus(bookStatus, "Pick a date and time first.", "err");
        var target = timesEl.querySelector("button") || cal.querySelector("button.open");
        if (target) target.focus();
        return;
      }
      var bad = firstInvalid(book);
      if (bad) { setStatus(bookStatus, "Please add your name, email, phone and organisation.", "err"); bad.focus(); return; }
      var val = function (id) { return document.getElementById(id).value.trim(); };
      // The body /api/book/ expects for a booking.
      var body = {
        type: "booking", name: val("bk-name"), email: val("bk-email"), phone: val("bk-phone"),
        organisation: val("bk-org"), product: val("bk-product"),
        slot: dayLabel(picked.y, picked.m, picked.d) + " · " + timeIn.value,
        slot_iso: ukInstant(picked.y, picked.m, picked.d, +timeIn.value.slice(0, 2)).toISOString(),
        company_website: document.getElementById("bk-website").value
      };
      var btn = book.querySelector("button[type=submit]");
      btn.disabled = true; setStatus(bookStatus, "Booking…");
      post("/api/book/", body).then(function () {
        setStatus(bookStatus, "Booked for " + body.slot + " UK time. We've sent the details to your email.", "ok");
        book.reset(); dateIn.value = ""; timeIn.value = ""; picked = null; timesEl.innerHTML = "";
        hint.textContent = "Pick a highlighted day to see times."; render();
      }).catch(function (err) {
        setStatus(bookStatus, (err.apiError ? err.apiError + " " : "Sorry, that didn't go through. ") + "Please try again or email hello@sentinelhq.co.uk.", "err");
      }).then(function () { btn.disabled = false; });
    });
  }

  /* ---------- Floating Book a call pill: hide when the booking section is on screen ---------- */
  var pill = document.getElementById("float-call"), bookSec = document.getElementById("book");
  var heroSec = document.querySelector(".hero");
  if (pill && bookSec && "IntersectionObserver" in window) {
    var seen = { hero: true, book: false };
    pill.classList.add("away");
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { seen[e.target === bookSec ? "book" : "hero"] = e.isIntersecting; });
      pill.classList.toggle("away", seen.hero || seen.book);
    }, { threshold: 0.05 });
    io.observe(bookSec); if (heroSec) io.observe(heroSec);
  }

  /* ---------- Legal page tabs ---------- */
  var panes = Array.prototype.slice.call(document.querySelectorAll(".legal-pane"));
  if (panes.length) {
    var links = Array.prototype.slice.call(document.querySelectorAll(".legal-tabs a"));
    var toc = document.getElementById("toc-list");
    function show(id) {
      if (!document.getElementById("pane-" + id)) id = "privacy";
      panes.forEach(function (p) { p.hidden = p.id !== "pane-" + id; });
      links.forEach(function (a) { a.setAttribute("aria-current", a.hash === "#" + id ? "true" : "false"); });
      if (toc) {
        toc.innerHTML = "";
        document.querySelectorAll("#pane-" + id + " h3").forEach(function (h, n) {
          if (!h.id) h.id = id + "-" + (n + 1);
          var li = document.createElement("li"), a = document.createElement("a");
          a.href = "#" + h.id; a.textContent = h.textContent.replace(/^\d+\s*/, "");
          li.appendChild(a); toc.appendChild(li);
        });
      }
    }
    links.forEach(function (a) {
      a.addEventListener("click", function (e) { e.preventDefault(); history.replaceState(null, "", a.hash); show(a.hash.slice(1)); });
    });
    // #privacy, #security, #terms, #dpa, or a section anchor such as #dpa-7 (links from the old site).
    function route(initial) {
      var h = decodeURIComponent(location.hash.slice(1));
      if (document.getElementById("pane-" + h)) { show(h); return; }
      var el = h && document.getElementById(h), pane = el && el.closest(".legal-pane");
      if (pane) { show(pane.id.slice(5)); el.scrollIntoView(); return; }
      if (initial) show("privacy");
    }
    window.addEventListener("hashchange", function () { route(false); });
    route(true);
  }
})();
