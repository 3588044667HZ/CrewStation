import type {
  AgentPartInput,
  BackupConfigureInput,
  BackupRunResult,
  BackupSnapshotSummary,
  BackupStatus,
  FilePartInput,
  OpencodeClient,
  ReferenceInfo,
  Session,
  TextPartInput,
} from "@opencode-ai/sdk/v2/client"
import type { ModelRef, TokenUsageInfo } from "./session-message-types"

type LegacyClient = OpencodeClient
type LegacyFor = (directory?: string) => LegacyClient

export type ServerApiRequestInput = {
  path: string
  method?: "GET" | "POST" | "PATCH" | "DELETE"
  query?: Record<string, string | number | boolean | undefined>
  body?: unknown
  directory?: string
}

export type ServerApiRequest = (input: ServerApiRequestInput) => Promise<unknown>

export type SessionInfo = {
  id: string
  parentID?: string
  projectID: string
  agent?: string
  model?: ModelRef
  cost: number
  tokens: TokenUsageInfo
  time: { created: number; updated: number; archived?: number }
  title: string
  location: { directory: string; workspaceID?: string }
  subpath?: string
  revert?: { messageID: string; partID?: string; snapshot?: string }
}

type LegacyLocation = { directory?: string }
type RequestOptions = { signal?: AbortSignal }

type PromptFile = {
  uri: string
  name?: string
  description?: string
  mention?: { start: number; end: number; text: string }
}

type PromptAgent = {
  name: string
  mention?: { start: number; end: number; text: string }
}

type PromptDelivery = "steer" | "queue"

export type SessionPromptInput = {
  sessionID: string
  id?: string | null
  text: string
  files?: ReadonlyArray<PromptFile>
  agents?: ReadonlyArray<PromptAgent>
  metadata?: Record<string, unknown>
  delivery?: PromptDelivery | null
  resume?: boolean | null
}

export type SessionCommandInput = {
  sessionID: string
  id?: string | null
  command: string
  arguments?: string | null
  agent?: string | null
  model?: ModelRef | null
  files?: ReadonlyArray<PromptFile>
  agents?: ReadonlyArray<PromptAgent>
  delivery?: PromptDelivery | null
}

export type SessionShellInput = {
  sessionID: string
  id?: string | null
  command: string
  agent?: string
  model?: { providerID: string; modelID: string }
}

export type SessionCompactInput = {
  sessionID: string
  id?: string | null
}

type PendingUser = {
  admittedSeq: number
  id: string
  sessionID: string
  timeCreated: number
  type: "user"
  data: { text: string }
  delivery: PromptDelivery
}

type PendingCompaction = {
  admittedSeq: number
  id: string
  sessionID: string
  timeCreated: number
  type: "compaction"
}

type SessionCreateInput = {
  agent?: string
  model?: ModelRef
  location?: { directory?: string }
}

type SessionListInput = {
  directory?: string
  parentID?: string | null
  search?: string
  limit?: number
  order?: "asc" | "desc"
  cursor?: string
}

type SessionGetInput = { sessionID: string }
type SessionForkInput = { sessionID: string; messageID?: string }
type SessionInterruptInput = { sessionID: string }
type SessionRenameInput = { sessionID: string; title: string }
type SessionRemoveInput = { sessionID: string }

export type SessionRevertStageInput = { sessionID: string; messageID: string }
export type SessionRevertClearInput = { sessionID: string }

type SessionListOutput = {
  data: SessionInfo[]
  cursor: { previous?: string | null; next?: string | null }
}

type SessionActiveOutput = Record<string, { type: "running" }>

type LegacyPrompt = {
  agent?: string
  model?: { providerID: string; modelID: string }
  variant?: string
  legacyParts?: (TextPartInput | FilePartInput | AgentPartInput)[]
}

