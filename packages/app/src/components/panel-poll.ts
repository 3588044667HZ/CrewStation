import { onCleanup } from "solid-js"

/**
 * Agent-team panels poll their read routes while the window is visible because
 * team live events are best-effort and may be missed.
 */
export function createPanelPoll(refresh: () => void, intervalMs = 3000) {
  const tick = () => {
    if (typeof document !== "undefined" && document.hidden) return
    refresh()
  }
  const timer = setInterval(tick, intervalMs)
  if (typeof document !== "undefined") {
    // Coming back from occluded/minimized should refresh immediately instead
    // of waiting for the next interval.
    document.addEventListener("visibilitychange", tick)
    onCleanup(() => {
      clearInterval(timer)
      document.removeEventListener("visibilitychange", tick)
    })
    return
  }
  onCleanup(() => clearInterval(timer))
}
