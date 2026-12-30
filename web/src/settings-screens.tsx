import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { type FormEvent, useState } from "react"
import { Link } from "react-router-dom"

import { api, type GitHubInstallationDTO, queryKeys, type ServerSettingsDTO, type SettingsDTO } from "@/api"
import { Alert } from "@/components/alert"
import { Access } from "@/access-settings"
import { AppSelect } from "@/components/app-select"
import { ConfirmationAction } from "@/components/confirmation-action"
import { DataTable } from "@/components/data-table"
import { Facts } from "@/components/facts"
import { BookOpenIcon, TrashIcon } from "@/components/icons"
import { Page } from "@/components/page"
import { PageHeader } from "@/components/page-header"
import { RouteTabs } from "@/components/route-tabs"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Status } from "@/components/status"
import { StepSlider } from "@/components/step-slider"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { WebAddress } from "@/components/web-address"
import { Copyable, dnsAdvice, DNSTable } from "@/dns-records"
import { useAccess } from "@/github-account"
import { appLimitSteps, coresText, type Room, sizeText } from "@/lib/database-size"
import { errorText, formatSize, knownTime } from "@/lib/format"
import { appSettings, callbackURL, movedURL } from "@/lib/github-sign-in"
import { uptimeText } from "@/lib/health"
import { docsURL, textLink } from "@/lib/links"
import { Notifications } from "@/notification-settings"
import { DomainForm, recordRows, usePlatformDNS } from "@/platform-domain"
import { SaveRow } from "@/save-row"
import { ThemeOptions } from "@/theme-options"
import { useToast } from "@/toast-provider"

// docs/ui-revamp-plan.md, screen 23.

const useSettings = () => useQuery({ queryKey: queryKeys.settings, queryFn: ({ signal }) => api.settings(signal) })
const useGitHubApp = () => useQuery({ queryKey: queryKeys.githubApp, queryFn: ({ signal }) => api.githubApp(signal) })

const pages = { General: "/settings", Address: "/settings/address", "Git providers": "/settings/git", Notifications: "/settings/notifications", Access: "/settings/access" }

export function SettingsScreen({ tab }: { tab: keyof typeof pages }) {
  const Part = { General, Address, "Git providers": GitProviders, Notifications, Access: AccessTab }[tab]

  return (
    <Page>
      <PageHeader title="Settings" actions={<Button asChild variant="outline"><a href={docsURL} target="_blank" rel="noreferrer"><BookOpenIcon />Documentation</a></Button>} />
      <RouteTabs active={tab} label="Settings navigation" className="mb-0" tabs={Object.entries(pages).map(([label, href]) => ({ label, href }))} />
      <Part />
    </Page>
  )
}

function AccessTab() {
  const app = useGitHubApp()
  const settings = useSettings()
  return (
    <>
      {app.isError ? <Tray title="Your GitHub account"><LoadError what="your GitHub connection" onRetry={() => void app.refetch()} /></Tray> : <Access app={app.data?.app} />}
      {settings.data
        ? <SignIn saved={settings.data.server} />
        : <Tray title="Stay signed in">{settings.isError ? <LoadError what="the settings" onRetry={() => void settings.refetch()} /> : <LoadingRows label="Loading the settings" rows={2} />}</Tray>}
    </>
  )
}

type NewAddress = { domain: string; code: string }

function Address() {
  const settings = useSettings()
  // After a change the page can still be at the old address, which stops working.
  const [movedTo, setMovedTo] = useState<NewAddress>()
  const moved = (domain: string, code: string) => setMovedTo({ domain, code })
  const domain = settings.data?.platform.configured ? settings.data.platform.domain : undefined
  const ipv4 = settings.data?.dns.server_ipv4 || settings.data?.dns.detected_ipv4

  return (
    <>
      {movedTo
        ? <Moved {...movedTo} webhookPath={settings.data?.webhooks.base_path} />
        : !settings.data
          ? <Tray title="Dashboard">{settings.isError ? <LoadError what="the address" onRetry={() => void settings.refetch()} /> : <LoadingRows label="Loading the address" />}</Tray>
          : domain
            ? (
              <>
                <Tray title="Dashboard">
                  <Facts items={[
                    { label: "This dashboard", value: <WebAddress url={`https://${domain}`} copy className="text-clip whitespace-normal wrap-anywhere" /> },
                    { label: "Your apps", value: `name.${domain}`, mono: true },
                    { label: "Apps that use it", value: settings.data.platform.managed_domain_count, mono: true },
                    { label: "Server IP address", value: ipv4 ? <Copyable text={ipv4} /> : "Not known", mono: true },
                  ]} />
                </Tray>
                <Records domain={domain} />
                <DomainForm current={domain} title="Change the domain" action="Change domain" onMoved={moved} />
              </>
            )
            : (
              <>
                <NoDomain ipv4={ipv4} variable={settings.data.dns.server_ipv4_env} onMoved={moved} />
                <DomainForm current="sslip.io" title="Use your own domain" action="Use this domain" onMoved={moved} />
              </>
            )}
    </>
  )
}