type ServerSessionApi = {
  list: (input?: SessionListInput, options?: RequestOptions) => Promise<SessionListOutput>
  create: (input?: SessionCreateInput) => Promise<SessionInfo>
  get: (input: SessionGetInput) => Promise<SessionInfo>
  active: () => Promise<SessionActiveOutput>
  rename: (input: SessionRenameInput & LegacyLocation) => Promise<void>
  remove: (input: SessionRemoveInput & LegacyLocation) => Promise<void>
  fork: (input: SessionForkInput) => Promise<SessionInfo>
  interrupt: (input: SessionInterruptInput) => Promise<void>
  prompt: (input: SessionPromptInput & LegacyPrompt) => Promise<PendingUser>
  command: (input: SessionCommandInput) => Promise<PendingUser>
  shell: (input: SessionShellInput & LegacyPrompt) => Promise<void>
  compact: (input: SessionCompactInput & { model?: LegacyPrompt["model"] }) => Promise<PendingCompaction>
  revert: {
    stage: (input: SessionRevertStageInput) => Promise<{ messageID: string }>
    clear: (input: SessionRevertClearInput) => Promise<void>
  }
}

type Located<T> = {
  location: { directory: string; project: { id: string; directory: string } }
  data: T
}

type ProjectCurrent = { id: string; directory: string }

type VcsStatus = Array<{
  file: string
  patch?: string
  additions: number
  deletions: number
  status?: "added" | "deleted" | "modified"
}>

type VcsDiffInput = {
  location: { directory: string }
  mode?: "working" | "branch" | "git"
  context?: number
}

type FileListInput = { location?: { directory?: string }; path?: string }
type FileFindInput = {
  location: { directory: string }
  query: string
  type?: "file" | "directory"
  limit?: number
}

type IntegrationPromptWhen = {
  key: string
  op: "eq" | "neq"
  value: string | number | boolean
}

export type IntegrationOAuthPrompt =
  | {
      type: "text"
      key: string
      message: string
      placeholder?: string
      when?: IntegrationPromptWhen
    }
  | {
      type: "select"
      key: string
      message: string
      options: Array<{ value: string; label: string; hint?: string }>
      when?: IntegrationPromptWhen
    }

export type IntegrationMethod =
  | { type: "key"; label: string }
  | { type: "oauth"; id: string; label: string; prompts?: IntegrationOAuthPrompt[] }
  | { type: "env" | "command"; label: string }

export type IntegrationOauthConnectOutput = {
  location: { directory: string; project: { id: string; directory: string } }
  data: {
    attemptID: string
    url: string
    instructions?: string
    mode?: string
    time: { created: number; expires: number }
  }
}

type IntegrationInfo = {
  id: string
  name: string
  methods: IntegrationMethod[]
  connections: unknown[]
}

type PtyInfo = {
  id: string
  title: string
  command: string
  args: string[]
  cwd: string
  status: "running" | "exited"
  pid: number
}

type PtyCreateInput = {
  location?: { directory?: string }
  command?: string
  args?: string[]
  cwd?: string
  title?: string
  env?: Record<string, string>
}

type PtyUpdateInput = {
  location?: { directory?: string }
  ptyID: string
  title?: string
  size?: { rows: number; cols: number }
}

type PermissionReplyInput = {
  sessionID: string
  requestID: string
  reply: "once" | "always" | "reject"
  location?: { directory?: string }
}

type QuestionReplyInput = { sessionID: string; requestID: string; answers: string[][] }
type QuestionRejectInput = { sessionID: string; requestID: string }

