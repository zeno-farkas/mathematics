#!/usr/bin/env node
// Renders a lesson in headless Chrome: collects errors + takes screenshots.
// Usage:
//   node tools/shot.mjs <html-file> [--out <prefix>] [--widths 1280,390] [--full] [--dark] [--open-details]
// Output (stdout, JSON): { file, errors, warnings, console, shots } – a long page is captured in several tiles (-1, -2, …)
// Screenshots are saved as <prefix>-<width>.png (default: the scratch/tmp directory).
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join, basename, dirname } from "node:path";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
if (!args.length) { console.error("usage: node tools/shot.mjs <file.html> [--out prefix] [--widths 1280,390] [--full] [--dark] [--open-details] [--no-shots] [--url http://…] [--eval js]"); process.exit(2); }
const file = resolve(args[0]);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const flag = (n) => args.includes(n);
const outPrefix = opt("--out", join(process.env.SHOT_DIR || tmpdir(), basename(file, ".html")));
try { mkdirSync(dirname(resolve(outPrefix)), { recursive: true }); } catch {}
const widths = opt("--widths", "1280,390").split(",").map(Number);
const navUrl = opt("--url", null), evalJs = opt("--eval", null); // --url: load from an http address (the file name only names the output); --eval: JS to run on the loaded page
const full = flag("--full"), dark = flag("--dark"), openDetails = flag("--open-details"), noShots = flag("--no-shots");
const CHROME = process.env.CHROME || "google-chrome";

