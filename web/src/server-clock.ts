import { useEffect, useState, useSyncExternalStore } from "react"

// Every answer has a Date header with the server's time, in whole seconds. The
// difference with this computer's clock is enough to keep a clock running.
let offset: number | undefined
const listeners = new Set<() => void>()

export function readServerDate(headers: Headers) {
  const serverTime = Date.parse(headers.get("Date") ?? "")
  if (Number.isNaN(serverTime)) return
  // On average half of a second was cut off.
  const next = serverTime + 500 - Date.now()
  // Slow answers and cut seconds move the difference a little. Ignore that.
  if (offset !== undefined && Math.abs(next - offset) < 2000) return
  offset = next
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** The server's time now, or undefined until the first answer. */
export function useServerTime() {
  const known = useSyncExternalStore(subscribe, () => offset)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  return known === undefined ? undefined : new Date(now + known)
}
