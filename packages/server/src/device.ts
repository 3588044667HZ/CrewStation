import { Schema } from "effect"

import os from "node:os"

export type DeviceInfo = {
  readonly name: string
  readonly platform: string
  readonly hostname: string
}

export function device(): DeviceInfo {
  const hostname = os.hostname()
  return {
    name: process.env.OPENCODE_DEVICE_NAME?.trim() || hostname,
    platform: process.platform,
    hostname,
  }
}

export const Device = Schema.Struct({
  name: Schema.String,
  platform: Schema.String,
  hostname: Schema.String,
})
