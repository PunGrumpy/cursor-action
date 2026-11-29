# Plan 006: The step ends once the action is done

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report. Do not improvise. When done, update the status row for this plan in `plans/README.md`, unless a reviewer dispatched you and told you they maintain the index.
>
> **Drift check (run first)**: `git diff --stat 8675298..HEAD -- src/index.ts docs/content/behaviour.mdx .agents/skills/verify-cursor-action` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding. On a mismatch, treat it as a STOP condition. Expected differences that are not a mismatch: Plans 002, 003 and 004 edit other lines of `docs/content/behaviour.mdx`. Plan 002 adds a `tool-calls` scenario to `scripts/sdk-stub.mjs`. Plan 005 adds `--kill-after` to `scripts/drive.mjs` and creates `scripts/check.mjs`.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: `plans/005-drive-built-action-in-ci.md` (this plan needs its `--kill-after` option and adds a case to its `check.mjs`)
- **Category**: bug
- **Planned at**: commit `8675298`, 2026-11-29

## Why this matters

When the action has written its outputs and the job summary, nothing ends the Node.js process. Node exits only when no handle is left open. The action knowingly leaves some open: it gives up on the model-catalog request after ten seconds without aborting it, it gives up on a run that ignores cancellation, and it gives up on releasing the agent after fifteen seconds with only a warning. In each case a socket or child process the SDK still holds keeps the process alive, and the workflow step with it, until the request ends or the job's own timeout fires. The default job timeout is six hours. The `timeout` input is documented as a deadline, and the action already bounds every wait inside it. This plan bounds the last one: five seconds after the action is done, the process ends itself. A process that exits on its own is not delayed.

## Current state

- `src/index.ts` is the entry point of the bundle. The whole file today:

  ```ts
  import { endGroup, setFailed, startGroup } from "@actions/core";

  import { getInputs } from "./input";
  import { maskSecret, setOutputs } from "./output";
  import { runAgent } from "./runner";

  export const run = async (): Promise<void> => {
    try {
      const inputs = getInputs();
      maskSecret(inputs.apiKey);

      startGroup("🤖 Running cursor-agent");
      const result = await runAgent(inputs);
      endGroup();

      const outputs = await setOutputs(result);

      if (outputs.exitCode !== 0) {
        setFailed(
          `cursor-agent exited with code ${outputs.exitCode}. ` +
            `See the job summary for details.`
        );
      }
    } catch (error) {
      if (error instanceof Error) {
        setFailed(error.message);
      } else {
        setFailed(String(error));
      }
    }
  };

  run();
  ```

  `run` catches everything, so it never rejects. `setFailed` sets `process.exitCode` to `1`. `setOutputs` awaits the job-summary write and writes step outputs synchronously, so when `run()` settles everything a workflow reads is on disk.

- The places that leave a handle behind, in `src/runner.ts`. Do not change this file.
  - Lines 162-167: `fetchCatalog` races `Cursor.models.list({ apiKey })` against a timer and returns when the timer wins. The request is not aborted.
  - Lines 155-159: after the deadline, `settleRun` waits one grace period for the run and returns whether or not it stopped.
  - Lines 76-82: `disposeAgent` warns `The agent did not release its resources within ${timeoutMs}ms.` and returns.

- The harness in `.agents/skills/verify-cursor-action/` drives `dist/index.mjs` with a scripted stand-in for `@cursor/sdk`.
  - `scripts/sdk-stub.mjs` defines `finishedRun` and a `runs` table of scenarios. After Plans 002 and 005 the table is:

    ```js
    const runs = {
      cancels: cancellableRun,
      finished: finishedRun,
      "hung-cancel": () => unresponsiveRun(pending),
      "ignores-cancel": () => unresponsiveRun(() => Promise.resolve()),
      "tool-calls": () => finishedRun(toolCallEvents),
    };
    ```

    No scenario holds a handle open. A promise that never settles does not keep Node alive, so today every scenario exits by itself.

  - `scripts/drive.mjs` accepts `--kill-after <seconds>` (default `60`), kills an action that is still alive after that long, and reports `"killed": true`.
  - `scripts/check.mjs` holds a `CASES` array of expectations, one object per scenario, with keys `events`, `exitCode`, `outputs`, `scenario`, and optionally `log`, `absent`, `args`. It fails a case whose result has `killed: true`.

