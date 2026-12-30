import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { type FormEvent, type ReactNode, useState } from "react"
import { Link, useNavigate } from "react-router-dom"

import { api, type DeploymentDTO, queryKeys } from "@/api"
import { BuildFields, BuildTypePicker, ComposePlaceFields } from "@/build-fields"
import { ComposeMissing, ComposePreview, ComposeProblems, publicPart, PublicPartPicker, useCompose } from "@/compose-parts"
import { Alert } from "@/components/alert"
import { AppSelect } from "@/components/app-select"
import { Field } from "@/components/field"
import { CaretDownIcon, DeployIcon } from "@/components/icons"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { parseEnvFile } from "@/env-file"
import { buildErrors, type BuildText, buildValue, newBuild } from "@/lib/build"
import { errorText } from "@/lib/format"
import { type ServicePlace, servicePath, textLink } from "@/lib/links"
import type { ProjectDetail } from "@/lib/services"
import { useRefreshServices } from "@/project-queries"
import { useToast } from "@/toast-provider"
import { EnvFileTray } from "@/variable-parts"

const knownErrors: Record<string, string> = {
  duplicate_service: "This project already has a service with this name. Choose another name.",
  invalid_compose_file: "The Compose file must be a .yml or .yaml file inside the root folder.",
  invalid_root_directory: "The root folder must be inside the repository.",
  repository_not_accessible: "HostForge has no access to this repository any more. Give access on GitHub, then try again.",
  github_installation_suspended: "GitHub paused the access of HostForge. Allow it again on GitHub, then try again.",
  github_installation_not_found: "HostForge has no access to this GitHub account any more. Connect it again.",
  app_not_configured: "GitHub is not connected any more. Connect it in Settings.",
  repositories_list_failed: "GitHub did not answer. Try again.",
}

/** The app exists, so the form must not make it again. The page of the app has the rest. */
class NotDeployed extends Error {
  constructor(public place: ServicePlace, public tab: "" | "/variables", message: string) {
    super(message)
  }
}

/**
 * The project that the setup puts the first app in. After an error the next try
 * finds the project that the last one made, so there is never a second one.
 */
async function projectByName(name: string) {
  const { applications } = await api.applications()
  const same = applications.find((item) => !item.archived && item.name.trim().toLowerCase() === name.toLowerCase())
  const { id } = same ?? (await api.createApplication({ name, description: "" })).application
  const { environments } = await api.application(id)
  return { projectID: id, environmentID: (environments.find(({ kind }) => kind === "production") ?? environments[0]).id }
}

type AddAppProps = {
  /** Without a project, the form asks for the name of a new one and uses Production. */
  project?: ProjectDetail
  startIn?: string
  cancelTo?: string
  onDeployed: (deployment: DeploymentDTO) => void
}

