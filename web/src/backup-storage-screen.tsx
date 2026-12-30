import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { type FormEvent, useState } from "react"
import { Link, useNavigate } from "react-router-dom"

import { api, type BackupDestinationDTO, queryKeys } from "@/api"
import { Alert } from "@/components/alert"
import { AppSelect } from "@/components/app-select"
import { Field } from "@/components/field"
import { CaretDownIcon } from "@/components/icons"
import { OptionCards } from "@/components/option-cards"
import { Page } from "@/components/page"
import { PageHeader } from "@/components/page-header"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { errorText } from "@/lib/format"
import { textLink } from "@/lib/links"
import { useToast } from "@/toast-provider"

/** docs/ui-revamp-plan.md, screen 27. A place for backups, new or saved before. */
export function BackupStorageScreen({ id }: { id?: string }) {
  const query = useQuery({ queryKey: queryKeys.backupDestinations, queryFn: ({ signal }) => api.backupDestinations(signal), enabled: Boolean(id) })
  const saved = query.data?.destinations.find((place) => place.id === id)
  return (
    <Page narrow>
      <PageHeader title={id ? "Edit backup storage" : "Add backup storage"} />
      {!id || saved
        ? <StorageForm key={id} saved={saved} />
        : (
          <Tray title="Storage">
            {query.data ? <EmptyState action={<Button asChild variant="outline"><Link to="/backups">Open Backups</Link></Button>}>This storage does not exist any more.</EmptyState>
              : query.isError ? <LoadError what="this storage" onRetry={() => void query.refetch()} />
                : <LoadingRows label="Loading the storage" />}
          </Tray>
        )}
    </Page>
  )
}

const kinds = [
  { value: "r2" as const, label: "Cloudflare R2", detail: "Needs a Cloudflare account and a bucket." },
  { value: "s3" as const, label: "S3", detail: "Amazon S3, or a service that works like it." },
]

const encryptions = [
  { value: "default", label: "As the bucket says" },
  { value: "AES256", label: "Keys of the storage (SSE-S3)" },
  { value: "aws:kms", label: "Your own KMS key (SSE-KMS)" },
]

const knownErrors: Record<string, string> = {
  backup_destination_test_failed: "HostForge could not write, read and delete a test file in the bucket. Check the bucket name and the keys. The keys must allow reading and writing objects.",
  backup_destination_invalid: "The storage does not accept these details. Check the account ID, and that the endpoint starts with https:// and has no path.",
  create_backup_destination_failed: "Another storage place can have this name already. Pick another name.",
  update_backup_destination_failed: "Another storage place can have this name already. Pick another name.",
  env_encryption_key_missing: "This server has no encryption key, so it cannot keep your keys safe. Set HOSTFORGE_ENV_ENCRYPTION_KEY and restart HostForge.",
}

/** The endpoint that HostForge uses when the field is empty. */
const usualEndpoint = (kind: BackupDestinationDTO["provider"], account: string, region: string) => kind === "r2"
  ? `https://${account || "account-id"}.r2.cloudflarestorage.com`
  : `https://s3.${region || "region"}.amazonaws.com`

const accountOf = ({ provider, endpoint }: BackupDestinationDTO) => provider === "r2" ? new URL(endpoint).hostname.split(".")[0] : ""