function NoDomain({ ipv4, variable, onMoved }: { ipv4?: string; variable: string; onMoved: (address: string, code: string) => void }) {
  const queryClient = useQueryClient()
  const setup = useQuery({ queryKey: queryKeys.onboarding, queryFn: ({ signal }) => api.onboarding(signal) }).data?.onboarding
  const use = useMutation({
    mutationFn: async () => {
      const { code } = await api.createSignInCode()
      return { ...await api.useFreeAddress(), code }
    },
    onSuccess: ({ address, code }) => { onMoved(address, code); void queryClient.invalidateQueries({ queryKey: queryKeys.onboarding }) },
  })
  const offered = !setup?.address_set && setup?.free_address

  return (
    <Tray title="Dashboard">
      <Facts items={[
        { label: "This dashboard", value: <WebAddress url={setup?.address ? `https://${setup.address}` : window.location.origin} copy className="text-clip whitespace-normal wrap-anywhere" /> },
        { label: "Your apps", value: ipv4 ? `name.${ipv4.replaceAll(".", "-")}.sslip.io` : "No free addresses", mono: true },
        { label: "Server IP address", value: ipv4 ? <Copyable text={ipv4} /> : "Not known", mono: true },
      ]} />
      {offered && (
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t p-3.5">
          <p className="max-w-prose min-w-0 flex-1 basis-72 text-body text-muted-foreground">This dashboard can have a free address with HTTPS too: <span className="font-mono text-small text-foreground wrap-anywhere">{offered}</span></p>
          <Button variant="outline" busy={use.isPending} onClick={() => use.mutate()}>Use this address</Button>
          {use.error && <p role="alert" className="w-full text-body text-bad">Nothing changed. {errorText(use.error)}</p>}
        </div>
      )}
      {!ipv4 && <p className="border-t p-3.5 text-body text-muted-foreground">HostForge does not know the public address of this server, so apps get no free address. Set <code className="font-mono text-small wrap-anywhere">{variable}</code> on the server.</p>}
    </Tray>
  )
}

function Records({ domain }: { domain: string }) {
  const dns = usePlatformDNS(domain)
  const broken = dns.data && [dns.data.dashboard, dns.data.apps].some(({ status }) => status === "pending" || status === "lookup_error")
  return (
    <Tray title="DNS records" aside={<button type="button" disabled={dns.isFetching} onClick={() => void dns.refetch()} className={textLink}>{dns.isFetching ? "Checking" : "Check again"}</button>}>
      {!dns.data
        ? dns.isError ? <LoadError what="the DNS records" onRetry={() => void dns.refetch()} /> : <LoadingRows label="Asking DNS" rows={2} />
        : dns.data.ipv4
          ? <DNSTable purpose="For" rows={recordRows(domain, dns.data.ipv4, dns.data)} busy={dns.isFetching} failed={dns.isError} />
          : <EmptyState>HostForge does not know the public address of this server, so it cannot check them.</EmptyState>}
      {broken && <p className="border-t px-3.5 py-2.5 text-small text-muted-foreground">{dnsAdvice}</p>}
    </Tray>
  )
}

