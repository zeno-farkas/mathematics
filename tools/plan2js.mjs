#!/usr/bin/env node
// Writes a lesson list (JSON array) into the "lessons" field of curriculum/curriculum.js.
//   node tools/plan2js.mjs <plan.json>
// plan.json: [{id, level, strand, title, prereqs, introduces, summary, outline, minutes}, ...]
// Computes the file field and keeps the status (if the lesson already existed); otherwise "planned".
import { readFileSync, writeFileSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CP = join(ROOT, "curriculum/curriculum.js");
const src = readFileSync(CP, "utf8");
const ctx = { window: {} };
vm.runInNewContext(src, ctx);
const old = new Map(ctx.window.CURRICULUM.lessons.map((l) => [l.id, l]));
let plan = JSON.parse(readFileSync(resolve(process.argv[2]), "utf8"));
if (!Array.isArray(plan)) plan = plan.lessons;
const lessons = plan.map((l) => ({
  id: l.id, level: l.level, strand: l.strand, title: l.title,
  file: `lessons/${l.level}/${l.id}.html`,
  prereqs: l.prereqs || [], introduces: l.introduces || [], summary: l.summary || "",
  outline: l.outline || [], minutes: l.minutes || 45,
  status: old.get(l.id)?.status || "planned",
}));
const body = lessons.map((l) => "    " + JSON.stringify(l)).join(",\n");
const out = src.replace(/lessons:\s*\[[\s\S]*\],\s*\};\s*$/, `lessons: [\n${body}\n  ],\n};\n`);
if (out === src && lessons.length) { console.error("Could not find the lessons array."); process.exit(1); }
writeFileSync(CP, out);
console.log(`${lessons.length} lesson(s) written.`);