- `docs/content/behaviour.mdx`, section "The run", is a numbered list that ends with item 7:

  ```
  7. The agent is released (`Symbol.asyncDispose`), which shuts down the local executor the SDK started for the run.
  ```

Conventions to match:

- Arrow-function constants, never `function` declarations. `const` by default.
- Node built-ins are imported first, then a blank line, then packages, then a blank line, then local modules. See `src/runner.ts:1-17`.
- A constant with a non-obvious value gets a `/** */` line that says what it bounds. See `DEFAULT_CANCEL_GRACE_MS` in `src/runner.ts:21-22`.
- Comments sit on their own line. Object keys are sorted alphabetically.
- User-facing sentences are short and plain. No em dashes.
- `dist/index.mjs` is committed. Rebuild it with `bun run build` after any change under `src/`.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Typecheck | `bun run typecheck` | exit 0 |
| Lint | `bun run lint` | exit 0 |
| Fix formatting | `bun run format` | exit 0 |
| Tests | `bun run test` | all pass |
| Build | `bun run build` | exit 0, writes `dist/index.mjs` |
| One scenario | `node .agents/skills/verify-cursor-action/scripts/drive.mjs --scenario <name>` | prints a JSON result |
| All scenarios, asserted | `node .agents/skills/verify-cursor-action/scripts/check.mjs` | one `ok` line per scenario, exit 0 |
| Docs install / typecheck / build | `bun install --cwd docs --frozen-lockfile`, `bun run docs:typecheck`, `bun run docs:build` | exit 0 |

## Scope

**In scope** (the only files you should modify):

- `src/index.ts`
- `dist/index.mjs` (only by running `bun run build`)
- `.changeset/end-lingering-process.md` (create)
- `docs/content/behaviour.mdx` (one new list item)
- `.agents/skills/verify-cursor-action/scripts/sdk-stub.mjs`
- `.agents/skills/verify-cursor-action/scripts/check.mjs`
- `.agents/skills/verify-cursor-action/SKILL.md` (one table row)
- `.agents/skills/verify-cursor-action/features/run-and-outputs.md`

**Out of scope** (do NOT touch, even though they look related):

- `src/runner.ts`. Do not abort the catalog request, and do not put a deadline around `Agent.create` or `agent.send`. Those are separate findings, listed in `plans/README.md`.
- The body of `run` in `src/index.ts`. Only what happens after it settles changes.
- `__tests__/`. Importing `src/index.ts` runs the action, so no unit test imports it. The proof for this change is the driven bundle.
- `.agents/skills/verify-cursor-action/scripts/drive.mjs`.
- `.github/workflows/`. The `Integration` job already runs `check.mjs`.

## Git workflow

- Branch: `fix/end-lingering-process`
- Three commits, in this order, in the repo's conventional-commit style (for example `test: show a hung cancel doubles the wait after the deadline`, `fix: bound the wait after a timeout by one grace period`, `build: rebuild dist for the single cancel grace period`). The first commit is red on purpose: its check fails until the fix lands. Each file appears in exactly one commit:
  1. `test: show an open handle keeps the step alive`. Files: `scripts/sdk-stub.mjs`, `scripts/check.mjs`, `SKILL.md`, `features/run-and-outputs.md`.
  2. `fix: end the process once the action is done`. Files: `src/index.ts`, `.changeset/end-lingering-process.md`, `docs/content/behaviour.mdx`.
  3. `build: rebuild dist for the exit after the action is done`. Files: `dist/index.mjs`.
- No `Co-authored-by` trailer and no "Generated with" line in any commit message or pull-request text.
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: Add a scenario that leaves a handle open, and watch the action hang

In `.agents/skills/verify-cursor-action/scripts/sdk-stub.mjs`, add after `finishedRun`:

