import { expect, it } from "vitest"

import { formatRuntimeLogLine } from "@/runtime-log-format"

it("formats Caddy access JSON as readable runtime activity", () => {
  const line = JSON.stringify({
    logger: "http.log.access.log0",
    msg: "handled request",
    duration: 0.00124,
    size: 30040,
    status: 200,
    request: { method: "GET", uri: "/img/children.jpg", client_ip: "143.105.174.165" },
  })

  expect(formatRuntimeLogLine(line)).toBe("[access] 200 GET /img/children.jpg · 1 ms · 29.3 KB · 143.105.174.165")
  expect(formatRuntimeLogLine("server started")).toBe("server started")
})
