import { useQuery } from "@tanstack/react-query"
import { useSearchParams } from "react-router-dom"

import { api, queryKeys, type ServiceMetricDTO } from "@/api"
import { AppSelect } from "@/components/app-select"
import { HistoryChart, networkUnits, percentUnits } from "@/components/history-chart"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { formatMemory, formatRate, percentText, relativeTime } from "@/lib/format"
import type { ServicePlace } from "@/lib/links"
import { bytesPerSecond, type Measure } from "@/lib/metrics"
import type { ServiceRow } from "@/lib/services"
import { ServicePage } from "@/service-page"
import { DeployAction } from "@/service-parts"

/** docs/ui-revamp-plan.md, screen 16. */
export function ServiceMetricsScreen({ place }: { place: ServicePlace }) {
  return <ServicePage place={place} tab="Metrics">{({ row }) => <Metrics row={row} />}</ServicePage>
}

const minute = 60_000
// The server keeps two hours.
const ranges = [
  { value: "15m", label: "Last 15 minutes", length: 15 * minute },
  { value: "1h", label: "Last hour", length: 60 * minute },
  { value: "2h", label: "Last 2 hours", length: 120 * minute },
]
const sampleInterval = 10_000

function Metrics({ row }: { row: ServiceRow }) {
  const [params, setParams] = useSearchParams()
  const range = ranges.find(({ value }) => value === params.get("range")) ?? ranges[1]
  const points = range.length / sampleInterval
  const deployed = row.state !== "not deployed"
  const query = useQuery({
    queryKey: queryKeys.serviceMetrics(row.serviceID, row.environmentID, points),
    queryFn: ({ signal }) => api.serviceMetrics(row.serviceID, row.environmentID, points, signal),
    enabled: deployed,
    refetchInterval: sampleInterval,
    // Only for a new range. Another environment must not show these numbers.
    placeholderData: (previous, previousQuery) => previousQuery?.queryKey[2] === row.environmentID ? previous : undefined,
  })

  if (!deployed) return <Tray title="Metrics"><EmptyState action={!row.lastDeployment && <DeployAction row={row} watch trigger={<Button>Deploy</Button>} />}>The app does not run yet. Its CPU, memory and network use show here after its first deploy.</EmptyState></Tray>
  if (query.isPending) return <Tray title="Metrics"><LoadingRows label="Loading the metrics" rows={5} /></Tray>
  if (!query.data) return <Tray title="Metrics"><LoadError what="the metrics" onRetry={() => void query.refetch()} /></Tray>

  const { samples, stale } = query.data
  const last = samples.at(-1)
  if (!last) {
    return (
      <Tray title="Metrics">
        <EmptyState>{!query.data.supported ? "This server does not report what the app uses." : row.state === "running" ? "Collecting the first samples. They come every 10 seconds." : "The app does not run, and there are no samples of it."}</EmptyState>
      </Tray>
    )
  }

  // Old numbers keep their own time. Otherwise the charts end now.
  const end = stale ? Date.parse(last.sampled_at) : Math.max(query.dataUpdatedAt, Date.parse(last.sampled_at))
  const measure = (read: (sample: ServiceMetricDTO) => number) => samples.map((sample): Measure => ({ at: Date.parse(sample.sampled_at), value: read(sample) }))
  const chart = { end, live: !stale, length: range.length }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-body text-muted-foreground">
          {query.isError
            ? `Could not load new numbers. These are from ${relativeTime(last.sampled_at)}. Trying again.`
            : stale
              ? `${row.state === "running" ? "New numbers are late" : "The app does not run now"}. The last ones are from ${relativeTime(last.sampled_at)}.`
              : "A new number every 10 seconds, kept for 2 hours."}
        </p>
        <AppSelect aria-label="Time range" options={ranges} value={range.value} onValueChange={(value) => setParams({ range: value }, { replace: true })} className="w-44" />
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <HistoryChart {...chart} title="CPU" hint="100% is one full core" measures={measure((sample) => sample.cpu_percent)} format={percentText} units={percentUnits} />
        <HistoryChart {...chart} title="Memory" measures={measure((sample) => sample.memory_bytes)} format={formatMemory} units={[[" MB", 1024 ** 2], [" GB", 1024 ** 3]]} />
        <HistoryChart {...chart} title="Network in" measures={bytesPerSecond(samples, "network_rx_bytes")} format={formatRate} units={networkUnits} />
        <HistoryChart {...chart} title="Network out" measures={bytesPerSecond(samples, "network_tx_bytes")} format={formatRate} units={networkUnits} />
      </div>
    </>
  )
}