function Moved({ domain, code, webhookPath }: NewAddress & { webhookPath?: string }) {
  const app = useGitHubApp().data?.app
  return (
    <Tray title={`HostForge moved to ${domain}`}>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 p-3.5">
        <p className="max-w-prose min-w-0 flex-1 basis-72 text-body">The new address signs you in by itself. Its certificate can take a minute.</p>
        <Button asChild><a href={movedURL(domain, code, "/settings/address")}>Open the new address</a></Button>
      </div>
      {app?.configured && webhookPath && (
        <div className="border-t p-3.5 text-body">
          <p className="max-w-prose">GitHub still knows only the old address, so a push does not deploy, and you cannot sign in with GitHub. <a href={appSettings(app.slug)} target="_blank" rel="noreferrer" className={textLink}>Open the app on GitHub</a> and change two addresses:</p>
          <dl className="mt-3 grid gap-x-6 gap-y-3 md:grid-cols-2">
            <div className="min-w-0"><dt className="text-small text-muted-foreground">Webhook URL</dt><dd className="font-mono text-small"><Copyable text={`https://${domain}${webhookPath}`} /></dd></div>
            <div className="min-w-0"><dt className="text-small text-muted-foreground">Callback URL</dt><dd className="font-mono text-small"><Copyable text={callbackURL(`https://${domain}`)} /></dd></div>
          </dl>
        </div>
      )}
    </Tray>
  )
}

function GitProviders() {
  const app = useGitHubApp()
  const configured = app.data?.app.configured

  return (
    <>
      {!app.data
        ? <Tray title="GitHub">{app.isError ? <LoadError what="your GitHub connection" onRetry={() => void app.refetch()} /> : <LoadingRows label="Loading your GitHub connection" />}</Tray>
        : configured
          ? <Connected app={app.data.app} />
          : <Tray title="GitHub"><EmptyState action={<Button asChild><Link to="/setup">Connect GitHub</Link></Button>}>HostForge gets your code from GitHub, and it is not connected yet.</EmptyState></Tray>}
    </>
  )
}

function Connected({ app }: { app: { slug?: string; app_id?: number; html_url?: string } }) {
  const toast = useToast()
  const queryClient = useQueryClient()
  const settings = useSettings()
  const access = useAccess()
  const account = access.data?.account
  const accounts = useQuery({ queryKey: queryKeys.githubInstallations, queryFn: ({ signal }) => api.githubInstallations(signal) })
  const refreshCode = () => Promise.all([queryKeys.githubApp, queryKeys.githubInstallations, queryKeys.githubRepositoriesRoot, queryKeys.repositoryBranchesRoot].map((queryKey) => queryClient.invalidateQueries({ queryKey })))
  const sync = useMutation({
    mutationFn: api.syncGitHubInstallations,
    onSuccess: async () => { toast("The list is up to date."); await refreshCode() },
    onError: (error) => toast(`GitHub did not answer. ${errorText(error)}`, { tone: "error", duration: 8000 }),
  })
  const disconnect = useMutation({
    mutationFn: api.deleteGitHubApp,
    onSuccess: async () => {
      toast("GitHub is disconnected.")
      queryClient.removeQueries({ queryKey: queryKeys.githubRepositoriesRoot })
      queryClient.removeQueries({ queryKey: queryKeys.repositoryBranchesRoot })
      await Promise.all([refreshCode(), ...[queryKeys.onboarding, queryKeys.systemStatus, queryKeys.access, queryKeys.signInMethods].map((queryKey) => queryClient.invalidateQueries({ queryKey }))])
    },
    onError: (error) => toast(`Still connected. ${errorText(error)}`, { tone: "error", duration: 8000 }),
  })
  const platform = settings.data?.platform
  const webhook = platform?.configured && `https://${platform.domain}${settings.data?.webhooks.base_path}`
  const rows = accounts.data?.installations ?? []
  const addAccount = app.slug && `https://github.com/apps/${app.slug}/installations/new`
  const paused = rows.filter(({ suspended }) => suspended)

  return (
    <>
      {paused.length > 0 && <Alert tone="warning" title={`GitHub paused the access to ${paused.map(({ account_login }) => account_login).join(", ")}`}>Apps from {paused.length === 1 ? "this account" : "these accounts"} keep running, but a deploy fails. Allow the access again on GitHub.</Alert>}
      <Tray title="GitHub" aside={<Status tone="good">Connected</Status>}>
        <Facts items={[
          { label: "App", value: <a href={appSettings(app.slug)} target="_blank" rel="noreferrer" className={textLink}>{app.slug || app.app_id}</a> },
          { label: "It can", value: "Read your code" },
        ]} />
        <div className="border-t p-3.5 text-body text-muted-foreground">
          <p>{webhook ? "The app on GitHub must have this webhook URL. GitHub sends your pushes to it." : "HostForge has no domain yet. A push deploys your app only if GitHub can reach this server."}</p>
          {webhook && <p className="mt-1 font-mono text-small text-foreground"><Copyable text={webhook} /></p>}
        </div>
      </Tray>
      <Tray title="GitHub accounts" aside={<button type="button" disabled={sync.isPending} onClick={() => sync.mutate()} className={textLink}>{sync.isPending ? "Checking" : "Check again"}</button>}>
        {!accounts.data
          ? accounts.isError ? <LoadError what="the accounts" onRetry={() => void accounts.refetch()} /> : <LoadingRows label="Loading the accounts" rows={2} />
          : rows.length
            ? <DataTable label="Accounts" columns={accountColumns} rows={rows} rowKey={({ installation_id }) => String(installation_id)} />
            : <EmptyState action={addAccount && <Button asChild><a href={addAccount} target="_blank" rel="noreferrer">Choose repositories on GitHub</a></Button>}>HostForge cannot see a repository yet. Choose which ones it can use, then press "Check again".</EmptyState>}
        {rows.length > 0 && addAccount && <p className="border-t p-3.5 text-body text-muted-foreground">Your code is in another account or organization? <a href={addAccount} target="_blank" rel="noreferrer" className={textLink}>Add it on GitHub</a>, then press "Check again".</p>}
      </Tray>
      <Tray title="Disconnect GitHub">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 p-3.5">
          <p className="max-w-prose min-w-0 flex-1 basis-72 text-body text-muted-foreground">HostForge forgets its keys for GitHub. Your apps keep running, but a push does not deploy, and private repositories cannot be deployed until you connect again.{account && ` You also cannot sign in with GitHub. Use ${access.data?.password_set_at ? "your password" : "a link from “sudo hostforge login” on the server"}.`}</p>
          <ConfirmationAction
            destructive
            title="Disconnect GitHub?"
            description={`Your apps keep running. A push does not deploy any more, and private repositories cannot be deployed.${account ? " Signing in with GitHub stops too." : ""} The app stays on GitHub until you delete it there.`}
            confirmLabel="Disconnect"
            onConfirm={() => disconnect.mutate()}
            trigger={<Button variant="destructive" busy={disconnect.isPending}>{!disconnect.isPending && <TrashIcon />}Disconnect</Button>}
          />
        </div>
      </Tray>
    </>
  )
}

