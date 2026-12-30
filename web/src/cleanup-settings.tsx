import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { ReactNode } from "react"

import { api, type CleanupDTO, type CleanupPart, queryKeys, type ServerSettingsDTO } from "@/api"
import { AppSelect } from "@/components/app-select"
import { Facts } from "@/components/facts"
import { LoadError, LoadingRows } from "@/components/states"
import { Status } from "@/components/status"
import { StepSlider } from "@/components/step-slider"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { When } from "@/components/when"
import { errorText, formatSize, gibibyte, timeUntil } from "@/lib/format"
import { orNoLimit, useServerSettings } from "@/server-settings-form"

type Last = NonNullable<CleanupDTO["last"]>

const partNames: Record<CleanupPart, string> = { containers: "containers", images: "app images", build_logs: "build logs", folders: "old files", build_cache: "build cache" }

const count = (amount: number, one: string) => `${amount} ${one}${amount === 1 ? "" : "s"}`

/** "2 app images, 1 build log" */
function removedText(last: Last) {
  const parts = [[last.images, "app image"], [last.build_logs, "build log"], [last.containers, "container"], [last.folders, "old folder"]] as const
  return parts.filter(([amount]) => amount > 0).map(([amount, one]) => count(amount, one)).join(", ") || (last.freed_bytes ? "Old build cache" : "Nothing")
}

export function CleanupNow({ hours }: { hours?: number }) {
  const queryClient = useQueryClient()
  const cleanup = useQuery({ queryKey: queryKeys.cleanup, queryFn: ({ signal }) => api.cleanup(signal), refetchInterval: (query) => query.state.data?.running ? 1500 : 60_000 })
  const start = useMutation({ mutationFn: api.startCleanup, onSuccess: (state) => queryClient.setQueryData(queryKeys.cleanup, state) })
  const { running, last } = cleanup.data ?? {}
  const next = hours && last ? timeUntil(new Date(Date.parse(last.finished_at) + hours * 3_600_000).toISOString()) : undefined

  return (
    <Tray title="Last cleanup" aside={running ? <Status tone="running">Cleaning up</Status> : last?.failed.length ? <Status tone="bad">Not complete</Status> : undefined}>
      {cleanup.data
        ? (
          <>
            {last && last.failed.length > 0 && <p role="alert" className="border-b p-3.5 text-body text-bad">Could not clean: {last.failed.map((part) => partNames[part]).join(", ")}. The log of HostForge says why.</p>}
            {last
              ? <Facts items={[
                { label: "When", value: <When at={last.finished_at} />, mono: true },
                { label: "Space freed", value: formatSize(last.freed_bytes), mono: true },
                { label: "Removed", value: removedText(last), mono: true },
                { label: "Next", value: hours === 0 ? "Off" : next ?? "Soon", mono: true },
              ]} />
              : <p className="p-3.5 text-body text-muted-foreground">Nothing was cleaned yet.</p>}
          </>
        )
        : cleanup.isError ? <LoadError what="the last cleanup" onRetry={() => void cleanup.refetch()} /> : <LoadingRows label="Loading the last cleanup" rows={1} />}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t p-3.5">
        <Button variant="outline" busy={start.isPending || running} disabled={!cleanup.data} onClick={() => start.mutate()}>Clean up now</Button>
        <p className="min-w-0 flex-1 basis-60 text-body text-muted-foreground">It never touches databases, backups, running apps or their stored files.</p>
        {start.isError && <p role="alert" className="w-full text-body text-bad">Could not start. {errorText(start.error)}</p>}
      </div>
    </Tray>
  )
}

const everyText: Record<number, string> = { 0: "Never", 1: "Every hour", 6: "Every 6 hours", 24: "Every day", 168: "Every week" }

/** The saved value is always a step, also when the config file set an odd one. 0 comes last, for no limit. */
function steps(from: readonly number[], saved: number) {
  const sorted = [...new Set([...from, saved])].sort((one, other) => one - other)
  return sorted[0] === 0 ? [...sorted.slice(1), 0] : sorted
}

export function KeepForm({ saved }: { saved: ServerSettingsDTO }) {
  const { values, change, submit, row } = useServerSettings(saved, "Cleanup settings saved.")
  return (
    <Tray title="What to keep">
      <form onSubmit={submit}>
        <div className="grid items-start gap-x-10 gap-y-6 p-3.5 md:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-1.5">
            <p className="text-body font-semibold">Clean up</p>
            <AppSelect aria-label="Clean up" options={steps([0, 1, 6, 24, 168], saved.cleanup_hours).map((hours) => ({ value: String(hours), label: everyText[hours] ?? `Every ${hours} hours` }))} value={String(values.cleanup_hours)} onValueChange={(hours) => change({ cleanup_hours: Number(hours) })} className="w-full" />
          </div>
          <p className="max-w-prose text-body text-muted-foreground md:pt-7">
            {values.cleanup_hours ? "Everything above the limits below goes, the oldest first." : "HostForge cleans up only when you press the button. A full disk stops your deploys."}
          </p>
          <Keep note="For each app and environment. The one that runs always stays.">
            <StepSlider label="App images" steps={steps([1, 2, 3, 5, 10], saved.images_kept)} value={values.images_kept} format={(images) => count(images, "image")} onChange={(images_kept) => change({ images_kept })} />
          </Keep>
          <Keep note="Makes the next build faster. With less, builds take longer.">
            <StepSlider label="Build cache" steps={steps([2, 5, 10, 15, 20].map((size) => size * gibibyte), saved.build_cache_bytes)} value={values.build_cache_bytes} format={formatSize} onChange={(build_cache_bytes) => change({ build_cache_bytes })} />
          </Keep>
          <Keep note="The log of the deploy that runs always stays.">
            <StepSlider label="Build logs" steps={steps([7, 30, 90, 180, 365, 0], saved.build_log_days)} value={values.build_log_days} format={(days) => days ? count(days, "day") : "Always"} onChange={(build_log_days) => change({ build_log_days })} />
          </Keep>
          <Keep note="For each app. A new limit starts at its next deploy.">
            <StepSlider label="App logs" steps={steps([10, 50, 100, 250, 500, 0].map((size) => size * 1024 ** 2), saved.app_log_bytes)} value={values.app_log_bytes} format={orNoLimit(formatSize)} onChange={(app_log_bytes) => change({ app_log_bytes })} />
          </Keep>
        </div>
        {row}
      </form>
    </Tray>
  )
}

function Keep({ note, children }: { note: string; children: ReactNode }) {
  return <div className="min-w-0">{children}<p className="mt-1.5 text-small text-muted-foreground">{note}</p></div>
}
