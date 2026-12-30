import { describe, expect, it } from "vitest"

import type { ServiceMetricDTO } from "@/api"
import { bytesPerSecond, chartTop, history, historyColumns } from "@/lib/metrics"

const minute = 60_000

describe("history", () => {
  it("keeps the peak of each column, and leaves a gap where there is no number", () => {
    const end = 100 * minute
    const points = history([{ at: end - 10 * minute, value: 0 }, { at: end - 1000, value: 90 }, { at: end, value: 3 }, { at: end - 90 * minute, value: 50 }], end, 60 * minute)
    expect(points).toHaveLength(historyColumns)
    expect(points.at(-1)?.value).toBe(90)
    expect(points.filter(({ value }) => value !== undefined).map(({ value }) => value)).toEqual([0, 90])
  })

  it("does not round a small number to nothing", () => {
    expect(history([{ at: 1000, value: 0.034 }], 1000, 60 * minute).at(-1)?.value).toBe(0.03)
  })
})

describe("chartTop", () => {
  it.each([[0, 10], [10, 10], [11, 20], [130, 200], [201, 500], [900, 1000]])("puts %d under %d", (highest, top) => expect(chartTop(highest)).toBe(top))
})

describe("bytesPerSecond", () => {
  it("skips the step to a new container, which counts from zero", () => {
    const sample = (seconds: number, bytes: number) => ({ sampled_at: new Date(seconds * 1000).toISOString(), network_rx_bytes: bytes }) as ServiceMetricDTO
    expect(bytesPerSecond([sample(0, 1000), sample(10, 6000), sample(20, 200), sample(30, 1200)], "network_rx_bytes").map(({ value }) => value)).toEqual([500, 100])
  })
})
