# Plan 014: The docs say what happens on fork pull requests, what `exit-code` means, how to set up the docs site, and where the job token sits

> **Executor instructions**: Follow this plan step by step. Run every verification command and confirm the expected result before moving to the next step. If anything in the "STOP conditions" section occurs, stop and report. Do not improvise. When done, update the status row for this plan in `plans/README.md`, unless a reviewer dispatched you and told you they maintain the index.
>
> **Drift check (run first)**: `git diff --stat a659233..HEAD -- action.yml README.md docs/content/examples.mdx docs/content/troubleshooting.mdx docs/content/behaviour.mdx docs/content/reference.mdx SECURITY_MODEL.md .github/CONTRIBUTING.md` Other plans of the same batch edit some of these files in other places: the `npm ci` line of `action.yml`, one phrase in list item 5 and one in "Why it installs" of `behaviour.mdx`, two sentences under "Outputs" in `reference.mdx`, and one bullet under "CI and release notes" in `README.md`. Those are expected. For anything else, compare the "Current state" excerpts against the live files, and on a mismatch treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: docs
- **Planned at**: commit `a659233`, 2026-12-18

## Why this matters

Four places where the documentation sends a reader the wrong way.

1. **Fork pull requests.** The review example says the comment step fails on a fork because the token is read-only. The agent step fails first: GitHub gives workflows from forks (and from Dependabot) no repository secrets, `api-key` is empty, and the action stops with `Input required and not supplied: api-key`. Someone debugging by the docs looks at the wrong step.
2. **`exit-code`.** `action.yml` describes it as "Exit code from the cursor-agent process". There is no such process. The code sets `0` or `1` itself. The examples page says it "only reports whether the SDK call succeeded", which leaves out timeouts and cancellations. And nothing says that a failed step's outputs can only be read by a later step that runs anyway, or that no output exists when an input is invalid.
3. **Contributor setup.** The README tells contributors to run `bun run docs:dev` and notes that the root install does not cover `docs/`, without giving the command that does. `CONTRIBUTING.md` says "Run the same checks CI runs" and lists four of them. CI also runs the `Docs` job and `npm ci`. A contributor following either file gets a missing-binary error or a red pull request.
4. **The job token.** `SECURITY_MODEL.md` names the consumer's `GITHUB_TOKEN` as a critical asset. Yet the review example checks out the repository with default settings, which leave the job's token in the checkout's git configuration, and gives the job `pull-requests: write`. The docs explain how the Cursor API key is kept from the agent's shell and say nothing about this second credential.

## Current state

### Fork note

`docs/content/examples.mdx:14-21`:

```yaml
jobs:
  review:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      pull-requests: write
    steps:
      - uses: actions/checkout@v6
```

`docs/content/examples.mdx:47`:

```
Pull requests from forks get a read-only `GITHUB_TOKEN`, so the comment step fails there. Do not reach for `pull_request_target` to work around it: that runs with a writable token in the context of the fork's own code.
```

The code that fails first, `src/input.ts:17`: `const apiKey = getInput("api-key", { required: true });`. `@actions/core` throws `Input required and not supplied: api-key` for an empty required input.

### `exit-code`

`action.yml:48-50`:

```yaml
exit-code:
  description: "Exit code from the cursor-agent process"
  value: ${{ steps.agent.outputs.exit-code }}
```

The tables in `README.md` (between `<!-- reference:start -->` and `<!-- reference:end -->`) and `docs/content/reference.mdx` (between `{/* reference:start */}` and `{/* reference:end */}`) are generated from `action.yml` by `bun run docs:reference`. Never edit inside the markers by hand.

`docs/content/examples.mdx:73`:

```
`exit-code` only reports whether the SDK call succeeded, so gate on the text instead, and keep the text out of the script itself:
```

How the code behaves, `src/index.ts:12-35`: `getInputs()` runs first and throws on an invalid input, before `setOutputs` is called, so no output is written. After a run, `setOutputs` writes `exit-code` and `status`, and a non-zero exit code makes the step fail through `setFailed`. GitHub skips later steps after a failed step unless they have `if: always()` (or `if: failure()`), or the failed step has `continue-on-error: true`.

`docs/content/troubleshooting.mdx` has these sections, in order: `` ## `Invalid User API Key` ``, `` ## `[plan_required] ... not available for free users` ``, `## A model id is rejected`, `## The step timed out or failed`, `` ## `Cannot find module` ``.

