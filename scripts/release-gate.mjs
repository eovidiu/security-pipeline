#!/usr/bin/env node
// Release gate: fails when artifacts/findings.json holds a confirmed critical/high finding.
// Exit codes: 0 pass, 1 blocking finding, 2 missing or malformed findings.json (fail closed).
import { appendFileSync, readFileSync } from "node:fs";

const FINDINGS_PATH = "artifacts/findings.json";
const BLOCKING = new Set(["critical", "high"]);
const SEVERITIES = ["critical", "high", "medium", "low", "informational"];
const STATUSES = new Set(["confirmed", "needs_validation", "rejected"]);

function summary(markdown) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (file) appendFileSync(file, markdown + "\n");
  console.log(markdown);
}

function fail(message) {
  summary(`## Security release gate: ERROR\n\n${message}`);
  process.exit(2);
}

let findings;
try {
  findings = JSON.parse(readFileSync(FINDINGS_PATH, "utf8"));
} catch (err) {
  fail(`Cannot read \`${FINDINGS_PATH}\`: ${err.message}`);
}
if (!Array.isArray(findings)) fail(`\`${FINDINGS_PATH}\` must be a JSON array of findings.`);

findings.forEach((f, i) => {
  if (!f || typeof f !== "object") fail(`Finding #${i} is not an object.`);
  if (!STATUSES.has(f.status)) fail(`Finding #${i} has invalid status ${JSON.stringify(f.status)}.`);
  if (!SEVERITIES.includes(f.severity)) fail(`Finding #${i} has invalid severity ${JSON.stringify(f.severity)}.`);
});

const blocking = findings.filter((f) => f.status === "confirmed" && BLOCKING.has(f.severity));
const cell = (v) => String(v ?? "").replaceAll("|", "\\|").replaceAll("\n", " ");

const counts = SEVERITIES.map((sev) => {
  const ofSev = findings.filter((f) => f.severity === sev);
  const n = (status) => ofSev.filter((f) => f.status === status).length;
  return `| ${sev} | ${n("confirmed")} | ${n("needs_validation")} | ${n("rejected")} |`;
});

const lines = [
  `## Security release gate: ${blocking.length ? "FAILED" : "PASSED"}`,
  "",
  "| Severity | Confirmed | Needs validation | Rejected |",
  "|---|---|---|---|",
  ...counts,
];

if (blocking.length) {
  lines.push("", "### Blocking findings", "", "| ID | Severity | Title | Location |", "|---|---|---|---|");
  for (const f of blocking) {
    const loc = f.file ? `${f.file}${f.line ? `:${f.line}` : ""}` : "";
    lines.push(`| ${cell(f.id)} | ${f.severity} | ${cell(f.title)} | ${cell(loc)} |`);
  }
}

summary(lines.join("\n"));
process.exit(blocking.length ? 1 : 0);
