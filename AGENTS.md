# Working in this repository

## Checks

- Before you push, run what the `Build & Test` job runs: `bun run typecheck`, `bun run lint`, `bun run test`, `bun run build`.
- After a change under `docs/`, also run `bun run docs:typecheck` and `bun run docs:build`, which the `Docs` job runs.
- Run `bun run format` to fix style. The Cursor and Claude Code edit hooks call it, and the pre-commit hook runs `bun test` and `ultracite fix`.

## Generated files

- Commit `dist/index.mjs` after any change under `src/`. The action runs it, and CI fails when `bun run build` changes `dist/`.
- Run `bun run docs:reference` after any change to `action.yml`. It rewrites the tables between the `reference:start` and `reference:end` markers in `README.md` and `docs/content/reference.mdx`. CI fails when they drift.
- `docs/` is a separate project with its own `bun.lock`. Install it with `bun install --cwd docs`.

## Dependencies

- Keep `@actions/core` and `@cursor/sdk` external in `tsdown.config.ts`. The SDK loads its own chunks and a native `@cursor/sdk-<platform>` package at runtime, so bundling it breaks `Agent.create`.
- `action.yml` and the `Integration` job run `npm ci`, so `package-lock.json` must match `package.json`. `bun add` does not update it. Run `npm install --package-lock-only` after changing dependencies.

## Releases

- Add a changeset with `bun run changeset` for any change consumers can see. Docs-only, `.github/`, and tooling-only changes need none.

## Tests

- Tests use `bun:test` under `__tests__/`.
- For a module that imports values (not only types) from `@actions/core` or `@cursor/sdk`, call `mock.module(...)` first. Then load the module under test with `await import(...)`. See `__tests__/runner.test.ts`.
