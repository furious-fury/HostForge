import { type ReactNode, useMemo, useState } from "react"
import { useSearchParams } from "react-router-dom"

import type { ServiceDTO } from "@/api"
import { Alert } from "@/components/alert"
import { AppSelect } from "@/components/app-select"
import { PauseIcon, PlayIcon, TrashIcon } from "@/components/icons"
import { LogView } from "@/components/log-view"
import { EmptyState } from "@/components/states"
import { Tray } from "@/components/tray"
import { Button } from "@/components/ui/button"
import { logLines } from "@/lib/deployments"
import type { ServicePlace } from "@/lib/links"
import type { ServiceRow } from "@/lib/services"
import { formatRuntimeLogLine } from "@/runtime-log-format"
import { ServicePage } from "@/service-page"
import { DeployAction } from "@/service-parts"
import { useDeploymentLogStream } from "@/use-deployment-log-stream"

/** docs/ui-revamp-plan.md, screen 15. */
export function ServiceLogsScreen({ place }: { place: ServicePlace }) {
  const [search, setSearch] = useSearchParams()
  return (
    <ServicePage place={place} tab="Logs">
      {({ service, row, state }) => {
        const nothing = whyNoLog(row)
        const parts = state?.current_container?.parts?.map(({ name }) => name) ?? []
        const part = parts.find((name) => name === search.get("part")) ?? ""
        if (nothing) return <Tray title="Log"><EmptyState action={!row.lastDeployment && <DeployAction row={row} watch trigger={<Button>Deploy</Button>} />}>{nothing}</EmptyState></Tray>
        return (
          <>
            {row.state === "down" && <Alert title="The app does not run now">{row.message} Below are the last lines it printed.</Alert>}
            {/* A new version has its own log. */}
            <AppLog key={`${row.liveDeploymentID}/${part}`} service={service} row={row} part={part}>
              {parts.length > 0 && <AppSelect aria-label="Part" options={[{ value: allParts, label: "All parts" }, ...parts]} value={part || allParts} onValueChange={(value) => setSearch(value === allParts ? {} : { part: value }, { replace: true })} className="w-40" />}
            </AppLog>
          </>
        )
      }}
    </ServicePage>
  )
}

function whyNoLog(row: ServiceRow) {
  if (row.state === "not deployed") return "The app has no log yet. What it prints shows here after its first deploy."
  if (row.state === "stopped") return "The app is stopped, so there is nothing to follow. Start it to see its log."
  if (row.needsDeploy) return "The container of this app is gone, and its log with it. Deploy the app again."
}

// HostForge serves these with its own web server. The app itself runs in the browser.
const staticStacks = ["staticfile", "node_vite", "node_cra", "node_astro"]

// The name of a part never has a space.
const allParts = "all parts"

function AppLog({ service, row, part, children }: { service: ServiceDTO; row: ServiceRow; part: string; children: ReactNode }) {
  const log = useDeploymentLogStream(row.liveDeploymentID ?? "", true, "container", part)
  // The stream goes on while you read, so nothing is lost when you continue.
  const [pausedText, setPausedText] = useState<string>()
  const paused = pausedText !== undefined
  const text = pausedText ?? log.text
  const lines = useMemo(() => logLines(text.split(/\r?\n/).map(formatRuntimeLogLine).join("\n")), [text])
  const clear = () => {
    log.clear()
    if (paused) setPausedText("")
  }

  return (
    <Tray title="Log" aside={<span role="status">{paused ? "Paused" : log.note}</span>}>
      <LogView
        label="app log"
        lines={lines}
        fileName={`${row.service}-${part && `${part}-`}${row.environment.toLowerCase()}.log`}
        empty={log.connection === "connected" ? "Nothing new yet. Lines show here when the app prints them." : "The last lines show here when the connection is there."}
        actions={
          <>
            {children}
            <Button variant="quiet" onClick={() => setPausedText(paused ? undefined : log.text)} className="px-3">{paused ? <PlayIcon /> : <PauseIcon />}{paused ? "Continue" : "Pause"}</Button>
            <Button variant="quiet" onClick={clear} className="px-3"><TrashIcon />Clear</Button>
          </>
        }
      />
      {staticStacks.includes(service.stack_kind ?? "") && <p className="border-t px-3.5 py-2.5 text-small text-muted-foreground">This app is a set of files, so its log shows the requests for them. Messages from the app itself are in the console of the browser.</p>}
    </Tray>
  )
}