export function AddApp({ project, startIn = "", cancelTo, onDeployed }: AddAppProps) {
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
  const [typedProject, setProjectName] = useState<string>()
  const [showsVariables, setShowsVariables] = useState(Boolean(project))
  const [autoDeploy, setAutoDeploy] = useState(true)
  const [variables, setVariables] = useState("")
  const [build, setBuild] = useState(newBuild)
  const [partPort, setPartPort] = useState<string>()

  const account = accounts.find(({ installation_id }) => String(installation_id) === accountID) ?? accounts[0]
  const repositoriesQuery = useQuery({ queryKey: queryKeys.githubRepositories(account?.installation_id ?? 0), queryFn: ({ signal }) => api.githubRepositories(account.installation_id, signal), enabled: Boolean(account) })
  const repositories = repositoriesQuery.data?.repositories ?? []
  const repository = repositories.find(({ full_name }) => full_name === repositoryName)
  const branchesQuery = useQuery({ queryKey: queryKeys.repositoryBranches(repository?.clone_url ?? "", account?.installation_id ?? 0), queryFn: ({ signal }) => api.repositoryBranches(repository!.clone_url, account.installation_id, signal), enabled: Boolean(repository) })
  // The default branch is a choice even when GitHub does not send the others.
  const branches = repository ? [...new Set([branchesQuery.data?.default_branch || repository.default_branch, ...(branchesQuery.data?.branches ?? [])])].filter(Boolean) : []
  const branch = chosenBranch ?? branches[0] ?? ""
  const withCompose = build.runtime === "compose"
  const file = useCompose(withCompose && !buildErrors(build).compose_file && repository && branch ? { repoURL: repository.clone_url, installationID: account.installation_id, branch, folder: build.root_directory, file: build.compose_file } : undefined)
  const compose = withCompose && file.compose?.file ? file.compose : undefined
  const noFile = withCompose && file.compose?.file === "" && !file.isPending
  const address = compose && publicPart(compose, build.public_part)
  const environmentName = project?.environments.find(({ id }) => id === environmentID)?.name
  const repositoryLabel = repository?.full_name.split("/").at(-1) ?? ""
  const name = typedName ?? repositoryLabel
  const projectName = typedProject ?? repositoryLabel
  const nameTaken = project?.services.some((service) => service.name.trim().toLowerCase() === name.trim().toLowerCase())
  const envFile = parseEnvFile(variables)
  const missing = compose ? compose.needs.filter((name) => !envFile.entries.some(({ key }) => key === name)) : []
  const chosenBuild = withCompose ? { ...build, public_part: address?.name ?? "", internal_port: partPort ?? String(address?.port ?? "") } : { ...build, public_part: "", compose_file: "" }
  const wrongBuild = buildErrors(chosenBuild)
  const ready = Boolean(repository && branch && name.trim() && (project || projectName.trim())) && !nameTaken && !envFile.errors.length && !Object.keys(wrongBuild).length && (!withCompose || (!file.isPending && !file.isError && compose?.problems.length === 0))

  const checkAgain = useMutation({
    mutationFn: api.syncGitHubInstallations,
    onSettled: () => Promise.all([queryKeys.githubApp, queryKeys.githubInstallations, queryKeys.githubRepositoriesRoot].map((queryKey) => queryClient.invalidateQueries({ queryKey }))),
  })
  const create = useMutation({
    mutationFn: async () => {
      const { internal_port, ...settings } = Object.fromEntries(Object.entries(chosenBuild).map(([key, text]) => [key, buildValue(key, text)])) as BuildText
      const target = project ? { projectID: project.application.id, environmentID } : await projectByName(projectName.trim())
      const { service } = await api.createService(target.projectID, {
        ...settings,
        name: name.trim(),
        repo_url: repository!.clone_url,
        github_installation_id: account.installation_id,
        environment_id: target.environmentID,
        branch,
        auto_deploy: autoDeploy,
        internal_port: Number(internal_port),
      })
      const place = { ...target, serviceID: service.id }
      const failed: string[] = []
      for (const entry of envFile.entries) {
        try {
          await api.upsertEnvironmentVariable(target.projectID, target.environmentID, { ...entry, service_id: service.id })
        } catch {
          failed.push(entry.key)
        }
      }
      // Without its variables, a first deploy fails for a reason that is hard to find.
      if (failed.length) throw new NotDeployed(place, "/variables", `${service.name} is added, but not deployed. Add these variables again: ${failed.join(", ")}.`)
      try {
        const { deployment } = await api.deploy(service.id, target.environmentID)
        return { ...deployment, application_id: target.projectID }
      } catch (error) {
        throw new NotDeployed(place, "", `${service.name} is added, but the deploy did not start. ${errorText(error as Error)}`)
      }
    },
    onSuccess: async (deployment) => {
      await refresh()
      onDeployed(deployment)
    },
    onError: async (error) => {
      if (!(error instanceof NotDeployed)) return
      toast(error.message, { tone: "error", duration: 15_000 })
      await refresh()
      navigate(servicePath(error.place) + error.tab, { replace: true })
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
        ? <EmptyState action={<Button asChild><Link to="/setup">Connect GitHub</Link></Button>}>HostForge gets your code from GitHub, and it is not connected yet.</EmptyState>
        : (
          <EmptyState action={<span className="flex flex-wrap justify-center gap-2">{connect && <Button asChild><a href={connect} target="_blank" rel="noreferrer">Choose repositories on GitHub</a></Button>}<Button variant="outline" busy={checkAgain.isPending} onClick={() => checkAgain.mutate()}>Check again</Button></span>}>
            {allAccounts.length ? "GitHub paused the access of HostForge. Allow it again on GitHub." : "GitHub is connected, but HostForge cannot see a repository yet. Choose which ones it can use."}
          </EmptyState>
        )}
      {checkAgain.isError && <p role="alert" className="border-t px-3.5 py-2.5 text-body text-bad">GitHub did not answer. {errorText(checkAgain.error)}</p>}
    </Tray>
  )

  const changeRepository = (name?: string) => {
    setRepositoryName(name)
    setBranch(undefined)
    setPartPort(undefined)
    setBuild({ ...build, public_part: "" })
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (ready && !create.isPending) create.mutate()
  }
  const failed = create.error && !(create.error instanceof NotDeployed) && create.error

  return (
    <form onSubmit={submit} className="flex w-full flex-col gap-4">
      <Tray title="Code">
        <div className={`grid items-start gap-4 p-3.5 md:grid-cols-2`}>
          {accounts.length > 1 && (
            <Choose label="GitHub account">
              <AppSelect aria-label="GitHub account" options={accounts.map(({ installation_id, account_login }) => ({ value: String(installation_id), label: account_login }))} value={String(account.installation_id)} onValueChange={(value) => { setAccountID(value); changeRepository(undefined) }} className="w-full" />
            </Choose>
          )}
          <Choose
            label="Repository"
            message={repositoriesQuery.isError || checkAgain.isError
              ? <span role="alert" className="text-bad">GitHub did not answer. <button type="button" onClick={() => void (checkAgain.isError ? checkAgain.mutate() : repositoriesQuery.refetch())} className={textLink}>Try again</button></span>
              : <>Not in the list? {connect ? <a href={connect} target="_blank" rel="noreferrer" className={textLink}>Give access on GitHub</a> : "Give access on GitHub"}, then {again}.</>}
          >
            <AppSelect searchable aria-label="Repository" options={repositories.map(({ full_name }) => full_name)} value={repositoryName ?? ""} onValueChange={changeRepository} placeholder={repositoriesQuery.isPending ? "Loading your repositories" : repositories.length ? "Choose a repository" : "No repository"} searchPlaceholder="Find a repository" emptyMessage="No repository has this name." disabled={!repositories.length} className="w-full" />
          </Choose>
          <Choose label="Branch" message={branchesQuery.isError && <span role="alert" className="text-bad">GitHub did not send the branches. <button type="button" onClick={() => void branchesQuery.refetch()} className={textLink}>Try again</button></span>}>
            <AppSelect searchable aria-label="Branch" options={branches} value={branch} onValueChange={setBranch} placeholder={repository ? "Loading the branches" : "Choose a repository first"} searchPlaceholder="Find a branch" emptyMessage="No branch has this name." disabled={!branches.length} className="w-full" />
          </Choose>
          {!project && (
            <Field label="Project name" hint="Your other apps and databases for it go in the same project.">
              {(control) => <Input {...control} value={projectName} onChange={(event) => { setProjectName(event.target.value); create.reset() }} placeholder="Shop" autoComplete="off" />}
            </Field>
          )}
          {project && (
            <Field label="Name" error={nameTaken ? "This project already has a service with this name." : undefined}>
              {(control) => <Input {...control} value={name} onChange={(event) => setName(event.target.value)} placeholder="web" autoCapitalize="none" autoComplete="off" spellCheck={false} />}
            </Field>
          )}
          <BuildTypePicker value={build.runtime} onChange={(runtime) => setBuild({ ...build, runtime })} />
          {withCompose && <ComposePlaceFields text={build} errors={wrongBuild} onChange={(change) => setBuild({ ...build, ...change })} found={compose?.file} />}
          {project && (
            <>
              <Choose label="Environment">
                <AppSelect aria-label="Environment" options={project.environments.map(({ id, name: label }) => ({ value: id, label }))} value={environmentID} onValueChange={setEnvironmentID} className="w-full" />
              </Choose>
              <Field label="Automatic deploy" hint={autoDeploy ? "Every push to this branch goes live." : "Only you start a deploy."}>
                {(control) => <Switch {...control} checked={autoDeploy} onCheckedChange={setAutoDeploy} />}
              </Field>
            </>
          )}
        </div>
      </Tray>
      {withCompose && repository && !compose && !wrongBuild.compose_file && (file.isError
        ? <Tray title="What will run"><LoadError what="the Compose file" onRetry={() => void file.refetch()} /></Tray>
        : noFile
          ? <ComposeMissing branch={branch} folder={build.root_directory} file={build.compose_file} busy={file.isFetching} onCheck={() => void file.refetch()} />
          : <Tray title="What will run"><LoadingRows label="Reading the Compose file" /></Tray>)}
      {compose && (compose.problems.length > 0
        ? <ComposeProblems compose={compose} busy={file.isFetching} onCheck={() => void file.refetch()} />
        : (
          <Tray title="What will run" aside={`${compose.parts.length} ${compose.parts.length === 1 ? "part" : "parts"}`}>
            <ComposePreview compose={compose} />
            <div className="grid items-start gap-4 border-t p-3.5 md:grid-cols-2">
              <PublicPartPicker parts={compose.parts.map(({ name: part }) => part)} value={address!.name} onChange={(public_part) => { setBuild({ ...build, public_part }); setPartPort(undefined) }} />
              <Field label="Port" hint={address!.port ? "From the file." : `${address!.name} listens here.`} error={wrongBuild.internal_port}>
                {(control) => <Input {...control} value={chosenBuild.internal_port} onChange={(event) => setPartPort(event.target.value)} placeholder="3000" inputMode="numeric" autoComplete="off" className="font-mono" />}
              </Field>
            </div>
          </Tray>
        ))}
      {missing.length > 0 && <Alert tone="warning" title={missing.length === 1 ? "The file needs a variable" : "The file needs variables"}>Add {missing.map((variable, index) => <span key={variable}>{index > 0 && ", "}<span className="font-mono text-small text-foreground">{variable}</span></span>)} below. Without a value, the app gets an empty text.</Alert>}
      {showsVariables || missing.length > 0
        ? <EnvFileTray title={compose?.needs.length ? "Variables" : "Variables (optional)"} text={variables} onChange={setVariables} hint={`Paste your .env file, or write one NAME=value on each line. Only this app${environmentName ? ` in ${environmentName}` : ""} gets them.`} />
        : <Tray title="Variables" aside={<button type="button" onClick={() => setShowsVariables(true)} className={`${textLink} min-h-8`}>Add</button>}><p className="p-3.5 text-body text-muted-foreground">Does your app need an API key or another setting? Add it before the first deploy.</p></Tray>}
      <BuildTray compose={withCompose} open={Boolean(wrongBuild.health_check_path || (!withCompose && wrongBuild.internal_port))}>
        <BuildFields adding text={chosenBuild} errors={wrongBuild} onChange={(change) => setBuild({ ...build, ...change })} />
      </BuildTray>
      {failed && <Alert title="The app was not added">{!project && failed.message === "duplicate_service" ? "This project already has this app. Choose another project name." : knownErrors[failed.message] ?? errorText(failed)}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" busy={create.isPending} disabled={!ready}>{!create.isPending && <DeployIcon />}{environmentName ? `Deploy to ${environmentName}` : "Deploy"}</Button>
        {cancelTo && <Button asChild variant="quiet"><Link to={cancelTo}>Cancel</Link></Button>}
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

/** Most apps never need this, so it starts closed. A field that needs you keeps it open. */
function BuildTray({ compose, open: needed, children }: { compose: boolean; open: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const shown = open || needed
  return (
    <Tray title="Build and run" aside={<button type="button" aria-expanded={shown} onClick={() => setOpen(!shown)} className={`${textLink} inline-flex min-h-8 items-center gap-1`}>{shown ? "Close" : "Change"}<CaretDownIcon size={14} aria-hidden="true" className={shown ? "rotate-180" : undefined} /></button>}>
      {shown
        ? <div className="grid items-start gap-4 p-3.5 md:grid-cols-2">{children}</div>
        : <p className="p-3.5 text-body text-muted-foreground">{compose ? "The Compose file says how to build and start each part." : "HostForge works out how to build and start your app. Your app must listen on the port in PORT, which is 3000."}</p>}
    </Tray>
  )
}
