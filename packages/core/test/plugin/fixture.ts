import { AgentV2 } from "@crewstation/core/agent"
import { AISDK } from "@crewstation/core/aisdk"
import { Catalog } from "@crewstation/core/catalog"
import { CommandV2 } from "@crewstation/core/command"
import { Credential } from "@crewstation/core/credential"
import { AppNodeBuilder } from "@crewstation/core/effect/app-node-builder"
import { LayerNodePlatform } from "@crewstation/core/effect/app-node-platform"
import { LayerNode } from "@crewstation/core/effect/layer-node"
import { EventV2 } from "@crewstation/core/event"
import { FileSystem } from "@crewstation/core/filesystem"
import { FSUtil } from "@crewstation/core/fs-util"
import { Integration } from "@crewstation/core/integration"
import { Location } from "@crewstation/core/location"
import { Npm } from "@crewstation/core/npm"
import { PluginV2 } from "@crewstation/core/plugin"
import { Reference } from "@crewstation/core/reference"
import { SkillV2 } from "@crewstation/core/skill"
import { Effect, Layer } from "effect"
import { tempLocationLayer } from "../fixture/location"

const npmLayer = Layer.succeed(
  Npm.Service,
  Npm.Service.of({
    add: () => Effect.succeed({ directory: "", entrypoint: undefined }),
    install: () => Effect.void,
    which: () => Effect.succeed(undefined),
  }),
)

export const PluginTestLayer = AppNodeBuilder.build(
  LayerNode.group([
    FileSystem.node,
    FSUtil.node,
    Location.node,
    Npm.node,
    Credential.node,
    EventV2.node,
    LayerNodePlatform.httpClient,
    PluginV2.node,
    AgentV2.node,
    AISDK.node,
    Catalog.node,
    CommandV2.node,
    Integration.node,
    Reference.node,
    SkillV2.node,
  ]),
  [
    [Location.node, tempLocationLayer],
    [Npm.node, npmLayer],
  ],
)
