import { useMutation, useQueryClient } from "@tanstack/react-query"
import { type FormEvent, useState } from "react"

import { api, queryKeys, type ServerSettingsDTO, type SettingsDTO } from "@/api"
import { errorText } from "@/lib/format"
import { SaveRow } from "@/save-row"
import { useToast } from "@/toast-provider"

export const orNoLimit = (format: (value: number) => string) => (value: number) => value ? format(value) : "No limit"

/** One tray of settings. Only the values that you changed go to the server. */
export function useServerSettings(saved: ServerSettingsDTO, done: string) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState<Partial<ServerSettingsDTO>>({})
  const changes = Object.fromEntries(Object.entries(draft).filter(([name, value]) => value !== saved[name as keyof ServerSettingsDTO]))
  const save = useMutation({
    mutationFn: () => api.updateServerSettings(changes),
    onSuccess: (server) => {
      toast(done)
      queryClient.setQueryData<SettingsDTO>(queryKeys.settings, (settings) => settings && { ...settings, server })
      setDraft({})
    },
  })
  return {
    values: { ...saved, ...draft },
    change: (next: Partial<ServerSettingsDTO>) => setDraft({ ...draft, ...next }),
    submit: (event: FormEvent) => { event.preventDefault(); save.mutate() },
    row: <SaveRow busy={save.isPending} changed={Object.keys(changes).length > 0} error={save.error && (save.error.message === "invalid_server_settings" ? "This server cannot use that value." : errorText(save.error))} onReset={() => { save.reset(); setDraft({}) }} />,
  }
}
