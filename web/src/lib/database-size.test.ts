import { describe, expect, it } from "vitest"

import type { DatabaseEngineDTO } from "@/api"
import { customSteps, nearestStep, sizeProblem, sizeText } from "@/lib/database-size"

const GB = 1024 ** 3
const engine = { name: "MySQL", minimum_memory_bytes: GB } as DatabaseEngineDTO
const room = { cpu: 3600, memory: 3 * GB }

describe("the size of a database", () => {
  it("says it in words", () => {
    expect(sizeText({ cpu: 500, memory: GB / 2 })).toBe("0.5 CPU cores, 512 MB")
    expect(sizeText({ cpu: 1000, memory: GB })).toBe("1 CPU core, 1.0 GB")
  })

  it("checks the engine and what the server has left for every environment", () => {
    expect(sizeProblem({ cpu: 500, memory: GB / 2 }, engine, room, 1)).toBe("MySQL needs 1.0 GB")
    expect(sizeProblem({ cpu: 1000, memory: 2 * GB }, engine, room, 1)).toBeUndefined()
    expect(sizeProblem({ cpu: 1000, memory: 2 * GB }, engine, room, 2)).toBe("The server has too little left")
    // The server checks it when it does not know its room yet.
    expect(sizeProblem({ cpu: 9000, memory: 90 * GB }, engine, undefined, 2)).toBeUndefined()
  })

  it("shares the room between the environments for a custom size", () => {
    expect(customSteps(engine, room, 2)).toEqual({ cpu: [100, 250, 500, 1000, 1500], memory: [GB, 1.5 * GB] })
    expect(customSteps(engine, room, 4).memory).toEqual([])
    expect(customSteps(engine, undefined, 4).memory.at(-1)).toBe(256 * GB)
  })

  it("moves a wish that no longer fits to the closest lower step", () => {
    expect(nearestStep([100, 500, 1000], 800)).toBe(500)
    expect(nearestStep([100, 500, 1000], 9000)).toBe(1000)
    expect(nearestStep([500, 1000], 100)).toBe(500)
  })
})