const accountColumns = [
  { label: "Account", render: (account: GitHubInstallationDTO) => account.account_login },
  { label: "Kind", render: (account: GitHubInstallationDTO) => account.account_type === "Organization" ? "Organization" : "Personal" },
  { label: "Repositories", render: (account: GitHubInstallationDTO) => account.repo_selection === "all" ? "All" : account.repo_selection === "selected" ? "Only the ones you chose" : "Not known" },
  { label: "Access", render: (account: GitHubInstallationDTO) => account.suspended ? <Status tone="warning">Paused</Status> : <Status tone="good">Works</Status> },
  { label: "Actions", render: (account: GitHubInstallationDTO) => (
    <a href={account.account_type === "Organization" ? `https://github.com/organizations/${account.account_login}/settings/installations/${account.installation_id}` : `https://github.com/settings/installations/${account.installation_id}`} target="_blank" rel="noreferrer" className={textLink}>Change on GitHub</a>
  ) },
]

function General() {
  const settings = useSettings()
  // The sliders end at what the server has.
  const host = useQuery({ queryKey: queryKeys.hostSnapshot, queryFn: ({ signal }) => api.hostSnapshot(signal) })
  const sample = host.data?.sample
  const server = sample?.per_core_pct?.length ? { cpu: sample.per_core_pct.length * 1000, memory: sample.mem.total_bytes } : undefined

  return (
    <>
      <Tray title="Look" aside="Saved in this browser">
        <div className="grid items-start gap-6 p-3.5 lg:grid-cols-2"><ThemeOptions /></div>
      </Tray>
      {!settings.data || host.isPending
        ? <Tray title="Apps">{settings.isError ? <LoadError what="the settings" onRetry={() => void settings.refetch()} /> : <LoadingRows label="Loading the settings" rows={6} />}</Tray>
        : (
          <>
            <AppLimits saved={settings.data.server} server={server} />
            <Deploys saved={settings.data.server} />
            <Version build={settings.data.build} />
          </>
        )}
    </>
  )
}

