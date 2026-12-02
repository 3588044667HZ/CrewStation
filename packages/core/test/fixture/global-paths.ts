import { Global } from "@crewstation/core/global"

console.log(
  JSON.stringify({
    home: Global.Path.home,
    data: Global.Path.data,
    cache: Global.Path.cache,
    config: Global.Path.config,
    state: Global.Path.state,
    tmp: Global.Path.tmp,
    bin: Global.Path.bin,
    log: Global.Path.log,
    repos: Global.Path.repos,
  }),
)