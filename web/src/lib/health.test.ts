import { expect, it } from "vitest"

import { uptimeText } from "./health"

it.each([
  [20, "Less than a minute"],
  [60, "1 minute"],
  [3600, "1 hour"],
  [8100, "2 hours, 15 minutes"],
  [86_400 + 300, "1 day"],
  [273_600, "3 days, 4 hours"],
])("writes an uptime of %d seconds as words", (seconds, text) => expect(uptimeText(seconds)).toBe(text))
