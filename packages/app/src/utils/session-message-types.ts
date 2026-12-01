export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue }

export type MoneyUSD = number

export type ModelRef = {
  id: string
  providerID: string
  variant?: string
}

export type TokenUsageInfo = {
  input: number
  output: number
  reasoning: number
  cache: {
    read: number
    write: number
  }
}

export type PromptFileSource = { type: "inline" } | { type: "uri"; uri: string }

export type PromptMention = {
  start: number
  end: number
  text: string
}

export type PromptFileAttachment = {
  data: string
  mime: string
  source: PromptFileSource
  name?: string
  description?: string
  mention?: PromptMention
}

export type PromptAgentAttachment = {
  name: string
  mention?: PromptMention
}

export type SessionStructuredError = {
  type: string
  message: string
}

export type SessionMessageProviderState = {
  [key: string]: JsonValue
}

export type SessionMessageAgentSelected = {
  id: string
  metadata?: { [key: string]: JsonValue }
  time: { created: number }
  type: "agent-switched"
  agent: string
}

export type SessionMessageModelSelected = {
  id: string
  metadata?: { [key: string]: JsonValue }
  time: { created: number }
  type: "model-switched"
  model: ModelRef
  previous?: ModelRef
}

export type SessionMessageUser = {
  id: string
  metadata?: { [key: string]: JsonValue }
  time: { created: number }
  text: string
  files?: PromptFileAttachment[]
  agents?: PromptAgentAttachment[]
  type: "user"
}

export type SessionMessageSynthetic = {
  id: string
  metadata?: { [key: string]: JsonValue }
  time: { created: number }
  text: string
  description?: string
  type: "synthetic"
}

export type SessionMessageSystem = {
  id: string
  metadata?: { [key: string]: JsonValue }
  time: { created: number }
  type: "system"
  text: string
}

export type SessionMessageSkill = {
  id: string
  metadata?: { [key: string]: JsonValue }
  time: { created: number }
  type: "skill"
  skill: string
  name: string
  text: string
}

export type SessionMessageShell = {
  id: string
  metadata?: { [key: string]: JsonValue }
  time: {
    created: number
    completed?: number
  }
  type: "shell"
  shellID: string
  command: string
  status: "running" | "exited" | "timeout" | "killed"
  exit?: number | "Infinity" | "-Infinity" | "NaN"
  output?: {
    output: string
    cursor: number
    size: number
    truncated: boolean
  }
}

export type SessionMessageAssistantText = {
  type: "text"
  text: string
}

export type SessionMessageToolStateStreaming = {
  status: "streaming"
  input: string
}

export type SessionMessageToolStateRunning = {
  status: "running"
  input: { [key: string]: JsonValue }
  metadata: { [key: string]: JsonValue }
}

export type ToolTextContent = {
  type: "text"
  text: string
}

export type ToolFileContent = {
  type: "file"
  uri: string
  mime: string
  name?: string
}

export type LLMToolContent = ToolTextContent | ToolFileContent

export type SessionMessageToolStateCompleted = {
  status: "completed"
  input: { [key: string]: JsonValue }
  content: [LLMToolContent, ...LLMToolContent[]]
  metadata?: { [key: string]: JsonValue }
}

export type SessionMessageToolStateError = {
  status: "error"
  input: { [key: string]: JsonValue }
  error: SessionStructuredError
  content?: [LLMToolContent, ...LLMToolContent[]]
  metadata?: { [key: string]: JsonValue }
}

export type SessionMessageAssistantReasoning = {
  type: "reasoning"
  text: string
  state?: SessionMessageProviderState
  time?: {
    created: number
    completed?: number
  }
}

export type SessionMessageAssistantRetry = {
  attempt: number
  at: number
  error: SessionStructuredError
}

export type SessionMessageAssistantTool = {
  type: "tool"
  id: string
  name: string
  executed?: boolean
  providerState?: SessionMessageProviderState
  providerResultState?: SessionMessageProviderState
  state:
    | SessionMessageToolStateStreaming
    | SessionMessageToolStateRunning
    | SessionMessageToolStateCompleted
    | SessionMessageToolStateError
  time: {
    created: number
    ran?: number
    completed?: number
  }
}

export type SessionMessageAssistant = {
  id: string
  metadata?: { [key: string]: JsonValue }
  time: {
    created: number
    completed?: number
  }
  type: "assistant"
  agent: string
  model: ModelRef
  content: Array<SessionMessageAssistantText | SessionMessageAssistantReasoning | SessionMessageAssistantTool>
  snapshot?: {
    start?: string
    end?: string
    files?: string[]
  }
  finish?: "stop" | "length" | "tool-calls" | "content-filter" | "error" | "unknown"
  cost?: MoneyUSD
  tokens?: TokenUsageInfo
  error?: SessionStructuredError
  retry?: SessionMessageAssistantRetry
}

export type SessionMessageCompactionRunning = {
  type: "compaction"
  id: string
  metadata?: { [key: string]: JsonValue }
  time: { created: number }
  status: "running"
  reason: "auto" | "manual"
  summary: string
  recent: string
}

export type SessionMessageCompactionCompleted = {
  type: "compaction"
  id: string
  metadata?: { [key: string]: JsonValue }
  time: { created: number }
  status: "completed"
  reason: "auto" | "manual"
  summary: string
  recent: string
}

export type SessionMessageCompactionFailed = {
  type: "compaction"
  id: string
  metadata?: { [key: string]: JsonValue }
  time: { created: number }
  status: "failed"
  reason: "auto" | "manual"
  error: SessionStructuredError
}

export type SessionMessageCompaction =
  | SessionMessageCompactionRunning
  | SessionMessageCompactionCompleted
  | SessionMessageCompactionFailed

export type SessionMessageInfo =
  | SessionMessageAgentSelected
  | SessionMessageModelSelected
  | SessionMessageUser
  | SessionMessageSynthetic
  | SessionMessageSystem
  | SessionMessageSkill
  | SessionMessageShell
  | SessionMessageAssistant
  | SessionMessageCompaction
