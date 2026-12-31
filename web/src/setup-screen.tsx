import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { type FormEvent, type ReactNode, useEffect, useState } from "react"
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom"

import { api, APIError, type OnboardingDTO, queryKeys } from "@/api"
import { AddApp } from "@/add-app"
import { Alert } from "@/components/alert"
import { BrandMark } from "@/components/brand-mark"
import { CopyButton } from "@/components/copy-button"
import { Field } from "@/components/field"
import { GithubLogoIcon } from "@/components/icons"
import { OptionCards } from "@/components/option-cards"
import { Page } from "@/components/page"
import { PageHeader } from "@/components/page-header"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Steps } from "@/components/steps"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { WebAddress } from "@/components/web-address"
import { AddressForGitHub, LinkGitHub, useAccess, useGitHubKnowsAddress } from "@/github-account"
import { errorText } from "@/lib/format"
import { goToGitHub, movedURL } from "@/lib/github-sign-in"
import { explainCheck } from "@/lib/health"
import { textLink } from "@/lib/links"
import { failedChecks } from "@/lib/problems"
import { hasRepositories, isLocalHost, type SetupStep, setupSteps } from "@/lib/setup"
import { DomainForm } from "@/platform-domain"
import { useDeployments, useSystemStatus } from "@/project-queries"
import { SetupDeployment } from "@/setup-deployment"
import { ThemeSwitcher } from "@/theme-switcher"

/**
 * docs/ui-revamp-plan.md, screen 2. The server knows how far the setup is, so
 * this page always opens at the step that is next.
 */
export function SetupScreen() {
  const [search] = useSearchParams()
  const onboarding = useQuery({ queryKey: queryKeys.onboarding, queryFn: ({ signal }) => api.onboarding(signal) })
  const github = useQuery({ queryKey: queryKeys.githubApp, queryFn: ({ signal }) => api.githubApp(signal) })
  const accounts = useQuery({ queryKey: queryKeys.githubInstallations, queryFn: ({ signal }) => api.githubInstallations(signal) })
  const deployments = useDeployments()
  const access = useAccess()
  const knowsAddress = useGitHubKnowsAddress()
  const [staysHere, setStaysHere] = useState(false)
  const [signInCode, setSignInCode] = useState<string>()
  const [nameless, setNameless] = useState(false)

  const queries = [onboarding, github, accounts, deployments, access]
  if (!onboarding.data || !github.data || !accounts.data || !deployments.data || !access.data) return (
    <SetupPage title="Set up HostForge">
      <Tray title="Setup">
        {queries.some(({ isError }) => isError)
          ? <LoadError what="the setup" onRetry={() => queries.forEach((query) => query.isError && void query.refetch())} />
          : <LoadingRows label="Loading the setup" />}
      </Tray>
    </SetupPage>
  )

  const state = onboarding.data.onboarding
  const app = github.data.app
  const connected = app.configured && hasRepositories(accounts.data.installations)
  const steps = setupSteps(state, connected)
  const deploymentID = search.get("deployment")
  // GitHub sends people back with one of these.
  const code = search.get("code")
  const backFromGitHub = Boolean(code || search.get("installation_id"))

  if (deploymentID) return (
    <SetupDeployment key={deploymentID} id={deploymentID}>
      {(title, content, live) => <SetupPage title={title} steps={steps} current="First app" done={live} exit={live ? null : undefined}>{content}</SetupPage>}
    </SetupDeployment>
  )

  const { hostname } = window.location
  // A code works only once, so it comes before a new address.
  if (state.address && state.address !== hostname && !isLocalHost(hostname) && !code && !state.finished && !staysHere) return (
    <SetupPage title="Your new address" steps={steps} current="Address">
      <Moving address={state.address} code={signInCode} onStay={state.address === state.free_address ? () => setStaysHere(true) : undefined} />
    </SetupPage>
  )

  if (!state.address_set && !state.finished && !app.configured && !backFromGitHub && search.get("step") !== "github") return (
    <SetupPage title="Where should HostForge live?" intro="Your apps get addresses under the same name." steps={steps} current="Address">
      <AddressStep state={state} onCode={setSignInCode} />
    </SetupPage>
  )

  if (!connected) return (
    <SetupPage title="Connect GitHub" intro="HostForge gets the code of your apps from there." steps={state.finished ? undefined : steps} current="GitHub" done={state.finished} exit={state.finished ? "Go to Overview" : undefined}>
      <GitHubStep app={app} paused={accounts.data.installations.length > 0} code={code} state={search.get("state") ?? ""} />
    </SetupPage>
  )

  const [latest] = deployments.deployments
  // The account that made the app on GitHub is the one of the owner.
  if (!access.data.account && !state.finished && !latest && search.get("step") !== "app") return (
    <SetupPage title="Sign in with GitHub" intro="Your GitHub account can be your key to this server." steps={steps.map((step) => step.label === "GitHub" ? { ...step, done: false } : step)} current="GitHub">
      <OwnerStep slug={app.slug} knowsAddress={knowsAddress} goesOn={backFromGitHub} />
    </SetupPage>
  )

  if (!access.data.name && !nameless && !state.finished && !latest) return (
    <SetupPage title="What should HostForge call you?" intro="Overview greets you with this name." steps={steps} current="First app">
      <NameStep suggestion={access.data.account?.name || access.data.account?.login || ""} onLater={() => setNameless(true)} />
    </SetupPage>
  )

  if (state.finished) return <Navigate replace to={backFromGitHub ? "/settings/git" : "/"} />
  if (latest && search.get("step") !== "app") return <Navigate replace to={deploymentStep(latest.id)} />
  return (
    <SetupPage title="Deploy your first app" intro="Choose a repository. HostForge builds it and puts it online." steps={steps} current="First app">
      <FirstApp />
    </SetupPage>
  )
}

