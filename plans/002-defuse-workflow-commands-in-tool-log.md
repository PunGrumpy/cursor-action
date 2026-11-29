# Plan 002: Tool-call log lines cannot issue workflow commands

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report. Do not improvise. When done, update the status row for this plan in `plans/README.md`, unless a reviewer dispatched you and told you they maintain the index.
>
> **Drift check (run first)**: `git diff --stat 8675298..HEAD -- src/progress.ts __tests__/progress.test.ts docs/content/behaviour.mdx .agents/skills/verify-cursor-action` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding. On a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: security
- **Planned at**: commit `8675298`, 2026-11-29

## Why this matters

The action prints one line per tool call the agent makes, such as `grep TODO`. The text after the tool name is an argument the model chose. A pull request can carry text written to steer the model, so that argument is attacker-influenced. The GitHub Actions runner reads workflow commands from the step log in two forms: `::name::` at the start of a line, and the older `##[name]` anywhere in a line. A logged argument that contains `##[error]`, `##[add-mask]`, or `##[stop-commands]` is therefore executed by the runner as a command. That lets pull-request text raise fake annotations on the run, mask strings in the rest of the job's log, or stop the runner from processing the action's own commands. After this plan, a logged line carries neither form.

## Current state

- `src/progress.ts` builds the log line. `toolCallLine` is its only export.
- `src/runner.ts:221-227` prints the line with `info(line)` from `@actions/core`, which writes it to stdout unchanged. Do not change this file.
- `__tests__/progress.test.ts` tests `toolCallLine` directly.
- `.agents/skills/verify-cursor-action/` drives the built `dist/index.mjs` with a scripted stand-in for `@cursor/sdk`. Its `scripts/sdk-stub.mjs` has no scenario that emits a tool call.

`src/progress.ts:36-60` today:

```ts
const targetOf = (name: string, args: unknown): string => {
  const target = rawTarget(name, args).replace(WHITESPACE, " ").trim();
  return target.length > MAX_TARGET_LENGTH
    ? `${target.slice(0, MAX_TARGET_LENGTH)}…`
    : target;
};

const reportsError = (result: unknown): boolean =>
  typeof result === "object" &&
  result !== null &&
  Reflect.get(result, "status") === "error";

/**
 * One log line per finished tool call. Running events are skipped because the
 * server can stream them while the model is still writing the arguments.
 */
export const toolCallLine = (event: SDKMessage): string | undefined => {
  if (event.type !== "tool_call" || event.status === "running") {
    return undefined;
  }
  const failed = event.status === "error" || reportsError(event.result);
  return [event.name, targetOf(event.name, event.args), failed ? "failed" : ""]
    .filter((part) => part !== "")
    .join(" ");
};
```

`.agents/skills/verify-cursor-action/scripts/sdk-stub.mjs:30-56` today:

```js
const answerEvent = {
  message: { content: [{ text: "stub answer", type: "text" }] },
  type: "assistant",
};

const finishedRun = () => {
  const events = [answerEvent];
  return {
    cancel: () => Promise.resolve(record("cancel")),
    stream: () =>
      iterate(() =>
        Promise.resolve(
          events.length > 0
            ? { done: false, value: events.shift() }
            : { done: true, value: undefined }
        )
      ),
    supports: supportsCancel,
    wait: () =>
      Promise.resolve({
        durationMs: 5,
        id: "run-stub",
        result: "stub answer",
        status: "finished",
      }),
  };
};
```

and lines 89-94:

```js
const runs = {
  cancels: cancellableRun,
  finished: finishedRun,
  "hung-cancel": () => unresponsiveRun(pending),
  "ignores-cancel": () => unresponsiveRun(() => Promise.resolve()),
};
```

How the runner parses a log line (from `actions/runner`, `src/Runner.Common/ActionCommand.cs`): `TryParseV2` trims leading whitespace and requires the line to start with `::`. `TryParse` finds `##[` with `IndexOf`, so it matches anywhere in the line.

Repo conventions to match:

