import type { HostSampleDTO, SettingsDTO, SystemStatusDTO } from "@/api"
import type { Tone } from "@/components/status"
import { formatGigabytes, percentText } from "@/lib/format"
import { freeSpace, rootDisk } from "@/lib/problems"

type Check = SystemStatusDTO["checks"][number]

type Advice = {
  name: string
  /** What stops when it is broken. */
  job: string
  broken: string
  /** Reads or starts something. It never stops a running app. */
  command: string
}

const logs = "sudo journalctl -u hostforge-server -n 50"

const advice: Record<string, Advice> = {
  docker: { name: "Docker", job: "Runs your apps and databases", broken: "HostForge cannot reach Docker, so nothing can deploy, start or stop. Start Docker on the server:", command: "sudo systemctl start docker" },
  caddy: { name: "Caddy", job: "Sends visitors to your apps, with HTTPS", broken: "Nothing answers on port 80 or 443, so visitors cannot reach your apps. Start Caddy on the server:", command: "sudo systemctl start caddy" },
  webhooks: { name: "GitHub webhooks", job: "Start a deploy when you push code", broken: "HostForge does not answer on its own webhook address, so a push does not start a deploy. Its logs say why:", command: logs },
}

const pills: Record<string, { tone: Tone; label: string }> = {
  RUNNING: { tone: "good", label: "Works" },
  READY: { tone: "good", label: "Works" },
  WARNING: { tone: "warning", label: "Needs a fix" },
  SKIPPED: { tone: "off", label: "Not used" },
}

/** One server check in plain words, with the fix when it failed. */
export function explainCheck(check: Check): { tone: Tone; label: string; name: string; job: string; note?: string; command?: string } {
  const known = advice[check.id]
  const pill = pills[check.status] ?? { tone: "bad" as const, label: "Broken" }
  const about = { ...pill, name: known?.name ?? check.label, job: known?.job ?? "" }
  if (pill.tone === "good") return { ...about, note: check.detail }
  if (check.status === "SKIPPED" || !known) return { ...about, note: check.detail }
  if (check.error_code === "caddy_validate_failed") return { ...about, note: "The Caddy config has a mistake, so Caddy keeps the old routes. Press \"Check routes\" below to see it." }
  return { ...about, note: known.broken, command: known.command }
}

/** "3 days, 4 hours" */
export function uptimeText(seconds: number) {
  const parts = [["day", seconds / 86_400], ["hour", seconds % 86_400 / 3600], ["minute", seconds % 3600 / 60]] as const
  const counts = parts.map(([unit, value]) => ({ unit, count: Math.floor(value) }))
  const first = counts.findIndex(({ count }) => count > 0)
  if (first < 0) return "Less than a minute"
  return counts.slice(first, first + 2).filter(({ count }) => count > 0).map(({ unit, count }) => `${count} ${unit}${count === 1 ? "" : "s"}`).join(", ")
}

type Facts = { status?: SystemStatusDTO; settings?: SettingsDTO; sample?: HostSampleDTO }

/** Text for a public bug report. Leave out names, addresses, folders and the words of Caddy: they can say who you are. */
export function healthReport({ status, settings, sample }: Facts) {
  const disk = sample && rootDisk(sample)
  const build = settings?.build
  return [
    `HostForge ${status?.version ?? "not known"}${build?.commit ? ` (${build.commit})` : ""}`,
    build && `System: ${build.os}/${build.arch}, ${build.go_version}`,
    build && `HostForge up: ${uptimeText(build.uptime_seconds)}`,
    ...(status?.checks ?? []).map(({ id, status: state, error_code }) => `Check ${id}: ${state}${error_code ? ` (${error_code})` : ""}`),
    sample && `CPU: ${percentText(sample.cpu_pct)}${sample.per_core_pct ? ` of ${sample.per_core_pct.length} cores` : ""}`,
    sample && `Memory: ${formatGigabytes(sample.mem.used_bytes)} of ${formatGigabytes(sample.mem.total_bytes)}`,
    disk && `Disk: ${formatGigabytes(freeSpace(disk))} free of ${formatGigabytes(disk.total_bytes)}`,
  ].filter(Boolean).join("\n")
}
