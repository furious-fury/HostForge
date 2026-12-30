/** "3m ago", for lists. Put the exact time in a title. */
export function relativeTime(value: string, now = Date.now()) {
  const seconds = Math.max(0, Math.floor((now - Date.parse(value)) / 1000))
  if (seconds < 60) return "just now"
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h ago`
  return `${Math.floor(seconds / 86_400)}d ago`
}

/** "in 5h", for something planned. */
export function timeUntil(value: string, now = Date.now()) {
  const minutes = Math.ceil((Date.parse(value) - now) / 60_000)
  if (minutes < 1) return "now"
  if (minutes < 60) return `in ${minutes}m`
  return minutes < 48 * 60 ? `in ${Math.round(minutes / 60)}h` : `in ${Math.round(minutes / 1440)}d`
}

/** The server sends the year 1 for a time that is not set. */
export function knownTime(value?: string) {
  return value && Date.parse(value) > 0 ? value : undefined
}

/** "142 MB", for the memory of one app. */
export function formatMemory(bytes: number) {
  return bytes >= gibibyte ? formatGigabytes(bytes) : `${Math.round(bytes / 1024 ** 2)} MB`
}

/** "3.2 KB", for sizes that can be small. */
export function formatSize(bytes: number) {
  const units = ["B", "KB", "MB", "GB", "TB"]
  const step = bytes < 1 ? 0 : Math.min(Math.floor(Math.log2(bytes) / 10), units.length - 1)
  const value = bytes / 1024 ** step
  return `${step === 0 || value >= 10 ? Math.round(value) : value.toFixed(1)} ${units[step]}`
}

/** "3.2 KB/s" */
export function formatRate(bytesPerSecond: number) {
  return `${formatSize(bytesPerSecond)}/s`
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

/** A small value must not read as zero. */
export function percentText(value: number) {
  return value > 0 && value < 1 ? "<1%" : `${Math.round(value)}%`
}

/** Server error codes such as "stop_container_failed" are not sentences. */
export function errorText(error: Error) {
  return `The server said: ${error.message.replaceAll("_", " ")}.`
}
