# Plan 003: The docs say what the agent actually loads from the checkout

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report. Do not improvise. When done, update the status row for this plan in `plans/README.md`, unless a reviewer dispatched you and told you they maintain the index.
>
> **Drift check (run first)**: `git diff --stat 8675298..HEAD -- docs/content/behaviour.mdx docs/content/reference.mdx SECURITY_MODEL.md .github/workflows/ci.yml` If any in-scope file changed since this plan was written, compare the "Current state" excerpts against the live code before proceeding. On a mismatch, treat it as a STOP condition. One expected difference: Plan 002 appends a sentence to list item 4 of `docs/content/behaviour.mdx`. That is not a mismatch for this plan.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: docs
- **Planned at**: commit `8675298`, 2026-11-29. Executed the same day without Step 3: the two `ci.yml` comments could not be committed with the token in use and moved to Plan 007. A review also added one fact the plan lacked: the SDK still honors a `.cursorignore` in the checkout, and the merged text says so.

## Why this matters

The docs and the security model say Cursor loads project rules, hooks and settings from the working directory. It does not. The action creates the agent with `Agent.create({ apiKey, local: { cwd }, model, ... })` and never passes `local.settingSources`. In `@cursor/sdk` 1.3.1 an omitted `settingSources` loads no settings layer at all: no project rules (`.cursor/rules`, `AGENTS.md`), no hooks, no skills, no MCP servers. Cursor's own SDK guidance says the same: ambient settings are not loaded by default and you opt in with `settingSources`. Two costs follow from the wrong text. A workflow author expects the repository's rules to steer a review and they silently do not. And the security model lists `.cursor/` hooks from a pull request as an attack channel that does not exist, which sends reviewers after the wrong risk. This plan corrects the text. It changes no behaviour.

A second, smaller error is fixed in the same pass: the reference page says `exit-code` is `1` whenever a run times out, but a run that finishes during the cancel grace period keeps exit code `0`.

## Current state

The code, which this plan does not change. `src/runner.ts:211-216`:

```ts
agent = await Agent.create({
  apiKey: inputs.apiKey,
  local: { cwd },
  model,
  ...toolRestrictionsFor(inputs.permissions),
});
```

The SDK's type for the option, `node_modules/@cursor/sdk/dist/esm/options.d.ts:186-192`:

```ts
    /**
     * Ambient Cursor settings layers to load from the local filesystem.
     * Local agents only. On cloud, `project` / `team` / `plugins` are
     * always on and `user` / `mdm` / `local` have no VM equivalent, so
     * this field is gated to the local shape.
     */
    settingSources?: SettingSource[];
```

`SettingSource` is `"project" | "user" | "team" | "mdm" | "plugins" | "all"`. The SDK's implementation treats `undefined` and `[]` the same way: every layer off.

The text to correct:

- `docs/content/behaviour.mdx:9`, list item 2 under "The run":

  ```
  2. The API key is registered with `::add-mask::` and removed from the environment that shell commands and hooks the agent runs inherit, so it does not show up in `env` output or in the agent's answer. This is not a sandbox. With `permissions: full` the agent runs as the same user and can still read the key from a parent process, for example through `/proc/<pid>/environ` on Linux.
  ```

- `docs/content/behaviour.mdx:44-46`, the last section of the file:

  ```
  ## Isolation

  The agent runs in `working-directory`, and Cursor loads project rules, hooks and settings from there. Point it somewhere outside the checkout when you want a run that the repository's own `.cursor/` configuration cannot influence.
  ```

- `SECURITY_MODEL.md:26`:

  ```
  - **Pull request content → agent**: the working tree (including `.cursor/` hooks and settings) and prompt text can come from an untrusted PR. The `permissions` input (`read-only` by default, `full` enables shell) is meant to bound what the agent can do.
  ```

- `SECURITY_MODEL.md:36`:

  ```
  - Inputs via env, read-only default, the API key is scrubbed from the environment after it is read.
  ```

- `.github/workflows/ci.yml:125-127`, in the `integration` job:

  ```yaml
  # Stay out of the checkout so this repo's own .cursor/ config and
  # hooks cannot influence the run.
  "INPUT_WORKING-DIRECTORY": ${{ runner.temp }}
  ```

- `.github/workflows/ci.yml:173-175`, in the `smoke-test` job:

  ```yaml
  # Run outside the checkout so this repo's own .cursor/ config and
  # hooks cannot influence the headless run.
  working-directory: ${{ runner.temp }}
  ```