export type ServerApi = {
  readonly session: ServerSessionApi
  readonly project: {
    current: (input?: { location?: { directory?: string } }) => Promise<ProjectCurrent>
    directories: (input: {
      projectID: string
      location?: { directory?: string }
    }) => Promise<Array<{ directory: string }>>
  }
  readonly vcs: {
    status: (input?: { location?: { directory?: string } }) => Promise<Located<VcsStatus>>
    diff: (input: VcsDiffInput) => Promise<Located<VcsStatus>>
  }
  readonly file: {
    list: (input?: FileListInput) => Promise<Located<Array<{ path: string; type: "file" | "directory" }>>>
    find: (
      input: FileFindInput,
      options?: RequestOptions,
    ) => Promise<Located<Array<{ path: string; type: "file" | "directory" }>>>
  }
  readonly integration: {
    get: (input: {
      integrationID: string
      location?: { directory?: string }
    }) => Promise<Located<IntegrationInfo>>
    connect: {
      key: (input: {
        integrationID: string
        key: string
        location?: { directory?: string }
      }) => Promise<void>
    }
    oauth: {
      connect: (input: {
        integrationID: string
        methodID: string
        inputs?: Record<string, string>
        location?: { directory?: string }
      }) => Promise<IntegrationOauthConnectOutput>
      complete: (input: {
        integrationID: string
        attemptID: string
        code: string
        location?: { directory?: string }
      }) => Promise<void>
      status: (input: {
        integrationID: string
        attemptID: string
        location?: { directory?: string }
      }) => Promise<
        Located<
          | { status: "complete"; time: { created: number; expires: number } }
          | { status: "failed"; message: string; time: { created: number; expires: number } }
          | { status: "expired"; time: { created: number; expires: number } }
        >
      >
    }
  }
  readonly pty: {
    list: (input?: { location?: { directory?: string } }) => Promise<Located<PtyInfo[]>>
    create: (input?: PtyCreateInput) => Promise<Located<PtyInfo>>
    get: (input: { ptyID: string; location?: { directory?: string } }) => Promise<Located<PtyInfo>>
    update: (input: PtyUpdateInput) => Promise<Located<PtyInfo>>
    remove: (input: { ptyID: string; location?: { directory?: string } }) => Promise<void>
  }
  readonly permission: {
    readonly reply: (input: PermissionReplyInput) => Promise<void>
  }
  readonly question: {
    reply: (input: QuestionReplyInput) => Promise<void>
    reject: (input: QuestionRejectInput) => Promise<void>
  }
  readonly reference: {
    list: (input?: { location?: { directory?: string } }) => Promise<ReferenceInfo[]>
  }
  readonly backup: {
    status: () => Promise<BackupStatus>
    run: () => Promise<BackupRunResult>
    snapshots: (input?: { limit?: number }) => Promise<BackupSnapshotSummary[]>
    configure: (input: BackupConfigureInput) => Promise<BackupStatus>
  }
}

type ServerApiInput = {
  legacy: LegacyFor
  directory?: string
  request?: ServerApiRequest
}
function mime(uri: string) {
  const match = /^data:([^;,]+)/.exec(uri)
  return match?.[1] ?? "application/octet-stream"
}

