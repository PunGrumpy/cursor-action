# Plan 005: One command checks what the built action reports

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report. Do not improvise. When done, update the status row for this plan in `plans/README.md`, unless a reviewer dispatched you and told you they maintain the index.
>
> **Drift check (run first)**: `git diff --stat 8675298..HEAD -- .agents/skills/verify-cursor-action` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding. On a mismatch, treat it as a STOP condition. Expected differences that are not a mismatch: Plan 002 adds a `tool-calls` scenario to `scripts/sdk-stub.mjs`, a row to `SKILL.md`, and `features/tool-call-log.md`.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: LOW
- **Depends on**: `plans/002-defuse-workflow-commands-in-tool-log.md` (this plan checks its `tool-calls` scenario)
- **Category**: tests
- **Planned at**: commit `8675298`, 2026-11-29. Narrowed the same day: the step that runs the check in CI edits `.github/workflows/ci.yml`, which the token in use could not write. It moved to Plan 007.

## Why this matters

What consumers run is `dist/index.mjs`, started by a runner that sets `INPUT_*` variables and reads `GITHUB_OUTPUT`, the job summary, the log and the exit code. CI never runs that path to a result. The unit tests mock `@actions/core` and `@cursor/sdk` and never import `src/index.ts`, the file that turns a result into a passed or failed step. The `Integration` job runs the bundle on Ubuntu, Windows and macOS but stops at an authentication error by design. The repository already has a harness that drives the bundle with a scripted stand-in for the SDK, but a person has to run it and read the JSON. After this plan, one command asserts each scenario, so a regression in the outputs, the exit code, the log lines or the timeout handling of the shipped file is a failed check instead of a number someone has to notice. The driver also becomes able to run on Windows and to stop an action that never exits. Plan 007 then runs the command in the `Integration` job on all three operating systems.

## Current state

- `.agents/skills/verify-cursor-action/scripts/drive.mjs` spawns `node --import <stub hook> dist/index.mjs` with `INPUT_*` and `GITHUB_*` variables, captures the log, parses `GITHUB_OUTPUT`, and prints a JSON result. It was written on macOS. Two details stop it on Windows, and nothing stops it when the action never exits.

  Lines 48-56, the spawn:

  ```js
  const startedAt = Date.now();
  const child = spawn(
    process.execPath,
    [
      "--import",
      path.join(import.meta.dirname, "stub-sdk-hook.mjs"),
      path.join(repoRoot, "dist/index.mjs"),
    ],
  ```

  `--import` takes a module specifier. On Windows an absolute path such as `C:\...\stub-sdk-hook.mjs` is read as a URL with the scheme `c:` and Node refuses it. It must be a `file://` URL.

  Lines 9-10 and 86-90, the output parser:

  ```js
  const OUTPUT_ENTRY =
    /^(?<name>[\w-]+)<<(?<delimiter>\S+)\n(?<value>[\s\S]*?)\n\k<delimiter>$/gmu;
  ```

  ```js
  const outputs = Object.fromEntries(
    [...readFileSync(files.output, "utf-8").matchAll(OUTPUT_ENTRY)].map(
      ({ groups }) => [groups.name, groups.value]
    )
  );
  ```

  `@actions/core` writes `GITHUB_OUTPUT` with the platform line ending. On Windows that is `\r\n`, the pattern expects `\n`, and `outputs` comes back empty.

  Lines 82-84 and 96-104, the wait and the result:

  ```js
  const [exitCode] = await once(child, "close");
  const elapsedMs = Date.now() - startedAt;
  writeFileSync(files.log, log);
  ```

  ```js
  const result = {
    elapsedMs,
    evidenceDir,
    exitCode,
    outputs,
    scenario: values.scenario,
    stubEvents,
    timeoutSeconds: Number(values.timeout),
  };
  ```

  `once(child, "close")` waits forever if the action never exits.

  Lines 12-18, the options:

  ```js
  const { values } = parseArgs({
    options: {
      model: { default: "stub-model", type: "string" },
      scenario: { default: "finished", type: "string" },
      timeout: { default: "1", type: "string" },
    },
  });
  ```

- `.agents/skills/verify-cursor-action/scripts/sdk-stub.mjs` holds the scenarios: `finished`, `cancels`, `ignores-cancel`, `hung-cancel`, `model-error`, and after Plan 002 `tool-calls`. Each records the SDK calls the action makes (`create`, `send`, `cancel`, `dispose`) with a timestamp in `stub-events.jsonl`. Do not change this file.

- What each scenario produces today (measured on macOS, default `--timeout 1`):

  | Scenario | `exitCode` | `outputs.status` | Stub events | Seconds |
  | --- | --- | --- | --- | --- |
  | `finished` | 0 | `finished` (`summary` is `stub answer`) | create, send, dispose | 0.1 |
  | `tool-calls` | 0 | `finished` | create, send, dispose | 0.1 |
  | `cancels` | 1 | `cancelled` | create, send, cancel, dispose | 1.1 |
  | `model-error` (with `--model missing-model`) | 1 | `error` | create | 0.1 |
  | `hung-cancel` | 1 | `cancelled` | create, send, cancel, dispose | 11.1 |

  In `hung-cancel` the gap between the `cancel` and `dispose` events is about 10 000 ms. A past bug made it about 20 000 ms.

