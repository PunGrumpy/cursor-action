#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const drive = path.join(import.meta.dirname, "drive.mjs");
const evidenceRoot = mkdtempSync(path.join(tmpdir(), "cursor-action-check-"));

const LINE_BREAK = /\r?\n/u;

/**
 * What a workflow author relies on, per scenario. `log` is text the step log
 * must hold, `absent` is text it must not, and `lines` maps a whole log line
 * to how many times it must appear. `summary` is text the job summary must
 * hold, and `noOutputs` means the step wrote no output at all. `name` labels
 * a case that drives the same scenario as another with different arguments.
 */
const CASES = [
  {
    absent: ["Ending it."],
    events: ["create", "send", "dispose"],
    exitCode: 0,
    log: ["::add-mask::verify-stub-key"],
    outputs: { "exit-code": "0", status: "finished", summary: "stub answer" },
    scenario: "finished",
    summary: [
      "Cursor Agent Run",
      "✅ Success",
      "Agent Response",
      "stub answer",
    ],
  },
  {
    events: ["create", "send", "dispose"],
    exitCode: 0,
    log: ["Ending it."],
    outputs: { "exit-code": "0", status: "finished", summary: "stub answer" },
    scenario: "lingering-handle",
  },
  {
    absent: ["##[error]"],
    events: ["create", "send", "dispose"],
    exitCode: 0,
    lines: {
      "grep ## [error]stub": 1,
      "read src/in": 0,
      "read src/index.ts": 1,
    },
    outputs: { "exit-code": "0", status: "finished" },
    scenario: "tool-calls",
  },
  {
    events: ["create", "send", "cancel", "dispose"],
    exitCode: 1,
    log: ["was cancelled"],
    outputs: { "exit-code": "1", status: "cancelled" },
    scenario: "cancels",
  },
  {
    args: ["--model", "missing-model"],
    events: ["create"],
    exitCode: 1,
    log: ["Cannot use this model", "- stub-model (Stub Model)"],
    outputs: { "exit-code": "1", status: "error" },
    scenario: "model-error",
    summary: ["Available models", "- stub-model (Stub Model)"],
  },
  {
    events: ["create", "send", "cancel", "dispose"],
    exitCode: 1,
    log: ["did not stop within 10000ms"],
    maxCancelToDisposeMs: 15_000,
    outputs: { "exit-code": "1", status: "cancelled" },
    scenario: "hung-cancel",
  },
  {
    absent: ["::add-mask::"],
    args: ["--timeout", "abc"],
    events: [],
    exitCode: 1,
    log: ["::error::Invalid 'timeout' value: 'abc'"],
    name: "invalid-input",
    noOutputs: true,
    outputs: {},
    scenario: "finished",
  },
  {
    absent: ["Models this API key can use"],
    events: ["create", "send", "dispose"],
    exitCode: 1,
    log: ["::warning::Agent execution failed: stub failure"],
    outputs: { "exit-code": "1", status: "error" },
    scenario: "run-error",
    summary: ["❌ Failed (exit 1)", "Agent Error (stderr)", "stub failure"],
  },
  {
    events: ["create", "send", "dispose"],
    exitCode: 1,
    log: ["Agent run ended with status 'expired'."],
    outputs: { "exit-code": "1", status: "expired" },
    scenario: "unknown-status",
  },
];

const atMs = (result, name) =>
  result.stubEvents.find(({ event }) => event === name)?.atMs;

const resultProblems = (expected, result) => {
  const problems = [];
  if (result.killed) {
    problems.push("the action did not exit and was killed");
  }
  if (result.exitCode !== expected.exitCode) {
    problems.push(
      `exit code is ${result.exitCode}, expected ${expected.exitCode}`
    );
  }
  for (const [name, value] of Object.entries(expected.outputs)) {
    if (result.outputs[name] !== value) {
      problems.push(
        `output ${name} is ${JSON.stringify(result.outputs[name])}, expected ${JSON.stringify(value)}`
      );
    }
  }
  const written = Object.keys(result.outputs);
  if (expected.noOutputs && written.length > 0) {
    problems.push(`outputs were written: ${written.join(", ")}`);
  }
  const events = result.stubEvents.map(({ event }) => event).join(", ");
  if (events !== expected.events.join(", ")) {
    problems.push(
      `SDK calls were ${events}, expected ${expected.events.join(", ")}`
    );
  }
  const waited = atMs(result, "dispose") - atMs(result, "cancel");
  if (waited > expected.maxCancelToDisposeMs) {
    problems.push(
      `waited ${waited}ms after cancel, expected at most ${expected.maxCancelToDisposeMs}ms`
    );
  }
  return problems;
};

const textProblems = (expected, log, jobSummary) => {
  const problems = [];
  for (const text of expected.log ?? []) {
    if (!log.includes(text)) {
      problems.push(`the log lacks ${JSON.stringify(text)}`);
    }
  }
  for (const text of expected.absent ?? []) {
    if (log.includes(text)) {
      problems.push(`the log holds ${JSON.stringify(text)}`);
    }
  }
  for (const text of expected.summary ?? []) {
    if (!jobSummary.includes(text)) {
      problems.push(`the job summary lacks ${JSON.stringify(text)}`);
    }
  }
  const logLines = log.split(LINE_BREAK);
  for (const [line, count] of Object.entries(expected.lines ?? {})) {
    const found = logLines.filter((entry) => entry === line).length;
    if (found !== count) {
      problems.push(
        `the log holds the line ${JSON.stringify(line)} ${found} times, expected ${count}`
      );
    }
  }
  return problems;
};

const labelOf = (expected) => expected.name ?? expected.scenario;

const check = (expected) => {
  const evidenceDir = path.join(evidenceRoot, labelOf(expected));
  const child = spawnSync(
    process.execPath,
    [drive, "--scenario", expected.scenario, ...(expected.args ?? [])],
    {
      encoding: "utf-8",
      env: { ...process.env, VERIFY_EVIDENCE_DIR: evidenceDir },
    }
  );
  if (child.status !== 0) {
    return [`drive.mjs exited with ${child.status}: ${child.stderr}`];
  }
  return [
    ...resultProblems(expected, JSON.parse(child.stdout)),
    ...textProblems(
      expected,
      readFileSync(path.join(evidenceDir, "action.log"), "utf-8"),
      readFileSync(path.join(evidenceDir, "step-summary.md"), "utf-8")
    ),
  ];
};

let failures = 0;
for (const expected of CASES) {
  const problems = check(expected);
  if (problems.length === 0) {
    console.log(`ok   ${labelOf(expected)}`);
  } else {
    failures += 1;
    console.log(`FAIL ${labelOf(expected)}\n  ${problems.join("\n  ")}`);
  }
}
console.log(`Evidence: ${evidenceRoot}`);
process.exitCode = failures === 0 ? 0 : 1;
