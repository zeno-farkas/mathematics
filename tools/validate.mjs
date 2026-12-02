#!/usr/bin/env node
// Static checks: curriculum structure + lesson files.
//   node tools/validate.mjs                 – everything
//   node tools/validate.mjs lessons/3/x.html – only the given lesson(s) (+ the curriculum)
// Exit code: 0 if there are no errors, 1 otherwise. Warnings do not cause a failure.
import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { resolve, dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { createRequire } from "node:module";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const katex = require(join(ROOT, "vendor/katex/katex.min.js"));

const errors = [], warns = [];
const E = (f, m) => errors.push(`${f}: ${m}`);
const W = (f, m) => warns.push(`${f}: ${m}`);

// ---- curriculum ----
const ctx = { window: {} };
vm.runInNewContext(readFileSync(join(ROOT, "curriculum/curriculum.js"), "utf8"), ctx);
const CUR = ctx.window.CURRICULUM;

// ---- tag explanations (assets/js/tags.js) ----
const tagCtx = { window: {} };
const TF = "assets/js/tags.js";
try { vm.runInNewContext(readFileSync(join(ROOT, TF), "utf8"), tagCtx); } catch (e) { E(TF, `cannot be loaded: ${e.message}`); }
const TAG_INFO = tagCtx.window.TAG_INFO || {};
for (const [k, v] of Object.entries(TAG_INFO)) {
  if (typeof v !== "string" || !v.trim()) E(TF, `empty explanation: “${k}”`);
  else if (/[$<>]/.test(v)) E(TF, `“${k}”: plain text only (no $…$ math, no HTML): the bubble shows the text as it is`);
}
const usedTags = new Set();
const levelIds = new Set(CUR.levels.map((l) => l.id));
const strandIds = new Set(CUR.strands.map((s) => s.id));
const seen = new Map();
const CF = "curriculum.js";
CUR.lessons.forEach((l, i) => {
  if (!l.id || !/^[a-z0-9-]+$/.test(l.id)) E(CF, `invalid id: ${l.id}`);
  if (seen.has(l.id)) E(CF, `duplicate id: ${l.id}`);
  if (!levelIds.has(l.level)) E(CF, `${l.id}: unknown level ${l.level}`);
  if (!strandIds.has(l.strand)) E(CF, `${l.id}: unknown strand ${l.strand}`);
  if (!l.title) E(CF, `${l.id}: missing title`);
  if (l.file !== `lessons/${l.level}/${l.id}.html`) E(CF, `${l.id}: the file field must be lessons/${l.level}/${l.id}.html`);
  for (const p of l.prereqs || []) {
    if (!seen.has(p)) E(CF, `${l.id}: the prerequisite (${p}) does not appear earlier in the list`);
    else if (seen.get(p).level > l.level) E(CF, `${l.id}: prerequisite from a higher level (${p})`);
  }
  if (i > 0 && CUR.lessons[i - 1].level > l.level) E(CF, `${l.id}: lessons must be in increasing order of level`);
  seen.set(l.id, l);
  if (l.status === "ready" && !existsSync(join(ROOT, l.file))) E(CF, `${l.id}: ready, but the file ${l.file} is missing`);
  if (l.status !== "ready" && existsSync(join(ROOT, l.file))) W(CF, `${l.id}: the file exists, but the status is not ready`);
});

// ---- lessons ----
const MACROS = {
  "\\N": "\\mathbb{N}", "\\Z": "\\mathbb{Z}", "\\Q": "\\mathbb{Q}", "\\R": "\\mathbb{R}", "\\C": "\\mathbb{C}",
  "\\lcm": "\\operatorname{lcm}", "\\arccot": "\\operatorname{arccot}", "\\abs": "\\left|#1\\right|",
  "\\floor": "\\left\\lfloor #1\\right\\rfloor", "\\ceil": "\\left\\lceil #1\\right\\rceil", "\\vect": "\\overrightarrow{#1}",
  "\\seg": "\\overline{#1}", "\\dd": "\\,\\mathrm{d}", "\\intoo": "\\mathopen{(}#1,\\,#2\\mathclose{)}", "\\intcc": "\\mathopen{[}#1,\\,#2\\mathclose{]}", "\\intco": "\\mathopen{[}#1,\\,#2\\mathclose{)}", "\\intoc": "\\mathopen{(}#1,\\,#2\\mathclose{]}", "\\P": "\\operatorname{P}", "\\E": "\\operatorname{E}", "\\D": "\\sigma",
};
const decode = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");

function checkMath(f, html) {
  // text segments: split at the tags (KaTeX auto-render does not cross element boundaries either)
  const body = html.replace(/<script[\s\S]*?<\/script>/gi, "\u0000").replace(/<style[\s\S]*?<\/style>/gi, "\u0000")
    .replace(/<(code|pre)[\s\S]*?<\/\1>/gi, "\u0000").replace(/<!--[\s\S]*?-->/g, "\u0000");
  const segs = body.split(/<[^>]*>/).map(decode);
  let count = 0;
  for (const seg of segs) {
    const re = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\$([^$]+?)\$|\\\(([\s\S]+?)\\\)/g;
    let m, rest = seg;
    while ((m = re.exec(seg))) {
      const tex = m[1] ?? m[2] ?? m[3] ?? m[4];
      const display = m[1] != null || m[2] != null;
      count++;
      try { katex.renderToString(tex, { displayMode: display, throwOnError: true, macros: { ...MACROS }, strict: "ignore" }); }
      catch (e) { E(f, `KaTeX: ${e.message.split("\n")[0]} ← «${tex.slice(0, 80)}»`); }
      // suspected lost backslash (e.g. "5 gt 3", "frac12")
      const bare = /(^|[^\\a-zA-Z])(gt|lt|le|ge|ne|cdot|frac|sqrt|times|div|pm|infty|alpha|beta|pi)(?![a-zA-Z])/.exec(tex.replace(/\\text\{[^}]*\}/g, ""));
      if (bare && !/^(le|ne|ge|pi)$/.test(bare[2])) E(f, `suspected command without backslash (${bare[2]}) ← «${tex.slice(0, 80)}»`);
      // "\ne", "\neq", "\not", "\nu"... where the "\n" turned into a line break (e.g. from a JS string)
      if (/\n(?:e|eq|eg|ot|otin|u|abla|i|ewline|mid|subseteq|exists|leq|geq|parallel)(?![a-zA-Z])/.test(tex)) E(f, `line break in place of a command (lost \\n…?) ← «${tex.replace(/\n/g, "⏎").slice(0, 80)}»`);
    }
    rest = seg.replace(re, "");
    if (/(^|[^\\])\$/.test(rest)) E(f, `unmatched $ sign in a text segment: «${seg.trim().slice(0, 100)}»`);
  }
  return count;
}

