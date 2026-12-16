#!/usr/bin/env node
// Builds the site from plays/ and plays/flags.json (spec 017 Addendum A3, the labs half): the flag records are checked, a play whose flag is off is
// left OUT of the output (absent, not hidden), and its link leaves the plays index. A hidden link to a deployed page is not "off".
//   node scripts/build-plays.mjs [--out dist-plays] [--check] [--today YYYY-MM-DD]
// --check validates only and writes nothing. Exit 1 on any problem. Overdue or soon-due rechecks are printed as warnings and never fail the build:
// a flag never flips on a date, a person re-dates it or flips it.
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const arg = (n, d) => { const i = process.argv.indexOf(n); return i > -1 ? process.argv[i + 1] : d; };
const out = path.resolve(root, arg("--out", "dist-plays"));
const checkOnly = process.argv.includes("--check");
const today = arg("--today", new Date().toISOString().slice(0, 10));
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (s) => typeof s === "string" && ISO.test(s) && new Date(s + "T00:00:00Z").toISOString().slice(0, 10) === s;
const day = (s) => Date.parse(s + "T00:00:00Z") / 86400000;

const flags = JSON.parse(fs.readFileSync(path.join(root, "plays/flags.json"), "utf8"));
const problems = [];
const bad = (f, m) => problems.push(`${f?.name ?? "?"}: ${m}`);
const names = new Set();
const KINDS = ["rough", "unverified-claim", "legal-unconfirmed", "paid-later", "existing"];
const TYPES = ["release", "experiment", "permission", "ops"];
for (const f of flags) {
  if (!/^[a-z0-9-]{1,40}$/.test(f.name ?? "")) bad(f, "bad name");
  else if (names.has(f.name)) bad(f, "duplicate name"); else names.add(f.name);
  if (!TYPES.includes(f.type)) bad(f, "bad type");
  if (!KINDS.includes(f.kind)) bad(f, "bad kind");
  if (!["free", "none"].includes(f.audience)) bad(f, "audience is free or none here (labs has no accounts)");
  const want = f.audience === "free" ? ["on", "on", "on", "on"] : ["off", "off", "off", "off"];
  if ([f.default, f.tiers?.free, f.tiers?.standard, f.tiers?.staff].join() !== [f.audience === "free" ? "on" : "off", ...want.slice(1)].join()) bad(f, "default and tiers disagree with audience");
  if (!f.owner) bad(f, "owner is required");
  if (!f.guards?.kind || !f.guards?.ref) bad(f, "a flag with no guard does not ship");
  if (!f.why || f.why.length < 10) bad(f, "why is one plain sentence");
  if (!f.flipsWhen || f.flipsWhen.length < 5) bad(f, "flipsWhen is required");
  if (!isDate(f.setOn)) bad(f, "setOn must be an ISO date");
  if (f.recheckBy !== undefined && !isDate(f.recheckBy)) bad(f, "recheckBy must be an ISO date");
  const needs = f.audience !== "free" || ["legal-unconfirmed", "paid-later", "unverified-claim"].includes(f.kind) || f.type === "release" || f.type === "experiment";
  if (needs && !f.recheckBy) bad(f, "recheckBy is required");
  if (f.recheckBy && f.setOn && f.recheckBy <= f.setOn) bad(f, "recheckBy must be after setOn");
  if (f.kind === "legal-unconfirmed" && f.audience !== "none" && !(f.decision && f.decision.length > 20)) bad(f, "a legal flag that is on names the decision that allowed it");
  if (!f.offTest) bad(f, "a flag with no off-state test does not ship");
}
// Every play folder has a record, and every record's play has a folder.
const folders = fs.readdirSync(path.join(root, "plays"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
const rowPlays = flags.filter((f) => f.play).map((f) => f.play);
for (const d of folders) if (!rowPlays.includes(d)) problems.push(`plays/${d}: no row in plays/flags.json`);
for (const p of rowPlays) if (!folders.includes(p)) problems.push(`flags.json names play "${p}" but plays/${p}/ does not exist`);
if (problems.length) { console.error("flags.json problems:\n- " + problems.join("\n- ")); process.exit(1); }

for (const f of flags.filter((x) => x.recheckBy)) {
  const d = day(f.recheckBy) - day(today);
  if (d < 0) console.warn(`warning: ${f.name} is ${-d} days past its recheck (${f.recheckBy}); owner ${f.owner}`);
  else if (d <= 7) console.warn(`warning: ${f.name} is due for a recheck in ${d} days (${f.recheckBy}); owner ${f.owner}`);
}
const off = flags.filter((f) => f.play && f.audience === "none");
const leaderboardOff = flags.some((f) => f.name === "labs-leaderboard" && f.audience === "none");
if (checkOnly) { console.log(`flags.json ok: ${flags.length} flags, ${off.length} play(s) off`); process.exit(0); }

fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(path.join(root, "plays"), out, { recursive: true, filter: (src) => {
  const rel = path.relative(path.join(root, "plays"), src);
  if (rel === "flags.json") return false; // the records are for the team; the site does not need them
  return !off.some((f) => rel === f.play || rel.startsWith(f.play + path.sep));
} });
// The plays index loses the link of every play that is off (and the leaderboard link when it is off): the list is rendered from the records.
let html = fs.readFileSync(path.join(out, "index.html"), "utf8");
const drop = (href) => {
  const re = new RegExp(`\\s*<li>\\s*<a [^>]*href="${href.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}"[\\s\\S]*?</li>`, "g");
  const before = html;
  html = html.replace(re, "");
  if (before === html) throw new Error(`index.html has no list item for ${href}`);
};
for (const f of off) drop(`./${f.play}/`);
if (leaderboardOff) drop("https://jev.matchstick.trading");
fs.writeFileSync(path.join(out, "index.html"), html);
console.log(`built ${path.relative(root, out)}: ${folders.length - off.length} of ${folders.length} plays${leaderboardOff ? ", leaderboard link off" : ""}`);
