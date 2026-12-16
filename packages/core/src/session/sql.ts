import { sqliteTable, text, integer, index, primaryKey, real, uniqueIndex } from "drizzle-orm/sqlite-core"
import * as DatabasePath from "../database/path"
import { ProjectTable } from "../project/sql"
import type { SessionMessage } from "./message"
import type { Prompt } from "./prompt"
import type { SessionInput } from "./input"
import { PermissionV1 } from "../v1/permission"
import { ProjectV2 } from "../project"
import type { SessionSchema } from "./schema"
import type { MessageID, PartID, SessionV1 } from "../v1/session"
import { WorkspaceV2 } from "../workspace"
import { Timestamps } from "../database/schema.sql"
import { AgentV2 } from "../agent"
import type { Revert } from "@crewstation/schema/revert"

type SessionMessageData = Omit<(typeof SessionMessage.Message)["Encoded"], "type" | "id">
type V1MessageData = Omit<SessionV1.Info, "id" | "sessionID">
type V1PartData = Omit<SessionV1.Part, "id" | "sessionID" | "messageID">

export type LegacyFileDiff = {
  file?: string
  patch?: string
  additions: number
  deletions: number
  status?: "added" | "deleted" | "modified"
}

export const SessionTable = sqliteTable(
  "session",
  {
    id: text().$type<SessionSchema.ID>().primaryKey(),
    project_id: text()
      .$type<ProjectV2.ID>()
      .notNull()
      .references(() => ProjectTable.id, { onDelete: "cascade" }),
    workspace_id: text().$type<WorkspaceV2.ID>(),
    parent_id: text().$type<SessionSchema.ID>(),
    slug: text().notNull(),
    directory: DatabasePath.directoryColumn().notNull(),
    path: DatabasePath.pathColumn(),
    title: text().notNull(),
    version: text().notNull(),
    share_url: text(),
    summary_additions: integer(),
    summary_deletions: integer(),
    summary_files: integer(),
    summary_diffs: text({ mode: "json" }).$type<LegacyFileDiff[]>(),
    metadata: text({ mode: "json" }).$type<Record<string, unknown>>(),
    cost: real().notNull().default(0),
    tokens_input: integer().notNull().default(0),
    tokens_output: integer().notNull().default(0),
    tokens_reasoning: integer().notNull().default(0),
    tokens_cache_read: integer().notNull().default(0),
    tokens_cache_write: integer().notNull().default(0),
    revert: text({ mode: "json" }).$type<Revert.State>(),
    permission: text({ mode: "json" }).$type<PermissionV1.Ruleset>(),
    agent: text(),
    model: text({ mode: "json" }).$type<{
      id: string
      providerID: string
      variant?: string
    }>(),
    ...Timestamps,
    time_compacting: integer(),
    time_archived: integer(),
  },
  (table) => [
    index("session_project_idx").on(table.project_id),
    index("session_workspace_idx").on(table.workspace_id),
    index("session_parent_idx").on(table.parent_id),
  ],
)

export const MessageTable = sqliteTable(
  "message",
  {
    id: text().$type<MessageID>().primaryKey(),
    session_id: text()
      .$type<SessionSchema.ID>()
      .notNull()
      .references(() => SessionTable.id, { onDelete: "cascade" }),
    ...Timestamps,
    data: text({ mode: "json" }).notNull().$type<V1MessageData>(),
  },
  (table) => [index("message_session_time_created_id_idx").on(table.session_id, table.time_created, table.id)],
)

export const PartTable = sqliteTable(
  "part",
  {
    id: text().$type<PartID>().primaryKey(),
    message_id: text()
      .$type<MessageID>()
      .notNull()
      .references(() => MessageTable.id, { onDelete: "cascade" }),
    session_id: text().$type<SessionSchema.ID>().notNull(),
    ...Timestamps,
    data: text({ mode: "json" }).notNull().$type<V1PartData>(),
  },
  (table) => [
    index("part_message_id_id_idx").on(table.message_id, table.id),
    index("part_session_idx").on(table.session_id),
  ],
)

export const TodoTable = sqliteTable(
  "todo",
  {
    session_id: text()
      .$type<SessionSchema.ID>()
      .notNull()
      .references(() => SessionTable.id, { onDelete: "cascade" }),
    content: text().notNull(),
    status: text().notNull(),
    priority: text().notNull(),
    position: integer().notNull(),
    ...Timestamps,
  },
  (table) => [
    primaryKey({ columns: [table.session_id, table.position] }),
    index("todo_session_idx").on(table.session_id),
  ],
)

export const SessionMessageTable = sqliteTable(
  "session_message",
  {
    id: text().$type<SessionMessage.ID>().primaryKey(),
    session_id: text()
      .$type<SessionSchema.ID>()
      .notNull()
      .references(() => SessionTable.id, { onDelete: "cascade" }),
    type: text().$type<SessionMessage.Type>().notNull(),
    seq: integer().notNull(),
    ...Timestamps,
    data: text({ mode: "json" }).notNull().$type<SessionMessageData>(),
  },
  (table) => [
    uniqueIndex("session_message_session_seq_idx").on(table.session_id, table.seq),
    index("session_message_session_type_seq_idx").on(table.session_id, table.type, table.seq),
    index("session_message_session_time_created_id_idx").on(table.session_id, table.time_created, table.id),
    index("session_message_time_created_idx").on(table.time_created),
  ],
)