### Contributor setup

`README.md:85-92`:

````
### Work on the documentation site

```bash
bun run docs:reference   # regenerate the reference tables from action.yml
bun run docs:dev         # http://localhost:3000
```

`docs/` is a separate Fumapress project with its own lockfile, so `bun install` at the repository root does not pull in its dependencies.
````

`README.md:94` is the heading `### Run the action entrypoint locally`.

`.github/CONTRIBUTING.md:22-39`:

````
Install dependencies:

```bash
bun install
```

## Before you open a pull request

Run the same checks CI runs:

```bash
bun run typecheck
bun run test
bun run lint
bun run build
```

If you changed anything under `src/`, regenerate and commit `dist/` as well. CI fails when `dist/` is out of date compared to a fresh `bun run build`.
````

`.github/CONTRIBUTING.md:60-62`:

```
## Local smoke of the action entrypoint

For a quick manual run of the compiled action (requires a real API key), see the “Run action entrypoint locally” section in the repository [README.md](../README.md).
```

What CI runs, from `.github/workflows/ci.yml`: the `Docs` job runs `bun install --cwd docs`, `bun run docs:reference` (and fails if `README.md` or `docs/content/reference.mdx` change), `bun run docs:typecheck`, `bun run docs:build`. The `Integration` job runs `npm ci --omit=dev`, which fails when `package-lock.json` does not match `package.json`. `AGENTS.md` says: "`bun add` does not update it. Run `npm install --package-lock-only` after changing dependencies."

### The job token

