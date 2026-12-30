import type { ReactNode } from "react"

import type { DeploymentDTO } from "@/api"
import { Tray } from "@/components/tray"
import { overviewTotals } from "@/lib/overview-totals"
import type { ProjectDetail, ServiceRow } from "@/lib/services"
import { cn } from "@/lib/utils"

type TotalsProps = {
  projects: readonly ProjectDetail[]
  rows: readonly ServiceRow[]
  deployments: readonly DeploymentDTO[]
  /** False while a part is missing, because a total would then be wrong. */
  ready: boolean
}

export function OverviewTotals({ projects, rows, deployments, ready }: TotalsProps) {
  const totals = overviewTotals(projects, rows, deployments)
  const number = (value: ReactNode) => ready ? value : "–"
  return (
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      <Total title="Projects" value={number(totals.projects)} detail={ready && count(totals.environments, "environment")} />
      <Total title="Services" value={number(totals.services)} detail={ready && [count(totals.apps, "app"), count(totals.databases, "database")].join(", ")} />
      <Total title="Deploys / 7d" value={number(totals.deploysAreMore ? `${totals.deploys}+` : totals.deploys)} detail={ready && (totals.failedDeploys ? `${totals.failedDeploys} failed` : totals.deploys ? "None failed" : "None this week")} />
      <Tray title="Status">
        <ul className="flex h-full flex-col justify-center gap-1 p-3.5 text-body">
          <State dot="bg-good" value={totals.running} ready={ready}>running</State>
          <State dot="bg-bad" value={totals.failed} ready={ready}>failed</State>
          <State dot="bg-muted-foreground" value={totals.idle} ready={ready}>idle</State>
        </ul>
      </Tray>
    </div>
  )
}

const count = (number: number, word: string) => `${number} ${word}${number === 1 ? "" : "s"}`

function Total({ title, value, detail }: { title: string; value: ReactNode; detail: ReactNode }) {
  return (
    <Tray title={title}>
      <div className="flex h-full flex-col justify-between gap-2 p-3.5">
        <p className="font-mono text-title font-semibold">{value}</p>
        <p className="min-h-5 text-small text-muted-foreground">{detail}</p>
      </div>
    </Tray>
  )
}

function State({ dot, value, ready, children }: { dot: string; value: number; ready: boolean; children: string }) {
  return (
    <li className={cn("flex items-center gap-2", !value && "text-muted-foreground")}>
      <span aria-hidden="true" className={cn("size-2.5 shrink-0 rounded-full", dot)} />
      <span className="min-w-4 font-mono font-semibold">{ready ? value : "–"}</span>
      {" "}{children}
    </li>
  )
}