- Arrow-function constants, never `function` declarations. `const` by default.
- Regular expressions are top-level constants with the `u` flag and named capture groups. See `WHITESPACE` in `src/progress.ts:19` and `OUTPUT_ENTRY` in `.agents/skills/verify-cursor-action/scripts/drive.mjs:9`.
- Comments sit on their own line. The linter rejects a comment at the end of a code line.
- A `/** */` comment explains why, not what. See the comment above `toolCallLine`.
- Object keys are sorted alphabetically.
- Tests use `bun:test` with `describe` and `it`. See the existing cases in `__tests__/progress.test.ts`.
- Docs use short declarative sentences and no em dashes.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Typecheck | `bun run typecheck` | exit 0, no errors |
| Lint | `bun run lint` | exit 0 |
| Fix formatting | `bun run format` | exit 0 |
| Tests | `bun run test` | all pass |
| One test file | `bun test __tests__/progress.test.ts` | all pass |
| Build | `bun run build` | exit 0, writes `dist/index.mjs` |
| Docs install | `bun install --cwd docs --frozen-lockfile` | exit 0 |
| Docs typecheck | `bun run docs:typecheck` | exit 0 |
| Docs build | `bun run docs:build` | exit 0 |
| Drive the bundle | `node .agents/skills/verify-cursor-action/scripts/drive.mjs --scenario <name>` | prints a JSON result |

## Scope

**In scope** (the only files you should modify):

- `src/progress.ts`
- `__tests__/progress.test.ts`
- `dist/index.mjs` (only by running `bun run build`)
- `.changeset/defuse-tool-log-commands.md` (create)
- `docs/content/behaviour.mdx` (one sentence)
- `.agents/skills/verify-cursor-action/scripts/sdk-stub.mjs`
- `.agents/skills/verify-cursor-action/SKILL.md` (one table row)
- `.agents/skills/verify-cursor-action/features/tool-call-log.md` (create)
- `.agents/skills/verify-cursor-action/features/README.md` (one list entry)

**Out of scope** (do NOT touch, even though they look related):

- `src/runner.ts`. The `info(line)` call stays as it is. The fix belongs where the line is built.
- `src/output.ts`. The job summary and `GITHUB_OUTPUT` are not log sinks and are already safe.
- The catalog listing printed by `describeAvailableModels` in `src/runner.ts`. Its text comes from Cursor's API, not from the model.
- `CHANGELOG.md`. Changesets writes it at release time.
- `.agents/skills/verify-cursor-action/scripts/drive.mjs`.

## Git workflow

- Branch: `fix/tool-log-workflow-commands`
- Four commits, in this order. Messages follow the repo's conventional-commit style, for example `fix: bound the wait after a timeout by one grace period` and `build: rebuild dist for the single cancel grace period`.
  1. `test: show a tool argument can carry a workflow command into the log`. Files: `__tests__/progress.test.ts`.
  2. `fix: keep tool-call log lines from issuing workflow commands`. Files: `src/progress.ts`, `.changeset/defuse-tool-log-commands.md`, `docs/content/behaviour.mdx`.
  3. `build: rebuild dist for the defused tool-call lines`. Files: `dist/index.mjs`.
  4. `chore: add a tool-calls scenario to the verify-cursor-action stub`. Files: everything under `.agents/skills/verify-cursor-action/`.
- No `Co-authored-by` trailer and no "Generated with" line in any commit message or pull-request text.
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: Add the failing tests

In `__tests__/progress.test.ts`, add these three cases inside the existing `describe("toolCallLine", ...)` block, after the case named `"marks an event with error status as failed"`:

```ts
it("breaks a legacy workflow command inside an argument", () => {
  expect(toolCallLine(toolCall("grep", { pattern: "##[error]boom" }))).toBe(
    "grep ## [error]boom"
  );
});

it("breaks every legacy command prefix in the line", () => {
  const command = "echo '##[add-mask]a' '###[warning]b'";
  expect(toolCallLine(toolCall("shell", { command }))).toBe(
    "shell echo '## [add-mask]a' '### [warning]b'"
  );
});

it.each([
  ["::error::boom", ": :error::boom"],
  ["  ::warning::boom", "  : :warning::boom"],
])("keeps the line from starting with the command %s", (name, expected) => {
  expect(toolCallLine(toolCall(name))).toBe(expected);
});
```

