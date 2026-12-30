/** "3m ago", for lists. Put the exact time in a title. */
export function relativeTime(value: string, now = Date.now()) {
  const seconds = Math.max(0, Math.floor((now - Date.parse(value)) / 1000))
  if (seconds < 60) return "just now"
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h ago`
  return `${Math.floor(seconds / 86_400)}d ago`
}

/** "48s" or "2m 05s", for work that runs now. */
export function elapsedTime(milliseconds: number) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000))
  if (seconds < 60) return `${seconds}s`
  return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`
}

export const gibibyte = 1024 ** 3

export function formatGigabytes(bytes: number) {
  const value = bytes / gibibyte
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} GB`
}

/** Server error codes such as "stop_container_failed" are not sentences. */
/** A small value must not read as zero. */
export function percentText(value: number) {
  return value > 0 && value < 1 ? "<1%" : `${Math.round(value)}%`
}

export function errorText(error: Error) {
  return `The server said: ${error.message.replaceAll("_", " ")}.`
}
