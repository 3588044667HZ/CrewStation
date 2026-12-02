export * as PublicEventManifest from "./public-event-manifest"

import { Event } from "@crewstation/schema/event"
import { EventManifest } from "@crewstation/schema/event-manifest"

export const Definitions = EventManifest.ServerDefinitions
export const Latest = Event.latest(Definitions)
