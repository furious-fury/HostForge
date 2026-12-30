import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { type FormEvent, lazy, type ReactNode, Suspense, useState } from "react"
import { Link, useNavigate, useSearchParams } from "react-router-dom"

import { api, APIError, queryKeys, type ServiceDTO } from "@/api"
import { BuildFields } from "@/build-fields"
import { Alert } from "@/components/alert"
import { AppSelect } from "@/components/app-select"
import { Field } from "@/components/field"
import { CaretDownIcon, CodeIcon, DatabaseIcon, DeployIcon, type Icon } from "@/components/icons"
import { Page } from "@/components/page"
import { PageHeader } from "@/components/page-header"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { parseEnvFile } from "@/env-file"
import { buildErrors, type BuildText, buildValue, newBuild } from "@/lib/build"
import { errorText } from "@/lib/format"
import { deploymentPath, projectPath, servicePath, textLink } from "@/lib/links"
import type { ProjectDetail } from "@/lib/services"
import { useRefreshServices } from "@/project-queries"
import { useToast } from "@/toast-provider"
import { EnvFileTray } from "@/variable-parts"

// The database form keeps its old look until screen 11 is built.
const DatabaseServiceWizard = lazy(() => import("@/services-screens").then((module) => ({ default: module.DatabaseServiceWizard })))

const titles = { app: "Add an app", database: "Add a database" }

/** docs/ui-revamp-plan.md, screen 10. The choice is in the address, so Back returns to it. */
export function AddServiceScreen({ projectID }: { projectID: string }) {
  const navigate = useNavigate()
  const [search] = useSearchParams()
  const type = search.get("type")
  const query = useQuery({ queryKey: queryKeys.application(projectID), queryFn: ({ signal }) => api.application(projectID, signal) })
  const project = query.data
  const environment = project?.environments.find(({ id }) => id === search.get("environment")) ?? project?.environments.find(({ kind }) => kind === "production") ?? project?.environments[0]
  const choose = (next?: string) => {
    const params = new URLSearchParams(search)
    if (next) params.set("type", next)
    else params.delete("type")
    return `/projects/${projectID}/services/new?${params}`
  }

  if (!project || !environment) {
    const gone = query.error instanceof APIError && query.error.status === 404
    return (
      <Page>
        <PageHeader title="Add a service" />
        <Tray title="Service">
          {project ? <EmptyState>This project has no environment, so nothing can run in it.</EmptyState>
            : gone ? <EmptyState action={<Button asChild variant="outline"><Link to="/projects">Open projects</Link></Button>}>This project does not exist any more.</EmptyState>
              : query.isError ? <LoadError what="this project" onRetry={() => void query.refetch()} />
                : <LoadingRows label="Loading the project" />}
        </Tray>
      </Page>
    )
  }

  if (type === "app") return <Page><PageHeader title={titles.app} /><AddApp project={project} startIn={environment.id} back={choose()} /></Page>
  if (type === "database") return (
    <Page>
      <PageHeader title={titles.database} />
      <Suspense fallback={<LoadingRows label="Loading the form" />}>
        <div className="hf-old-screens">
          <DatabaseServiceWizard applicationID={projectID} applicationName={project.application.name} environments={project.environments} services={project.services} onBack={() => navigate(choose())} />
        </div>
      </Suspense>
    </Page>
  )
  return (
    <Page>
      <PageHeader title="Add a service" />
      <div className="grid max-w-3xl gap-4 sm:grid-cols-2">
        <Choice to={choose("app")} icon={CodeIcon} title="App">A website, an API or a worker from GitHub. HostForge builds it and gives it an address.</Choice>
        <Choice to={choose("database")} icon={DatabaseIcon} title="Database">PostgreSQL, MySQL, MariaDB, MongoDB, Redis or Valkey. Only your apps can reach it.</Choice>
      </div>
    </Page>
  )
}