/** One tray of settings. Only the values that you changed go to the server. */
function useServerSettings(saved: ServerSettingsDTO, done: string) {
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

const orNoLimit = (format: (value: number) => string) => (value: number) => value ? format(value) : "No limit"

function AppLimits({ saved, server }: { saved: ServerSettingsDTO; server: Room }) {
  const { values, change, submit, row } = useServerSettings(saved, "Limits saved. They start at the next deploy of each app.")
  const steps = appLimitSteps(server, { cpu: saved.app_cpu_millis, memory: saved.app_memory_bytes })
  return (
    <Tray title="Limits for each app" aside={server && `Server has ${sizeText(server)}`}>
      <form onSubmit={submit}>
        <div className="grid gap-x-10 gap-y-6 p-3.5 md:grid-cols-2">
          <StepSlider label="Memory" steps={steps.memory} value={values.app_memory_bytes} format={orNoLimit(formatSize)} onChange={(app_memory_bytes) => change({ app_memory_bytes })} />
          <StepSlider label="CPU" steps={steps.cpu} value={values.app_cpu_millis} format={orNoLimit(coresText)} onChange={(app_cpu_millis) => change({ app_cpu_millis })} />
        </div>
        <p className="px-3.5 pb-3.5 text-body text-muted-foreground">
          {values.app_memory_bytes
            ? "An app that needs more memory than this stops and starts again. A new limit starts at the next deploy of each app."
            : "Without a memory limit, one app can take all the memory and stop the others. A new limit starts at the next deploy of each app."}
        </p>
        {row}
      </form>
    </Tray>
  )
}

function Deploys({ saved }: { saved: ServerSettingsDTO }) {
  const { values, change, submit, row } = useServerSettings(saved, "Deploy settings saved.")
  return (
    <Tray title="Deploys">
      <form onSubmit={submit}>
        <div className="grid items-start gap-x-10 gap-y-4 p-3.5 md:grid-cols-2">
          <StepSlider label="At the same time" steps={[1, 2, 3, 4, 5, 6, 7, 8]} value={values.deploy_concurrency} format={(count) => count === 1 ? "1 deploy" : `${count} deploys`} onChange={(deploy_concurrency) => change({ deploy_concurrency })} />
          <p className="max-w-prose text-body text-muted-foreground md:pt-7">Others wait in line. A small server builds better with one or two.</p>
        </div>
        {row}
      </form>
    </Tray>
  )
}

function SignIn({ saved }: { saved: ServerSettingsDTO }) {
  const { values, change, submit, row } = useServerSettings(saved, "Saved. It counts from your next sign-in.")
  return (
    <Tray title="Stay signed in">
      <form onSubmit={submit}>
        <div className="grid items-start gap-x-6 gap-y-4 p-3.5 md:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-1.5">
            <p className="text-body font-semibold">Stay signed in for</p>
            <AppSelect aria-label="Stay signed in for" options={[...new Set([60, 720, 1440, 10_080, 43_200, saved.session_ttl_minutes])].sort((one, other) => one - other).map((value) => ({ value: String(value), label: minutes(value) }))} value={String(values.session_ttl_minutes)} onValueChange={(value) => change({ session_ttl_minutes: Number(value) })} className="w-full" />
          </div>
          <p className="max-w-prose text-body text-muted-foreground md:pt-7">After this time you sign in again. A change counts from your next sign-in.</p>
        </div>
        {row}
      </form>
    </Tray>
  )
}

function Version({ build }: { build: SettingsDTO["build"] }) {
  const started = knownTime(build.started_at)
  return (
    <Tray title="Version">
      <Facts items={[
        { label: "HostForge", value: build.version_display, mono: true },
        ...(build.commit ? [{ label: "Commit", value: build.commit.slice(0, 12), mono: true }] : []),
        { label: "System", value: `${build.os} ${build.arch}`, mono: true },
        { label: "Uptime", value: <span title={started && `Running since ${new Date(started).toLocaleString()}`}>{uptimeText(build.uptime_seconds)}</span>, mono: true },
      ]} />
    </Tray>
  )
}

function minutes(value: number) {
  const [size, unit] = value % 1440 === 0 ? [1440, "day"] : value % 60 === 0 ? [60, "hour"] : [1, "minute"]
  const count = value / size
  return `${count} ${unit}${count === 1 ? "" : "s"}`
}