function checkLesson(path) {
  const f = relative(ROOT, path);
  const html = readFileSync(path, "utf8");
  const id = (html.match(/<body[^>]*data-lesson="([^"]+)"/) || [])[1];
  if (!id) return E(f, "missing <body data-lesson>");
  const l = seen.get(id);
  if (!l && !id.startsWith("_")) E(f, `the data-lesson (${id}) is not in the curriculum`);
  if (l && join(ROOT, l.file) !== path) E(f, `the file location does not match the one in the curriculum (${l.file})`);
  const depth = relative(dirname(path), ROOT).split("/").filter(Boolean).length;
  const up = "../".repeat(depth);
  for (const need of ["vendor/katex/katex.min.css", "assets/css/main.css", "vendor/katex/katex.min.js", "vendor/katex/contrib/auto-render.min.js",
    "vendor/jsxgraph/jsxgraphcore.js", "curriculum/curriculum.js", "assets/js/app.js", "assets/icons/favicon.svg"]) {
    if (!html.includes(up + need)) E(f, `missing reference: ${up + need}`);
  }
  if (!/<main class="lesson">/.test(html)) E(f, 'missing <main class="lesson">');
  const h1 = (html.match(/<h1>/g) || []).length;
  if (h1 !== 1) E(f, `exactly one <h1> required (found ${h1})`);
  // tag balance (rough)
  const markup = html.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<!--[\s\S]*?-->/g, ""); // tags inside script strings are not counted
  for (const t of ["div", "details", "figure", "section", "ul", "ol", "p", "table"]) {
    const o = (markup.match(new RegExp(`<${t}[\\s>]`, "g")) || []).length, c = (markup.match(new RegExp(`</${t}>`, "g")) || []).length;
    if (o !== c) E(f, `<${t}> opening/closing mismatch: ${o}/${c}`);
  }
  // exercises
  const exs = html.split(/<div class="exercise"/).slice(1);
  if (l && exs.length < 6) W(f, `too few exercises (${exs.length})`);
  const seenKeys = new Set();
  exs.forEach((ex, i) => {
    const chunk = ex.split(/<div class="exercise"|<h2/)[0];
    // stable identifier for saving progress (localStorage + transfer code): positive integer, unique within the lesson
    const key = (ex.slice(0, ex.indexOf(">")).match(/data-key="([^"]*)"/) || [])[1];
    if (!key) E(f, `exercise ${i + 1}: no data-key (for a new exercise: the largest so far + 1)`);
    else if (!/^[1-9]\d?$/.test(key) || +key > 64) E(f, `exercise ${i + 1}: invalid data-key="${key}" (an integer from 1 to 64; that is what the progress code supports)`);
    else if (seenKeys.has(key)) E(f, `exercise ${i + 1}: duplicate data-key="${key}"`);
    else seenKeys.add(key);
    if (!/class="solution"/.test(chunk)) E(f, `exercise ${i + 1}: no solution (details.solution)`);
    for (const m of chunk.matchAll(/<div class="check"([^>]*)>/g)) {
      const a = (m[1].match(/data-answer="([^"]*)"/) || [])[1];
      if (!a) E(f, `exercise ${i + 1}: check without data-answer`);
    }
    if (/<ul class="mc">/.test(chunk) && !/data-correct/.test(chunk)) E(f, `exercise ${i + 1}: mc without a correct answer (data-correct)`);
    // every tag needs an explanation (the bubble shown on hover/tap) in assets/js/tags.js
    const tag = (ex.slice(0, ex.indexOf(">")).match(/data-tag="([^"]*)"/) || [])[1];
    if (tag != null) {
      usedTags.add(tag);
      if (!Object.prototype.hasOwnProperty.call(TAG_INFO, tag)) E(f, `exercise ${i + 1}: the tag “${tag}” has no explanation in assets/js/tags.js`);
    }
  });
  // figure code syntax
  for (const m of html.matchAll(/<script type="text\/geo">([\s\S]*?)<\/script>/g)) {
    try { new Function("b", "C", "JXG", m[1]); } catch (e) { E(f, `figure code syntax error: ${e.message}`); }
  }
  if (/<figure class="geo[^"]*"(?![^>]*data-bbox)/.test(html)) W(f, "figure.geo without data-bbox (default -5,5,5,-5)");
  // internal links
  for (const m of html.matchAll(/href="([^"#:]+\.html)(#[^"]*)?"/g)) {
    const target = resolve(dirname(path), m[1]);
    if (existsSync(target)) continue;
    const planned = CUR.lessons.some((x) => join(ROOT, x.file) === target);
    if (planned) W(f, `link to a lesson that is not written yet: ${m[1]}`); else E(f, `broken link: ${m[1]}`);
  }
  const n = checkMath(f, html);
  if (l && n < 5) W(f, `hardly any formulas (${n})`);
}

let targets = process.argv.slice(2).map((p) => resolve(p));
if (!targets.length) {
  const walk = (d) => readdirSync(d).flatMap((x) => { const p = join(d, x); return statSync(p).isDirectory() ? walk(p) : p.endsWith(".html") ? [p] : []; });
  targets = existsSync(join(ROOT, "lessons")) ? walk(join(ROOT, "lessons")) : [];
}
for (const t of targets) checkLesson(t);
if (!process.argv[2]) for (const k of Object.keys(TAG_INFO)) if (!usedTags.has(k)) W(TF, `explanation for a tag that no lesson uses: “${k}”`);

const ready = CUR.lessons.filter((l) => l.status === "ready").length;
console.log(`Curriculum: ${CUR.lessons.length} lessons (${ready} ready). Files checked: ${targets.length}.`);
for (const w of warns) console.log("WARNING   " + w);
for (const e of errors) console.log("ERROR     " + e);
console.log(errors.length ? `${errors.length} error(s).` : "No errors.");
process.exit(errors.length ? 1 : 0);
