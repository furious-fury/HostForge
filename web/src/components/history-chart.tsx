import { History } from "@/components/blocks"
import { EmptyState } from "@/components/states"
import { Tray } from "@/components/tray"
import { relativeTime } from "@/lib/format"
import { chartTop, history, type Measure } from "@/lib/metrics"

export type Unit = readonly [name: string, size: number]

export const percentUnits: readonly [Unit, Unit] = [["%", 1], ["%", 1]]
export const networkUnits: readonly [Unit, Unit] = [[" KB/s", 1024], [" MB/s", 1024 ** 2]]

type HistoryChartProps = {
  title: string
  hint?: string
  measures: readonly Measure[]
  end: number
  live: boolean
  length: number
  format: (value: number) => string
  /** A small and a large unit for the chart, with their size. */
  units: readonly [Unit, Unit]
  /** The number at the top of the chart. Without it, the highest number decides. */
  top?: number
  empty?: string
  /** Goes before the first number when it is not about now. */
  nowLabel?: string
}

/** One number over time: what it is now, its highest, and a column for each part of the time. */
export function HistoryChart({ title, hint, measures, end, live, length, format, units, top, nowLabel, empty = "This needs two samples. The next one comes in a few seconds." }: HistoryChartProps) {
  const shown = measures.filter(({ at }) => at > end - length)
  const now = shown.at(-1)
  if (!now) return <Tray title={title}><EmptyState>{empty}</EmptyState></Tray>

  const highest = Math.max(...shown.map(({ value }) => value))
  const [unit, size] = highest >= units[1][1] ? units[1] : units[0]
  const columns = history(shown.map(({ at, value }) => ({ at, value: value / size })), end, length)
  const start = relativeTime(new Date(end - length).toISOString())

  return (
    <Tray title={title} aside={hint}>
      <div className="flex flex-col gap-4 p-3.5">
        <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <strong className="font-mono text-number font-semibold">{nowLabel && `${nowLabel} `}{format(now.value)}</strong>
          <span className="font-mono text-small text-muted-foreground">Highest {format(highest)}</span>
        </p>
        <History
          description={`${title} since ${start}. The highest was ${format(highest)}.`}
          points={columns}
          max={top ?? chartTop(highest / size, size === units[0][1] ? 10 : 1)}
          unit={unit}
          highlight={columns.map(({ value }) => value !== undefined).lastIndexOf(true)}
          axis={[start, live ? "now" : relativeTime(new Date(end).toISOString())]}
        />
      </div>
    </Tray>
  )
}