function sessionInfo(session: Session): SessionInfo {
  return {
    id: session.id,
    parentID: session.parentID,
    projectID: session.projectID,
    agent: session.agent,
    model: session.model && {
      id: session.model.id,
      providerID: session.model.providerID,
      variant: session.model.variant,
    },
    cost: session.cost ?? 0,
    tokens: session.tokens ?? { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    time: session.time,
    title: session.title,
    location: { directory: session.directory, workspaceID: session.workspaceID },
    subpath: session.path,
    revert: session.revert && {
      messageID: session.revert.messageID,
      partID: session.revert.partID,
      snapshot: session.revert.snapshot,
    },
  }
}

export function createServerApi(input: ServerApiInput): ServerApi {
  const directory = (location?: { directory?: string }) => location?.directory ?? input.directory
  const legacy = (location?: { directory?: string }) => input.legacy(directory(location))
  const located = <T>(data: T, value?: { directory?: string }) => ({
    location: {
      directory: directory(value) ?? "",
      project: { id: "", directory: directory(value) ?? "" },
    },
    data,
  })
  const request = async <T>(value: ServerApiRequestInput) => {
    if (!input.request) throw new Error("Server request adapter is not configured")
    return (await input.request(value)) as T
  }
  // V1 routes return payloads directly; accept a bare data wrapper as well so
  // older location-wrapped responses keep working during rollout.
  const unwrap = <T>(value: unknown): T => {
    if (value && typeof value === "object" && !Array.isArray(value) && "data" in value) {
      return (value as { data: T }).data
    }
    return value as T
  }

  return {
    session: {
      async list(value?: SessionListInput, options?: RequestOptions) {
        if (!value?.directory && value?.search !== undefined) {
          const result = await legacy().experimental.session.list(
            {
              roots: value.parentID === null ? true : undefined,
              search: value.search,
              limit: value.limit,
            },
            options,
          )
          return { data: (result.data ?? []).map(sessionInfo), cursor: {} }
        }
        const result = await legacy({ directory: value?.directory }).session.list({
          directory: value?.directory,
          roots: value?.parentID === null ? true : undefined,
          search: value?.search,
          limit: value?.limit,
        })
        return { data: (result.data ?? []).map(sessionInfo), cursor: {} }
      },
      async create(value?: SessionCreateInput) {
        const result = await legacy(value?.location ?? undefined).session.create({
          directory: directory(value?.location ?? undefined),
        })
        if (!result.data) throw new Error("Failed to create session")
        return sessionInfo(result.data)
      },
      async get(value: SessionGetInput) {
        const result = await legacy().session.get(value)
        if (!result.data) throw new Error(`Session not found: ${value.sessionID}`)
        return sessionInfo(result.data)
      },
      async active() {
        const result = await legacy().session.status()
        return Object.fromEntries(
          Object.entries(result.data ?? {}).flatMap(([sessionID, status]) =>
            status.type === "idle" ? [] : [[sessionID, { type: "running" as const }]],
          ),
        )
      },
      async rename(value: SessionRenameInput & LegacyLocation) {
        await legacy(value).session.update({ sessionID: value.sessionID, title: value.title })
      },
      async remove(value: SessionRemoveInput & LegacyLocation) {
        await legacy(value).session.delete(value)
      },
      async fork(value: SessionForkInput) {
        const result = await legacy().session.fork(value)
        if (!result.data) throw new Error("Failed to fork session")
        return sessionInfo(result.data)
      },
      async interrupt(value: SessionInterruptInput) {
        await legacy().session.abort(value)
      },
      async prompt(value: SessionPromptInput & LegacyPrompt) {
        await legacy().session.promptAsync({
          sessionID: value.sessionID,
          messageID: value.id ?? undefined,
          agent: value.agent,
          model: value.model,
          variant: value.variant,
          parts: value.legacyParts ?? [
            { type: "text", text: value.text },
            ...(value.files ?? []).map((file) => ({
              type: "file" as const,
              mime: file.mention ? "text/plain" : mime(file.uri),
              url: file.uri,
              filename: file.name,
              source: file.mention
                ? {
                    type: "file" as const,
                    text: { value: file.mention.text, start: file.mention.start, end: file.mention.end },
                    path: file.uri,
                  }
                : undefined,
            })),
            ...(value.agents ?? []).map((agent) => ({
              type: "agent" as const,
              name: agent.name,
              source: agent.mention
                ? { value: agent.mention.text, start: agent.mention.start, end: agent.mention.end }
                : undefined,
            })),
          ],
        })
        return {
          admittedSeq: 0,
          id: value.id ?? "",
          sessionID: value.sessionID,
          timeCreated: Date.now(),
          type: "user",
          data: { text: value.text },
          delivery: value.delivery ?? "steer",
        }
      },
      async command(value: SessionCommandInput) {
        await legacy().session.command({
          sessionID: value.sessionID,
          messageID: value.id ?? undefined,
          command: value.command,
          arguments: value.arguments ?? "",
          agent: value.agent ?? undefined,
          model: value.model ? `${value.model.providerID}/${value.model.id}` : undefined,
          variant: value.model?.variant,
          parts: value.files?.map((file) => ({
            type: "file" as const,
            mime: mime(file.uri),
            url: file.uri,
            filename: file.name,
          })),
        })
        return {
          admittedSeq: 0,
          id: value.id ?? "",
          sessionID: value.sessionID,
          timeCreated: Date.now(),
          type: "user",
          data: { text: `/${value.command} ${value.arguments ?? ""}`.trim() },
          delivery: value.delivery ?? "steer",
        }
      },
      async shell(value: SessionShellInput & LegacyPrompt) {
        await legacy().session.shell({
          sessionID: value.sessionID,
          command: value.command,
          agent: value.agent,
          model: value.model,
        })
      },
      compact: async (value: SessionCompactInput & { model?: LegacyPrompt["model"] }) => {
        if (!value.model) throw new Error("A model is required to compact a session")
        await legacy().session.summarize({
          sessionID: value.sessionID,
          providerID: value.model.providerID,
          modelID: value.model.modelID,
        })
        return {
          admittedSeq: 0,
          id: value.id ?? "",
          sessionID: value.sessionID,
          timeCreated: Date.now(),
          type: "compaction",
        }
      },
      revert: {
        stage: async (value: SessionRevertStageInput) => {
          await legacy().session.revert(value)
          return { messageID: value.messageID }
        },
        clear: async (value: SessionRevertClearInput) => {
          await legacy().session.unrevert(value)
        },
      },
    },
    project: {
      async current(value?: { location?: { directory?: string } }) {
        const result = await legacy(value?.location).project.current()
        if (!result.data) throw new Error("Project not found")
        return { id: result.data.id, directory: result.data.worktree } satisfies ProjectCurrent
      },
      async directories(value: { projectID: string; location?: { directory?: string } }) {
        const result = await legacy(value.location).project.directories({ projectID: value.projectID })
        return (result.data ?? []).map((item) => ({ directory: item.directory }))
      },
    },
    vcs: {
      async status(value?: { location?: { directory?: string } }) {
        const result = await legacy(value?.location).vcs.status()
        return located(result.data ?? [], value?.location)
      },
      async diff(value: VcsDiffInput) {
        const result = await legacy(value.location).vcs.diff({
          mode: value.mode === "working" ? "git" : (value.mode ?? "git"),
          context: value.context,
        })
        return located(
          (result.data ?? []).map((file) => ({
            file: file.file,
            patch: file.patch ?? "",
            additions: file.additions,
            deletions: file.deletions,
            status: file.status ?? "modified",
          })),
          value.location,
        )
      },
    },
    file: {
      async list(value?: FileListInput) {
        const result = await legacy(value?.location).file.list({ path: value?.path ?? "" })
        return located(result.data ?? [], value?.location)
      },
      async find(value: FileFindInput, options?: RequestOptions) {
        const result = await legacy(value.location).find.files(
          {
            query: value.query,
            dirs: value.type === undefined ? undefined : value.type === "directory" ? "true" : "false",
            limit: value.limit,
          },
          options,
        )
        return located(
          (result.data ?? []).map((path) => ({ path, type: value.type ?? "file" })),
          value.location,
        )
      },
    },
    integration: {
      async get(value: { integrationID: string; location?: { directory?: string } }) {
        const methods = ((await legacy(value.location).provider.auth()).data?.[value.integrationID] ?? []).map(
          (method, index) =>
            method.type === "api"
              ? { type: "key" as const, label: method.label }
              : { type: "oauth" as const, id: String(index), label: method.label, prompts: method.prompts },
        )
        return located(
          {
            id: value.integrationID,
            name: value.integrationID,
            methods,
            connections: [],
          },
          value.location,
        )
      },
      connect: {
        key: async (value: { integrationID: string; key: string; location?: { directory?: string } }) => {
          await legacy(value.location).auth.set({
            providerID: value.integrationID,
            auth: { type: "api", key: value.key },
          })
          await legacy(value.location).instance.dispose()
          await input.legacy().instance.dispose()
        },
      },
      oauth: {
        connect: async (value: { integrationID: string; methodID: string; inputs?: Record<string, string>; location?: { directory?: string } }) => {
          const method = Number(value.methodID)
          const result = await legacy(value.location).provider.oauth.authorize(
            { providerID: value.integrationID, method, inputs: value.inputs },
            { throwOnError: true },
          )
          if (!result.data) throw new Error("Failed to start OAuth authorization")
          return located(
            {
              attemptID: `${value.integrationID}:${method}`,
              url: result.data.url,
              instructions: result.data.instructions,
              mode: result.data.method,
              time: { created: Date.now(), expires: Date.now() + 10 * 60 * 1000 },
            },
            value.location,
          )
        },
        complete: async (value: { integrationID: string; attemptID: string; code: string; location?: { directory?: string } }) => {
          const method = Number(value.attemptID.split(":").at(-1))
          await legacy(value.location).provider.oauth.callback(
            { providerID: value.integrationID, method, code: value.code },
            { throwOnError: true },
          )
          await legacy(value.location).instance.dispose()
          await input.legacy().instance.dispose()
        },
        status: async (value: { integrationID: string; attemptID: string; location?: { directory?: string } }) => {
          const method = Number(value.attemptID.split(":").at(-1))
          await legacy(value.location).provider.oauth.callback(
            { providerID: value.integrationID, method },
            { throwOnError: true },
          )
          await legacy(value.location).instance.dispose()
          await input.legacy().instance.dispose()
          return located(
            { status: "complete" as const, time: { created: Date.now(), expires: Date.now() } },
            value.location,
          )
        },
      },
    },
    pty: {
      async list(value?: { location?: { directory?: string } }) {
        return located((await legacy(value?.location).pty.list()).data ?? [], value?.location)
      },
      async create(value?: PtyCreateInput) {
        const result = await legacy(value?.location).pty.create({
          command: value?.command,
          args: value?.args ? [...value.args] : undefined,
          cwd: value?.cwd,
          title: value?.title,
          env: value?.env,
        })
        if (!result.data) throw new Error("Failed to create terminal")
        return located(result.data, value?.location)
      },
      async get(value: { ptyID: string; location?: { directory?: string } }) {
        const result = await legacy(value.location).pty.get({ ptyID: value.ptyID })
        if (!result.data) throw new Error(`Terminal not found: ${value.ptyID}`)
        return located(result.data, value.location)
      },
      async update(value: PtyUpdateInput) {
        const result = await legacy(value.location).pty.update({
          ptyID: value.ptyID,
          title: value.title,
          size: value.size,
        })
        if (!result.data) throw new Error(`Terminal not found: ${value.ptyID}`)
        return located(result.data, value.location)
      },
      async remove(value: { ptyID: string; location?: { directory?: string } }) {
        await legacy(value.location).pty.remove({ ptyID: value.ptyID })
      },
    },
    permission: {
      async reply(value: PermissionReplyInput) {
        await legacy(value.location).permission.respond({
          sessionID: value.sessionID,
          permissionID: value.requestID,
          response: value.reply,
          directory: directory(value.location),
        })
      },
    },
    question: {
      async reply(value: QuestionReplyInput) {
        await legacy().question.reply({
          requestID: value.requestID,
          answers: value.answers.map((answer) => [...answer]),
        })
      },
      async reject(value: QuestionRejectInput) {
        await legacy().question.reject({ requestID: value.requestID })
      },
    },
    reference: {
      async list(value) {
        const result = await request<ReferenceInfo[]>({
          path: "/reference",
          directory: directory(value?.location),
        })
        if (Array.isArray(result)) return result
        return unwrap<ReferenceInfo[]>(result) ?? []
      },
    },
    backup: {
      async status() {
        return unwrap<BackupStatus>(await request({ path: "/backup/status" }))
      },
      async run() {
        return unwrap<BackupRunResult>(await request({ path: "/backup/run", method: "POST" }))
      },
      async snapshots(value) {
        return unwrap<BackupSnapshotSummary[]>(
          await request({ path: "/backup/snapshots", query: { limit: value?.limit } }),
        )
      },
      async configure(value) {
        return unwrap<BackupStatus>(await request({ path: "/backup/configure", method: "POST", body: value }))
      },
    },
  }
}