```js
const lingeringRun = () => {
  // Stands in for a socket or child process the SDK never closes.
  setInterval(() => undefined, 1000);
  return finishedRun();
};
```

and add the scenario to `runs`, keeping the keys alphabetical (it goes between `"ignores-cancel"` and `"tool-calls"`):

```js
  "lingering-handle": lingeringRun,
```

In `.agents/skills/verify-cursor-action/scripts/check.mjs`, add a case to `CASES` after the `finished` case:

```js
  {
    events: ["create", "send", "dispose"],
    exitCode: 0,
    log: ["Ending it."],
    outputs: { "exit-code": "0", status: "finished", summary: "stub answer" },
    scenario: "lingering-handle",
  },
```

In `.agents/skills/verify-cursor-action/SKILL.md`, add a row to the scenario table after the `finished` row:

```
| `lingering-handle` | Finishes like `finished`, and leaves a timer running the way an SDK socket that was never closed would. |
```

In the same file's "Check" section, add `lingering-handle` to the list of scenarios the check drives, and change "about fourteen seconds" to "about twenty seconds".

In `.agents/skills/verify-cursor-action/features/run-and-outputs.md`, add to "Sub-features":

```
- The process ends about five seconds after the action is done, even when the SDK leaves a handle open.
```

and add to "Driving it with drive.mjs", after the existing proof paragraph:

````
```sh
node .agents/skills/verify-cursor-action/scripts/drive.mjs --scenario lingering-handle
```

Proof: `killed` is `false`, `exitCode` is `0`, `elapsedMs` is a little over 5000, and `action.log` ends with "Ending it."
````

**Verify** that the scenario reproduces the problem on the current bundle:

```sh
bun run build
node .agents/skills/verify-cursor-action/scripts/drive.mjs --scenario lingering-handle --kill-after 15
```

→ returns after about 15 seconds with `"killed": true`, `"exitCode": null`, and `outputs.status` equal to `finished`. The outputs were written and the process never ended. Save this output. The reviewer wants to see the failing run.

### Step 2: End the process when the action is done

Rewrite the end of `src/index.ts`. Leave `run` exactly as it is. Add the `node:os` import first, a constant above `run`, and replace the final `run();` line:

```ts
import { EOL } from "node:os";

import { endGroup, setFailed, startGroup } from "@actions/core";

import { getInputs } from "./input";
import { maskSecret, setOutputs } from "./output";
import { runAgent } from "./runner";

/** How long a finished action may keep the process alive before it is ended. */
const EXIT_GRACE_MS = 5000;
```

```ts
/**
 * A handle the SDK never closed, such as a request nobody aborted, keeps Node
 * alive after the outputs are written, and the step with it. The timer is
 * unreferenced, so a process that exits on its own is not delayed.
 */
const endLingeringProcess = (): void => {
  const timer = setTimeout(() => {
    process.stdout.write(
      `The action finished ${EXIT_GRACE_MS}ms ago but the process is still alive. Ending it.${EOL}`,
      () => process.exit()
    );
  }, EXIT_GRACE_MS);
  timer.unref();
};

const main = async (): Promise<void> => {
  await run();
  endLingeringProcess();
};

main();
```

Three details are load-bearing. Keep them:

- `timer.unref()`. Without it every run would wait five seconds before exiting.
- `process.exit()` takes no argument. It then uses `process.exitCode`, which `setFailed` set to `1` for a failed run. Passing `0` would turn a failed step green.
- The exit happens in the callback of the write, so the line reaches the log before the process ends.

Create `.changeset/end-lingering-process.md` with exactly:

```md
---
"@pungrumpy/cursor-action": patch
---

The step now ends once the action is done. If the SDK left something running after the outputs were written, such as a request that never returned, the process stayed alive and the step with it. The action now ends its process five seconds after it finishes.
```

In `docs/content/behaviour.mdx`, add item 8 to the numbered list under "The run", directly after item 7:

```
8. The action ends its own process. If the SDK leaves something running after the outputs are written, the step still finishes about five seconds later.
```

