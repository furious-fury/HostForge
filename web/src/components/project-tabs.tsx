import { RouteTabs } from "@/components/route-tabs"

// Activity gets its own page in step 8 of docs/ui-revamp-plan.md, and then leaves this row.
const pages = { Overview: "", Domains: "/domains", Variables: "/environment", Activity: "/activity", Settings: "/settings" }

type ProjectTabsProps = {
  active: keyof typeof pages
  projectID: string
  /** Opens Domains and Variables for the same environment. */
  environment?: { id: string; name: string }
  className?: string
}

export function ProjectTabs({ active, projectID, environment, className }: ProjectTabsProps) {
  const base = `/projects/${projectID}`
  const href = (tab: keyof typeof pages) => {
    if (tab === "Overview") return environment ? `${base}/${environment.id}` : base
    const chosen = environment && (tab === "Domains" || tab === "Variables") ? `?environment=${encodeURIComponent(environment.name)}` : ""
    return base + pages[tab] + chosen
  }
  return <RouteTabs active={active} label="Project navigation" className={className} tabs={(Object.keys(pages) as Array<keyof typeof pages>).map((tab) => ({ label: tab, href: href(tab) }))} />
}
