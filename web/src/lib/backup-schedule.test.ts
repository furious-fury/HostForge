import { describe, expect, it } from "vitest"

import { readSchedule, scheduleText, writeSchedule } from "@/lib/backup-schedule"

describe("backup schedule", () => {
  it.each([
    ["0 */6 * * *", "Every 6 hours"],
    ["*/5 * * * *", "Every 5 minutes"],
    ["0 * * * *", "Every hour"],
    ["0 2 * * *", "Every day at 02:00"],
    ["30 23 * * 5", "Every Friday at 23:30"],
    ["0 2 1 * *", "Cron 0 2 1 * *"],
    ["99 2 * * *", "Cron 99 2 * * *"],
  ])("reads %s as %s, and writes it back unchanged", (cron, text) => {
    expect(scheduleText(cron)).toBe(text)
    expect(writeSchedule(readSchedule(cron))).toBe(cron)
  })
})