function StorageForm({ saved }: { saved?: BackupDestinationDTO }) {
  const navigate = useNavigate()
  const toast = useToast()
  const queryClient = useQueryClient()
  const [kind, setKind] = useState(saved?.provider ?? "r2")
  const [typedName, setName] = useState(saved?.name)
  const [text, setText] = useState(() => {
    const account = saved ? accountOf(saved) : ""
    const region = saved?.region ?? "us-east-1"
    const usual = saved && saved.endpoint === usualEndpoint(saved.provider, account, region)
    return { bucket: saved?.bucket ?? "", account, region, endpoint: usual ? "" : saved?.endpoint ?? "", folder: saved?.object_prefix ?? "hostforge", kmsKey: saved?.sse_kms_key_id ?? "", accessKey: "", secretKey: "" }
  })
  const [encryption, setEncryption] = useState(saved?.server_side_encryption || "default")
  const [pathStyle, setPathStyle] = useState(saved?.path_style ?? false)
  const [more, setMore] = useState(false)

  const r2 = kind === "r2"
  const name = typedName ?? (r2 ? "Cloudflare R2" : "S3")
  const value = Object.fromEntries(Object.entries(text).map(([key, item]) => [key, item.trim()])) as typeof text
  const accountError = r2 && value.account && !/^[a-f0-9]{32}$/i.test(value.account) ? "It has 32 letters and numbers." : undefined
  const kms = !r2 && encryption === "aws:kms"
  const ready = Boolean(name.trim() && value.bucket && (saved || (value.accessKey && value.secretKey)) && (r2 ? value.account && !accountError : value.region) && (!kms || value.kmsKey))

  const save = useMutation({
    mutationFn: () => {
      const input = {
        name: name.trim(), provider: kind, bucket: value.bucket, object_prefix: value.folder,
        account_id: r2 ? value.account : "",
        region: r2 ? "auto" : value.region,
        // The server knows the usual endpoint of R2 only.
        endpoint: value.endpoint || (r2 ? "" : usualEndpoint(kind, "", value.region)),
        path_style: !r2 && pathStyle,
        server_side_encryption: r2 || encryption === "default" ? "" as const : encryption as "AES256" | "aws:kms",
        sse_kms_key_id: kms ? value.kmsKey : "",
      }
      return saved
        ? api.updateBackupDestination(saved.id, { ...input, ...(value.accessKey && { access_key_id: value.accessKey }), ...(value.secretKey && { secret_access_key: value.secretKey }) })
        : api.createBackupDestination({ ...input, access_key_id: value.accessKey, secret_access_key: value.secretKey })
    },
    onSuccess: async () => {
      toast(`${name.trim()} works and is saved.`)
      await queryClient.invalidateQueries({ queryKey: queryKeys.backupDestinations })
      navigate("/backups", { replace: true })
    },
  })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (ready && !save.isPending) save.mutate()
  }
  const field = (key: keyof typeof text, label: string, props: { hint?: string; error?: string; placeholder?: string; type?: string } = {}) => (
    <Field label={label} hint={props.hint} error={props.error}>
      {(control) => <Input {...control} type={props.type} value={text[key]} onChange={(event) => { setText({ ...text, [key]: event.target.value }); save.reset() }} placeholder={props.placeholder} autoCapitalize="none" autoComplete={props.type === "password" ? "new-password" : "off"} spellCheck={false} className="font-mono" />}
    </Field>
  )
  const keepsKey = saved ? "Leave it empty to keep the saved one." : undefined

  return (
    <form onSubmit={submit} className="flex w-full flex-col gap-4">
      {!saved && (
        <Tray title="Kind">
          <div className="p-3.5"><OptionCards label="Kind" className="sm:grid-cols-2" options={kinds} value={kind} onChange={(next) => { setKind(next); save.reset() }} /></div>
        </Tray>
      )}
      <Tray title="Bucket">
        <div className="grid items-start gap-4 p-3.5 md:grid-cols-2">
          <Field label="Name" hint="How you see it in HostForge.">
            {(control) => <Input {...control} value={name} onChange={(event) => { setName(event.target.value); save.reset() }} autoComplete="off" />}
          </Field>
          {field("bucket", "Bucket", { hint: "The name of a bucket that exists." })}
          {r2
            ? <div className="md:col-span-2">{field("account", "Cloudflare account ID", { error: accountError, hint: "Cloudflare shows it on the R2 page." })}</div>
            : <>{field("region", "Region")}{field("endpoint", "Endpoint", { placeholder: usualEndpoint(kind, "", value.region), hint: "Leave it empty for Amazon S3." })}</>}
        </div>
      </Tray>
      <Tray title="Keys" aside="saved encrypted">
        <div className="grid items-start gap-4 p-3.5 md:grid-cols-2">
          {field("accessKey", "Access key ID", { hint: keepsKey })}
          {field("secretKey", "Secret access key", { hint: keepsKey, type: "password" })}
          <p className="text-small text-muted-foreground md:col-span-2">{r2 ? "Make an R2 API token in Cloudflare with \"Object Read & Write\" for this bucket. It gives you both keys." : "Use keys that can read, write and delete objects in this bucket only."}</p>
        </div>
      </Tray>
      <Tray title="More options" aside={<button type="button" aria-expanded={more} onClick={() => setMore(!more)} className={`${textLink} inline-flex min-h-8 items-center gap-1`}>{more ? "Close" : "Change"}<CaretDownIcon size={14} aria-hidden="true" className={more ? "rotate-180" : undefined} /></button>}>
        {!more
          ? <p className="p-3.5 text-body text-muted-foreground">Backups go in the folder <span className="font-mono text-small text-foreground">{value.folder || "/"}</span> of the bucket. Most people change nothing here.</p>
          : (
            <div className="grid items-start gap-4 p-3.5 md:grid-cols-2">
              {field("folder", "Folder in the bucket")}
              {r2
                ? field("endpoint", "Endpoint", { placeholder: usualEndpoint(kind, value.account, ""), hint: "Only for a bucket that must stay in one region, such as the EU." })
                : (
                  <>
                    <div className="flex min-w-0 flex-col gap-1.5">
                      <p className="text-body font-semibold">Encryption in the bucket</p>
                      <AppSelect aria-label="Encryption in the bucket" options={encryptions} value={encryption} onValueChange={(next) => { setEncryption(next as typeof encryption); save.reset() }} className="w-full" />
                    </div>
                    {kms && field("kmsKey", "KMS key ID or ARN")}
                    <Field label="Bucket name in the path" hint="Some services need this, such as MinIO.">
                      {(control) => <Switch {...control} checked={pathStyle} onCheckedChange={(on) => { setPathStyle(on); save.reset() }} />}
                    </Field>
                  </>
                )}
            </div>
          )}
      </Tray>
      {save.isError && <Alert title="The storage was not saved">{knownErrors[save.error.message] ?? errorText(save.error)}</Alert>}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" busy={save.isPending} disabled={!ready}>{saved ? "Test and save" : "Test and add"}</Button>
        <Button asChild variant="quiet"><Link to="/backups">Cancel</Link></Button>
        <p className="text-small text-muted-foreground">HostForge writes, reads and deletes a small test file first.</p>
      </div>
    </form>
  )
}
