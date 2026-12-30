import type { ServiceMetricDTO } from "@/api"
import type { HistoryPoint } from "@/components/blocks"

/** One number at one time, in milliseconds. */
export type Measure = { at: number; value: number }

export const historyColumns = 60

/**
 * Puts the numbers in columns of equal time, up to `end`. A column shows its
 * highest number, so a short peak stays visible. A column without a number has
 * no value.
 */
export function history(measures: readonly Measure[], end: number, length: number, digits = 1): HistoryPoint[] {
  const width = length / historyColumns
  const start = end - length
  const highest: Array<number | undefined> = Array.from({ length: historyColumns })
  for (const { at, value } of measures) {
    const column = Math.ceil((at - start) / width) - 1
    if (column >= 0 && column < historyColumns) highest[column] = Math.max(highest[column] ?? 0, value)
  }
  return highest.map((value, column) => ({
    label: length > 12 * 3_600_000 ? new Date(start + (column + 1) * width).toLocaleString() : new Date(start + (column + 1) * width).toLocaleTimeString(),
    // A small number keeps one digit, because zero draws no block.
    value: value === undefined ? undefined : Number(value.toFixed(digits)) || Number(value.toPrecision(1)),
  }))
}

/** The top of a chart: 10, 20, 50, 100, 200 and so on. */
export function chartTop(highest: number, smallest = 10) {
  if (highest <= smallest) return smallest
  const power = 10 ** Math.floor(Math.log10(highest))
  return [1, 2, 5, 10].map((step) => step * power).find((top) => top >= highest)!
}

/** The server counts bytes since the container started. A lower count means a new container. */
export function bytesPerSecond(samples: readonly ServiceMetricDTO[], field: "network_rx_bytes" | "network_tx_bytes"): Measure[] {
  return samples.slice(1).flatMap((sample, index) => {
    const before = samples[index]
    const at = Date.parse(sample.sampled_at)
    const seconds = (at - Date.parse(before.sampled_at)) / 1000
    const bytes = sample[field] - before[field]
    return seconds > 0 && bytes >= 0 ? [{ at, value: bytes / seconds }] : []
  })
}
