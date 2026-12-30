import { RouteTabs } from "@/components/route-tabs"
import { type ProjectTab, projectTabPath, projectTabs } from "@/lib/links"

export function ProjectTabs({ active, projectID, environmentID, className }: { active: ProjectTab; projectID: string; environmentID?: string; className?: string }) {
  return <RouteTabs active={active} label="Project navigation" className={className} tabs={projectTabs.map((tab) => ({ label: tab, href: projectTabPath(projectID, tab, environmentID) }))} />
}
