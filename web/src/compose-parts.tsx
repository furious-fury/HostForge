import { useQuery } from "@tanstack/react-query"
import { useEffect, useState } from "react"
import { Link } from "react-router-dom"

import { api, type AppPartDTO, type ComposeDTO, type ComposePartDTO, queryKeys } from "@/api"
import { Alert } from "@/components/alert"
import { AppSelect } from "@/components/app-select"
import { DataTable } from "@/components/data-table"
import { Status, type Tone } from "@/components/status"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { WebAddress } from "@/components/web-address"
import { serviceTabPath, textLink } from "@/lib/links"
import type { ServiceRow } from "@/lib/services"

type ComposeSource = { repoURL: string; installationID: number; branch: string; folder: string; file: string }

/** What the Compose file of a branch would run. Without a source it asks nothing. */
export function useCompose(source?: ComposeSource) {
  // Every question goes to GitHub, so wait until the folder and the file are typed.
  const typed = source ? `${source.folder.trim()}\n${source.file.trim()}` : "\n"
  const [settled, setSettled] = useState(typed)
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(typed), 500)
    return () => window.clearTimeout(timer)
  }, [typed])
  const [folder, file] = settled.split("\n")
  const { repoURL = "", installationID = 0, branch = "" } = source ?? {}
  const query = useQuery({
    queryKey: queryKeys.compose(repoURL, installationID, branch, folder, file),
    queryFn: ({ signal }) => api.compose({ repoURL, installationID, branch, folder, file }, signal),
    enabled: Boolean(source),
    // The form does not jump while you type.
    placeholderData: (before, query) => query?.queryKey[1] === repoURL ? before : undefined,
  })
  return { ...query, compose: query.data?.compose, isPending: Boolean(source) && (query.isPending || query.isPlaceholderData || settled !== typed) }
}

/** The part that gets the address, and its port in the file. */
export function publicPart({ parts, public_part }: ComposeDTO, chosen: string) {
  const name = parts.some((part) => part.name === chosen) ? chosen : public_part
  return { name, port: parts.find((part) => part.name === name)?.ports[0] }
}

export function ComposeProblems({ compose, busy, onCheck }: { compose: ComposeDTO; busy: boolean; onCheck: () => void }) {
  return (
    <Alert title={`HostForge cannot run ${compose.file}`} action={<Button type="button" variant="outline" busy={busy} onClick={onCheck}>Check again</Button>}>
      <ul className="my-1 flex flex-col gap-1">
        {compose.problems.map(({ line, part, message }, index) => <li key={index}><span className="font-semibold text-foreground">{[line && `Line ${line}`, part].filter(Boolean).join(", ")}{(line || part) && ": "}</span>{message}</li>)}
      </ul>
      Change the file, push it, then check again.
    </Alert>
  )
}

export function ComposeMissing({ branch, folder, file, busy, onCheck }: { branch: string; folder: string; file: string; busy: boolean; onCheck: () => void }) {
  return (
    <Alert title={file.trim() ? `${branch} has no file ${file.trim()} in ${folder.trim() || "the top folder"}` : `No Compose file in ${folder.trim() || "the top folder"} of ${branch}`} action={<Button type="button" variant="outline" busy={busy} onClick={onCheck}>Check again</Button>}>
      {file.trim() ? "Correct the path, or push the file and check again." : <>HostForge looks for <span className="font-mono text-small text-foreground">docker-compose.yml</span> and <span className="font-mono text-small text-foreground">compose.yaml</span>. Does it have another name or folder? Type it in Compose file.</>}
    </Alert>
  )
}

const databases = /(^|\/)(postgres|postgis|mysql|mariadb|mongo)(:|@|$)/

export function ComposePreview({ compose: { parts } }: { compose: ComposeDTO }) {
  const database = parts.find(({ image }) => databases.test(image))
  return (
    <>
      <DataTable label="Parts of the app" columns={previewColumns} rows={parts} rowKey={({ name }) => name} />
      {database && (
        <p className="border-t px-3.5 py-2.5 text-body text-muted-foreground">
          HostForge does not back up {database.name}. For a database with backups, add a HostForge database and take this part out of the file.
          {!database.keeps.length && ` ${database.name} also has no volume, so every deploy deletes its data.`}
        </p>
      )}
    </>
  )
}

const previewColumns = [
  { label: "Part", render: ({ name }: ComposePartDTO) => name },
  { label: "Comes from", render: ({ image }: ComposePartDTO) => image ? <span className="font-mono text-small">{image}</span> : "Your code" },
  { label: "Files to keep", render: ({ keeps }: ComposePartDTO) => keeps.length ? <span className="font-mono text-small">{keeps.join(", ")}</span> : "None" },
]

export function PublicPartPicker({ parts, value, onChange }: { parts: readonly string[]; value: string; onChange: (part: string) => void }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <p className="text-body font-semibold">Which part gets the address?</p>
      <AppSelect aria-label="Which part gets the address?" options={parts} value={value} onValueChange={onChange} disabled={!parts.length} className="w-full" />
      <p className="text-small text-muted-foreground">The others get no address and no open port.</p>
    </div>
  )
}

function partStatus({ status, runtime }: AppPartDTO, stopped: boolean): { tone: Tone; label: string } {
  const now = runtime?.state ?? { RUNNING: "running", FINISHED: "finished" }[status] ?? "stopped"
  if (now === "finished") return { tone: "off", label: "Finished" }
  if (stopped) return { tone: "off", label: "Stopped" }
  if (now === "running") return { tone: "good", label: "Running" }
  return { tone: "bad", label: now === "crashing" ? "Crashing" : "Not running" }
}

/** The parts of an app that runs with Docker Compose. A part that did its work does not count. */
export function PartsTray({ row, parts }: { row: ServiceRow; parts: readonly AppPartDTO[] }) {
  const items = parts.map((part) => ({ ...part, ...partStatus(part, row.state === "stopped") }))
  const lasting = items.filter(({ label }) => label !== "Finished")
  return (
    <Tray title="Parts" aside={`${lasting.filter(({ label }) => label === "Running").length} of ${lasting.length} running`}>
      <DataTable
        label="Parts"
        rows={items}
        rowKey={({ name }) => name}
        columns={[
          { label: "Part", render: ({ name }) => name },
          { label: "Address", render: ({ public: open }) => !open ? "Private" : row.url ? <WebAddress url={row.url} /> : "None" },
          { label: "Now", render: ({ tone, label }) => <Status tone={tone}>{label}</Status> },
          { label: "Log", render: ({ name }) => <Link to={`${serviceTabPath(row, "logs")}?part=${encodeURIComponent(name)}`} aria-label={`Log of ${name}`} className={`${textLink} max-md:inline-flex max-md:min-h-11 max-md:items-center`}>Open</Link> },
        ]}
      />
    </Tray>
  )
}
