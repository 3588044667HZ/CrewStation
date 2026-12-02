import { ListenerStatus, StartLanInput, Status } from "@/server/listeners"

import { HttpApi, HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/unstable/httpapi"
import { InvalidRequestError } from "../errors"
import { Authorization } from "../middleware/authorization"
import { described } from "./metadata"

export const ListenerPaths = {
  status: "/global/listeners",
  lan: "/global/listeners/lan",
} as const

export const ListenersApi = HttpApi.make("listeners").add(
  HttpApiGroup.make("listeners")
    .add(
      HttpApiEndpoint.get("status", ListenerPaths.status, {
        success: described(Status, "Listener state for the embedded server"),
      }).annotateMerge(
        OpenApi.annotations({
          identifier: "listeners.status",
          summary: "Get listener status",
          description: "Report loopback and LAN listener state. Only exposed on the loopback listener.",
        }),
      ),
      HttpApiEndpoint.post("startLan", ListenerPaths.lan, {
        payload: StartLanInput,
        success: described(ListenerStatus, "LAN listener state"),
        error: InvalidRequestError,
      }).annotateMerge(
        OpenApi.annotations({
          identifier: "listeners.lan.start",
          summary: "Start the LAN listener",
          description: "Start the fixed 0.0.0.0:4096 LAN listener without restarting the shared runtime.",
        }),
      ),
      HttpApiEndpoint.delete("stopLan", ListenerPaths.lan, {
        success: described(ListenerStatus, "LAN listener state"),
      }).annotateMerge(
        OpenApi.annotations({
          identifier: "listeners.lan.stop",
          summary: "Stop the LAN listener",
          description: "Stop the LAN listener without restarting the shared runtime or closing loopback.",
        }),
      ),
    )
    .middleware(Authorization)
    .annotateMerge(OpenApi.annotations({ title: "listeners", description: "Embedded server listener control." })),
)
