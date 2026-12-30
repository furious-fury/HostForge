import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "react-router-dom"
import {
  BookOpenIcon,
  CheckCircleIcon,
  GithubLogoIcon,
  GlobeIcon,
  HardDrivesIcon,
  ShieldCheckIcon,
  TrashIcon,
  WarningCircleIcon,
  WrenchIcon,
} from "@/components/icons"

import { api, APIError, queryKeys, type BackupDestinationDTO } from "@/api"
import { docsURL } from "@/lib/links"
import { AppSelect } from "@/components/app-select"
import { ConfirmationAction } from "@/components/confirmation-action"
import { StatusBadge } from "@/components/status-badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { useToast } from "@/toast-provider"

function Loading() {
  return <main className="mx-auto w-full max-w-[1400px] animate-pulse px-4 py-8 sm:px-6 lg:px-8"><div className="h-9 w-48 rounded bg-muted" /><div className="mt-7 h-96 rounded-xl border bg-card" /></main>
}

function ErrorState({ retry }: { retry: () => void }) {
  return <main className="mx-auto w-full max-w-[1400px] px-4 py-16 sm:px-6 lg:px-8"><section className="rounded-xl border bg-card p-8 text-center"><WarningCircleIcon className="mx-auto text-destructive" size={24} /><h1 className="mt-3 text-sm font-semibold">Settings could not be loaded</h1><p className="mt-2 text-xs text-muted-foreground">HostForge did not substitute local defaults for unavailable server data.</p><Button className="mt-4" variant="outline" onClick={retry}>Retry</Button></section></main>
}

function Page({ title, description, action, children }: { title: string; description: string; action?: React.ReactNode; children: React.ReactNode }) {
  return <main className="mx-auto w-full max-w-[1400px] px-4 py-7 sm:px-6 lg:px-8 lg:py-9"><div className="mb-7 flex flex-wrap items-end justify-between gap-4"><div><h1 className="text-3xl font-semibold tracking-[-0.035em]">{title}</h1><p className="mt-2 max-w-2xl text-sm text-muted-foreground">{description}</p></div>{action}</div>{children}</main>
}

function Section({ title, description, children, footer }: { title: string; description: string; children: React.ReactNode; footer?: React.ReactNode }) {
  return <section className="overflow-hidden rounded-xl border bg-card"><header className="border-b bg-muted/75 px-5 py-4"><h2 className="text-sm font-semibold">{title}</h2><p className="mt-1 text-xs text-muted-foreground">{description}</p></header><div className="space-y-5 p-5 sm:p-6">{children}</div>{footer && <footer className="flex justify-end gap-2 border-t bg-muted/30 px-5 py-4">{footer}</footer>}</section>
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return <label className="block"><span className="mb-2 block text-xs font-semibold">{label}</span>{children}{hint && <span className="mt-2 block text-[11px] leading-5 text-muted-foreground">{hint}</span>}</label>
}

function Row({ label, value, mono = false }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return <div className="flex flex-col justify-between gap-1 border-b px-4 py-3.5 last:border-b-0 sm:flex-row sm:gap-4"><span className="text-[11px] text-muted-foreground">{label}</span><span className={mono ? "break-all font-mono text-[11px] font-medium" : "text-[11px] font-medium"}>{value}</span></div>
}

function mutationMessage(error: unknown) {
  return error instanceof APIError ? error.message.replaceAll("_", " ") : "The server could not complete this action."
}