- The `integration` job in `.github/workflows/ci.yml` installs Node.js 24 and the action's runtime dependencies, and no Bun. Plan 007 will run the check there, so the scripts must need `node` only.

Conventions to match:

- The scripts are plain ES modules run by `node`. No dependencies beyond Node's standard library.
- Arrow-function constants, never `function` declarations. Object keys sorted alphabetically. Comments on their own line, never at the end of a code line. Regular expressions are top-level constants with the `u` flag and named groups. `bun run lint` checks these files too.
- `SKILL.md` and the `features/*.md` files use short declarative sentences.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Build (the drive runs `dist/`, not `src/`) | `bun run build` | exit 0, `dist/` unchanged |
| Lint | `bun run lint` | exit 0 |
| Fix formatting | `bun run format` | exit 0 |
| Tests | `bun run test` | all pass |
| One scenario | `node .agents/skills/verify-cursor-action/scripts/drive.mjs --scenario <name>` | prints a JSON result |
| All scenarios, asserted (after Step 2) | `node .agents/skills/verify-cursor-action/scripts/check.mjs` | five `ok` lines, exit 0 |

Node 22.15 or newer is required. The stub is installed with `module.registerHooks`.

## Scope

**In scope** (the only files you should modify):

- `.agents/skills/verify-cursor-action/scripts/drive.mjs`
- `.agents/skills/verify-cursor-action/scripts/check.mjs` (create)
- `.agents/skills/verify-cursor-action/SKILL.md`

**Out of scope** (do NOT touch, even though they look related):

- `src/` and `dist/`. This plan changes no shipped code.
- `.agents/skills/verify-cursor-action/scripts/sdk-stub.mjs` and `stub-sdk-hook.mjs`. No new scenarios here.
- Everything under `.github/`, and `README.md`. Running the check in CI is Plan 007.
- `__tests__/`. This is not a `bun test` suite. The CI job that will run it has no Bun.

## Git workflow

- Branch: `chore/check-built-action`
- Two commits, in this order, in the repo's conventional-commit style (for example `fix: resolve the verify evidence directory before starting the action`). Each file appears in exactly one commit:
  1. `fix: let the verify driver run on Windows and end an action that never exits`. Files: `scripts/drive.mjs`.
  2. `chore: add a check script that asserts each verify scenario`. Files: `scripts/check.mjs`, `SKILL.md`.
- No changeset. Tooling changes need none in this repo.
- No `Co-authored-by` trailer and no "Generated with" line in any commit message or pull-request text.
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: Make `drive.mjs` portable and unable to hang

Three edits in `.agents/skills/verify-cursor-action/scripts/drive.mjs`.

1. Pass the hook as a `file://` URL. Add `import { pathToFileURL } from "node:url";` to the imports, in alphabetical order by module name, and change the `--import` argument to:

   ```js
      pathToFileURL(path.join(import.meta.dirname, "stub-sdk-hook.mjs")).href,
   ```

2. Parse `GITHUB_OUTPUT` whatever the line ending. Read the file through `.replaceAll("\r\n", "\n")` before `matchAll`:

   ```js
   const outputs = Object.fromEntries(
     [
       ...readFileSync(files.output, "utf-8")
         .replaceAll("\r\n", "\n")
         .matchAll(OUTPUT_ENTRY),
     ].map(({ groups }) => [groups.name, groups.value])
   );
   ```

3. End a child that does not exit. Add an option `"kill-after": { default: "60", type: "string" }` to `parseArgs` (keys stay alphabetical, so it goes first). After the `spawn` call, start a timer that kills the child, and clear it once the child closes. Report whether it fired:

   ```js
   let killed = false;
   const killTimer = setTimeout(
     () => {
       killed = true;
       child.kill("SIGKILL");
     },
     Number(values["kill-after"]) * 1000
   );
   ```

   ```js
   const [exitCode] = await once(child, "close");
   clearTimeout(killTimer);
   ```

   Add `killed` to the `result` object, keeping its keys alphabetical.

**Verify**:

- `node .agents/skills/verify-cursor-action/scripts/drive.mjs --scenario finished` → JSON with `"exitCode": 0`, `"killed": false`, and `outputs.summary` equal to `stub answer`.
- `node .agents/skills/verify-cursor-action/scripts/drive.mjs --scenario hung-cancel --kill-after 3` → returns after about 3 seconds with `"killed": true` and `"exitCode": null`. This proves the timer works. `hung-cancel` needs 11 seconds to end on its own.
- `bun run lint` → exit 0.

### Step 2: Add `check.mjs`

Create `.agents/skills/verify-cursor-action/scripts/check.mjs`. It runs each scenario through `drive.mjs`, compares the result with what a workflow author relies on, prints one line per scenario, and exits 1 if any differs. Target shape. Adjust only what the linter requires:

```js
#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const drive = path.join(import.meta.dirname, "drive.mjs");
const evidenceRoot = mkdtempSync(path.join(tmpdir(), "cursor-action-check-"));

/**
 * What a workflow author relies on, per scenario. `log` is text the step log
 * must hold, `absent` is text it must not.
 */
const CASES = [
  {
    events: ["create", "send", "dispose"],
    exitCode: 0,
    outputs: { "exit-code": "0", status: "finished", summary: "stub answer" },
    scenario: "finished",
  },
  {
    absent: ["##[error]"],
    events: ["create", "send", "dispose"],
    exitCode: 0,
    log: ["read src/index.ts", "grep ## [error]stub"],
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
    log: ["Cannot use this model", "stub-model"],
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
```

`waited > expected.maxCancelToDisposeMs` is false when the case sets no limit or the scenario has no `cancel` event, because a comparison with `undefined` or `NaN` is false. If the linter objects to that, guard it with an explicit `expected.maxCancelToDisposeMs !== undefined` check.

Then document it in `.agents/skills/verify-cursor-action/SKILL.md`:

- In the "Drive" section, extend the usage line to `--scenario <name> [--timeout <seconds>] [--model <id>] [--kill-after <seconds>]` and add one sentence after the sentence about defaults: `` `--kill-after` defaults to `60`. A drive whose action is still alive after that many seconds kills it and reports `killed: true`. ``
- Add a new section between "Drive" and "Evidence":

  ````md
  ## Check

  ```sh
  node .agents/skills/verify-cursor-action/scripts/check.mjs
  ```
  ````

  It drives `finished`, `tool-calls`, `cancels`, `model-error` and `hung-cancel`, and compares each result with what a workflow author relies on: the exit code, the step outputs, the SDK calls in order, and lines the log must or must not hold. It prints `ok` or `FAIL` per scenario and exits `1` on any `FAIL`. It takes about fourteen seconds, eleven of them in `hung-cancel`.

  When you add a scenario to `sdk-stub.mjs`, add its expectations to `CASES` in `check.mjs`.

  ```

  ```

**Verify**:

- `bun run build && node .agents/skills/verify-cursor-action/scripts/check.mjs; echo "exit=$?"` → five lines starting with `ok`, one `Evidence:` line, `exit=0`.
- Show the check has teeth. Swap in the bundle from before Plan 002, run it, and restore:

  ```sh
  git show 8675298:dist/index.mjs > dist/index.mjs
  node .agents/skills/verify-cursor-action/scripts/check.mjs; echo "exit=$?"
  git checkout dist/index.mjs
  ```

  → `FAIL tool-calls` with the two problems `the log lacks "grep ## [error]stub"` and `the log holds "##[error]"`, the other four `ok`, and `exit=1`. After `git checkout`, `git status --porcelain dist/` prints nothing.

- `bun run lint` → exit 0.

### Step 3: Run the full gate

**Verify**, each must exit 0: `bun run typecheck`, `bun run lint`, `bun run test`, `bun run build` followed by `git status --porcelain dist/` printing nothing, and `node .agents/skills/verify-cursor-action/scripts/check.mjs`.

## Test plan

- `check.mjs` is the test. Step 2 shows it pass on the current bundle and fail on the bundle from before Plan 002.
- The Windows half of Step 1 cannot be run on a Mac. Plan 007 proves it when it runs the check in the `Integration` job on Ubuntu, Windows and macOS.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `node .agents/skills/verify-cursor-action/scripts/check.mjs` prints five `ok` lines and exits 0
- [ ] The same command exits 1 with `FAIL tool-calls` when `dist/index.mjs` is the version from commit `8675298`
- [ ] `drive.mjs --scenario hung-cancel --kill-after 3` reports `"killed": true`
- [ ] `bun run typecheck`, `bun run lint`, `bun run test`, `bun run build` exit 0, and `git status --porcelain -- src dist .github README.md` prints nothing
- [ ] `git status --porcelain` lists only files from the in-scope list
- [ ] `plans/README.md` status row updated (skip if the reviewer maintains the index)

## STOP conditions

Stop and report back (do not improvise) if:

- `scripts/sdk-stub.mjs` has no `tool-calls` scenario. Plan 002 has not landed and this plan cannot be completed as written.
- `drive.mjs` does not match the excerpts in "Current state".
- A scenario does not produce the values in the table under "Current state" on the unmodified bundle. Report the difference. Do not edit the expectations to match.
- The check needs a change under `src/` to pass.

## Maintenance notes

- Every new stub scenario needs a `CASES` entry, or CI does not cover it.
- `hung-cancel` costs eleven seconds per OS. If CI time matters more later, it is the one to drop, at the price of losing the guard on the single-grace-period fix.
- The timing bound (15 000 ms after `cancel`) is loose on purpose. The value it guards is 10 000 ms and the regression was 20 000 ms.
- A reviewer should check that both scripts run with `node` alone and import nothing outside Node's standard library, because the CI job that will run them installs only the action's runtime dependencies.
