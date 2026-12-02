#!/usr/bin/env node
// Prints the context needed to write a lesson:
//   node tools/context.mjs <lesson-id>
// - the lesson's record (title, concepts to introduce, outline)
// - the direct prerequisites
// - every concept introduced in the TRANSITIVE closure of the prerequisites (these may be used)
// - the lesson's successors (what it prepares for), and which lessons are already ready (can be linked)
import { readFileSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ctx = { window: {} };
vm.runInNewContext(readFileSync(join(ROOT, "curriculum/curriculum.js"), "utf8"), ctx);
const CUR = ctx.window.CURRICULUM;
const byId = new Map(CUR.lessons.map((l) => [l.id, l]));
const id = process.argv[2];
const l = byId.get(id);
if (!l) { console.error("Unknown lesson: " + id); process.exit(1); }

const closure = new Set();
const stack = [...(l.prereqs || [])];
while (stack.length) { const p = stack.pop(); if (closure.has(p)) continue; closure.add(p); stack.push(...(byId.get(p)?.prereqs || [])); }
const ordered = CUR.lessons.filter((x) => closure.has(x.id));
const lv = CUR.levels.find((x) => x.id === l.level);

const out = [];
out.push(`# LESSON: ${l.id} – ${l.title}`);
out.push(`Level: ${l.level} (${lv?.name}, ${lv?.grades}) · Strand: ${l.strand} · File: ${l.file} · ≈${l.minutes} min`);
out.push(`Summary: ${l.summary}`);
out.push(`Concepts to introduce (introduces): ${(l.introduces || []).join("; ")}`);
out.push(`Outline:\n${(l.outline || []).map((x) => "  - " + x).join("\n")}`);
out.push("");
out.push(`## Direct prerequisites`);
for (const p of l.prereqs || []) { const q = byId.get(p); out.push(`- ${p} – ${q.title} [${q.status}] → ${q.file}`); }
out.push("");
out.push(`## Knowledge you may FREELY USE (transitive closure of the prerequisites, ${ordered.length} lessons)`);
for (const q of ordered) out.push(`- [${q.id}] ${q.title}: ${(q.introduces || []).join("; ")}`);
out.push("");
const succ = CUR.lessons.filter((x) => (x.prereqs || []).includes(id));
out.push(`## Lessons that build on this one (it prepares for them; do NOT anticipate their material)`);
for (const s of succ) out.push(`- [${s.id}] ${s.title}: ${(s.introduces || []).join("; ")}`);
const sameLevelLater = CUR.lessons.filter((x) => x.level === l.level && CUR.lessons.indexOf(x) > CUR.lessons.indexOf(l) && x.strand === l.strand);
if (sameLevelLater.length) {
  out.push("");
  out.push(`## Lessons that come LATER on the same level and strand (do not use their material)`);
  for (const s of sameLevelLater) out.push(`- [${s.id}] ${s.title}`);
}
console.log(out.join("\n"));
