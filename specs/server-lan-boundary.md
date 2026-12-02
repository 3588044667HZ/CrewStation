# Server LAN Boundary and Desktop Lifecycle

Status: proposed
Scope: V1 server, desktop shell, app connection layer

## Goal

Make the server own HTTP listeners and LAN access while the desktop only owns
the lifecycle of an embedded server and the local GUI connection.

## Fixed decisions

- The embedded server is owned by the desktop: desktop quit stops the server.
  Do not add GUI-exit keepalive or a background service to desktop.
- A standalone server-only process owns its own lifecycle and is independent of
  desktop.
- The server has two listener profiles:
  - `loopback`: random port on `127.0.0.1` (or `::1`), used by desktop.
  - `lan`: fixed `4096` on `0.0.0.0`, used by remote clients. Disabled by default.
- The two listeners use separate authentication assumptions:
  - loopback: per-process internal token, never the LAN password.
  - LAN: user-configured password, required whenever the listener is enabled.
- The loopback + LAN pair describes the embedded/desktop server. A server-only
  process may run a single listener configured by `serve` and owns its own
  lifecycle; it does not depend on desktop or a loopback token.
- Desktop connects only to the loopback listener with the internal token.
- Desktop must not own a LAN proxy.
- Desktop must not expose or depend on `/__cockpit/projects`.
- LAN GUI uses server project state. Desktop-only project discovery must not be
  injected into the LAN server.
- LAN listener serves the server's Web UI and all API/SSE/WebSocket/PTY routes.
- Build behavior is unchanged: `build:desktop` and `build:local --package` only
  produce `win-unpacked`; `build:installer` generates the NSIS installer.

## Current problems

1. `packages/desktop/src/main/lan-proxy.ts` duplicates auth, static serving,
   CORS, WebSocket forwarding, and project discovery outside the server.
2. Desktop currently carries `/__cockpit/projects`, which cannot work for a
   standalone server.
3. `packages/opencode/src/server/server.ts` builds a full service graph per
   listener. Adding a second listener without sharing runtime would duplicate
   database/session/event state.
4. The app has one `password` assumption in `ServerConnection` and mixed
   transport adapters; loopback token and LAN password must be distinct.
5. LAN is currently a desktop capability, not a server capability.

## Target contracts

### Server runtime

- One server runtime owns one service graph (database, sessions, events, tools)
  and supports starting/stopping listener profiles.
- Loopback listener always starts for embedded server and binds a random port.
- LAN listener starts only when enabled and a valid password is configured.
- Starting/stopping LAN must not restart the service graph or lose sessions.
- LAN listener failure (port busy, invalid config) must be reported to the
  controller without taking down the loopback listener.
- The server must serve the Web UI on the LAN listener.
- The server must expose listener status (enabled, bound port, URLs, error) over
  the loopback control surface.

### Authentication

- Loopback requests require the per-process internal token.
- LAN requests require the configured LAN password.
- A loopback token must never authorize the LAN listener.
- LAN credentials must never be used by desktop to connect to loopback.
- The same SSE, WebSocket/PTY, permission, session, and file routes use the
  listener's auth policy.
- LAN auth remains single-user full access. Do not add RBAC or device scopes.

### Desktop

- Start/stop embedded server; pass initial loopback token and LAN config.
- Connect the GUI only to the loopback URL/token.
- Remove `lan-proxy.ts`, `lan-projects.ts`, LAN proxy IPC tests, and all
  `/__cockpit/projects` code. A thin LAN controller that calls the server
  listener API may remain in `lan.ts`.
- LAN settings UI may remain, but it writes through the loopback server API.
- Desktop shutdown stops the embedded server and closes the LAN listener.

### App connection

- Replace the single `ServerConnection.password` assumption with explicit auth
  modes: internal bearer token and LAN basic password.
- All transports (`server-sdk`, `server-api`, SSE, PTY/WebSocket) use the same
  auth selection for a given connection.
- Local desktop profile uses loopback token; remote/LAN profile uses password.
- No client code should infer "loopback means no auth".

### Standalone server

- `serve` can run without desktop.
- LAN listener can be enabled by config/env and requires a password.
- Lifecycle is owned by the process manager/service, not desktop.
- Headless server does not depend on Electron `safeStorage`.

## Implementation slices

### Slice 1: server runtime and listeners

Owned files:

- `packages/opencode/src/server/server.ts`
- `packages/opencode/src/server/routes/instance/httpapi/**`
- server tests under `packages/opencode/test/server/**`

Requirements:

- Extract one shared runtime from `Server.listen` before adding a second
  listener.
- Add loopback/LAN listener profiles with separate auth layers.
- Add runtime LAN start/stop/status control for the embedded controller.
- Ensure one service graph is shared by both listeners.
- Add integration tests for both listeners and state sharing.

### Slice 2: desktop lifecycle cleanup

Owned files:

- `packages/desktop/src/main/**`
- desktop tests

Requirements:

- Sidecar start message carries loopback token and LAN config.
- Desktop connects to random loopback URL with internal token.
- Delete LAN proxy/project-list code and `/__cockpit/projects`.
- Keep LAN settings UI but route it through the server API.
- Desktop quit closes both listeners; no keepalive.

### Slice 3: app connection model

Owned files:

- `packages/app/src/context/server*.tsx`
- `packages/app/src/utils/server*.ts`
- app tests

Requirements:

- Add explicit auth modes to `ServerConnection`.
- Use internal token for loopback, basic password for LAN.
- Make all transports share the same auth selection.
- Add tests for both auth modes and no-auth failures.

### Slice 4: standalone/e2e/docs

- Headless LAN configuration and lifecycle tests.
- E2E: desktop loopback, LAN 4096, LAN disabled, desktop quit, server-only.
- Update architecture docs, README, and BUILD records.
- Extend boundary checks to reject desktop LAN proxy and cockpit remnants.

## Acceptance gates

1. `bun typecheck` passes from affected package directories and repo root.
2. Server integration test proves both listeners share one session store.
3. Loopback token cannot access LAN; LAN password cannot access loopback.
4. LAN listener is closed when disabled and when desktop exits.
5. Desktop contains no `lan-proxy`, `lan-projects`, or `/__cockpit/projects`;
   only a thin server listener control client may remain.
6. Standalone server works without desktop.
7. `bun run check:v1-boundary` still passes.
8. `bun run build:local --no-web --no-semantic` still passes.
9. Unpacked packaging remains the default; installer remains `build:installer`.