const deploymentStep = (id: string) => `/setup?deployment=${encodeURIComponent(id)}`

type SetupPageProps = {
  title: string
  intro?: string
  steps?: readonly SetupStep[]
  current?: SetupStep["label"]
  /** Every step is behind you. */
  done?: boolean
  /** The words of the way out. Null when the page itself has one. */
  exit?: string | null
  children: ReactNode
}

function SetupPage({ title, intro, steps, current, done = false, exit = "Finish later", children }: SetupPageProps) {
  return (
    <div className="min-h-svh bg-background text-foreground">
      <header className="flex min-h-16 items-center gap-2.5 border-b bg-sidebar px-4 sm:px-6">
        <BrandMark />
        <span className="mr-auto text-body font-semibold">HostForge</span>
        <ThemeSwitcher />
        {exit && <Button asChild variant="quiet"><Link to="/">{exit}</Link></Button>}
      </header>
      <Page narrow>
        {steps && (
          <nav aria-label="Setup steps">
            <Steps steps={steps.map(({ label, done: finished }) => ({ label, state: label === current && !done ? "running" : finished || done ? "done" : "waiting" }))} />
          </nav>
        )}
        <PageHeader title={title} />
        {intro && <p className="-mt-2 text-body text-muted-foreground">{intro}</p>}
        <BrokenChecks />
        {children}
      </Page>
    </div>
  )
}

/** Only what is broken on the server, with the command that repairs it. */
function BrokenChecks() {
  const status = useSystemStatus()
  return failedChecks(status.data?.checks ?? []).map((check) => {
    const { tone, name, note, command } = explainCheck(check)
    return (
      <Alert key={check.id} tone={tone === "warning" ? "warning" : "bad"} title={`${name} does not work`} action={<Button variant="outline" busy={status.isFetching} onClick={() => void status.refetch()}>Check again</Button>}>
        {note}
        {command && <span className="mt-1 flex items-center gap-1 font-mono text-small text-foreground"><span className="min-w-0 wrap-anywhere">{command}</span><CopyButton text={command} label="Copy the command" /></span>}
      </Alert>
    )
  })
}

const addressErrors: Record<string, string> = {
  free_address_in_use: "One of your apps already has this address. Give that app another address first, or use your own domain.",
  free_address_failed: "Caddy did not accept the address. Nothing changed. Try again.",
  free_address_unavailable: "This server cannot have a free address. Use your own domain.",
}

function AddressStep({ state, onCode }: { state: OnboardingDTO; onCode: (code: string) => void }) {
  const queryClient = useQueryClient()
  const free = state.free_address
  const [kind, setKind] = useState<"free" | "own">(free ? "free" : "own")
  // The bare IP address stops with an own domain, so nothing can load the new state from here.
  const moved = (address: string, code: string) => {
    onCode(code)
    queryClient.setQueryData(queryKeys.onboarding, { onboarding: { ...state, address, address_set: true } })
  }
  const use = useMutation({
    mutationFn: async () => {
      const { code } = await api.createSignInCode()
      return { ...await api.useFreeAddress(), code }
    },
    onSuccess: ({ address, code }) => moved(address, code),
  })

  return (
    <>
      {free && (
        <Tray title="Address">
          <div className="p-3.5">
            <OptionCards
              label="Address"
              className="md:grid-cols-2"
              value={kind}
              onChange={setKind}
              options={[
                { value: "free", label: "Free address, ready now", detail: "It has HTTPS. You can change to your own domain later." },
                { value: "own", label: "My own domain", detail: "You add two DNS records, and HostForge checks them." },
              ]}
            />
          </div>
          {kind === "free" && (
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t p-3.5">
              <p className="min-w-0 font-mono text-body wrap-anywhere">{free}</p>
              <Button busy={use.isPending} onClick={() => use.mutate()}>Use this address</Button>
              {use.error && <p role="alert" className="w-full text-body text-bad">{use.error instanceof APIError && addressErrors[use.error.code] || errorText(use.error)}</p>}
            </div>
          )}
        </Tray>
      )}
      {kind === "own" && <DomainForm title="Your domain" action="Use this domain" onMoved={moved} />}
      {!free && <p className="text-body text-muted-foreground">HostForge does not know a public address for this server, so there is no free address. No domain yet? <Link to="/setup?step=github" className={textLink}>Do this step later</Link>.</p>}
    </>
  )
}

