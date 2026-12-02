# CrewStation Rename

Status: proposed
Scope: F:\crewstation only

## Target

Product name: **CrewStation**
Tagline: **Personal agent workstation**

The copy at `F:\crewstation` is the rename workspace. `F:\opencode-source`
remains the production/rollback baseline until the rename is verified.

## Phase 1: Brand layer

This phase changes user-facing identity without changing technical storage or
protocol identifiers.

In scope:

- Product/display name, window titles, tray/notification labels, onboarding
  copy, README and docs.
- Desktop product name and visible executable/package display name.
- UI strings that visibly say OpenCode, when they mean the product.
- Build/help text that describes the product.
- Icons/metadata only if already generic or safely relabeled.

Out of scope in phase 1:

- npm scope `@opencode-ai/*`.
- package name `opencode`.
- CLI binary name `opencode`.
- appId `ai.opencode.desktop*`.
- protocol scheme `opencode://`.
- `opencode.json`, `.opencode`, `OPENCODE_*`, data/config paths, headers.
- Existing server/client API names.

Phase 1 must not break local server startup, LAN/loopback auth, backup,
reference, desktop packaging, or existing data discovery.

## Phase 2: Technical identity

Do not start until phase 1 is accepted. Migrate these with compatibility:

- workspace/package scope to `@crewstation/*`
- CLI binary to `crewstation` while keeping an `opencode` alias
- desktop appId, protocol scheme, data/config paths
- `OPENCODE_*` environment variables and `opencode.json`/`.opencode`
- updater/artifact names and install paths

Each technical rename needs a compatibility read path and a migration note.
Never silently abandon existing user config or session data.

## Acceptance

- `bun typecheck` passes at repo root.
- `bun run check:v1-boundary` passes.
- desktop/app/server targeted tests pass.
- A built/rebuilt desktop can start loopback and open the GUI.
- LAN enable/disable still uses the server listener control API.
- No OpenCode branding remains in primary user-facing surfaces, except
  compatibility identifiers explicitly allowed by phase 1.
- `F:\opencode-source` is not modified by this rename work.
