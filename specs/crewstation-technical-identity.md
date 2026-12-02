# CrewStation Technical Identity

Status: proposed
Depends on: `crewstation-rename.md` Phase 1

## Goal

Move internal technical identity to CrewStation without breaking existing
installs, data, plugins, SDK consumers, LAN clients, or protocol contracts.

## Rules

- Prefer new identifiers, but read legacy identifiers during the transition.
- Never create a new empty database/config directory before checking the legacy
  one.
- Never remove a public/legacy contract in the same change that introduces the
  replacement.
- `@opencode-ai/sdk` and `@opencode-ai/plugin` are published compatibility
  surfaces; keep working shims and exported symbol names.
- TUI/plugin v2 subpaths are deferred exceptions.
- Do not change HTTP route/endpoint/event identifiers in this phase.

## Slice A: package scope

- Rename private workspace packages from `@opencode-ai/*` to `@crewstation/*`.
- Keep `@opencode-ai/sdk` and `@opencode-ai/plugin` package names and exports as
  compatibility shims; keep `OpencodeClient` / `createOpencode*` symbols.
- Update imports, workspace `package.json`, `turbo.json`, and `bun.lock`.
- Update `check:v1-boundary` so it still detects old `@opencode-ai/client` and
  `@opencode-ai/protocol` references under the new scope/migration.
- Do not rename the CLI binary, appId, config files, environment variables, data
  paths, or server routes in this slice.

Acceptance: typecheck the affected packages, app tests, boundary guard, and no
old private `@opencode-ai/*` imports remain (except SDK/plugin shims and
compatibility fixtures).

## Slice B: CLI and build artifacts

- Add `crewstation` binary/alias while retaining `opencode`.
- Keep old platform package lookup, `OPENCODE_BIN_PATH`, and server listening
  line parsing.
- Update build scripts, Dockerfile, deploy paths, Windows launchers, and SDK
  launcher fallback.
- Remove dead `background-cli.ts` instead of renaming it.

## Slice C: config, env, and data

- Add `CREWSTATION_*` with `OPENCODE_*` fallback.
- Read both `crewstation.json(c)` and `opencode.json(c)`; both `.crewstation`
  and `.opencode`, with deterministic precedence.
- Add new XDG/data paths only after checking legacy paths; copy/migrate auth,
  DB, logs, plans, snapshots, tool output, and worktree.
- The old client continues to use `opencode*.db`; the new client always uses
  `crewstation*.db`. Never fall back to the old database file.
- Migrate explicitly with `bun run migrate:db --from <old.db> --to <new.db>`.
  The command uses a SQLite consistent snapshot (`VACUUM INTO`), leaves the
  old file untouched, and allows rollback by reopening the old client.
- Keep provider ID and auth keys unchanged.

## Slice D: desktop identity

- New appId and install identity only after legacy userData/store/window/draft
  migration exists.
- Keep old appId data readable; register both `opencode://` and
  `crewstation://`.
- Resolve the current Phase 1 mixed identity before distributing installers.

## Slice E: HTTP, backup, semantic

- Add `x-crewstation-*` headers with dual-read/send; keep old headers canonical
  for the current protocol major.
- Keep default Basic username `opencode` or accept both.
- Add dual semantic port/sandbox discovery before renaming the engine.
- Keep old backup manifest fields/logical DB paths and teach the backup server
  both shapes.

## Deferred

- TUI (`packages/tui`) and `@opencode-ai/sdk/v2` / `@opencode-ai/plugin/v2`
  subpaths.
- Removing legacy aliases; decide only after at least one verified release.