/** The new address answers a moment after the change, when it has its certificate. This page then opens it. */
function Moving({ address, code, onStay }: { address: string; code?: string; onStay?: () => void }) {
  const url = `https://${address}`
  // After a reload the code is gone. The old address can still give a new one, or it is off.
  const spare = useQuery({ queryKey: ["spare-sign-in-code"], queryFn: api.createSignInCode, enabled: !code, ...once, gcTime: 0 })
  const signIn = movedURL(address, code ?? spare.data?.code, "/setup")
  const ready = Boolean(code) || !spare.isLoading
  const answer = useQuery({
    queryKey: ["new-address", address],
    // Another site, so the answer stays hidden. That it comes at all shows that the name and its certificate work.
    queryFn: () => fetch(`${url}/api/version`, { mode: "no-cors", cache: "no-store", signal: AbortSignal.timeout(5000) }).then(() => true),
    retry: false,
    refetchInterval: 3000,
  })
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), 60_000)
    return () => window.clearTimeout(timer)
  }, [])
  useEffect(() => { if (answer.data && ready) window.location.assign(signIn) }, [answer.data, ready, signIn])

  return (
    <>
      <Tray running title={answer.data ? "Opening" : "Getting the certificate"} aside={answer.data ? undefined : "about a minute"}>
        <div className="flex flex-col gap-2 p-3.5 text-body">
          <WebAddress url={url} copy />
          <p className="max-w-prose text-muted-foreground">This page opens there by itself when the address works, and you stay signed in.</p>
        </div>
      </Tray>
      {slow && !answer.data && (
        <Alert tone="warning" title="The address does not answer yet" action={<Button asChild variant="outline"><a href={signIn}>Open it now</a></Button>}>
          Ports 80 and 443 of the server must be open to the internet. Check the firewall of your server provider. {onStay && <>The page you are on also keeps working. <button type="button" onClick={onStay} className={textLink}>Stay here for now</button></>}
        </Alert>
      )}
    </>
  )
}

function submitManifest(postURL: string, manifest: Record<string, unknown>) {
  const form = document.createElement("form")
  form.method = "POST"
  form.action = postURL
  const input = document.createElement("input")
  input.type = "hidden"
  input.name = "manifest"
  input.value = JSON.stringify(manifest)
  form.append(input)
  document.body.append(form)
  form.submit()
}

/** Runs when the page opens and when you ask, never by itself after that. */
const once = { retry: false, staleTime: Infinity, refetchOnWindowFocus: false, refetchOnReconnect: false } as const

type GitHubStepProps = { app: { configured: boolean; slug?: string }; paused: boolean; code: string | null; state: string }