**Verify**: `bun test __tests__/progress.test.ts` → exactly 4 new tests fail (the `it.each` case counts twice) and the 14 existing ones pass. Save this output. The reviewer wants to see the red run.

### Step 2: Defuse the line in `src/progress.ts`

Add two constants next to `WHITESPACE` (keep them top-level):

```ts
const LEGACY_COMMAND_PREFIX = "##[";
const LEADING_COMMAND = /^(?<indent>\s*)::/u;
```

Add this function above `toolCallLine`:

```ts
/**
 * The runner reads workflow commands from the step log: `::name::` at the
 * start of a line, and the older `##[name]` anywhere in one. The model picks
 * tool arguments, so a logged line must carry neither.
 */
const withoutWorkflowCommands = (line: string): string =>
  line
    .replaceAll(LEGACY_COMMAND_PREFIX, "## [")
    .replace(LEADING_COMMAND, "$<indent>: :");
```

Change the `return` of `toolCallLine` so the joined line passes through it:

```ts
return withoutWorkflowCommands(
  [event.name, targetOf(event.name, event.args), failed ? "failed" : ""]
    .filter((part) => part !== "")
    .join(" ")
);
```

Change nothing else in the file.

**Verify**: `bun test __tests__/progress.test.ts` → all 18 pass. Then `bun run typecheck` → exit 0.

### Step 3: Say it in the docs and add the changeset

In `docs/content/behaviour.mdx`, list item 4 under "The run" ends with `Arguments are shortened to 160 characters, and file contents and tool results are never printed.` Append one sentence to that same list item:

```
A line cannot issue a workflow command: `##[` in an argument is printed as `## [`.
```

Create `.changeset/defuse-tool-log-commands.md` with exactly:

```md
---
"@pungrumpy/cursor-action": patch
---

