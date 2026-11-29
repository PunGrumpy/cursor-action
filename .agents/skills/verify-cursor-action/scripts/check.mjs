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
 * to how many times it must appear.
 */
const CASES = [
  {
    absent: ["Ending it."],
    events: ["create", "send", "dispose"],
    exitCode: 0,
    outputs: { "exit-code": "0", status: "finished", summary: "stub answer" },
    scenario: "finished",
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
  },
  {
    events: ["create", "send", "cancel", "dispose"],
    exitCode: 1,
    log: ["did not stop within 10000ms"],
    maxCancelToDisposeMs: 15_000,
    outputs: { "exit-code": "1", status: "cancelled" },
    scenario: "hung-cancel",
  },
];

const atMs = (result, name) =>
  result.stubEvents.find(({ event }) => event === name)?.atMs;

const problemsOf = (expected, result, log) => {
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
  const events = result.stubEvents.map(({ event }) => event).join(", ");
  if (events !== expected.events.join(", ")) {
    problems.push(
      `SDK calls were ${events}, expected ${expected.events.join(", ")}`
    );
  }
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
  const logLines = log.split(LINE_BREAK);
  for (const [line, count] of Object.entries(expected.lines ?? {})) {
    const found = logLines.filter((entry) => entry === line).length;
    if (found !== count) {
      problems.push(
        `the log holds the line ${JSON.stringify(line)} ${found} times, expected ${count}`
      );
    }
  }
  const waited = atMs(result, "dispose") - atMs(result, "cancel");
  if (waited > expected.maxCancelToDisposeMs) {
    problems.push(
      `waited ${waited}ms after cancel, expected at most ${expected.maxCancelToDisposeMs}ms`
    );
  }
  return problems;
};

const check = (expected) => {
  const evidenceDir = path.join(evidenceRoot, expected.scenario);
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
  return problemsOf(
    expected,
    JSON.parse(child.stdout),
    readFileSync(path.join(evidenceDir, "action.log"), "utf-8")
  );
};

let failures = 0;
for (const expected of CASES) {
  const problems = check(expected);
  if (problems.length === 0) {
    console.log(`ok   ${expected.scenario}`);
  } else {
    failures += 1;
    console.log(`FAIL ${expected.scenario}\n  ${problems.join("\n  ")}`);
  }
}
console.log(`Evidence: ${evidenceRoot}`);
process.exitCode = failures === 0 ? 0 : 1;
