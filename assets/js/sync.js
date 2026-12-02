/* ==========================================================================
   Mathematics – transferring progress between devices (QR code / link / code)
   Loaded on demand by app.js (top-bar button, or #progress=… in the address).

   Stored data (localStorage, with the "math:" prefix):
     done:<lesson-id>          = "1"   (the lesson is marked as completed)
     ex:<lesson-id>:<data-key> = "1"   (the problem is solved)

   Code format (bytes → decimal digits, so that the QR code uses numeric mode
   and is as small as possible):
     byte 0: version (low 7 bits, currently 1) | 0x80 if the rest is deflate-raw compressed
     then, per lesson:
       u16 (big-endian): level-1 (3 bits) | strand (4 bits) | index (6 bits) | done (1 bit) | has-problems (1 bit) | 0
       if has-problems: 1 length byte (L), then an L-byte bitmap (problem k is bit k-1, LSB first)
   As digits: 17 digits per 7 bytes; the k leftover bytes become DIG[k] digits (decodes unambiguously).
   On import we MERGE (union): nothing is lost, and devices can be synced in any order.
   ========================================================================== */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MathSync = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // WARNING: the order is part of the code format. Add new strands only at the END of the list (max. 16).
  const STRANDS = ["logic", "numbers", "number-theory", "algebra", "functions", "geometry", "combinatorics", "probability"];
  const VERSION = 1;
  const PREFIX = "math:";
  const HASH_KEY = "progress";
  const DIG = [0, 3, 5, 8, 10, 13, 15, 17]; // k bytes → this many decimal digits (ceil(8k·log10 2))
  const MAX_KEY = 64;          // upper bound for a problem's data-key (validate.mjs checks the same)
  const MAX_DIGITS = 16000;    // real full progress is < 4000 digits even uncompressed
  const MAX_RAW = 32768;       // upper bound for decompressed data (real: ~1.5 KB), against “zip bombs”
  const DAMAGED = "the code is damaged or incomplete (maybe it wasn’t copied in full)";

  // CRC-8 (poly 0x07): a truncated or mistyped code must not load “halfway”
  function crc8(bytes) {
    let c = 0;
    for (const x of bytes) { c ^= x; for (let i = 0; i < 8; i++) c = c & 0x80 ? ((c << 1) ^ 0x07) & 255 : (c << 1) & 255; }
    return c;
  }

  /* ---------- lesson ID ↔ number ---------- */
  function lessonCode(id) {
    const m = /^([1-8])-([a-z-]+)-(\d{1,2})$/.exec(id); // strand ids may contain a hyphen (number-theory)
    if (!m) return -1;
    const s = STRANDS.indexOf(m[2]), n = +m[3];
    if (s < 0 || n < 0 || n > 63) return -1;
    return ((+m[1] - 1) << 10) | (s << 6) | n; // 13 bit
  }
  function lessonId(code) {
    const lv = (code >> 10) + 1, s = STRANDS[(code >> 6) & 15], n = code & 63;
    if (!s) return null;
    return lv + "-" + s + "-" + String(n).padStart(2, "0");
  }

  /* ---------- progress ↔ bytes ---------- */
  // progress: Map<lessonId, {done: bool, ex: Set<number>}>
  function toBytes(progress) {
    const out = [];
    const ids = [...progress.keys()].filter((id) => lessonCode(id) >= 0).sort((a, b) => lessonCode(a) - lessonCode(b));
    for (const id of ids) {
      const p = progress.get(id);
      const keys = [...p.ex].filter((k) => Number.isInteger(k) && k >= 1 && k <= MAX_KEY);
      if (!p.done && !keys.length) continue;
      const w = (lessonCode(id) << 3) | (p.done ? 4 : 0) | (keys.length ? 2 : 0);
      out.push(w >> 8, w & 255);
      if (keys.length) {
        const L = Math.ceil(Math.max(...keys) / 8), bits = new Array(L).fill(0);
        for (const k of keys) bits[(k - 1) >> 3] |= 1 << ((k - 1) & 7);
        out.push(L, ...bits);
      }
    }
    return out;
  }
  function fromBytes(b) {
    const progress = new Map();
    let i = 0;
    while (i < b.length) {
      if (i + 2 > b.length) throw new Error(DAMAGED);
      const w = (b[i] << 8) | b[i + 1]; i += 2;
      const id = lessonId(w >> 3);
      if (!id || !(w & 6) || (w & 1)) throw new Error(DAMAGED); // the encoder never writes such a record
      const p = progress.get(id) || { done: false, ex: new Set() };
      if (w & 4) p.done = true;
      if (w & 2) {
        const L = b[i++];
        if (!L || L > MAX_KEY / 8 || i + L > b.length) throw new Error(DAMAGED);
        for (let j = 0; j < L; j++) for (let t = 0; t < 8; t++) if (b[i + j] & (1 << t)) p.ex.add(j * 8 + t + 1);
        i += L;
      }
      progress.set(id, p);
    }
    return progress;
  }

  /* ---------- compression (if the browser supports it) ---------- */
  async function pipe(bytes, Stream, kind, limit) {
    const reader = new Blob([new Uint8Array(bytes)]).stream().pipeThrough(new Stream(kind)).getReader();
    const out = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      for (const x of value) out.push(x);
      if (limit && out.length > limit) { reader.cancel().catch(() => {}); throw new Error(DAMAGED); }
    }
    return out;
  }
  const canZip = () => typeof CompressionStream === "function" && typeof DecompressionStream === "function";

  /* ---------- bytes ↔ digits ---------- */
  function bytesToDigits(b) {
    let s = "";
    for (let i = 0; i < b.length; i += 7) {
      const chunk = b.slice(i, i + 7);
      let v = 0n;
      for (const x of chunk) v = (v << 8n) | BigInt(x);
      s += v.toString().padStart(DIG[chunk.length], "0");
    }
    return s;
  }
  function digitsToBytes(s) {
    if (!/^\d*$/.test(s)) throw new Error("the code may contain only digits");
    if (s.length > MAX_DIGITS) throw new Error("the code is too long");
    const full = Math.floor(s.length / 17), rest = s.length - full * 17, k = DIG.indexOf(rest);
    if (k < 0) throw new Error(DAMAGED);
    const out = [];
    const take = (str, n) => {
      let v = BigInt(str);
      if (v >> BigInt(8 * n)) throw new Error(DAMAGED);
      const part = [];
      for (let j = 0; j < n; j++) { part.unshift(Number(v & 255n)); v >>= 8n; }
      out.push(...part);
    };
    for (let i = 0; i < full; i++) take(s.slice(i * 17, i * 17 + 17), 7);
    if (k) take(s.slice(full * 17), k);
    return out;
  }

  /* ---------- public encoder / decoder ---------- */
  async function encode(progress) {
    const raw = toBytes(progress);
    let body = raw, flag = 0;
    if (raw.length > 24 && canZip()) {
      try { const z = await pipe(raw, CompressionStream, "deflate-raw"); if (z.length < raw.length) { body = z; flag = 0x80; } } catch (e) { /* stays uncompressed */ }
    }
    const all = [VERSION | flag, ...body];
    return bytesToDigits([...all, crc8(all)]);
  }
  async function decode(code) {
    const b = digitsToBytes(code);
    if (b.length < 2 || crc8(b.slice(0, -1)) !== b[b.length - 1]) throw new Error(DAMAGED);
    const ver = b[0] & 0x7f;
    if (ver > VERSION) throw new Error("this code comes from a newer version of the site; reload the page (Ctrl+F5) and try again");
    if (ver !== VERSION) throw new Error(DAMAGED);
    let body = b.slice(1, -1);
    if (b[0] & 0x80) {
      if (!canZip()) throw new Error("this browser is too old to unpack the code; please update your browser");
      try { body = await pipe(body, DecompressionStream, "deflate-raw", MAX_RAW); }
      catch (e) { throw new Error(e && e.message === DAMAGED ? DAMAGED : (/format|support/i.test(String(e && e.message)) ? "this browser is too old to unpack the code; please update your browser" : DAMAGED)); }
    }
    return fromBytes(body);
  }
  // extracts the digits from a link, a “progress=…” fragment, or a bare code
  function extractCode(text) {
    const t = String(text || "").replace(/\s+/g, ""); // a wrapped link/code: spaces and line breaks are dropped
    const m = new RegExp("[#&?]" + HASH_KEY + "=(\\d+)").exec(t) || /^(\d+)$/.exec(t);
    return m ? m[1] : null;
  }

  /* ---------- localStorage ---------- */
  function readLocal(storage) {
    const progress = new Map();
    const get = (id) => { let p = progress.get(id); if (!p) progress.set(id, (p = { done: false, ex: new Set() })); return p; };
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (!k || !k.startsWith(PREFIX) || storage.getItem(k) !== "1") continue;
      let m;
      if ((m = /^math:done:(.+)$/.exec(k))) get(m[1]).done = true;
      else if ((m = /^math:ex:([^:]+):(\d+)$/.exec(k))) get(m[1]).ex.add(+m[2]);
    }
    return progress;
  }
  function count(progress) {
    let lessons = 0, exercises = 0;
    for (const p of progress.values()) { if (p.done) lessons++; exercises += p.ex.size; }
    return { lessons, exercises };
  }
  // keeps only existing lessons and sensible problem keys (isLesson: from the curriculum)
  function sanitize(progress, isLesson) {
    const out = new Map();
    for (const [id, p] of progress) {
      if (isLesson && !isLesson(id)) continue;
      const ex = new Set([...p.ex].filter((k) => Number.isInteger(k) && k >= 1 && k <= MAX_KEY));
      if (p.done || ex.size) out.set(id, { done: !!p.done, ex });
    }
    return out;
  }
  // merge (all or nothing); returns how many NEW marks were added
  function mergeInto(storage, progress) {
    let lessons = 0, exercises = 0;
    const written = [];
    const put = (key) => { storage.setItem(key, "1"); written.push(key); };
    try {
      for (const [id, p] of progress) {
        if (p.done && storage.getItem(PREFIX + "done:" + id) !== "1") { put(PREFIX + "done:" + id); lessons++; }
        for (const k of p.ex) {
          const key = PREFIX + "ex:" + id + ":" + k;
          if (storage.getItem(key) !== "1") { put(key); exercises++; }
        }
      }
    } catch (e) {
      for (const key of written) { try { storage.removeItem(key); } catch (e2) {} }
      throw new Error("the browser did not allow saving (storage is full or disabled)");
    }
    return { lessons, exercises };
  }

  /* ======================= user interface (browser only) ======================= */
  let ctx = null; // {root, el}
  function setup(c) { ctx = c; }
  const ls = () => window.localStorage;

  function homeUrl(code) {
    const u = new URL(ctx.root + "index.html", location.href);
    u.hash = HASH_KEY + "=" + code;
    return u.href;
  }
  const isWeb = () => /^https?:$/.test(location.protocol);

  function qrSvg(prefix, digits) {
    const QR = window.qrcode;
    if (!QR) return null;
    const make = (lvl) => {
      try { const q = QR(0, lvl); q.addData(prefix, "Byte"); q.addData(digits, "Numeric"); q.make(); return q; }
      catch (e) { return null; }
    };
    // small code: level M (more error-tolerant); large code: level L (fewer, larger modules → easier to scan from a screen)
    let qr = make("M");
    if (!qr || qr.getModuleCount() > 85) qr = make("L") || qr;
    if (!qr) return null;
    const n = qr.getModuleCount(), m = 4; // quiet zone: 4 modules
    let d = "";
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (!qr.isDark(r, c)) continue;
        let w = 1;
        while (c + w < n && qr.isDark(r, c + w)) w++;
        d += "M" + (c + m) + " " + (r + m) + "h" + w + "v1h-" + w + "z";
        c += w - 1;
      }
    }
    const size = n + 2 * m;
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + size + " " + size + '" shape-rendering="crispEdges" role="img" aria-label="QR code for transferring your progress">' +
      '<rect width="100%" height="100%" fill="#fff"/><path fill="#000" d="' + d + '"/></svg>';
  }

  function dialogShell(title, backdropCloses = true) {
    const el = ctx.el;
    const old = document.getElementById("sync-dialog");
    if (old) old.remove();
    const dlg = el("dialog", { id: "sync-dialog", class: "sync-dialog", "aria-labelledby": "sync-title" });
    const close = el("button", { type: "button", class: "icon-btn sync-close", "aria-label": "Close", title: "Close",
      html: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
      onclick: () => dlg.close() });
    const body = el("div", { class: "sync-body" });
    dlg.append(el("div", { class: "sync-head" }, el("h2", { id: "sync-title" }, title), close), body);
    dlg.addEventListener("close", () => dlg.remove());
    // a click on the backdrop closes the dialog, but only if the press also started there (dragging a text selection must not close it)
    let downOnBackdrop = false;
    dlg.addEventListener("pointerdown", (e) => { downOnBackdrop = e.target === dlg; });
    if (backdropCloses) dlg.addEventListener("click", (e) => { if (downOnBackdrop && e.target === dlg) dlg.close(); downOnBackdrop = false; });
    document.body.append(dlg);
    return { dlg, body };
  }
  const plural = (n, word) => n + " " + word + (n === 1 ? "" : "s");
  const summary = (c) => plural(c.lessons, "completed lesson") + ", " + plural(c.exercises, "solved problem");
  function reloadClean() {
    try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {}
    location.reload();
  }

  async function open() {
    const el = ctx.el;
    const { dlg, body } = dialogShell("Transfer progress");
    dlg.showModal();
    const local = sanitize(readLocal(ls()), ctx.isLesson);
    const c = count(local);
    body.append(el("p", { class: "sync-lead" },
      "On this device: ", el("strong", null, summary(c)), ". Your progress is stored only in this browser. Here’s how to move it between your phone and your laptop."));

    const code = await encode(local);
    const link = homeUrl(code);
    const empty = !c.lessons && !c.exercises;

    // 1. QR code
    const qrBox = el("section", { class: "sync-sec" }, el("h3", null, "To your phone: QR code"));
    if (empty) qrBox.append(el("p", { class: "sync-note" }, "Nothing to transfer yet. Solve some problems or mark lessons as completed."));
    else if (!isWeb()) qrBox.append(el("p", { class: "sync-note" }, "The QR code works only on the published site, opened from its web address; right now this page is running from a local file. You can still use the link or code below."));
    else {
      const svg = qrSvg(link.slice(0, link.length - code.length), code);
      const mods = svg ? +/viewBox="0 0 (\d+)/.exec(svg)[1] : 0; // a denser code gets a larger image: ≥ 4 px per module
      if (svg) qrBox.append(el("div", { class: "sync-qr", html: svg, style: "width: min(100%, " + Math.max(300, mods * 4) + "px)" }),
        el("p", null, "Scan it with your phone’s camera: the curriculum opens and offers to load this progress."));
      else qrBox.append(el("p", { class: "sync-note" }, "The QR code can’t be generated right now. Use the link below."));
    }
    body.append(qrBox);

    // 2. link / code
    const out = el("input", { type: "text", readonly: true, value: empty ? "" : link, class: "sync-input", "aria-label": "Progress link", spellcheck: "false" });
    const fb = el("span", { class: "sync-fb", "aria-live": "polite" });
    const copy = el("button", { type: "button", class: "btn", disabled: empty, onclick: async () => {
      try { await navigator.clipboard.writeText(link); fb.textContent = "Copied ✓"; }
      catch (e) {
        out.select();
        let ok = false; try { ok = document.execCommand("copy"); } catch (e2) {}
        fb.textContent = ok ? "Copied ✓" : "Select it and copy it by hand.";
      }
    } }, "Copy");
    const share = navigator.share ? el("button", { type: "button", class: "btn btn-ghost", disabled: empty, onclick: () => {
      navigator.share({ title: "Mathematics – progress", text: "My progress in the Mathematics curriculum (" + summary(c) + "):", url: link }).catch(() => {});
    } }, "Share…") : null;
    out.addEventListener("focus", () => out.select());
    body.append(el("section", { class: "sync-sec sync-link" },
      el("h3", null, "To your laptop: progress link"),
      el("p", null, isWeb()
        ? "Send it to yourself (by email or in a message) and open it on the other device, or paste it there into the “Load” box below."
        : "Send it to yourself (by email or in a message), and on the other device paste it into the “Load” box. (When the page runs from a local file, the link itself can’t be opened on another device.)"),
      out, el("div", { class: "sync-row" }, copy, share, fb)));

    // 3. loading
    const inp = el("input", { type: "text", class: "sync-input", placeholder: "Paste the link or code you received", "aria-label": "Link or code you received", spellcheck: "false", autocomplete: "off" });
    const fb2 = el("span", { class: "sync-fb", "aria-live": "polite" });
    const load = el("button", { type: "button", class: "btn", onclick: async () => {
      const cd = extractCode(inp.value);
      if (!cd) { fb2.className = "sync-fb bad"; fb2.textContent = "This is not a progress link or code."; return; }
      try {
        const got = sanitize(await decode(cd), ctx.isLesson);
        const added = mergeInto(ls(), got);
        fb2.className = "sync-fb ok";
        fb2.textContent = "Loaded: " + plural(added.lessons, "newly completed lesson") + ", " + plural(added.exercises, "newly solved problem") + ". Reloading the page…";
        setTimeout(reloadClean, 900);
      } catch (e) { fb2.className = "sync-fb bad"; fb2.textContent = "Couldn’t load it: " + e.message + "."; }
    } }, "Load");
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") load.click(); });
    body.append(el("section", { class: "sync-sec" },
      el("h3", null, "Load from another device"),
      el("p", null, "Loading merges the two: anything completed or solved on either device will be marked here too, and nothing is lost."),
      inp, el("div", { class: "sync-row" }, load, fb2)));
  }

  // progress arriving in the #progress=… part of the address: merged after confirmation
  async function importFromHash() {
    const cd = extractCode(location.hash);
    if (!cd) return false;
    const el = ctx.el;
    const { dlg, body } = dialogShell("Progress received", false); // a stray click must not discard the import
    let got;
    try { got = sanitize(await decode(cd), ctx.isLesson); }
    catch (e) {
      body.append(el("p", { class: "sync-fb bad" }, "The progress in this link can’t be read: " + e.message + "."),
        el("div", { class: "sync-row" }, el("button", { type: "button", class: "btn", onclick: () => dlg.close() }, "OK")));
      dlg.addEventListener("close", () => { try { history.replaceState(null, "", location.pathname + location.search); } catch (e2) {} });
      dlg.showModal();
      return true;
    }
    const inc = count(got), here = count(readLocal(ls()));
    body.append(
      el("p", null, "This link brings progress from another device: ", el("strong", null, summary(inc)), "."),
      el("p", null, "So far on this device: ", summary(here), ". Loading merges the two, so nothing is lost."));
    const dropHash = () => { try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {} };
    const fb = el("p", { class: "sync-fb bad", "aria-live": "polite" });
    const ok = el("button", { type: "button", class: "btn", onclick: () => {
      try { mergeInto(ls(), got); reloadClean(); }
      catch (e) { fb.textContent = "Couldn’t load it: " + e.message + "."; }
    } }, "Load");
    const no = el("button", { type: "button", class: "btn btn-ghost", onclick: () => dlg.close() }, "Cancel");
    dlg.addEventListener("close", dropHash);
    body.append(el("div", { class: "sync-row" }, ok, no), fb);
    dlg.showModal();
    ok.focus();
    return true;
  }

  return { setup, open, importFromHash, encode, decode, extractCode, readLocal, sanitize, mergeInto, count, crc8, toBytes, fromBytes, bytesToDigits, digitsToBytes, HASH_KEY };
});