`docs/content/behaviour.mdx`, the last section, `## Isolation`, ends with this paragraph (the file's last line):

```
The files the agent reads are still input to the model. A pull request can carry text written to steer it, so keep `permissions` at `read-only` for changes you do not trust.
```

`SECURITY_MODEL.md:34-36`:

```
## Existing controls

- Inputs via env, read-only default, the API key is scrubbed from the environment after it is read, and none of the SDK's settings layers are loaded from the checkout (`settingSources` is unset).
```

`actions/checkout` has an input `persist-credentials`, default `true`, documented as "Whether to configure the token or SSH key with the local git config". With `false`, the token is not left behind for later steps.

### Style of these docs

Plain declarative sentences, second person, no long dashes as connectors, code names in backticks. Workflow YAML in examples is complete and copyable. Look at `docs/content/behaviour.mdx` for the voice.

## Commands you will need

| Purpose | Command | Expected on success |
| --- | --- | --- |
| Install | `bun install --frozen-lockfile` | exit 0 |
| Docs install | `bun install --cwd docs --frozen-lockfile` | exit 0 |
| Regenerate reference tables | `bun run docs:reference` | exit 0, rewrites the tables in `README.md` and `docs/content/reference.mdx` |
| Docs typecheck | `bun run docs:typecheck` | exit 0 |
| Docs build | `bun run docs:build` | exit 0, also fails on broken internal links |
| Lint | `bun run lint` | exit 0 |
| Fix style | `bun run format` | exit 0 |

## Scope

**In scope** (the only files you should modify):

- `action.yml` (the `exit-code` description only)
- `README.md` (the generated table through `bun run docs:reference`, and the "Work on the documentation site" section)
- `docs/content/reference.mdx` (only through `bun run docs:reference`)
- `docs/content/examples.mdx`
- `docs/content/troubleshooting.mdx`
- `docs/content/behaviour.mdx` (append one paragraph at the end)
- `SECURITY_MODEL.md` (the "Existing controls" section)
- `.github/CONTRIBUTING.md`
- `.changeset/docs-exit-code-and-forks.md` (create)

**Out of scope** (do NOT touch, even though they look related):

- `src/` and `dist/`. This plan changes no behaviour.
- The prompts of the examples ("Review the changes in this repository"). Whether the agent can see a pull request's diff without a shell needs a run with a real key, and is recorded as a separate finding.
- `docs/content/quickstart.mdx` and the README quickstart.
- The hand-written paragraphs under "Outputs" in `docs/content/reference.mdx`. Another plan edits them.
- The docs site's code under `docs/src/`.

## Git workflow

- Branch: `docs/forks-exit-code-setup-token`
- Four commits, conventional-commit style like the repo's history (for example `docs: say the action loads no Cursor settings from the checkout`):
  1. `docs: say why the review example does not run on fork pull requests`
  2. `docs: describe exit-code as the value the action sets` (with `action.yml`, both regenerated tables, the troubleshooting section, the changeset)
  3. `docs: give the commands the Docs and Integration jobs need`
  4. `docs: keep the job token out of the checkout in the examples`
- No `Co-authored-by` trailer and no "Generated with" line in any commit message or pull-request text.
- Do NOT push or open a PR unless the operator instructed it.

## Steps

### Step 1: The fork note and the job condition

In `docs/content/examples.mdx`, in the first example, add an `if:` to the job so it reads:

```yaml
jobs:
  review:
    # Forks get no repository secrets, so there is no API key to run with.
    if: github.event.pull_request.head.repo.full_name == github.repository
    runs-on: ubuntu-latest
```

Replace the paragraph at line 47 with:

```
Pull requests from forks do not receive repository secrets, so `api-key` is empty there and the agent step would fail with `Input required and not supplied: api-key`. The `if:` on the job skips them. Dependabot pull requests are in the same position unless you add the key as a Dependabot secret. Do not reach for `pull_request_target` to work around either: that runs with your secrets and a writable token in the context of the fork's own code.
```

**Verify**: `grep -c "comment step fails there" docs/content/examples.mdx` → `0`. `grep -c "head.repo.full_name == github.repository" docs/content/examples.mdx` → `1`.

### Step 2: `exit-code`

In `action.yml`, change the description to:

```yaml
description: "0 when the agent run finished, 1 when it failed, was cancelled, or timed out"
```

Run `bun run docs:reference`.

In `docs/content/examples.mdx`, replace the sentence at line 73 with:

```
`exit-code` only reports whether the run finished, not what the agent concluded, so gate on the text instead, and keep the text out of the script itself:
```

In `docs/content/troubleshooting.mdx`, add a section between `## The step timed out or failed` and `` ## `Cannot find module` ``:

````
## A later step cannot read the outputs

The action fails its own step whenever `exit-code` is `1`, and GitHub skips the steps after a failed one. To read `status`, `exit-code`, or `summary` after a failure, let the next step run anyway:

```yaml
- name: Run Cursor Agent
  id: cursor
  continue-on-error: true
  uses: PunGrumpy/cursor-action@v2
  with:
    api-key: ${{ secrets.CURSOR_API_KEY }}
    prompt: "Summarize the open TODO comments."

- name: Report a timeout
  if: steps.cursor.outputs.status == 'cancelled'
  run: echo "The agent ran out of time."
```

`if: always()` on the later step works as well. When an input is invalid, for example an empty `prompt` or a `timeout` that is not a number, the action stops before the run starts and sets no output at all, so every output is an empty string.
````

Create `.changeset/docs-exit-code-and-forks.md` with exactly:

```md
---
"@pungrumpy/cursor-action": patch
---

The description of the `exit-code` output says what the action sets: `0` when the run finished, `1` when it failed, was cancelled, or timed out. The value itself is unchanged.
```

**Verify**: `grep -c "cursor-agent process" action.yml README.md docs/content/reference.mdx` → `0` for each file. `git diff --stat` lists `README.md` and `docs/content/reference.mdx` with one changed line each from the generator. `grep -c "A later step cannot read the outputs" docs/content/troubleshooting.mdx` → `1`.

### Step 3: Contributor setup

In `README.md`, under `### Work on the documentation site`, make the code block and the sentence after it read:

````
```bash
bun install --cwd docs   # the site has its own lockfile
bun run docs:reference   # regenerate the reference tables from action.yml
bun run docs:dev         # http://localhost:3000
bun run docs:typecheck
bun run docs:build       # also fails on a broken internal link
```

`docs/` is a separate Fumapress project with its own lockfile, so `bun install` at the repository root does not pull in its dependencies. CI runs the last two commands, and fails when `docs:reference` changes a file.
````

In `.github/CONTRIBUTING.md`:

- After the `bun install` block under "Development setup", add:

  ````
  The documentation site in `docs/` is a separate project. Install it when you change anything under `docs/` or `action.yml`:

  ```bash
  bun install --cwd docs
  ```
  ````

- After the paragraph that ends "compared to a fresh `bun run build`.", add:

  ````
  If you changed `action.yml` or anything under `docs/`, run what the `Docs` job runs:

  ```bash
  bun run docs:reference
  bun run docs:typecheck
  bun run docs:build
  ```

  Commit the files `docs:reference` rewrites. CI fails when they are out of date.

  If you changed dependencies, `bun install` updates `bun.lock` only. The action installs with `npm ci`, so regenerate `package-lock.json` as well:

  ```bash
  npm install --package-lock-only
  ```
  ````

- In the last section, change `“Run action entrypoint locally”` to `“Run the action entrypoint locally”`, the README heading's real text.

**Verify**: `grep -c "bun install --cwd docs" README.md .github/CONTRIBUTING.md` → `1` for each file. `grep -c "npm install --package-lock-only" .github/CONTRIBUTING.md` → `1`. `grep -c "Run the action entrypoint locally" .github/CONTRIBUTING.md` → `1`.

### Step 4: The job token

In `docs/content/examples.mdx`, in the first example, replace `- uses: actions/checkout@v6` with:

```yaml
- uses: actions/checkout@v6
  with:
    # The agent has no use for the job's token. Do not leave it in the
    # checkout's git configuration.
    persist-credentials: false
```

At the end of `docs/content/behaviour.mdx`, after the last paragraph, add a new paragraph:

```
The same care applies to the job's own credentials. `actions/checkout` leaves the job's `GITHUB_TOKEN` in the checkout's git configuration unless you set `persist-credentials: false`, and with `permissions: full` the agent's shell can read it the way any other step could. Set `persist-credentials: false` when no later step pushes, and give the job only the `permissions:` it needs.
```

In `SECURITY_MODEL.md`, under `## Existing controls`, add a second bullet:

```
- The job's `GITHUB_TOKEN` is not managed by the action. The documented review example checks out with `persist-credentials: false`, and the behaviour page tells workflow authors to do the same and to keep job permissions minimal.
```

**Verify**: `grep -c "persist-credentials: false" docs/content/examples.mdx docs/content/behaviour.mdx SECURITY_MODEL.md` → `1` or more for each file.

### Step 5: Run the docs gate

Run `bun run format`. If it rewrites a file you did not edit, restore that file with `git checkout -- <file>`.

**Verify**: `bun run lint` → exit 0. `bun run docs:reference && git status --porcelain README.md docs/content/reference.mdx` → no output once Step 2's result is committed. `bun run docs:typecheck` → exit 0. `bun run docs:build` → exit 0. The YAML in the edited examples parses:

````sh
bun -e '
const text = await Bun.file("docs/content/examples.mdx").text();
const blocks = [...text.matchAll(/```yaml\n([\s\S]*?)```/gu)].map((m) => m[1]);
for (const block of blocks) Bun.YAML.parse(block);
console.log(`${blocks.length} yaml blocks parse`);'
````

→ `4 yaml blocks parse`. Run the same check on `docs/content/troubleshooting.mdx` → `1 yaml blocks parse`.

## Test plan

Documentation only. The proofs are the docs build (which checks internal links), the generator leaving no drift, and the YAML parse of every example block.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `grep -rc "cursor-agent process" action.yml README.md docs/content/` → `0` everywhere
- [ ] `grep -c "comment step fails there" docs/content/examples.mdx` → `0`
- [ ] `bun run docs:reference && git status --porcelain` prints nothing after the commits
- [ ] `bun run lint`, `bun run docs:typecheck`, `bun run docs:build` exit 0
- [ ] The YAML parse check prints `4 yaml blocks parse` and `1 yaml blocks parse`
- [ ] `git diff --stat a659233..HEAD -- src dist` is empty for this branch's own commits
- [ ] `.changeset/docs-exit-code-and-forks.md` exists
- [ ] `git status --porcelain` is empty and the branch's commits touch only in-scope files
- [ ] `plans/README.md` status row updated (skip if the reviewer maintains the index)

## STOP conditions

Stop and report back (do not improvise) if:

- `bun run docs:reference` changes more than the `exit-code` row in each of the two files. The tables had drifted before you started.
- `bun run docs:build` fails on a file this plan does not touch.
- The paragraph or code block quoted in "Current state" is not in the file.
- You find yourself wanting to change what the action does to make a sentence true. Report the sentence instead.

## Maintenance notes

- The `exit-code` description is one line in `action.yml`. If a plan changes which outcomes give `1`, update it there and regenerate.
- The fork paragraph depends on GitHub's rule about secrets in workflows triggered from forks. If the review example ever moves to another trigger, rewrite the paragraph with it.
- Deferred: the review examples ask the agent to review "the changes", and with `read-only` the agent has no shell to run `git diff`. Whether it sees the diff another way needs a run with a real key.
