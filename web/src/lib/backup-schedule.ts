/** The schedules that need no cron knowledge. The server only knows cron. */
export type BackupTimes = { every: "6h" | "day" | "week" | "cron"; time: string; weekday: string; cron: string }

export const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

const everySixHours = "0 */6 * * *"

export function readSchedule(cron: string): BackupTimes {
  const defaults = { time: "02:00", weekday: "0", cron }
  if (cron.trim() === everySixHours) return { ...defaults, every: "6h" }
  const [, minute, hour, weekday] = /^(\d{1,2}) (\d{1,2}) \* \* (\*|[0-6])$/.exec(cron.trim()) ?? []
  if (!hour || Number(hour) > 23 || Number(minute) > 59) return { ...defaults, every: "cron" }
  const time = `${hour.padStart(2, "0")}:${minute.padStart(2, "0")}`
  return weekday === "*" ? { ...defaults, every: "day", time } : { ...defaults, every: "week", time, weekday }
}

export function writeSchedule({ every, time, weekday, cron }: BackupTimes) {
  if (every === "cron") return cron.trim()
  if (every === "6h") return everySixHours
  const [hour, minute] = time.split(":").map(Number)
  return `${minute} ${hour} * * ${every === "day" ? "*" : weekday}`
}

/** "Every day at 02:00" */
export function scheduleText(schedule: string) {
  const { every, time, weekday, cron } = readSchedule(schedule)
  if (every === "6h") return "Every 6 hours"
  if (every === "day") return `Every day at ${time}`
  if (every === "week") return `Every ${weekdays[Number(weekday)]} at ${time}`
  return `Cron ${cron}`
}
