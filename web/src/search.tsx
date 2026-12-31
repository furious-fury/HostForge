import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { useNavigate } from "react-router-dom"

import { api } from "@/api"
import { BookOpenIcon, CubeIcon, DatabaseIcon, DeployIcon, FolderIcon, type Icon, PlusIcon, TextAlignLeftIcon } from "@/components/icons"
import type { MenuGroup } from "@/components/side-menu"
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { deploymentPath, docsURL } from "@/lib/links"
import { errorText } from "@/lib/format"
import { type ServiceRow, serviceRows } from "@/lib/services"
import { useProjects } from "@/project-queries"
import { useToast } from "@/toast-provider"

type SearchItem = {
  id: string
  label: string
  detail: string
  icon: Icon
  /** More words that find this item. */
  words?: string
  open: () => void
}

/** Every typed word must be in the item. A match at the start of the name comes first. */
function score(_value: string, search: string, keywords: string[] = []) {
  const text = search.trim().toLowerCase()
  // cmdk also asks before an item has given its words.
  const [label = "", ...rest] = keywords.map((word) => word.toLowerCase())
  if (label.startsWith(text)) return 1
  if (label.includes(text)) return 0.8
  const all = [label, ...rest].join(" ")
  return text.split(/\s+/).every((word) => all.includes(word)) ? 0.5 : 0
}

const pageWords: Record<string, { detail: string; words?: string }> = {
  "/": { detail: "What is broken and what is running", words: "home dashboard" },
  "/projects": { detail: "What is deployed here" },
  "/databases": { detail: "Every database and its last backup", words: "postgres postgresql mysql mariadb mongodb redis valkey storage" },
  "/storage": { detail: "Folders that keep the files of your apps", words: "volumes files uploads sqlite disk persistent" },
  "/jobs": { detail: "Commands that your apps run at fixed times", words: "scheduled schedule cron tasks timer" },
  "/domains": { detail: "Every address and if it works", words: "urls dns https ssl certificate sslip" },
  "/deployments": { detail: "What shipped, and if it worked", words: "deploys history" },
  "/activity": { detail: "What changed, and when", words: "events history log changes" },
  "/backups": { detail: "If your data is safe, and where it goes", words: "restore schedule storage bucket r2 s3" },
  "/observability": { detail: "Server use, deploys and requests over time", words: "monitoring metrics cpu memory disk network history" },
  "/health": { detail: "If HostForge itself is fine", words: "system status docker caddy webhooks disk storage" },
  "/settings": { detail: "App limits, address, Git providers and access", words: "general github gitlab platform domain dns ip repositories version theme dark light accent memory cpu session sign in access devices password account" },
}

export function Search({ open, onOpenChange, menu }: { open: boolean; onOpenChange: (open: boolean) => void; menu: readonly MenuGroup[] }) {
  const [text, setText] = useState("")
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const toast = useToast()
  const { projects, isPending, isError } = useProjects({ enabled: open })
  const rows = serviceRows(projects, [], [])
  const deploy = useMutation({
    mutationFn: ({ serviceID, environmentID }: ServiceRow) => api.deploy(serviceID, environmentID),
    onSuccess: ({ deployment }, { projectID }) => {
      void queryClient.invalidateQueries({ queryKey: ["deployments"] })
      navigate(deploymentPath({ ...deployment, application_id: projectID }))
    },
    onError: (error) => toast(`Could not start the deploy. ${errorText(error)}`, { tone: "error", duration: 8000 }),
  })

  const changeOpen = (next: boolean) => {
    onOpenChange(next)
    if (!next) setText("")
  }

  const services = projects.flatMap(({ application, services }) => services.map((service) => ({ application, service, href: `/projects/${application.id}/services/${service.id}` })))

  const groups: Array<{ label: string; items: SearchItem[] }> = [
    { label: "Services", items: services.map(({ application, service, href }) => ({
      id: href,
      label: service.name,
      detail: `${application.name}, ${service.service_type === "database" ? "database" : "app"}`,
      words: service.stack_label,
      icon: service.service_type === "database" ? DatabaseIcon : CubeIcon,
      open: () => navigate(href),
    })) },
    { label: "Projects", items: projects.map(({ application }) => ({ id: `/projects/${application.id}`, label: application.name, detail: application.description || "Project", icon: FolderIcon, open: () => navigate(`/projects/${application.id}`) })) },
    // An empty search lists places only, so Enter cannot start a deploy by accident.
    { label: "Actions", items: text.trim() ? [
      ...rows.filter((row) => row.canDeploy).map((row): SearchItem => ({ id: `deploy/${row.key}`, label: `Deploy ${row.service}`, detail: `${row.project}, ${row.environment}`, icon: DeployIcon, open: () => deploy.mutate(row) })),
      ...services.map(({ application, service, href }): SearchItem => ({ id: `logs/${href}`, label: `Logs of ${service.name}`, detail: application.name, icon: TextAlignLeftIcon, open: () => navigate(href + (service.service_type === "database" ? "#logs" : "/logs")) })),
      { id: "new-project", label: "New project", detail: "Deploy something new", words: "create add app", icon: PlusIcon, open: () => navigate("/projects/new") },
    ] : [] },
    { label: "Pages", items: [
      ...menu.flatMap(({ items }) => items).map(({ label, href, icon }) => ({ id: href, label, icon, detail: pageWords[href]?.detail ?? "", words: pageWords[href]?.words, open: () => navigate(href) })),
      { id: "docs", label: "Documentation", detail: "Opens on GitHub", words: "docs help guide", icon: BookOpenIcon, open: () => window.open(docsURL, "_blank", "noopener") },
    ] },
  ]

  return (
    <CommandDialog open={open} onOpenChange={changeOpen} filter={score}>
      <CommandInput value={text} onValueChange={setText} placeholder="Find a page, service or action" className="pr-11" />
      <CommandList>
        <CommandEmpty>{isPending ? "Still loading your services." : `Nothing matches “${text.trim()}”. Try the name of a service, project or page.`}</CommandEmpty>
        {isError && <p role="alert" className="px-4 pt-3 text-small text-muted-foreground">Could not load all projects, so some are missing here.</p>}
        {groups.filter(({ items }) => items.length).map((group) => (
          <CommandGroup key={group.label} heading={group.label}>
            {group.items.map(({ id, label, detail, words = "", icon: ItemIcon, open: openItem }) => (
              <CommandItem key={id} value={id} keywords={[label, detail, words]} onSelect={() => { changeOpen(false); openItem() }} className="cursor-pointer gap-3">
                <ItemIcon aria-hidden="true" className="text-muted-foreground" />
                <span className="shrink-0 font-medium">{label}</span>
                <span className="ml-auto truncate text-small text-muted-foreground">{detail}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
      </CommandList>
    </CommandDialog>
  )
}