function Choice({ to, icon: ChoiceIcon, title, children }: { to: string; icon: Icon; title: string; children: ReactNode }) {
  return (
    <Link to={to} className="group focus-ring flex rounded-tray border bg-tray p-1">
      <span className="flex flex-1 flex-col gap-2 rounded-card border bg-card p-4 shadow-raised transition-colors group-hover:bg-muted">
        <ChoiceIcon size={24} aria-hidden="true" />
        <span className="text-heading font-semibold">{title}</span>
        <span className="text-body text-muted-foreground">{children}</span>
      </span>
    </Link>
  )
}

const knownErrors: Record<string, string> = {
  duplicate_service: "This project already has a service with this name. Choose another name.",
  invalid_root_directory: "The root folder must be inside the repository.",
  repository_not_accessible: "HostForge has no access to this repository any more. Give access on GitHub, then try again.",
  github_installation_suspended: "GitHub paused the access of HostForge. Allow it again on GitHub, then try again.",
  github_installation_not_found: "HostForge has no access to this GitHub account any more. Connect it again.",
  app_not_configured: "GitHub is not connected any more. Connect it in Settings.",
  repositories_list_failed: "GitHub did not answer. Try again.",
}

/** The app exists, so the form must not make it again. The page of the app has the rest. */
class NotDeployed extends Error {
  constructor(public service: ServiceDTO, public tab: "" | "/variables", message: string) {
    super(message)
  }
}