**Verify**: `bun run typecheck` → exit 0. `bun run lint` → exit 0 (run `bun run format` first if it reports formatting).

### Step 3: Rebuild and watch the same scenario end

```sh
bun run build
VERIFY_EVIDENCE_DIR=/tmp/cursor-action-006-after node .agents/skills/verify-cursor-action/scripts/drive.mjs --scenario lingering-handle
tail -n 1 /tmp/cursor-action-006-after/action.log
node .agents/skills/verify-cursor-action/scripts/drive.mjs --scenario finished
```

→ the first drive prints `"killed": false`, `"exitCode": 0`, `outputs.status` `finished`, `outputs.summary` `stub answer`, and an `elapsedMs` between 5000 and 9000. The `tail` prints `The action finished 5000ms ago but the process is still alive. Ending it.` The `finished` drive prints an `elapsedMs` under 2000, which proves a normal run is not delayed.

### Step 4: Run the check

**Verify**: `node .agents/skills/verify-cursor-action/scripts/check.mjs; echo "exit=$?"` → one `ok` line per case including `ok   lingering-handle`, and `exit=0`.

### Step 5: Run the full gate

**Verify**, each must exit 0: `bun run typecheck`, `bun run lint`, `bun run test`, `bun run build` followed by a second `bun run build` and `git status --porcelain dist/` showing only `M dist/index.mjs`, `node .agents/skills/verify-cursor-action/scripts/check.mjs`, `bun install --cwd docs --frozen-lockfile`, `bun run docs:typecheck`, `bun run docs:build`.

## Test plan

- The reproduction is the `lingering-handle` scenario: killed after the limit on the old bundle (Step 1), exits by itself with code 0 on the new one (Step 3).
- `check.mjs` gains the case in Step 1, so the `Integration` CI job guards it on Ubuntu, Windows and macOS. That matters here: how a process flushes its output on exit differs per OS.
- No unit test. `src/index.ts` runs the action when imported, and the existing suites do not import it.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `drive.mjs --scenario lingering-handle` reports `"killed": false` and `"exitCode": 0`, with `elapsedMs` between 5000 and 9000
- [ ] `drive.mjs --scenario finished` reports `elapsedMs` under 2000
- [ ] `node .agents/skills/verify-cursor-action/scripts/check.mjs` prints `ok   lingering-handle` and exits 0
- [ ] `bun run typecheck`, `bun run lint`, `bun run test` exit 0
- [ ] `bun run build` exits 0 and a second run leaves `dist/index.mjs` unchanged
- [ ] `grep -c "process.exit()" dist/index.mjs` → `1`
- [ ] `bun run docs:typecheck` and `bun run docs:build` exit 0
- [ ] `git status --porcelain` lists only files from the in-scope list
- [ ] `plans/README.md` status row updated (skip if the reviewer maintains the index)

## STOP conditions

Stop and report back (do not improvise) if:

- `src/index.ts` does not match the excerpt in "Current state".
- `scripts/drive.mjs` has no `--kill-after` option or `scripts/check.mjs` does not exist. Plan 005 has not landed.
- In Step 1 the `lingering-handle` drive exits by itself on the unmodified bundle. The scenario does not reproduce the problem and the plan's premise needs a second look.
- After Step 3 any other scenario's `check.mjs` case fails, or `finished` takes more than two seconds.
- The linter rejects `process.exit()` or the write callback and `bun run format` does not resolve it.

## Maintenance notes

- This bounds what happens after `run()` settles. It does not bound `Agent.create` or `agent.send`, which still run outside the deadline. That gap is listed in `plans/README.md`.
- The exit code is not asserted for a failed run that also lingers. It rests on `process.exit()` using `process.exitCode`. A reviewer should confirm no argument is passed.
- If the SDK ever needs longer than five seconds for something useful after the run, such as flushing its local store, raise `EXIT_GRACE_MS` and the bounds in the feature doc together.
- The log line names the symptom on purpose. A user who sees it has an SDK handle leak worth reporting upstream.
