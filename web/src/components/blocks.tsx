import { percentText } from "@/lib/format"
import { cn } from "@/lib/utils"

/** A row of small blocks. It is decoration: always print the value next to it. */
export function Blocks({ filled, total, running = false }: { filled: number; total: number; running?: boolean }) {
  return (
    <span aria-hidden="true" className="flex gap-0.5">
      {Array.from({ length: total }, (_, index) => (
        <span key={index} className={cn("h-2.5 flex-1 rounded-block", index >= filled ? "bg-muted" : running ? "bg-accent-mark" : "bg-foreground")} />
      ))}
    </span>
  )
}

const meterBlocks = 12

type MeterProps = {
  label: string
  percent: number
  /** Printed in place of the percentage, for example "142 MB". */
  value?: string
  /** Makes the meter a button that picks what the chart below shows. */
  selected?: boolean
  onSelect?: () => void
}

export function Meter({ label, percent, value: text, selected = false, onSelect }: MeterProps) {
  const value = Math.min(100, Math.max(0, percent))
  // A small value still fills one block, so "in use" never looks like zero.
  const filled = value > 0 ? Math.max(1, Math.round((value / 100) * meterBlocks)) : 0

  const content = (
    <>
      <span className="flex items-baseline justify-between gap-x-2 max-sm:flex-col">
        <span className="text-body text-muted-foreground">{label}</span>
        <strong className="font-mono text-number font-semibold">{text ?? percentText(value)}</strong>
      </span>
      <Blocks filled={filled} total={meterBlocks} />
    </>
  )
  if (!onSelect) return <div className="flex min-w-0 flex-col gap-2">{content}</div>
  return (
    <button type="button" aria-pressed={selected} onClick={onSelect} className="focus-ring flex min-w-0 flex-col gap-2 rounded-control border border-transparent p-2.5 text-left hover:border-border aria-pressed:border-border aria-pressed:shadow-raised">
      {content}
    </button>
  )
}

/** A point without a value is a time without data. It shows an empty column, and says so when you point at it. */
export type HistoryPoint = { label: string; value?: number }

type HistoryProps = {
  /** Says what the chart shows and its main point, for people who cannot see it. */
  description: string
  points: readonly HistoryPoint[]
  /** The value at the top of the chart. */
  max: number
  unit?: string
  /** The index of the one point to point out. */
  highlight?: number
  /** Words under the chart, from oldest to newest. */
  axis: readonly string[]
}

const historyBlocks = 12
const blockHeight = 11

export function History({ description, points, max, unit = "", highlight, axis }: HistoryProps) {
  const height = historyBlocks * blockHeight

  return (
    <div className="flex gap-2.5 font-mono text-small text-muted-foreground">
      <div aria-hidden="true" className="flex flex-col justify-between text-right" style={{ height }}>
        <span>{max}{unit}</span>
        <span>{max / 2}{unit}</span>
        <span>0{unit}</span>
      </div>
      <div className="min-w-0 flex-1">
        <div role="img" aria-label={description} className="flex gap-px sm:gap-0.5" style={{ height }}>
          {points.map((point, index) => {
            const blocks = point.value ? Math.min(historyBlocks, Math.max(1, Math.round((point.value / max) * historyBlocks))) : 0
            return (
              <span key={point.label} title={`${point.label}: ${point.value === undefined ? "no data" : `${point.value}${unit}`}`} className="relative flex-1 text-muted blocks-column">
                <span className={cn("absolute inset-x-0 bottom-0 blocks-column", index === highlight ? "text-accent-mark" : "text-foreground")} style={{ height: blocks * blockHeight }} />
              </span>
            )
          })}
        </div>
        <div aria-hidden="true" className="flex justify-between pt-2">
          {axis.map((text) => <span key={text}>{text}</span>)}
        </div>
      </div>
    </div>
  )
}
