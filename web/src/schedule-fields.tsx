import type { ReactNode } from "react"

import { AppSelect } from "@/components/app-select"
import { Field } from "@/components/field"
import { Input } from "@/components/ui/input"
import { type BackupTimes, weekdays, writeSchedule } from "@/lib/backup-schedule"

const timeZones = ["UTC", ...(Intl.supportedValuesOf?.("timeZone") ?? []).filter((zone) => zone !== "UTC")]

const choices: { value: BackupTimes["every"]; label: string }[] = [
  { value: "5m", label: "Every 5 minutes" },
  { value: "1h", label: "Every hour" },
  { value: "6h", label: "Every 6 hours" },
  { value: "day", label: "Every day" },
  { value: "week", label: "Every week" },
  { value: "cron", label: "My own cron schedule" },
]

/** A select with its name above it, for a row of fields. */
export function LabeledSelect({ label, children }: { label: string; children: ReactNode }) {
  return <div className="flex min-w-0 flex-col gap-1.5"><p className="text-body font-semibold">{label}</p>{children}</div>
}

export function validTimes({ every, cron, time }: BackupTimes) {
  return every === "cron" ? Boolean(cron.trim()) : Boolean(time)
}

type ScheduleFieldsProps = {
  times: BackupTimes
  timezone: string
  onTimes: (times: BackupTimes) => void
  onTimezone: (timezone: string) => void
  /** Offers short times, such as every 5 minutes. */
  often?: boolean
}

/** When something runs, without cron knowledge. The parts of a grid with two columns. */
export function ScheduleFields({ times, timezone, onTimes, onTimezone, often = false }: ScheduleFieldsProps) {
  const set = (change: Partial<BackupTimes>) => onTimes({ ...times, ...change })
  const options = choices.filter(({ value }) => often || !["5m", "1h"].includes(value) || value === times.every)
  return (
    <>
      <LabeledSelect label="How often"><AppSelect aria-label="How often" options={options} value={times.every} onValueChange={(every) => set({ every: every as BackupTimes["every"], cron: writeSchedule(times) })} className="w-full" /></LabeledSelect>
      {times.every === "week" && <LabeledSelect label="Day"><AppSelect aria-label="Day" options={weekdays.map((label, day) => ({ value: String(day), label }))} value={times.weekday} onValueChange={(weekday) => set({ weekday })} className="w-full" /></LabeledSelect>}
      {(times.every === "day" || times.every === "week") && <Field label="Time">{(control) => <Input {...control} type="time" required value={times.time} onChange={(event) => set({ time: event.target.value })} className="font-mono" />}</Field>}
      {times.every === "cron" && <Field label="Cron schedule" hint="Minute, hour, day of the month, month and day of the week.">{(control) => <Input {...control} value={times.cron} onChange={(event) => set({ cron: event.target.value })} placeholder="0 2 * * *" autoComplete="off" spellCheck={false} className="font-mono" />}</Field>}
      <LabeledSelect label="Time zone"><AppSelect searchable aria-label="Time zone" options={timeZones.includes(timezone) ? timeZones : [timezone, ...timeZones]} value={timezone} onValueChange={onTimezone} searchPlaceholder="Find a time zone" emptyMessage="No time zone has this name." className="w-full" /></LabeledSelect>
    </>
  )
}