function BackupDestinationsSettings() {
  const toast = useToast()
  const queryClient = useQueryClient()
  const query = useQuery({ queryKey: queryKeys.backupDestinations, queryFn: ({ signal }) => api.backupDestinations(signal) })
  const [provider, setProvider] = useState<"r2" | "s3">("r2")
  const [name, setName] = useState("")
  const [accountID, setAccountID] = useState("")
  const [endpoint, setEndpoint] = useState("")
  const [region, setRegion] = useState("us-east-1")
  const [bucket, setBucket] = useState("")
  const [prefix, setPrefix] = useState("hostforge")
  const [pathStyle, setPathStyle] = useState(false)
  const [serverSideEncryption, setServerSideEncryption] = useState<"" | "AES256" | "aws:kms">("")
  const [sseKMSKeyID, setSSEKMSKeyID] = useState("")
  const [accessKey, setAccessKey] = useState("")
  const [secretKey, setSecretKey] = useState("")
  const [editingID, setEditingID] = useState("")
  const clearForm = () => { setEditingID(""); setName(""); setAccountID(""); setEndpoint(""); setRegion("us-east-1"); setBucket(""); setPrefix("hostforge"); setPathStyle(false); setServerSideEncryption(""); setSSEKMSKeyID(""); setAccessKey(""); setSecretKey("") }
  const beginEdit = (destination: BackupDestinationDTO) => {
    setEditingID(destination.id); setProvider(destination.provider); setName(destination.name); setEndpoint(destination.endpoint); setRegion(destination.region); setBucket(destination.bucket); setPrefix(destination.object_prefix); setPathStyle(destination.path_style); setServerSideEncryption(destination.server_side_encryption || ""); setSSEKMSKeyID(destination.sse_kms_key_id || ""); setAccessKey(""); setSecretKey("")
    if (destination.provider === "r2") setAccountID(new URL(destination.endpoint).hostname.split(".")[0] || "")
  }
  const save = useMutation({
    mutationFn: () => editingID
      ? api.updateBackupDestination(editingID, { name, provider, account_id: accountID, endpoint, region: provider === "r2" ? "auto" : region, bucket, object_prefix: prefix, path_style: pathStyle, server_side_encryption: provider === "s3" ? serverSideEncryption : "", sse_kms_key_id: provider === "s3" && serverSideEncryption === "aws:kms" ? sseKMSKeyID : "", ...(accessKey.trim() ? { access_key_id: accessKey } : {}), ...(secretKey.trim() ? { secret_access_key: secretKey } : {}) })
      : api.createBackupDestination({ name, provider, account_id: accountID, endpoint, region: provider === "r2" ? "auto" : region, bucket, object_prefix: prefix, path_style: pathStyle, server_side_encryption: provider === "s3" ? serverSideEncryption : "", sse_kms_key_id: provider === "s3" && serverSideEncryption === "aws:kms" ? sseKMSKeyID : "", access_key_id: accessKey, secret_access_key: secretKey }),
    onSuccess: async () => {
      const edited = Boolean(editingID)
      clearForm()
      toast(edited ? "Backup destination updated and verified" : "Backup destination connected and verified")
      await queryClient.invalidateQueries({ queryKey: queryKeys.backupDestinations })
    },
  })
  const test = useMutation({ mutationFn: api.testBackupDestination, onSuccess: async () => { toast("Backup destination verified"); await queryClient.invalidateQueries({ queryKey: queryKeys.backupDestinations }) } })
  const remove = useMutation({ mutationFn: api.deleteBackupDestination, onSuccess: async () => { toast("Backup destination removed"); await queryClient.invalidateQueries({ queryKey: queryKeys.backupDestinations }) } })
  const valid = name.trim() && bucket.trim() && (editingID || (accessKey.trim() && secretKey.trim())) && (provider === "r2" ? accountID.trim() : endpoint.trim() && region.trim() && (serverSideEncryption !== "aws:kms" || sseKMSKeyID.trim()))
  return <Section title="Database backup storage" description="Connect Cloudflare R2 in one guided step or use any HTTPS S3-compatible bucket. HostForge verifies write, read, and delete access before saving encrypted credentials.">
    {query.isPending ? <div className="h-20 animate-pulse rounded-lg bg-muted" /> : query.isError ? <p className="text-xs text-destructive">Backup destinations could not be loaded.</p> : query.data.destinations.length > 0 && <div className="space-y-2">{query.data.destinations.map((destination) => <div key={destination.id} className="flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center"><span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted"><HardDrivesIcon size={17} /></span><div className="min-w-0"><p className="text-xs font-semibold">{destination.name}</p><p className="mt-1 truncate font-mono text-[10px] text-muted-foreground">{destination.provider.toUpperCase()} · {destination.bucket}/{destination.object_prefix}{destination.server_side_encryption ? ` · ${destination.server_side_encryption}` : ""}</p></div><StatusBadge className="sm:ml-auto" tone={destination.last_test_status === "success" ? "success" : "warning"}>{destination.last_test_status === "success" ? "Verified" : "Check required"}</StatusBadge><Button size="sm" variant="outline" disabled={save.isPending} onClick={() => beginEdit(destination)}>Edit</Button><Button size="sm" variant="outline" disabled={test.isPending} onClick={() => test.mutate(destination.id)}>Test</Button><ConfirmationAction title={`Remove ${destination.name}?`} description="Existing backup policies must be moved to another destination before it can be removed. Stored backup objects are not deleted." confirmLabel="Remove destination" destructive onConfirm={() => remove.mutateAsync(destination.id)} trigger={<Button size="sm" variant="destructive" disabled={remove.isPending}>Remove</Button>} /></div>)}</div>}
    <div className="rounded-lg border bg-muted/15 p-4 sm:p-5">
      <div className="mb-5 flex flex-wrap items-center gap-2"><Button size="sm" variant={provider === "r2" ? "default" : "outline"} onClick={() => setProvider("r2")}>Cloudflare R2</Button><Button size="sm" variant={provider === "s3" ? "default" : "outline"} onClick={() => setProvider("s3")}>S3 compatible</Button>{editingID && <><span className="ml-auto text-[10px] font-semibold text-muted-foreground">Editing saved destination</span><Button size="sm" variant="quiet" onClick={clearForm}>Cancel</Button></>}</div>
      <div className="grid gap-4 sm:grid-cols-2"><Field label="Connection name"><Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Production backups" /></Field><Field label="Bucket"><Input value={bucket} onChange={(event) => setBucket(event.target.value)} placeholder="hostforge-backups" /></Field>{provider === "r2" ? <><Field label="Cloudflare account ID"><Input value={accountID} onChange={(event) => setAccountID(event.target.value.trim())} className="font-mono" /></Field><Field label="R2 endpoint override" hint="Optional. Use the jurisdiction-specific HTTPS endpoint from Cloudflare when data location restrictions apply."><Input value={endpoint} onChange={(event) => setEndpoint(event.target.value)} placeholder={`https://${accountID || "account-id"}.r2.cloudflarestorage.com`} className="font-mono" /></Field></> : <><Field label="HTTPS endpoint"><Input value={endpoint} onChange={(event) => setEndpoint(event.target.value)} placeholder="https://s3.example.com" className="font-mono" /></Field><Field label="Region"><Input value={region} onChange={(event) => setRegion(event.target.value)} className="font-mono" /></Field><Field label="Provider-side encryption"><AppSelect options={["Provider default", "SSE-S3 (AES256)", "SSE-KMS"]} value={serverSideEncryption === "AES256" ? "SSE-S3 (AES256)" : serverSideEncryption === "aws:kms" ? "SSE-KMS" : "Provider default"} onValueChange={(value) => { setServerSideEncryption(value === "SSE-KMS" ? "aws:kms" : value === "SSE-S3 (AES256)" ? "AES256" : ""); if (value !== "SSE-KMS") setSSEKMSKeyID("") }} className="h-10 bg-background text-xs" /></Field>{serverSideEncryption === "aws:kms" && <Field label="KMS key ID or ARN"><Input value={sseKMSKeyID} onChange={(event) => setSSEKMSKeyID(event.target.value)} className="font-mono" /></Field>}</>}<Field label="Object prefix"><Input value={prefix} onChange={(event) => setPrefix(event.target.value)} placeholder="hostforge" className="font-mono" /></Field><Field label="Access key ID" hint={editingID ? "Leave blank to retain the encrypted key." : undefined}><Input value={accessKey} onChange={(event) => setAccessKey(event.target.value)} autoComplete="off" className="font-mono" /></Field><Field label="Secret access key" hint={editingID ? "Leave blank to retain the encrypted secret." : undefined}><Input type="password" value={secretKey} onChange={(event) => setSecretKey(event.target.value)} autoComplete="new-password" className="font-mono" /></Field>{provider === "s3" && <label className="flex items-center justify-between gap-4 rounded-md border bg-background px-3 py-2.5"><span><span className="block text-xs font-semibold">Path-style requests</span><span className="mt-0.5 block text-[10px] text-muted-foreground">Enable for providers that do not support virtual-hosted buckets.</span></span><Switch checked={pathStyle} onCheckedChange={setPathStyle} /></label>}</div>
      {save.isError && <p role="alert" className="mt-4 text-xs text-destructive">{save.error instanceof APIError && save.error.code === "backup_destination_test_failed" ? "The bucket probe failed. Verify the endpoint, bucket, credentials, and Object Read & Write permissions." : mutationMessage(save.error)}</p>}
      {(test.isError || remove.isError) && <p role="alert" className="mt-4 text-xs text-destructive">{mutationMessage(test.error || remove.error)}</p>}
      <div className="mt-5 flex justify-end"><Button disabled={!valid || save.isPending} onClick={() => save.mutate()}>{save.isPending ? "Testing connection…" : editingID ? "Test and save changes" : "Test and connect"}</Button></div>
    </div>
  </Section>
}

export function GlobalSettings() {
  const toast = useToast()
  const queryClient = useQueryClient()
  const settingsQuery = useQuery({ queryKey: queryKeys.settings, queryFn: ({ signal }) => api.settings(signal) })
  const statusQuery = useQuery({ queryKey: queryKeys.systemStatus, queryFn: ({ signal }) => api.systemStatus(signal) })
  const githubAppQuery = useQuery({ queryKey: queryKeys.githubApp, queryFn: ({ signal }) => api.githubApp(signal) })
  const installationsQuery = useQuery({ queryKey: queryKeys.githubInstallations, queryFn: ({ signal }) => api.githubInstallations(signal), enabled: githubAppQuery.data?.app.configured === true })
  const [result, setResult] = useState("")
  const [githubResult, setGithubResult] = useState("")
  const [platformDraft, setPlatformDraft] = useState("")
  const action = useMutation({
    mutationFn: api.settingsAction,
    onSuccess: async (payload, kind) => {
      setResult(kind.replaceAll("-", " ") + " completed" + (payload.detail ? ": " + String(payload.detail) : ""))
      toast(kind.replaceAll("-", " ") + " completed")
      await Promise.all([settingsQuery.refetch(), statusQuery.refetch()])
    },
  })
  const syncInstallations = useMutation({
    mutationFn: api.syncGitHubInstallations,
    onMutate: () => setGithubResult(""),
    onSuccess: async () => {
      toast("GitHub installations synchronized")
      await queryClient.invalidateQueries({ queryKey: queryKeys.githubInstallations })
    },
  })
  const disconnectGitHubApp = useMutation({
    mutationFn: api.deleteGitHubApp,
    onMutate: () => setGithubResult(""),
    onSuccess: async () => {
      queryClient.removeQueries({ queryKey: queryKeys.githubRepositoriesRoot })
      queryClient.removeQueries({ queryKey: queryKeys.repositoryBranchesRoot })
      setGithubResult("GitHub App credentials and synchronized installation records were removed from HostForge.")
      toast("GitHub App disconnected")
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.githubApp }),
        queryClient.invalidateQueries({ queryKey: queryKeys.githubInstallations }),
        queryClient.invalidateQueries({ queryKey: queryKeys.onboarding }),
        queryClient.invalidateQueries({ queryKey: queryKeys.systemStatus }),
      ])
    },
  })
  const updatePlatformDomain = useMutation({
    mutationFn: (domain: string) => api.updatePlatformDomain(domain),
    onSuccess: async (payload) => {
      setPlatformDraft("")
      toast(`Platform domain changed to ${payload.platform_domain}`)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.settings }),
        queryClient.invalidateQueries({ queryKey: queryKeys.onboarding }),
        queryClient.invalidateQueries({ queryKey: ["services"] }),
        queryClient.invalidateQueries({ queryKey: ["deployments"] }),
      ])
    },
  })
  if (settingsQuery.isPending || statusQuery.isPending) return <Loading />
  if (settingsQuery.isError || statusQuery.isError) return <ErrorState retry={() => { settingsQuery.refetch(); statusQuery.refetch() }} />
  const settings = settingsQuery.data
  const checks = statusQuery.data.checks
  const githubApp = githubAppQuery.data?.app
  const platformDomain = settings.platform.domain
  const nextPlatformDomain = platformDraft.trim().toLowerCase()
  const platformDomainChanged = Boolean(nextPlatformDomain && nextPlatformDomain !== platformDomain)

  return <Page title="Settings" description="Manage platform identity and inspect the active control-plane configuration. Runtime environment variables remain server-managed." action={<Button asChild variant="outline"><a href={docsURL} target="_blank" rel="noreferrer"><BookOpenIcon />Documentation</a></Button>}>
    <div className="grid gap-5 xl:grid-cols-2">
      <Section title="Platform domain" description="Control-plane address and the parent domain used for generated deployment share URLs.">
        {settings.platform.configured ? <>
          <div className="overflow-hidden rounded-lg border"><Row label="Control plane" value={<a href={"https://" + platformDomain} target="_blank" rel="noreferrer" className="hover:underline">https://{platformDomain}</a>} mono /><Row label="Deployment wildcard" value={`*.${platformDomain}`} mono /><Row label="Managed share URLs" value={settings.platform.managed_domain_count} /><Row label="Expected IPv4" value={settings.dns.detected_ipv4 || settings.dns.server_ipv4 || "Unavailable"} mono /></div>
          <div className="rounded-lg border bg-muted/20 p-4"><Field label="Change platform domain" hint="Before saving, point both the new apex and wildcard A records to this server. Existing generated URL labels are preserved beneath the new domain."><Input value={platformDraft} onChange={(event) => setPlatformDraft(event.target.value.toLowerCase())} placeholder="forge.example.com" className="h-10 bg-background font-mono text-xs" /></Field><div className="mt-3 flex justify-end"><ConfirmationAction title={`Change platform domain to ${nextPlatformDomain || "the entered hostname"}?`} description={`HostForge will verify ${nextPlatformDomain || "the new domain"} and *.${nextPlatformDomain || "the new domain"}, migrate managed share URLs, and reload Caddy. Existing custom domains are unchanged.`} confirmLabel="Change platform domain" onConfirm={() => updatePlatformDomain.mutate(nextPlatformDomain)} trigger={<Button disabled={!platformDomainChanged || updatePlatformDomain.isPending}>{updatePlatformDomain.isPending ? "Changing domain..." : "Verify DNS and change"}</Button>} /></div></div>
          {updatePlatformDomain.isError && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-[11px] text-destructive">{platformDomainError(updatePlatformDomain.error)}</p>}
        </> : <div className="rounded-lg border border-dashed p-6 text-center"><GlobeIcon className="mx-auto text-muted-foreground" size={22} /><p className="mt-3 text-sm font-semibold">Platform domain is not configured</p><p className="mt-1 text-xs text-muted-foreground">Apps use free sslip.io addresses for now. Register a domain to put them, and this dashboard, under your own name.</p><Button asChild className="mt-4"><Link to="/onboarding">Complete setup</Link></Button></div>}
      </Section>

      <Section title="Installation" description="Build, process, authentication, and storage information returned by the server.">
        <div className="overflow-hidden rounded-lg border"><Row label="HostForge" value={settings.build.version_display} mono /><Row label="Commit" value={settings.build.commit || "development"} mono /><Row label="Go runtime" value={settings.build.go_version} mono /><Row label="Platform" value={settings.build.os + " / " + settings.build.arch} mono /><Row label="Authentication" value={settings.auth.scheme} /><Row label="Session expiry" value={settings.auth.expires_at ? new Date(settings.auth.expires_at).toLocaleString() : "API token request"} /></div>
        <div className="overflow-hidden rounded-lg border"><Row label="Data directory" value={settings.paths.data_dir} mono /><Row label="Database" value={settings.paths.db_path} mono /><Row label="Logs" value={settings.paths.logs_dir} mono /></div>
      </Section>

      <Section title="Platform health" description="Read-only dependency checks. Daemon restart controls are intentionally not exposed.">
        <div className="overflow-hidden rounded-lg border">{checks.map((check) => { const healthy = ["RUNNING", "READY"].includes(check.status); return <div key={check.id} className="flex items-start gap-3 border-b p-4 last:border-b-0"><span className="grid size-8 shrink-0 place-items-center rounded-lg border bg-muted">{healthy ? <CheckCircleIcon className="text-emerald-600" size={16} /> : <WarningCircleIcon className="text-amber-600" size={16} />}</span><div className="min-w-0"><p className="text-xs font-semibold">{check.label}</p><p className="mt-1 text-[10px] leading-4 text-muted-foreground">{check.detail || "Check completed successfully."}</p></div><StatusBadge className="ml-auto shrink-0" tone={healthy ? "success" : check.status === "SKIPPED" ? "neutral" : check.status === "WARNING" ? "warning" : "error"}>{check.status === "SKIPPED" ? "Not used" : check.status}</StatusBadge></div> })}</div>
        <Button asChild variant="outline"><Link to="/health">Open Health</Link></Button>
      </Section>

      <Section title="GitHub App" description="GitHub App is the only supported private-source authentication path.">
        {githubAppQuery.isPending ? <div className="h-20 animate-pulse rounded-lg bg-muted" /> : githubAppQuery.isError ? <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4"><p className="text-xs text-destructive">GitHub App configuration could not be loaded.</p><Button className="mt-3" size="sm" variant="outline" onClick={() => githubAppQuery.refetch()}>Retry</Button></div> : githubApp?.configured ? <div className="flex items-center gap-3 rounded-lg border p-4"><span className="grid size-9 shrink-0 place-items-center rounded-lg bg-foreground text-background"><GithubLogoIcon size={18} /></span><div className="min-w-0"><p className="truncate text-xs font-semibold">{githubApp.slug || `GitHub App ${githubApp.app_id}`}</p><p className="mt-1 text-[10px] text-muted-foreground">Credentials stored and webhook verification enabled</p></div><StatusBadge className="ml-auto" tone="success">Configured</StatusBadge></div> : <div className="rounded-lg border border-dashed p-6 text-center"><GithubLogoIcon className="mx-auto text-muted-foreground" size={22} /><p className="mt-3 text-sm font-semibold">GitHub App is not configured</p><p className="mt-1 text-xs text-muted-foreground">Complete setup before adding private repository services.</p></div>}
        {githubApp?.configured && (installationsQuery.isPending ? <p className="text-xs text-muted-foreground">Loading installations...</p> : installationsQuery.isError ? <p className="text-xs text-destructive">GitHub installations could not be loaded.</p> : installationsQuery.data.installations.length ? <div className="overflow-hidden rounded-lg border">{installationsQuery.data.installations.map((installation) => <div key={installation.installation_id} className="flex items-center gap-3 border-b p-4 last:border-b-0"><GithubLogoIcon size={18} /><div><p className="text-xs font-semibold">{installation.account_login}</p><p className="mt-1 font-mono text-[10px] text-muted-foreground">Installation {installation.installation_id}</p></div><StatusBadge className="ml-auto" tone={installation.suspended ? "warning" : "success"}>{installation.suspended ? "Suspended" : "Connected"}</StatusBadge></div>)}</div> : <div className="rounded-lg border border-dashed p-5 text-center"><p className="text-xs font-semibold">No installations synchronized</p><p className="mt-1 text-[10px] text-muted-foreground">Install this App on a GitHub account or organization, then synchronize.</p></div>)}
        <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={!githubApp?.configured || syncInstallations.isPending || disconnectGitHubApp.isPending} onClick={() => syncInstallations.mutate()}><GithubLogoIcon />{syncInstallations.isPending ? "Synchronizing..." : "Sync installations"}</Button><Button asChild variant="outline"><Link to="/onboarding">{githubApp?.configured ? "Review GitHub App setup" : "Configure GitHub App"}</Link></Button>{githubApp?.configured && <ConfirmationAction title="Disconnect the GitHub App from HostForge?" description="This removes locally stored App credentials and synchronized installation records. Existing services keep their repository configuration, but private-source builds and webhook deployments will fail until a GitHub App is configured again. This does not uninstall the App on GitHub." confirmLabel="Disconnect GitHub App" destructive onConfirm={() => disconnectGitHubApp.mutate()} trigger={<Button variant="destructive" disabled={disconnectGitHubApp.isPending}><TrashIcon />{disconnectGitHubApp.isPending ? "Disconnecting..." : "Disconnect"}</Button>} />}</div>
        {githubResult && <p role="status" className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-[11px] text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/20 dark:text-emerald-200">{githubResult}</p>}
        {syncInstallations.isError && <p role="alert" className="text-xs text-destructive">{mutationMessage(syncInstallations.error)}</p>}
        {disconnectGitHubApp.isError && <p role="alert" className="text-xs text-destructive">{mutationMessage(disconnectGitHubApp.error)}</p>}
      </Section>

      <Section title="Networking and Caddy" description="Detected addresses, route paths, and safe operator actions.">
        <div className="overflow-hidden rounded-lg border"><Row label="Listen address" value={settings.network.listen} mono /><Row label="Public IPv4" value={settings.dns.detected_ipv4 || "Not detected"} mono /><Row label="Detection source" value={settings.dns.detected_ipv4_source || "Unavailable"} /><Row label="Webhook path" value={settings.webhooks.base_path} mono /><Row label="Caddy root" value={settings.caddy.root_config || "Not configured"} mono /><Row label="Generated routes" value={settings.caddy.generated_path || "Not configured"} mono /></div>
        <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={action.isPending} onClick={() => action.mutate("detect-public-ipv4")}><GlobeIcon />Detect public IP</Button><Button variant="outline" disabled={action.isPending || !settings.caddy.root_config} onClick={() => action.mutate("caddy-validate")}><ShieldCheckIcon />Validate Caddy</Button><ConfirmationAction title="Synchronize Caddy routes?" description="HostForge will regenerate managed routes from current app domains, validate the root configuration, and reload Caddy only if validation succeeds." confirmLabel="Sync routes" onConfirm={() => action.mutate("caddy-sync")} trigger={<Button disabled={action.isPending || !settings.caddy.root_config}><WrenchIcon />Sync routes</Button>} /></div>
        {result && <p role="status" className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-[11px] text-emerald-800">{result}</p>}
        {action.isError && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-[11px] text-destructive">{mutationMessage(action.error)}</p>}
      </Section>

      <Section title="Deployment runtime" description="Active port allocation and health-check defaults used during release cutover.">
        <div className="overflow-hidden rounded-lg border"><Row label="Host port range" value={`${settings.network.port_start}–${settings.network.port_end}`} mono /><Row label="Default container port" value={settings.network.container_port} mono /><Row label="Health-check path" value={settings.health.path} mono /><Row label="Health timeout" value={`${settings.health.timeout_ms} ms`} /><Row label="Retries" value={settings.health.retries} /><Row label="Expected response" value={`${settings.health.expected_min}–${settings.health.expected_max}`} mono /><Row label="Automatic route sync" value={settings.caddy.domain_sync_after_mutate ? "Enabled" : "Disabled"} /></div>
      </Section>

      <div className="xl:col-span-2"><BackupDestinationsSettings /></div>

      <Section title="Security and delivery" description="Authentication, webhook, and session safeguards currently enforced by the server.">
        <div className="overflow-hidden rounded-lg border"><Row label="Session cookies" value={settings.session.cookie_secure ? "Secure HTTPS only" : "Secure flag disabled"} /><Row label="Session lifetime" value={`${settings.session.ttl_minutes} minutes`} /><Row label="Session secret" value={settings.session.session_secret_set ? "Configured" : "Missing"} /><Row label="API token" value={settings.session.api_token_set ? "Configured" : "Not configured"} /><Row label="Webhook secret" value={settings.webhooks.secret_set ? "Configured" : "Missing"} /><Row label="Webhook processing" value={settings.webhooks.async ? "Asynchronous" : "Synchronous"} /><Row label="Webhook rate limit" value={`${settings.webhooks.rate_limit_per_minute}/minute`} /></div>
      </Section>
    </div>
  </Page>
}

function platformDomainError(error: unknown) {
  if (!(error instanceof APIError)) return mutationMessage(error)
  if (error.code === "platform_dns_not_ready") return "The new apex or wildcard A record does not resolve to this server yet."
  if (error.code === "expected_public_ipv4_unavailable") return "HostForge cannot determine the server IPv4. Configure HOSTFORGE_DNS_SERVER_IPV4 first."
  if (error.code === "platform_caddy_update_failed" || error.code === "platform_routes_update_failed") return "Caddy could not apply the new platform domain. HostForge restored the previous domain and routes."
  return error.message.replaceAll("_", " ")
}
