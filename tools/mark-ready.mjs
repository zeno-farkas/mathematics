#!/usr/bin/env node
// Sets lessons to "ready" in curriculum.js if the file exists and the validator finds no errors in it.
//   node tools/mark-ready.mjs            – checks every existing lesson file
//   node tools/mark-ready.mjs <id> ...   – only the given ones
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import vm from "node:vm";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CP = join(ROOT, "curriculum/curriculum.js");
let src = readFileSync(CP, "utf8");
const ctx = { window: {} };
vm.runInNewContext(src, ctx);
const want = new Set(process.argv.slice(2));
let ready = 0, failed = [];
for (const l of ctx.window.CURRICULUM.lessons) {
  if (want.size && !want.has(l.id)) continue;
  const f = join(ROOT, l.file);
  if (!existsSync(f)) continue;
  const r = spawnSync(process.execPath, [join(ROOT, "tools/validate.mjs"), f], { encoding: "utf8" });
  const status = r.status === 0 ? "ready" : "planned";
  if (r.status !== 0) failed.push(l.id + "\n" + r.stdout.split("\n").filter((x) => x.startsWith("ERROR")).join("\n"));
  else ready++;
  const re = new RegExp(`(\\{"id":"${l.id}".*?"status":)"[a-z]+"`);
  src = src.replace(re, `$1"${status}"`);
}
writeFileSync(CP, src);
console.log(`${ready} lesson(s) ready.`);
if (failed.length) { console.log("Did not pass:\n" + failed.join("\n")); process.exit(1); }
