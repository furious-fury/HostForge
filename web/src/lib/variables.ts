import type { EnvironmentVariableDTO } from "@/api"

/** What the page can say about a value nobody can read. */
export function savedValue({ value_last4 }: EnvironmentVariableDTO) {
  // The server sends the last four characters. For a shorter value, that is all of it.
  if (value_last4.length === 4) return `Ends in ${value_last4}`
  return value_last4 ? "Short value" : "Empty"
}