function AddApp({ project, startIn, back }: { project: ProjectDetail; startIn: string; back: string }) {
  const projectID = project.application.id
  const navigate = useNavigate()
  const toast = useToast()
  const refresh = useRefreshServices()
  const queryClient = useQueryClient()
  const github = useQuery({ queryKey: queryKeys.githubApp, queryFn: ({ signal }) => api.githubApp(signal) })
  const accountsQuery = useQuery({ queryKey: queryKeys.githubInstallations, queryFn: ({ signal }) => api.githubInstallations(signal) })
  const allAccounts = accountsQuery.data?.installations ?? []
  const accounts = allAccounts.filter(({ suspended }) => !suspended)

  const [environmentID, setEnvironmentID] = useState(startIn)
  const [accountID, setAccountID] = useState<string>()
  const [repositoryName, setRepositoryName] = useState<string>()
  const [chosenBranch, setBranch] = useState<string>()
  const [typedName, setName] = useState<string>()
  const [autoDeploy, setAutoDeploy] = useState(true)
  const [variables, setVariables] = useState("")
  const [build, setBuild] = useState(newBuild)

  const account = accounts.find(({ installation_id }) => String(installation_id) === accountID) ?? accounts[0]
  const repositoriesQuery = useQuery({ queryKey: queryKeys.githubRepositories(account?.installation_id ?? 0), queryFn: ({ signal }) => api.githubRepositories(account.installation_id, signal), enabled: Boolean(account) })
  const repositories = repositoriesQuery.data?.repositories ?? []
  const repository = repositories.find(({ full_name }) => full_name === repositoryName)
  const branchesQuery = useQuery({ queryKey: queryKeys.repositoryBranches(repository?.clone_url ?? "", account?.installation_id ?? 0), queryFn: ({ signal }) => api.repositoryBranches(repository!.clone_url, account.installation_id, signal), enabled: Boolean(repository) })
  // The default branch is a choice even when GitHub does not send the others.
  const branches = repository ? [...new Set([branchesQuery.data?.default_branch || repository.default_branch, ...(branchesQuery.data?.branches ?? [])])].filter(Boolean) : []
  const branch = chosenBranch ?? branches[0] ?? ""
  const environment = project.environments.find(({ id }) => id === environmentID)!
  const name = typedName ?? repository?.full_name.split("/").at(-1) ?? ""
  const nameTaken = project.services.some((service) => service.name.trim().toLowerCase() === name.trim().toLowerCase())
  const envFile = parseEnvFile(variables)
  const wrongBuild = buildErrors(build)
  const ready = Boolean(repository && branch && name.trim()) && !nameTaken && !envFile.errors.length && !Object.keys(wrongBuild).length

  const checkAgain = useMutation({
    mutationFn: api.syncGitHubInstallations,
    onSettled: () => Promise.all([queryKeys.githubApp, queryKeys.githubInstallations, queryKeys.githubRepositoriesRoot].map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
  })
  const create = useMutation({
    mutationFn: async () => {
      const { internal_port, ...settings } = Object.fromEntries(Object.entries(build).map(([key, text]) => [key, buildValue(key, text)])) as BuildText
      const { service } = await api.createService(projectID, {
        ...settings,
        name: name.trim(),
        repo_url: repository!.clone_url,
        github_installation_id: account.installation_id,
        environment_id: environmentID,
        branch,
        auto_deploy: autoDeploy,
        internal_port: Number(internal_port),
      })
      const failed: string[] = []
      for (const entry of envFile.entries) {
        try {
          await api.upsertEnvironmentVariable(projectID, environmentID, { ...entry, service_id: service.id })
        } catch {
          failed.push(entry.key)
        }
      }
      // Without its variables, a first deploy fails for a reason that is hard to find.
      if (failed.length) throw new NotDeployed(service, "/variables", `${service.name} is added, but not deployed. Add these variables again: ${failed.join(", ")}.`)
      try {
        return (await api.deploy(service.id, environmentID)).deployment
      } catch (error) {
        throw new NotDeployed(service, "", `${service.name} is added, but the deploy did not start. ${errorText(error as Error)}`)
      }
    },
    onSuccess: async (deployment) => {
      await refresh()
      navigate(deploymentPath({ ...deployment, application_id: projectID }), { replace: true })
    },
    onError: async (error) => {
      if (!(error instanceof NotDeployed)) return
      toast(error.message, { tone: "error", duration: 15_000 })
      await refresh()
      navigate(servicePath({ projectID, environmentID, serviceID: error.service.id }) + error.tab, { replace: true })
    },
  })

  const connect = github.data?.app.slug && `https://github.com/apps/${github.data.app.slug}/installations/new`
  const again = <button type="button" disabled={checkAgain.isPending} onClick={() => checkAgain.mutate()} className={textLink}>{checkAgain.isPending ? "Checking" : "check again"}</button>

  if (!github.data || !accountsQuery.data) {
    const queries = [github, accountsQuery]
    return <Tray title="Code">{queries.some(({ isError }) => isError) ? <LoadError what="your GitHub connection" onRetry={() => queries.forEach((query) => query.isError && void query.refetch())} /> : <LoadingRows label="Loading your GitHub connection" />}</Tray>
  }
  if (!accounts.length) return (
    <Tray title="Connect GitHub first">
      {!github.data.app.configured
        ? <EmptyState action={<Button asChild><Link to="/onboarding">Connect GitHub</Link></Button>}>HostForge gets your code from GitHub, and it is not connected yet.</EmptyState>
        : (
          <EmptyState action={<span className="flex flex-wrap justify-center gap-2">{connect && <Button asChild><a href={connect} target="_blank" rel="noreferrer">Choose repositories on GitHub</a></Button>}<Button variant="outline" busy={checkAgain.isPending} onClick={() => checkAgain.mutate()}>Check again</Button></span>}>
            {allAccounts.length ? "GitHub paused the access of HostForge. Allow it again on GitHub." : "GitHub is connected, but HostForge cannot see a repository yet. Choose which ones it can use."}
          </EmptyState>
        )}
      {checkAgain.isError && <p role="alert" className="border-t px-3.5 py-2.5 text-body text-bad">GitHub did not answer. {errorText(checkAgain.error)}</p>}
    </Tray>
  )

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (ready && !create.isPending) create.mutate()
  }
  const failed = create.error && !(create.error instanceof NotDeployed) && create.error

  return (
    <form onSubmit={submit} className="flex w-full max-w-4xl flex-col gap-4">
      <Tray title="Code">
        <div className="grid items-start gap-4 p-3.5 md:grid-cols-2">
          {accounts.length > 1 && (
            <Choose label="GitHub account">
              <AppSelect aria-label="GitHub account" options={accounts.map(({ installation_id, account_login }) => ({ value: String(installation_id), label: account_login }))} value={String(account.installation_id)} onValueChange={(value) => { setAccountID(value); setRepositoryName(undefined); setBranch(undefined) }} className="w-full" />
            </Choose>
          )}
          <Choose
            label="Repository"
            message={repositoriesQuery.isError || checkAgain.isError
              ? <span role="alert" className="text-bad">GitHub did not answer. <button type="button" onClick={() => void (checkAgain.isError ? checkAgain.mutate() : repositoriesQuery.refetch())} className={textLink}>Try again</button></span>
              : <>Not in the list? {connect ? <a href={connect} target="_blank" rel="noreferrer" className={textLink}>Give access on GitHub</a> : "Give access on GitHub"}, then {again}.</>}
          >
            <AppSelect searchable aria-label="Repository" options={repositories.map(({ full_name }) => full_name)} value={repositoryName ?? ""} onValueChange={(value) => { setRepositoryName(value); setBranch(undefined) }} placeholder={repositoriesQuery.isPending ? "Loading your repositories" : repositories.length ? "Choose a repository" : "No repository"} searchPlaceholder="Find a repository" emptyMessage="No repository has this name." disabled={!repositories.length} className="w-full" />
          </Choose>
          <Choose label="Branch" message={branchesQuery.isError && <span role="alert" className="text-bad">GitHub did not send the branches. <button type="button" onClick={() => void branchesQuery.refetch()} className={textLink}>Try again</button></span>}>
            <AppSelect searchable aria-label="Branch" options={branches} value={branch} onValueChange={setBranch} placeholder={repository ? "Loading the branches" : "Choose a repository first"} searchPlaceholder="Find a branch" emptyMessage="No branch has this name." disabled={!branches.length} className="w-full" />
          </Choose>
          <Field label="Name" error={nameTaken ? "This project already has a service with this name." : undefined}>
            {(control) => <Input {...control} value={name} onChange={(event) => setName(event.target.value)} placeholder="web" autoCapitalize="none" autoComplete="off" spellCheck={false} />}
          </Field>
          <Choose label="Environment">
            <AppSelect aria-label="Environment" options={project.environments.map(({ id, name: label }) => ({ value: id, label }))} value={environmentID} onValueChange={setEnvironmentID} className="w-full" />
          </Choose>
          <Field label="Automatic deploy" hint={autoDeploy ? "Every push to this branch goes live." : "Only you start a deploy."}>
            {(control) => <Switch {...control} checked={autoDeploy} onCheckedChange={setAutoDeploy} />}
          </Field>
        </div>
      </Tray>
      <EnvFileTray title="Variables (optional)" text={variables} onChange={setVariables} hint={`Paste your .env file, or write one NAME=value on each line. Only this app in ${environment.name} gets them.`} />
      <BuildTray wrong={Object.keys(wrongBuild).length > 0}>
        <BuildFields text={build} errors={wrongBuild} onChange={(change) => setBuild({ ...build, ...change })} />
      </BuildTray>
      {failed && <Alert title="The app was not added">{knownErrors[failed.message] ?? errorText(failed)}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" busy={create.isPending} disabled={!ready}>{!create.isPending && <DeployIcon />}Deploy to {environment.name}</Button>
        <Button asChild variant="quiet"><Link to={project.services.length ? projectPath({ projectID, environmentID: startIn }) : back}>Cancel</Link></Button>
      </div>
    </form>
  )
}

/** A label for a picker. A picker is a button, so it names itself. */
function Choose({ label, message, children }: { label: string; message?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <p className="text-body font-semibold">{label}</p>
      {children}
      {message && <p className="text-small text-muted-foreground">{message}</p>}
    </div>
  )
}

/** Most apps never need this, so it starts closed. A wrong value keeps it open. */
function BuildTray({ wrong, children }: { wrong: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const shown = open || wrong
  return (
    <Tray title="Build and run" aside={<button type="button" aria-expanded={shown} onClick={() => setOpen(!shown)} className={`${textLink} inline-flex min-h-8 items-center gap-1`}>{shown ? "Close" : "Change"}<CaretDownIcon size={14} aria-hidden="true" className={shown ? "rotate-180" : undefined} /></button>}>
      {shown
        ? <div className="grid items-start gap-4 p-3.5 md:grid-cols-2">{children}</div>
        : <p className="p-3.5 text-body text-muted-foreground">HostForge works out how to build and start your app. Your app must listen on the port in PORT, which is 3000.</p>}
    </Tray>
  )
}