const profile = mkdtempSync(join(tmpdir(), "math-chrome-"));
const chrome = spawn(CHROME, ["--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars", "--allow-file-access-from-files",
  "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
const cleanup = () => { try { chrome.kill("SIGKILL"); } catch {} try { rmSync(profile, { recursive: true, force: true }); } catch {} };
process.on("exit", cleanup);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getWs() {
  for (let i = 0; i < 150; i++) {
    try {
      const pf = join(profile, "DevToolsActivePort");
      if (!existsSync(pf)) { await sleep(100); continue; }
      const port = readFileSync(pf, "utf8").split("\n")[0].trim();
      const r = await fetch(`http://127.0.0.1:${port}/json/list`);
      const j = await r.json();
      const p = j.find((t) => t.type === "page");
      if (p) return p.webSocketDebuggerUrl;
    } catch {}
    await sleep(100);
  }
  throw new Error("Chrome did not start");
}

const result = { file, errors: [], warnings: [], console: [], shots: [] };
try {
  const ws = new WebSocket(await getWs());
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pending = new Map();
  const listeners = [];
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { const { res, rej } = pending.get(d.id); pending.delete(d.id); d.error ? rej(new Error(d.error.message)) : res(d.result); }
    else listeners.forEach((f) => f(d));
  };
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  listeners.push((d) => {
    if (d.method === "Runtime.consoleAPICalled" && (d.params.type === "error" || d.params.type === "warning"))
      result.console.push(d.params.type + ": " + d.params.args.map((a) => a.value ?? a.description ?? "").join(" "));
    if (d.method === "Runtime.exceptionThrown") result.errors.push("exception: " + (d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text));
    if (d.method === "Log.entryAdded" && d.params.entry.level === "error") result.console.push("log: " + d.params.entry.text + " " + (d.params.entry.url || ""));
  });
  await send("Runtime.enable"); await send("Log.enable"); await send("Page.enable");
  if (dark) await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });

  for (const w of widths) {
    const mobile = w < 700;
    await send("Emulation.setDeviceMetricsOverride", { width: w, height: mobile ? 844 : 900, deviceScaleFactor: 1, mobile });
    await send("Page.navigate", { url: navUrl || pathToFileURL(file).href });
    for (let i = 0; i < 100; i++) {
      const r = await send("Runtime.evaluate", { expression: "document.documentElement.getAttribute('data-ready')", returnByValue: true });
      if (r.result.value === "1") break;
      await sleep(100);
    }
    await sleep(600);
    if (evalJs) {
      const r = await send("Runtime.evaluate", { expression: evalJs, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) result.errors.push("eval: " + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
      else if (r.result && r.result.value !== undefined) (result.eval = result.eval || []).push(r.result.value);
      await sleep(500);
    }
    if (openDetails) await send("Runtime.evaluate", { expression: "document.querySelectorAll('details').forEach(d=>d.open=true)" });
    if (openDetails) await sleep(300);
    const ev = await send("Runtime.evaluate", { returnByValue: true, expression: `(() => ({
      errors: document.documentElement.getAttribute('data-errors') || '',
      height: document.documentElement.scrollHeight,
      overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
      wideEls: Array.from(document.querySelectorAll('main *')).filter(e => e.getBoundingClientRect().right > window.innerWidth + 1 && !e.closest('.katex-display, table, .geo-board')).slice(0,5).map(e => e.tagName + '.' + e.className),
      boards: document.querySelectorAll('.geo-board svg, .geo-board canvas').length,
      geoFigs: document.querySelectorAll('figure.geo').length,
      wideMath: Array.from(document.querySelectorAll('.katex-display')).filter(e => e.scrollWidth > e.clientWidth + 1).map(e => (e.querySelector('annotation')?.textContent || '').slice(0, 70)),
      // inline formula that overflows its containing block (e.g. a long chain, or glued to punctuation)
      wideInline: Array.from(document.querySelectorAll('.katex')).filter(k => {
        if (k.closest('.katex-display, table, .geo-board, .JXGtext, svg')) return false;
        const r = k.getBoundingClientRect(); if (!r.width) return false;
        let b = k.parentElement; while (b && getComputedStyle(b).display.startsWith('inline')) b = b.parentElement;
        if (!b) return false;
        const br = b.getBoundingClientRect(), cs = getComputedStyle(b);
        return r.right > br.right - parseFloat(cs.paddingRight) - parseFloat(cs.borderRightWidth) + 2;
      }).map(k => (k.querySelector('annotation')?.textContent || '').slice(0, 70)),
      // a suffix/punctuation glued to the formula still wrapped onto a new line (or the opening parenthesis stayed at the end of the previous line)
      orphans: Array.from(document.querySelectorAll('.nowrap')).filter(n => {
        const bs = n.querySelectorAll('.katex-html > .base, .katex-html > .kgrp > .base'); if (!bs.length) return false;
        const lb = bs[bs.length - 1].getBoundingClientRect(), fb = bs[0].getBoundingClientRect(); if (!lb.width) return false;
        const rect = (t, i) => { const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + 1); return r.getClientRects()[0]; };
        const z = n.lastChild, a = n.firstChild;
        if (z && z.nodeType === 3 && z.data.length) { const r = rect(z, 0); if (r && r.top > lb.bottom - 2) return true; }
        if (a && a.nodeType === 3 && a.data.length) { const r = rect(a, a.data.length - 1); if (r && r.bottom < fb.top + 2) return true; }
        return false;
      }).map(n => n.textContent.slice(0, 50)),
    }))()` });
    const v = ev.result.value;
    if (v.errors) for (const e of v.errors.split(" || ")) if (!result.errors.includes(e)) result.errors.push(e);
    if (v.overflowX) result.errors.push(`horizontal overflow at ${w}px width: ${v.wideEls.join(", ")}`);
    if (v.geoFigs && v.boards < v.geoFigs) result.errors.push(`only ${v.boards}/${v.geoFigs} JSXGraph figures were created (${w}px)`);
    for (const k of v.wideMath) result.warnings.push(`${w}px: display formula wider than its space (scrolls horizontally): «${k}»`);
    for (const k of v.orphans) result.warnings.push(`${w}px: the suffix/punctuation after the formula (or the parenthesis before it) wrapped onto a separate line: «${k}»`);
    for (const k of v.wideInline) result.warnings.push(`${w}px: inline formula overflows its text box: «${k}»`);
    if (!noShots) {
      // a long page is captured in 7000 px tiles (with suffixes -1, -2, ...) so nothing is cut off
      const TILE = 7000;
      const tiles = full ? Math.max(1, Math.ceil(v.height / TILE)) : 1;
      for (let t = 0; t < tiles; t++) {
        const params = { format: "png" };
        if (full) { params.captureBeyondViewport = true; params.clip = { x: 0, y: t * TILE, width: w, height: Math.min(TILE, v.height - t * TILE), scale: 1 }; }
        const shot = await send("Page.captureScreenshot", params);
        const out = `${outPrefix}-${w}${dark ? "-dark" : ""}${tiles > 1 ? "-" + (t + 1) : ""}.png`;
        writeFileSync(out, Buffer.from(shot.data, "base64"));
        result.shots.push(out);
      }
    }
  }
  ws.close();
} catch (e) {
  result.errors.push("tool: " + e.message);
}
console.log(JSON.stringify(result, null, 1));
cleanup();
process.exit(result.errors.length ? 1 : 0);
