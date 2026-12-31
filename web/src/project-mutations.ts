import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api, type ApplicationDTO, queryKeys } from "@/api"
import { errorText } from "@/lib/format"
import type { ProjectDetail } from "@/lib/services"
import { useToast } from "@/toast-provider"

export function useRefreshProjects() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: queryKeys.applications })
}

export function useArchiveProject({ id, name, archived }: ApplicationDTO) {
  const toast = useToast()
  const refresh = useRefreshProjects()
  return useMutation({
    mutationFn: () => api.updateApplication(id, { archived: !archived }),
    onSuccess: async () => { toast(archived ? `${name} is back in the list.` : `${name} archived.`); await refresh() },
    onError: (error) => toast(`Could not ${archived ? "restore" : "archive"} ${name}. ${errorText(error)}`, { tone: "error", duration: 8000 }),
  })
}

export function useDeleteProject({ id, name }: ApplicationDTO, onDeleted?: () => void) {
  const toast = useToast()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => api.deleteApplication(id),
    onSuccess: async () => {
      toast(`${name} deleted.`)
      onDeleted?.()
      // Out of the list first, so that nothing asks the server for it again.
      queryClient.setQueryData<Awaited<ReturnType<typeof api.applications>>>(queryKeys.applications, (list) => list && { ...list, applications: list.applications.filter((project) => project.id !== id) })
      queryClient.removeQueries({ queryKey: queryKeys.application(id) })
      await Promise.all([queryKeys.applications, ["deployments"]].map((queryKey) => queryClient.invalidateQueries({ queryKey })))
    },
    onError: (error) => toast(`Could not delete ${name}. ${error.message === "application_has_database_services" ? "Delete its databases first." : errorText(error)}`, { tone: "error", duration: 8000 }),
  })
}

/** What goes with a project. */
export function deletionText({ environments, services }: ProjectDetail) {
  const apps = services.filter(({ service_type }) => service_type === "application").map(({ name }) => name)
  const what = apps.length ? `${apps.join(", ")} ${apps.length === 1 ? "stops" : "stop"} in ${environments.map(({ name }) => name).join(" and ")}. ` : ""
  return `${what}The project, its deployments, logs, domains and variables are gone, and nobody can get them back.`
}
