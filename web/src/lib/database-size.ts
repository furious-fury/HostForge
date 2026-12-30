import type { DatabaseEngineDTO, DatabaseResourcePresetDTO } from "@/api"
import { formatSize } from "@/lib/format"

const gigabyte = 1024 ** 3

export type SizeID = DatabaseResourcePresetDTO["id"]

/** What one database may use. */
export type Size = { cpu: number; memory: number }

/** What the server can still promise to new databases. Undefined when it does not know. */
export type Room = Size | undefined

export function coresText(millis: number) {
  const cores = millis / 1000
  return `${cores} CPU ${cores === 1 ? "core" : "cores"}`
}

export function sizeText({ cpu, memory }: Size) {
  return `${coresText(cpu)}, ${formatSize(memory)}`
}

/** Why a database of this size cannot be made. */
export function sizeProblem({ cpu, memory }: Size, engine: DatabaseEngineDTO, room: Room, count: number) {
  if (memory < engine.minimum_memory_bytes) return `${engine.name} needs ${formatSize(engine.minimum_memory_bytes)}`
  if (room && (cpu * count > room.cpu || memory * count > room.memory)) return "The server has too little left"
}

const cpuSteps = [0.1, 0.25, 0.5, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32].map((cores) => cores * 1000)
const memorySteps = [0.5, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256].map((size) => size * gigabyte)

/** What a custom size can be. Each environment gets this much, so they share the room. */
export function customSteps(engine: DatabaseEngineDTO, room: Room, count: number) {
  return {
    cpu: cpuSteps.filter((cpu) => !room || cpu * count <= room.cpu),
    memory: memorySteps.filter((memory) => memory >= engine.minimum_memory_bytes && (!room || memory * count <= room.memory)),
  }
}

/**
 * What the limit of one app can be: up to all of the server, then 0 for no limit.
 * The value of today is always a step, also when the config file set an odd one.
 */
export function appLimitSteps(server: Room, now: Size) {
  const steps = (from: readonly number[], most: number, current: number) => [...[...new Set([...from.filter((step) => step <= most), ...(current ? [current] : [])])].sort((one, other) => one - other), 0]
  return {
    cpu: steps(cpuSteps, server?.cpu ?? Infinity, now.cpu),
    memory: steps([0.125, 0.25].map((size) => size * gigabyte).concat(memorySteps), server?.memory ?? Infinity, now.memory),
  }
}

/** The highest step that is not above the wish, or the lowest step. */
export function nearestStep(steps: readonly number[], wish: number) {
  return steps.filter((step) => step <= wish).at(-1) ?? steps[0]
}