export const SessionInputTable = sqliteTable(
  "session_input",
  {
    id: text().$type<SessionMessage.ID>().primaryKey(),
    session_id: text()
      .$type<SessionSchema.ID>()
      .notNull()
      .references(() => SessionTable.id, { onDelete: "cascade" }),
    prompt: text({ mode: "json" }).notNull().$type<Prompt>(),
    delivery: text().$type<SessionInput.Delivery>().notNull(),
    admitted_seq: integer().notNull(),
    promoted_seq: integer(),
    time_created: integer()
      .notNull()
      .$default(() => Date.now()),
  },
  (table) => [
    index("session_input_session_pending_delivery_seq_idx").on(
      table.session_id,
      table.promoted_seq,
      table.delivery,
      table.admitted_seq,
    ),
    uniqueIndex("session_input_session_admitted_seq_idx").on(table.session_id, table.admitted_seq),
    uniqueIndex("session_input_session_promoted_seq_idx").on(table.session_id, table.promoted_seq),
  ],
)

export const AgentMessageTable = sqliteTable(
  "agent_message",
  {
    id: text().primaryKey(),
    root_session_id: text().$type<SessionSchema.ID>().notNull(),
    from_session_id: text().$type<SessionSchema.ID>().notNull(),
    from_agent: text(),
    to_session_id: text().$type<SessionSchema.ID>().notNull(),
    kind: text().notNull().default("note"),
    body: text().notNull(),
    hop: integer().notNull().default(0),
    reply_to: text(),
    status: text().notNull().default("delivered"),
    time_created: integer()
      .notNull()
      .$default(() => Date.now()),
  },
  (table) => [index("idx_agent_message_to").on(table.to_session_id, table.time_created)],
)

export const BlackboardTable = sqliteTable(
  "session_blackboard",
  {
    root_session_id: text().$type<SessionSchema.ID>().notNull(),
    key: text().notNull(),
    value: text().notNull(),
    author_session_id: text().$type<SessionSchema.ID>(),
    author_agent: text(),
    version: integer().notNull().default(1),
    ...Timestamps,
  },
  (table) => [primaryKey({ columns: [table.root_session_id, table.key] })],
)

export const TeamTaskTable = sqliteTable(
  "team_task",
  {
    root_session_id: text().$type<SessionSchema.ID>().notNull(),
    id: text().notNull(),
    subject: text().notNull(),
    description: text().notNull(),
    status: text().notNull(),
    owner: text(),
    blocked_by: text({ mode: "json" }).$type<string[]>().notNull(),
    evidence: text(),
    version: integer().notNull(),
    author_session_id: text().$type<SessionSchema.ID>(),
    author_agent: text(),
    ...Timestamps,
  },
  (table) => [
    primaryKey({ columns: [table.root_session_id, table.id] }),
    index("idx_team_task_root").on(table.root_session_id, table.time_created),
  ],
)

export type TeamArtifactRef = {
  id: string
  version: number
}

export const TeamArtifactTable = sqliteTable(
  "team_artifact",
  {
    root_session_id: text().$type<SessionSchema.ID>().notNull(),
    id: text().notNull(),
    title: text().notNull(),
    author_session_id: text().$type<SessionSchema.ID>(),
    author_agent: text(),
    derived_from: text({ mode: "json" }).$type<TeamArtifactRef[]>().notNull(),
    current_version: integer().notNull(),
    retracted_at: integer(),
    retracted_reason: text(),
    ...Timestamps,
  },
  (table) => [
    primaryKey({ columns: [table.root_session_id, table.id] }),
    index("idx_team_artifact_root").on(table.root_session_id, table.time_created),
  ],
)

export const TeamArtifactVersionTable = sqliteTable(
  "team_artifact_version",
  {
    root_session_id: text().$type<SessionSchema.ID>().notNull(),
    artifact_id: text().notNull(),
    version: integer().notNull(),
    content: text().notNull(),
    note: text(),
    author_session_id: text().$type<SessionSchema.ID>(),
    author_agent: text(),
    time_created: integer().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.root_session_id, table.artifact_id, table.version] }),
    index("idx_team_artifact_version_artifact").on(table.root_session_id, table.artifact_id, table.version),
  ],
)

export const SessionContextEpochTable = sqliteTable("session_context_epoch", {
  session_id: text()
    .$type<SessionSchema.ID>()
    .primaryKey()
    .references(() => SessionTable.id, { onDelete: "cascade" }),
  baseline: text().notNull(),
  snapshot: text({ mode: "json" }).notNull().$type<unknown>(),
  baseline_seq: integer().notNull(),
})
