import { type QueryKey, useMutation, useQueryClient } from "@tanstack/react-query"
import { type FormEvent, type ReactNode, useState } from "react"

import type { BackupDestinationDTO, DatabaseBackupDTO } from "@/api"
import { AppSelect } from "@/components/app-select"
import { Field } from "@/components/field"
import { Tray } from "@/components/tray"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { type BackupTimes, readSchedule, weekdays, writeSchedule } from "@/lib/backup-schedule"
import { SaveRow } from "@/save-row"
import { useToast } from "@/toast-provider"

/** Why a backup was made. */
export const backupReasons: Record<DatabaseBackupDTO["trigger_kind"], string> = { manual: "By hand", scheduled: "Schedule", safety: "Before a restore" }

const timeZones = ["UTC", ...(Intl.supportedValuesOf?.("timeZone") ?? []).filter((zone) => zone !== "UTC")]

const choices = [
  { value: "6h", label: "Every 6 hours" },
  { value: "day", label: "Every day" },
  { value: "week", label: "Every week" },
  { value: "cron", label: "My own cron schedule" },
]

type ScheduleInput = { destination_id: string; enabled: boolean; schedule: string; timezone: string; retention_days: number }

const newSchedule = { enabled: false, schedule: "0 2 * * *", timezone: "UTC", retention_days: 30 }

type Draft = { enabled: boolean; times: BackupTimes; timezone: string; days: string; place: string }

type BackupScheduleProps = {
  saved: ScheduleInput | null
  places: readonly BackupDestinationDTO[]
  save: (input: ScheduleInput) => Promise<unknown>
  /** What to load again after a save. */
  queryKey: QueryKey
  explain: (error: Error) => string
  /** What the choices on the form cost, while they are not saved. */
  children?: (input: ScheduleInput) => ReactNode
}

/** When backups are made, how long they stay and where they go. For a database and for the files of an app. */
export function BackupSchedule({ saved, places, save: send, queryKey, explain, children }: BackupScheduleProps) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const [changes, setChanges] = useState<Partial<Draft>>({})
  const current = { ...(saved ?? newSchedule), destination_id: saved?.destination_id || places[0].id }
  const draft: Draft = { enabled: current.enabled, times: readSchedule(current.schedule), timezone: current.timezone, days: String(current.retention_days), place: current.destination_id, ...changes }
  const { times } = draft
  const set = (change: Partial<Draft>) => setChanges({ ...changes, ...change })
  const setTimes = (change: Partial<BackupTimes>) => set({ times: { ...times, ...change } })
  const days = Number(draft.days)
  const daysError = Number.isInteger(days) && days >= 1 && days <= 3650 ? undefined : "Use a number from 1 to 3650."
  const input = { enabled: draft.enabled, schedule: writeSchedule(times), timezone: draft.timezone, retention_days: days, destination_id: draft.place }
  const changed = !saved || (Object.keys(input) as Array<keyof typeof input>).some((key) => input[key] !== current[key])
  const save = useMutation({
    mutationFn: () => send(input),
    onSuccess: async () => {
      toast("Backup schedule saved.")
      await queryClient.invalidateQueries({ queryKey })
      setChanges({})
    },
  })
  const option = (label: string, select: ReactNode) => <div className="flex min-w-0 flex-col gap-1.5"><p className="text-body font-semibold">{label}</p>{select}</div>
  const note = draft.enabled && changed && !daysError && children?.(input)

  return (
    <Tray title="Schedule">
      <form onSubmit={(event: FormEvent) => { event.preventDefault(); save.mutate() }}>
        <div className="grid items-start gap-4 p-3.5 md:grid-cols-2">
          <div className="md:col-span-2">
            <Field label="Automatic backups" hint={draft.enabled ? undefined : "You make every backup by hand."}>
              {(control) => <Switch {...control} checked={draft.enabled} onCheckedChange={(enabled) => set({ enabled })} />}
            </Field>
          </div>
          {draft.enabled && (
            <>
              {option("How often", <AppSelect aria-label="How often" options={choices} value={times.every} onValueChange={(every) => setTimes({ every: every as BackupTimes["every"], cron: writeSchedule(times) })} className="w-full" />)}
              {times.every === "week" && option("Day", <AppSelect aria-label="Day" options={weekdays.map((label, day) => ({ value: String(day), label }))} value={times.weekday} onValueChange={(weekday) => setTimes({ weekday })} className="w-full" />)}
              {(times.every === "day" || times.every === "week") && <Field label="Time">{(control) => <Input {...control} type="time" required value={times.time} onChange={(event) => setTimes({ time: event.target.value })} className="font-mono" />}</Field>}
              {times.every === "cron" && <Field label="Cron schedule" hint="Minute, hour, day of the month, month and day of the week.">{(control) => <Input {...control} value={times.cron} onChange={(event) => setTimes({ cron: event.target.value })} placeholder="0 2 * * *" autoComplete="off" spellCheck={false} className="font-mono" />}</Field>}
              {option("Time zone", <AppSelect searchable aria-label="Time zone" options={timeZones.includes(draft.timezone) ? timeZones : [draft.timezone, ...timeZones]} value={draft.timezone} onValueChange={(timezone) => set({ timezone })} searchPlaceholder="Find a time zone" emptyMessage="No time zone has this name." className="w-full" />)}
            </>
          )}
          <Field label="Keep for (days)" error={daysError}>{(control) => <Input {...control} inputMode="numeric" value={draft.days} onChange={(event) => set({ days: event.target.value })} className="font-mono" />}</Field>
          {option("Goes to", <AppSelect aria-label="Goes to" options={places.map(({ id, name }) => ({ value: id, label: name }))} value={draft.place} onValueChange={(value) => set({ place: value })} className="w-full" />)}
          {note && <p className="text-body text-muted-foreground md:col-span-2">{note}</p>}
        </div>
        <SaveRow
          busy={save.isPending}
          changed={changed}
          valid={!daysError && (times.every !== "cron" || Boolean(times.cron.trim())) && Boolean(times.time)}
          error={save.error && explain(save.error)}
          onReset={() => { save.reset(); setChanges({}) }}
        />
      </form>
    </Tray>
  )
}
