import { Reference } from "@opencode-ai/core/reference"
import { Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/unstable/httpapi"
import { described } from "./metadata"
import { InstanceContextMiddleware } from "../middleware/instance-context"
import { WorkspaceRoutingMiddleware, WorkspaceRoutingQuery } from "../middleware/workspace-routing"
import { Authorization } from "../middleware/authorization"

export const ReferenceApi = HttpApi.make("reference").add(
  HttpApiGroup.make("reference")
    .add(
      HttpApiEndpoint
        .get("list", "/reference", {
          query: WorkspaceRoutingQuery,
          success: described(Schema.Array(Reference.Info), "Project references"),
        })
        .annotateMerge(OpenApi.annotations({ identifier: "reference.list", summary: "List references" })),
    )
    .middleware(InstanceContextMiddleware)
    .middleware(WorkspaceRoutingMiddleware)
    .middleware(Authorization),
)
