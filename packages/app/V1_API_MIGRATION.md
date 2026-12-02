# V1 Runtime Migration Audit

This repository is V1-only at the app/server runtime boundary. The legacy
unprefixed APIs are the supported contract; `/api/*` and
`@opencode-ai/{client,protocol}` are not part of the runtime.

## Guarded by `check:v1-boundary`

The guard scans runtime source in:

- `packages/app/src`
- `packages/session-ui/src`
- `packages/opencode/src`

It rejects `client.v2`, `sdk.v2`, `/api/` runtime paths, and imports of the
removed V2 client/protocol packages. The current baseline passes.

## Restored V1 capabilities

- `GET /backup/status`
- `POST /backup/run`
- `GET /backup/snapshots`
- `POST /backup/configure`
- `GET /reference`

The desktop app uses authenticated V1 requests for backup and reference data.
Server route tests cover authentication, reference responses, backup status,
and the unconfigured-snapshot error path.

## Remaining V2 residue

### TUI

`packages/tui` still calls V2 location/session APIs and is not V1-complete:

- `src/context/data.tsx` calls `sdk.client.v2.session.*`,
  `sdk.client.v2.permission.saved.*`, `sdk.client.v2.location.*`, and
  location-scoped `agent/model/provider/integration/reference/skill` endpoints.
- `src/component/prompt/autocomplete.tsx` uses `sdk.client.v2.fs.find` for
  `@file` completion.
- `src/context/sdk.tsx` constructs the client from `@opencode-ai/sdk/v2`.
- `src/component/prompt/move.tsx` and `src/component/dialog-move-session.tsx`
  use V2 project-copy endpoints. V1 currently exposes only
  `projectCopy.generateName`, not create/refresh.
- TUI tests and fixtures still model `/api/*` responses.

Decision: TUI is not part of the validated production path yet. Do not claim
full V1 parity for TUI until its data layer, file search, and project-copy
flows are migrated. The production-ready desktop build remains the 1127 build
until that work is complete.

### Plugin package

`@opencode-ai/plugin/v2` is the current core plugin interface, not a V2 server
runtime. `packages/core` consumes it for plugin loading and provider
integrations, so it is intentionally retained. Do not remove it as part of
HTTP V2 cleanup.

### E2E

`packages/app/e2e/utils/mock-server.ts` still contains V2 `/api/*` mocks, and
several regression specs still set `protocol: "v2"`. These are test-only
artifacts. They should be migrated to V1 mocks/specs separately so that the
runtime guard and the e2e contract describe the same server.

## Next migration slice

1. Replace TUI `DataProvider` V2 location calls with V1 data or remove unused
   projections.
2. Move TUI `@file` search to `GET /find/file` and adapt string paths to
   `FileSystemEntry`.
3. Decide whether project copy is still required; if yes, add a V1
   create/refresh contract before migrating TUI move flows.
4. Migrate or delete V2 e2e mocks/specs, then extend `check:v1-boundary` to
   scan TUI.
