import { Domains } from "@/domain-list"
import { ProjectPage } from "@/project-page"

/** docs/ui-revamp-plan.md, screen 7. */
export function ProjectDomainsScreen({ projectID, environmentID }: { projectID: string; environmentID?: string }) {
  return (
    <ProjectPage projectID={projectID} environmentID={environmentID} tab="Domains">
      {({ services, service_bindings }, environment) => {
        const apps = services.filter(({ id }) => service_bindings[id]?.some((binding) => binding.environment_id === environment.id && binding.branch))
        return <Domains key={environment.id} projectID={projectID} environmentID={environment.id} apps={apps} empty={apps.length ? `No address in ${environment.name} yet. An app gets a free one with its first deploy. You can add your own domain now.` : `No app runs in ${environment.name}, so there is nothing to open. Add an app first.`} />
      }}
    </ProjectPage>
  )
}