function GitHubStep({ app, paused, code, state }: GitHubStepProps) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const refresh = () => Promise.all([queryKeys.githubApp, queryKeys.githubInstallations, queryKeys.githubRepositoriesRoot].map((queryKey) => queryClient.invalidateQueries({ queryKey })))
  const start = useMutation({
    mutationFn: () => {
      const { origin } = window.location
      return api.githubManifest({ name: "HostForge", url: origin, callback_url: `${origin}/setup` })
    },
    onSuccess: ({ post_url, manifest }) => submitManifest(post_url, manifest),
  })
  // GitHub gives a code that works for one exchange. A page that waits for a
  // click loses the code when someone leaves or reloads, and then GitHub has an
  // app that HostForge has no keys for. So the exchange starts by itself. It is
  // a query, because a query with the same code never runs twice at a time.
  const exchange = useQuery({
    queryKey: ["github-code", code],
    queryFn: async () => {
      const { install_url } = await api.githubManifestExchange(code!, state)
      await refresh()
      if (install_url) window.location.assign(install_url)
      else navigate("/setup", { replace: true })
      return true
    },
    enabled: Boolean(code) && !app.configured,
    ...once,
  })
  // Without a webhook, such as on your own computer, only a question to GitHub finds the new access.
  const access = useQuery({
    queryKey: ["github-access"],
    queryFn: async () => {
      try { return await api.syncGitHubInstallations() } finally { await refresh() }
    },
    enabled: app.configured,
    ...once,
    gcTime: 0,
  })

  if (app.configured) return (
    <Tray title="Choose your repositories">
      <EmptyState action={
        <span className="flex flex-wrap justify-center gap-2">
          {app.slug && <Button asChild><a href={`https://github.com/apps/${app.slug}/installations/new`}><GithubLogoIcon />Choose repositories</a></Button>}
          <Button variant="outline" busy={access.isFetching} onClick={() => void access.refetch()}>Check again</Button>
        </span>
      }>
        {paused ? "GitHub paused the access of HostForge. Allow it again on GitHub." : "GitHub is connected. Now choose which repositories HostForge can use. You can change this later."}
      </EmptyState>
      {access.error && <p role="alert" className="border-t px-3.5 py-2.5 text-body text-bad">GitHub did not answer. {errorText(access.error)}</p>}
    </Tray>
  )

  if (code) return exchange.isError
    ? (
      <Alert title="GitHub did not connect" action={<span className="flex flex-wrap gap-2"><Button busy={exchange.isFetching} onClick={() => void exchange.refetch()}>Try again</Button><Button asChild variant="quiet"><Link to="/setup?step=github" replace>Start over</Link></Button></span>}>
        The code from GitHub works once, and only for an hour. If a new try also fails, start over. You can delete the unused app on GitHub.
      </Alert>
    )
    : <Tray running title="Connecting GitHub"><LoadingRows label="Connecting GitHub" rows={1} /></Tray>

  return (
    <Tray title="What happens">
      <ol className="list-decimal space-y-2 py-3.5 pr-3.5 pl-9 text-body marker:font-mono marker:text-muted-foreground">
        <li>GitHub asks you to create an app. Change its name if someone else has it.</li>
        <li>You choose the repositories that HostForge can use.</li>
        <li>You allow your GitHub account to sign in here.</li>
      </ol>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t p-3.5">
        <p className="max-w-prose min-w-0 flex-1 basis-72 text-body text-muted-foreground">
          HostForge can read your code. It cannot change it.
          {isLocalHost(window.location.hostname) && " It runs on your computer now, where GitHub cannot reach it. So a push does not deploy, and you use the Deploy button."}
        </p>
        <Button busy={start.isPending || start.isSuccess} onClick={() => start.mutate()}>{!start.isPending && !start.isSuccess && <GithubLogoIcon />}Continue to GitHub</Button>
        {start.error && <p role="alert" className="w-full text-body text-bad">Could not start. {errorText(start.error)}</p>}
      </div>
    </Tray>
  )
}

/** One more yes on GitHub, right after the repositories. It can wait: Settings has the same choice. */
function OwnerStep({ slug, knowsAddress, goesOn }: { slug?: string; knowsAddress?: boolean; goesOn: boolean }) {
  const go = useQuery({ queryKey: ["link-owner"], queryFn: () => goToGitHub({ link: true, returnTo: "/setup" }), enabled: goesOn && knowsAddress === true, ...once, gcTime: 0 })

  if (go.isFetching || go.data) return <Tray running title="Opening GitHub"><LoadingRows label="Opening GitHub" rows={1} /></Tray>
  return (
    <Tray title="Your sign-in">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 p-3.5">
        <p className="max-w-prose min-w-0 flex-1 basis-72 text-body text-muted-foreground">GitHub asks once if HostForge may know who you are. After that you sign in with one click, and no other GitHub account can.</p>
        <span className="flex flex-wrap gap-2">
          <Button asChild variant="quiet"><Link to="/setup?step=app">Not now</Link></Button>
          <LinkGitHub returnTo="/setup" label="Use my GitHub account" />
        </span>
      </div>
      {knowsAddress === false && <AddressForGitHub slug={slug} />}
    </Tray>
  )
}

function NameStep({ suggestion, onLater }: { suggestion: string; onLater: () => void }) {
  const queryClient = useQueryClient()
  const [name, setName] = useState(suggestion)
  const save = useMutation({ mutationFn: api.setOwnerName, onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.access }) })
  const submit = (event: FormEvent) => { event.preventDefault(); save.mutate(name.trim()) }
  return (
    <Tray title="Your name">
      <form onSubmit={submit} className="flex flex-col gap-4 p-3.5">
        <Field label="Name" hint="You can change it in Settings later." error={save.error ? `Could not save the name. ${errorText(save.error)}` : undefined}>
          {(control) => <Input {...control} autoFocus value={name} onChange={(event) => { setName(event.target.value); save.reset() }} maxLength={60} autoComplete="off" />}
        </Field>
        <span className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="quiet" onClick={onLater}>Not now</Button>
          <Button type="submit" busy={save.isPending} disabled={!name.trim()}>Continue</Button>
        </span>
      </form>
    </Tray>
  )
}

function FirstApp() {
  const navigate = useNavigate()
  return <AddApp onDeployed={({ id }) => navigate(deploymentStep(id), { replace: true })} />
}
