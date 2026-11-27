#!/usr/bin/env node
// Release gate: fails when artifacts/findings.json holds a confirmed critical/high finding.
// Exit codes: 0 pass, 1 blocking finding, 2 missing or malformed findings.json (fail closed).
import { appendFileSync } from "node:fs";
import { SEVERITIES, loadFindings } from "./findings-lib.mjs";

const BLOCKING = new Set(["critical", "high"]);

function summary(markdown) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (file) appendFileSync(file, markdown + "\n");
  console.log(markdown);
}

let findings;
try {
  findings = loadFindings("artifacts/findings.json");
} catch (err) {
  summary(`## Security release gate: ERROR\n\n${err.message}`);
  process.exit(2);
}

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
    lines.push(`| ${cell(f.id)} | ${f.severity} | ${cell(f.title)} | ${cell(`${f.path}:${f.line}`)} |`);
  }
}

summary(lines.join("\n"));
process.exit(blocking.length ? 1 : 0);
