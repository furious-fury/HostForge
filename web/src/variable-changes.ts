import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api, type EnvironmentVariableDTO, queryKeys } from "@/api"
import type { EnvFileEntry } from "@/env-file"
import { errorText } from "@/lib/format"
import type { ServicePlace } from "@/lib/links"
import { useToast } from "@/toast-provider"

/** Saves and deletes the variables of one app, or the shared ones when there is no app. */
export function useVariableChanges({ projectID, environmentID, serviceID }: Omit<ServicePlace, "serviceID"> & { serviceID?: string }, onDeleted?: () => void) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const refresh = () => queryClient.invalidateQueries({ queryKey: queryKeys.variables(projectID, environmentID, serviceID) })

  const save = async (entries: EnvFileEntry[]) => {
    const failed: string[] = []
    for (const entry of entries) {
      try {
        await api.upsertEnvironmentVariable(projectID, environmentID, { ...entry, ...(serviceID && { service_id: serviceID }) })
      } catch (error) {
        failed.push(`${entry.key}: ${(error as Error).message === "env_too_many_keys" ? `This ${serviceID ? "app" : "environment"} has the most variables it can have.` : errorText(error as Error)}`)
      }
    }
    await refresh()
    if (failed.length) throw new Error(failed.join(" "))
    toast(entries.length === 1 ? `${entries[0].key} saved.` : `${entries.length} variables saved.`)
  }
  const remove = useMutation({
    mutationFn: ({ id }: EnvironmentVariableDTO) => api.deleteEnvironmentVariable(projectID, environmentID, id),
    onSuccess: async (_, { key }) => { toast(`${key} deleted.`); onDeleted?.(); await refresh() },
    onError: (error, { key }) => toast(`Could not delete ${key}. ${errorText(error)}`, { tone: "error", duration: 8000 }),
  })
  return { save, remove }
}