- `docs/content/reference.mdx:50`:

  ```
  `exit-code` is `0` when the agent run finishes successfully. It is `1` when the run times out, cancels, or encounters an error.
  ```

  The code it describes, `src/runner.ts:264-268`, keeps exit code `0` and only warns when a run passes the timeout and still finishes while the cancel request is pending:

  ```ts
      } else if (timedOut) {
        warning(
          `Agent run exceeded the ${inputs.timeout}s timeout but finished while the cancel request was pending.`
        );
      }
  ```

  `docs/content/behaviour.mdx:18` already states this correctly. Do not change that line.

Conventions to match:

- Docs prose uses short declarative sentences, present tense, no em dashes, and backticks around identifiers. Read `docs/content/behaviour.mdx` once before writing to match its voice.
- `docs/content/reference.mdx` has a generated block between `{/* reference:start */}` and `{/* reference:end */}`. Line 50 is below that block. Never edit inside the markers.
- Workflow comments explain why a line exists, in one or two lines, wrapped at about 80 columns.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Lint (also checks formatting of `.md`, `.mdx`, `.yml`) | `bun run lint` | exit 0 |
| Fix formatting | `bun run format` | exit 0 |
| Reference drift | `bun run docs:reference && git status --porcelain README.md docs/content/reference.mdx` | only the edit this plan makes to `reference.mdx` |
| Docs install | `bun install --cwd docs --frozen-lockfile` | exit 0 |
| Docs typecheck | `bun run docs:typecheck` | exit 0 |
| Docs build | `bun run docs:build` | exit 0 |

## Scope

**In scope** (the only files you should modify):

- `docs/content/behaviour.mdx`
- `docs/content/reference.mdx` (line 50 only)
- `SECURITY_MODEL.md`
- `.github/workflows/ci.yml` (two comments only)

**Out of scope** (do NOT touch, even though they look related):

- Everything under `src/`, including the comment at `src/input.ts:18`. This plan changes no code and must not require a rebuild of `dist/`.
- `CHANGELOG.md`. It is history, and Changesets writes it.
- `README.md`. It makes no claim about hooks or project rules.
- Adding a `setting-sources` input or passing `settingSources` to the SDK. That is a product decision for the maintainer, not part of this plan.
- Any workflow line that is not one of the two comments.

## Git workflow

- Branch: `docs/no-ambient-cursor-settings`
- Two commits, in this order, in the repo's conventional-commit style (for example `docs: add a security model`):
  1. `docs: say the action loads no Cursor settings from the checkout`. Files: `docs/content/behaviour.mdx`, `SECURITY_MODEL.md`, `.github/workflows/ci.yml`.
  2. `docs: say a run that finishes during the cancel grace keeps exit code 0`. Files: `docs/content/reference.mdx`.
- No changeset. Docs-only and `.github/`-only changes need none in this repo.
- No `Co-authored-by` trailer and no "Generated with" line in any commit message or pull-request text.
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: Correct `docs/content/behaviour.mdx`

In list item 2 under "The run", replace `shell commands and hooks the agent runs inherit` with `shell commands the agent runs inherit`. Change nothing else in that item.

Replace the body of the `## Isolation` section (the single paragraph under the heading) with these two paragraphs:

```
The agent's tools read `working-directory`, and with `read-write` or `full` they also change it. Nothing in that directory configures the run. The action does not pass `settingSources` to the SDK, so the SDK loads no Cursor settings from the checkout or from the runner. Project rules in `.cursor/rules` and `AGENTS.md`, hooks, skills, and MCP servers are not applied. Put the conventions the agent should follow in the prompt.

The files the agent reads are still input to the model. A pull request can carry text written to steer it, so keep `permissions` at `read-only` for changes you do not trust.
```

**Verify**: `grep -c "hooks the agent runs" docs/content/behaviour.mdx` → `0`. `grep -c "settingSources" docs/content/behaviour.mdx` → `1`. `grep -c "Cursor loads project rules" docs/content/behaviour.mdx` → `0`.

### Step 2: Correct `SECURITY_MODEL.md`

Replace the "Pull request content → agent" bullet (line 26) with:

```
- **Pull request content → agent**: files in the working tree and the prompt text can come from an untrusted PR, so a file can carry text written to steer the model. The checkout's `.cursor/` settings are not a channel. The action leaves the SDK's `settingSources` unset, so no project rules, hooks, skills, or MCP servers are loaded. The `permissions` input (`read-only` by default, `full` enables shell) is meant to bound what the agent can do.
```