Tool-call lines in the step log can no longer be read as workflow commands. The model chooses tool arguments, and an argument containing `##[`, the runner's older command prefix, reached the log unchanged. It is now printed as `## [`.
```

**Verify**: `bun run lint` → exit 0. If it reports formatting, run `bun run format` and re-run `bun run lint`.

### Step 4: Rebuild the bundle

Run `bun run build`.

**Verify**: `git status --porcelain dist/` → shows `M dist/index.mjs`. `grep -c "withoutWorkflowCommands" dist/index.mjs` → `2` or more.

### Step 5: Add a `tool-calls` scenario to the verify stub

In `.agents/skills/verify-cursor-action/scripts/sdk-stub.mjs`:

1. Let `finishedRun` take the events it streams. Replace its first two lines:

   ```js
   const finishedRun = (stream = [answerEvent]) => {
     const events = [...stream];
   ```

   The rest of the function stays as it is.

2. Add, directly after `finishedRun`:

   ```js
   const toolCall = (name, args, status = "completed") => ({
     args,
     call_id: `call-${name}`,
     name,
     status,
     type: "tool_call",
   });

   const toolCallEvents = [
     toolCall("read", { path: "src/in" }, "running"),
     toolCall("read", { path: "src/index.ts" }),
     toolCall("grep", { pattern: "##[error]stub" }),
     answerEvent,
   ];
   ```

3. Add the scenario as the last key of `runs`:

   ```js
     "tool-calls": () => finishedRun(toolCallEvents),
   ```

In `.agents/skills/verify-cursor-action/SKILL.md`, add a row to the scenario table, after the `finished` row:

```
| `tool-calls` | Streams a running and a completed `read` call, then a `grep` call whose pattern holds a workflow command, and finishes. |
```

Create `.agents/skills/verify-cursor-action/features/tool-call-log.md`, modelled on `features/run-and-outputs.md`:

````md
# Tool-call log

## Sub-features

- One log line per finished tool call, such as `read src/index.ts`.
- A call that is still running prints nothing.
- An argument cannot issue a workflow command. `##[` is printed as `## [`.

## How to get to it (user POV)

A workflow author opens the step log of a run and reads what the agent did.

## Driving it with drive.mjs

```sh
node .agents/skills/verify-cursor-action/scripts/drive.mjs --scenario tool-calls
```
````

Proof: `action.log` holds `read src/index.ts` once and `grep ## [error]stub`. It does not hold `##[error]`.

## Gotchas

- The stub sends the `read` call twice, first as `running` with a cut-off path. Only the completed one is logged.

```

In `.agents/skills/verify-cursor-action/features/README.md`, add after the `run-and-outputs.md` entry:

```

- [tool-call-log.md](tool-call-log.md) covers the line printed for each tool call.

````

**Verify**, with a fixed evidence directory so the paths are known:

```sh
VERIFY_EVIDENCE_DIR=/tmp/cursor-action-002-after node .agents/skills/verify-cursor-action/scripts/drive.mjs --scenario tool-calls
grep -c "^read src/index.ts$" /tmp/cursor-action-002-after/action.log
grep -c "^grep ## \[error\]stub$" /tmp/cursor-action-002-after/action.log
grep -c "##\[error\]" /tmp/cursor-action-002-after/action.log
````

→ the JSON has `"exitCode": 0` and `"status": "finished"`. The three `grep -c` lines print `1`, `1`, `0`.

Then show the same drive failing on the bundle from before the fix, and restore the new bundle:

```sh
cp dist/index.mjs /tmp/cursor-action-002-new.mjs
git show 8675298:dist/index.mjs > dist/index.mjs
VERIFY_EVIDENCE_DIR=/tmp/cursor-action-002-before node .agents/skills/verify-cursor-action/scripts/drive.mjs --scenario tool-calls
grep -c "##\[error\]" /tmp/cursor-action-002-before/action.log
cp /tmp/cursor-action-002-new.mjs dist/index.mjs
```

→ the `grep -c` prints `1`. After the last line, `bun run build && git status --porcelain dist/` must still show only `M dist/index.mjs`.

### Step 6: Run the full gate

**Verify**, each must exit 0: `bun run typecheck`, `bun run lint`, `bun run test`, `bun run build`, then `bun install --cwd docs --frozen-lockfile`, `bun run docs:typecheck`, `bun run docs:build`.

## Test plan

- New unit tests in `__tests__/progress.test.ts`: a legacy command inside an argument, several legacy prefixes in one line including a `###[` run, and a line that would start with `::` with and without leading whitespace. Pattern: the existing cases in the same file.
- Bundle-level check: the `tool-calls` scenario, driven before and after the fix as in Step 5.
- Verification: `bun run test` → all pass, 4 more than before this plan (111 if the baseline was 107).

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `bun run typecheck` exits 0
- [ ] `bun run lint` exits 0
- [ ] `bun run test` exits 0 and includes the 4 new passing tests
- [ ] `bun run build` exits 0 and leaves `git status --porcelain dist/` empty when run a second time
- [ ] `bun run docs:typecheck` and `bun run docs:build` exit 0
- [ ] The `tool-calls` drive prints `"exitCode": 0`, and its `action.log` has `grep ## [error]stub` and no `##[error]`
- [ ] `git status --porcelain` lists only files from the in-scope list
- [ ] `plans/README.md` status row updated (skip if the reviewer maintains the index)

## STOP conditions

Stop and report back (do not improvise) if:

- `src/progress.ts` or `sdk-stub.mjs` does not match the excerpts in "Current state".
- An existing test in `__tests__/progress.test.ts` or `__tests__/runner.test.ts` fails after Step 2. The change must not alter any line that holds no `##[` and does not start with `::`.
- `bun run lint` rejects the named capture group or the replacement string and `bun run format` does not resolve it.
- The fix appears to need a change in `src/runner.ts`.

## Maintenance notes

- Any new place that prints model-chosen or tool-supplied text with `info()` needs the same treatment. `warning()` and `setFailed()` are safe: the toolkit escapes their data and the line starts with the action's own command.
- The neutral form `## [` is visible on purpose. A reviewer should reject a zero-width character here.
- Deferred: the catalog listing in `describeAvailableModels` prints text from Cursor's API unfiltered. It was left alone because the source is the vendor, not the model.