Replace the "Existing controls" bullet (line 36) with:

```
- Inputs via env, read-only default, the API key is scrubbed from the environment after it is read, and no Cursor settings are loaded from the checkout (`settingSources` is unset).
```

**Verify**: `grep -c "including \`.cursor/\` hooks" SECURITY_MODEL.md`→`0`. `grep -c "settingSources" SECURITY_MODEL.md`→`2`.

### Step 3: Correct the two workflow comments

In `.github/workflows/ci.yml`, `integration` job, replace the two comment lines above `"INPUT_WORKING-DIRECTORY": ${{ runner.temp }}` with one line at the same indentation:

```yaml
# The probe needs no repository, so it runs in an empty directory.
```

In the `smoke-test` job, replace the two comment lines above `working-directory: ${{ runner.temp }}` with one line at the same indentation:

```yaml
# The prompt needs no repository, so the agent runs in an empty directory.
```

**Verify**: `grep -c "hooks cannot influence" .github/workflows/ci.yml` → `0`. `git diff --stat -- .github/workflows/ci.yml` → `1 file changed, 2 insertions(+), 4 deletions(-)`. `bun -e 'Bun.YAML.parse(await Bun.file(".github/workflows/ci.yml").text()); console.log("ok")'` → `ok`.

### Step 4: Correct the `exit-code` sentence

In `docs/content/reference.mdx`, replace line 50 with:

```
`exit-code` is `0` when the agent run finishes. That includes a run that passes `timeout` and still finishes within the ten seconds the action waits after it asks the run to stop. It is `1` when the run is cancelled, does not stop in time, or ends with an error.
```

**Verify**: `grep -c "when the run times out, cancels" docs/content/reference.mdx` → `0`. `bun run docs:reference && git diff --stat -- README.md docs/content/reference.mdx` → only `docs/content/reference.mdx`, `1 insertion(+), 1 deletion(-)`.

### Step 5: Run the gate

**Verify**, each must exit 0: `bun run lint`, `bun install --cwd docs --frozen-lockfile`, `bun run docs:typecheck`, `bun run docs:build`. If `bun run lint` reports formatting, run `bun run format`, confirm with `git diff --stat` that it touched only in-scope files, and re-run `bun run lint`.

## Test plan

No code changes, so no new tests. The gate is the docs build, which fails on broken internal links, plus the grep checks in each step.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `git grep -n -i "hooks" -- docs/content SECURITY_MODEL.md .github/workflows/ci.yml` shows no line claiming hooks run, are loaded, or can influence a run. The `SECURITY_MODEL.md` and `behaviour.mdx` lines that say hooks are not loaded are expected. The `ci.yml` line about the pre-commit hook is expected.
- [ ] `git status --porcelain -- src dist` prints nothing (this plan changes no code)
- [ ] `bun run lint` exits 0
- [ ] `bun run docs:typecheck` and `bun run docs:build` exit 0
- [ ] `bun run docs:reference` leaves `README.md` unchanged and changes nothing in `docs/content/reference.mdx` beyond this plan's one-line edit
- [ ] `git status --porcelain` lists only files from the in-scope list
- [ ] `plans/README.md` status row updated (skip if the reviewer maintains the index)

## STOP conditions

Stop and report back (do not improvise) if:

- `src/runner.ts` passes `settingSources` to `Agent.create`. The premise of this plan would be false.
- The installed `@cursor/sdk` is not 1.3.1 (`node -p "require('./node_modules/@cursor/sdk/package.json').version"`). A different SDK may have a different default, and the claim must be re-checked before it is written down.
- Any text in "Current state" does not match the file.
- `bun run docs:build` fails for a reason other than your edit.

## Maintenance notes

- If the action ever passes `settingSources` (for example behind a new input), the Isolation section, the security-model bullet and the "Existing controls" bullet must change in the same pull request. With `"project"` enabled, hooks and stdio MCP servers in the checkout run commands on the runner.
- A reviewer should check the new sentences against `Agent.create` in `src/runner.ts`, not against memory of how the Cursor CLI behaves. The CLI loads project settings. The SDK does not unless asked.
- Deferred on purpose: the comment at `src/input.ts:18` still mentions hooks. It is accurate as a statement about inheritance and changing it would pull `src/` into a docs change.
