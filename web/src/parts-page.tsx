import { type ReactNode, useState } from "react"
import {
  ArchiveIcon,
  ChartBarIcon,
  ClockIcon,
  DatabaseIcon,
  DeployIcon,
  FolderIcon,
  GearSixIcon,
  GlobeIcon,
  HeartbeatIcon,
  PencilSimpleIcon,
  PlusIcon,
  SquaresFourIcon,
  TrashIcon,
} from "@/components/icons"
import { useSearchParams } from "react-router-dom"

import { Alert } from "@/components/alert"
import { AppSelect } from "@/components/app-select"
import { History, Meter } from "@/components/blocks"
import { ActionMenu } from "@/components/action-menu"
import { ConfirmationAction } from "@/components/confirmation-action"
import { DataTable } from "@/components/data-table"
import { EnvironmentSwitch } from "@/components/environment-switch"
import { Facts } from "@/components/facts"
import { Field } from "@/components/field"
import { OptionCards } from "@/components/option-cards"
import { StepSlider } from "@/components/step-slider"
import { LogView } from "@/components/log-view"
import { PageHeader } from "@/components/page-header"
import { RouteTabs } from "@/components/route-tabs"
import { BottomBar } from "@/components/bottom-bar"
import { type MenuGroup, SideMenu } from "@/components/side-menu"
import { EmptyState, LoadError, LoadingRows } from "@/components/states"
import { Status, type Tone } from "@/components/status"
import { type Step, Steps } from "@/components/steps"
import { Tray } from "@/components/tray"
import { WebAddress } from "@/components/web-address"
import { When } from "@/components/when"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import * as icons from "@/components/icons"
import { cn } from "@/lib/utils"
import { ThemeSwitcher } from "@/theme-switcher"

// Every shared part in every state, with made-up data. Development only: the
// router does not include this page in a build.

const swatches = ["bg-background", "bg-sidebar", "bg-tray", "bg-card", "bg-muted", "bg-border", "bg-foreground", "bg-muted-foreground", "bg-primary", "bg-good", "bg-good-soft", "bg-warning", "bg-warning-soft", "bg-bad", "bg-bad-soft", "bg-accent", "bg-accent-mark"]

const menu: MenuGroup[] = [
  { label: "Workspace", items: [
    { label: "Overview", href: "#overview", icon: SquaresFourIcon },
    { label: "Projects", href: "#projects", icon: FolderIcon },
    { label: "Databases", href: "#databases", icon: DatabaseIcon },
    { label: "Domains", href: "#domains", icon: GlobeIcon },
  ] },
  { label: "History", items: [
    { label: "Deployments", href: "#deployments", icon: DeployIcon, count: 1 },
    { label: "Activity", href: "#activity", icon: ClockIcon },
  ] },
  { label: "Server", items: [
    { label: "Observability", href: "#observability", icon: ChartBarIcon },
    { label: "Backups", href: "#backups", icon: ArchiveIcon },
    { label: "Health", href: "#health", icon: HeartbeatIcon },
  ] },
  { label: "Settings", items: [{ label: "General", href: "#general", icon: GearSixIcon }] },
]

const runningSteps: Step[] = [
  { label: "Get code", state: "done", time: "2s" },
  { label: "Build", state: "running", time: "38s" },
  { label: "Start", state: "waiting" },
  { label: "Health check", state: "waiting" },
  { label: "Go live", state: "waiting" },
]

const failedSteps: Step[] = [
  { label: "Get code", state: "done", time: "2s" },
  { label: "Build", state: "done", time: "1m 12s" },
  { label: "Start", state: "done", time: "1s" },
  { label: "Health check", state: "failed", time: "30s" },
  { label: "Go live", state: "skipped" },
]

type ServiceRow = { name: string; environment: string; tone: Tone; now: string; deploy: string; address: string }

const services: ServiceRow[] = [
  { name: "shop / web", environment: "Production", tone: "good", now: "Running", deploy: "2h ago", address: "shop.example.com" },
  { name: "shop / web", environment: "Staging", tone: "running", now: "Deploying", deploy: "now", address: "staging.example.com" },
  { name: "blog / web", environment: "Production", tone: "off", now: "Stopped", deploy: "9d ago", address: "blog.example.com" },
]

const cpu = [3, 2, 2, 2, 1, 1, 1, 1, 1, 2, 2, 3, 3, 4, 5, 6, 7, 7, 8, 8, 9, 8, 7, 8, 9, 10, 9, 8, 8, 7, 7, 8, 9, 9, 10, 11, 10, 9, 8, 8, 7, 7, 6, 6, 5, 5, 4, 4]
  .map((value, index) => ({ label: `${String(Math.floor(index / 2)).padStart(2, "0")}:${index % 2 ? "30" : "00"}`, value: value * 5 }))

const deployedAt = new Date(Date.now() - 3 * 60_000).toISOString()

const firstLog = ["$ npm run build", "vite building for production...", "transforming (412) src/routes/checkout/payment-method-selector/index.tsx and all of the modules that it needs", "Error: DATABASE_URL is not set"]

const Body = ({ children, className }: { children: ReactNode; className?: string }) => <div className={cn("p-3.5", className)}>{children}</div>
const Row = ({ children }: { children: ReactNode }) => <div className="flex flex-wrap items-center gap-2.5">{children}</div>

export function PartsPage() {
  const [params] = useSearchParams()
  const [busy, setBusy] = useState(false)
  const [memory, setMemory] = useState(2)
  const [size, setSize] = useState("small")
  const [log, setLog] = useState(firstLog)
  const environment = params.get("env") === "staging" ? "Staging" : "Production"
  const tab = params.get("tab") ?? "Overview"

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4 p-4 md:p-6">
      <PageHeader
        title="Shared parts"
        context={<EnvironmentSwitch active={environment} environments={[{ label: "Production", href: "?env=production" }, { label: "Staging", href: "?env=staging" }]} />}
        actions={<><ThemeSwitcher /><Button><DeployIcon />Deploy</Button></>}
      />
      <RouteTabs className="mb-0" label="Example tabs" active={tab} tabs={["Overview", "Deployments", "Logs", "Settings"].map((label) => ({ label, href: `?tab=${label}` }))} />

      <Facts card items={[
        { label: "Now", value: <Status tone="good">Running</Status> },
        { label: "Last deploy", value: <When at={deployedAt} />, mono: true },
        { label: "Live version", value: "a41f0c2 on main", mono: true },
        { label: "Address", value: <WebAddress url="https://shop.example.com" copy />, mono: true },
      ]} />

      <Alert title="api: last deploy failed" action={<Button variant="outline">See what failed</Button>}>Health check got no answer. The previous version is still running.</Alert>
      <Alert tone="warning" title="No backup yet" action={<Button variant="outline">Set up backups</Button>}>If this database is lost, its data cannot come back.</Alert>

      <Tray title="Icons" aside="outline everywhere, duotone and solid in the menu only">
        <Body className="grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-4">
          {Object.entries(icons).map(([name, IconPart]) => <div key={name} className="flex min-w-0 flex-col items-center gap-1.5 text-small text-muted-foreground"><span className="text-foreground"><IconPart size={20} /></span><span className="max-w-full truncate">{name.replace(/Icon$/, "")}</span></div>)}
        </Body>
      </Tray>

      <Tray running title="Deploying shop / web" aside="step 2 of 5"><Body><Steps steps={runningSteps} /></Body></Tray>
      <Tray title="Failed deploy" aside="3m ago"><Body><Steps steps={failedSteps} /></Body></Tray>

      <Tray title="Services" aside="2 running, 1 stopped">
        <DataTable label="Services" rows={services} rowKey={(row) => row.name + row.environment} columns={[
          { label: "Service", render: (row) => <a href="#service" className="focus-ring rounded-sm hover:underline">{row.name}</a> },
          { label: "Environment", render: (row) => row.environment },
          { label: "Now", render: (row) => <Status tone={row.tone}>{row.now}</Status> },
          { label: "Last deploy", render: (row) => row.deploy, mono: true },
          { label: "Address", render: (row) => row.address, mono: true },
        ]} />
      </Tray>

      <div className="grid gap-4 lg:grid-cols-2">
        <Tray title="Server" aside="CPU history">
          <Body className="space-y-4">
            <div className="grid grid-cols-3 gap-4"><Meter label="CPU" percent={18} /><Meter label="Memory" percent={46} value="3.7 GB" /><Meter label="Disk" percent={91} /></div>
            <History description="CPU use over one day, highest at 17:30 with 55 percent" points={cpu} max={60} unit="%" highlight={35} axis={["00:00", "12:00", "24:00"]} />
          </Body>
        </Tray>
        <Tray title="Log" aside={<button type="button" className="focus-ring rounded-sm underline" onClick={() => setLog([...log, `line ${log.length + 1}`])}>Add a line</button>}>
          <LogView label="example log" fileName="example.log" empty="No output yet." lines={log.map((text, id) => ({ id, text, error: text.startsWith("Error") }))} />
        </Tray>

        <Tray title="Buttons">
          <Body>
            <Row>
              <Button>Deploy</Button>
              <Button variant="outline">Restart</Button>
              <Button variant="quiet">Back</Button>
              <Button variant="ghost">In a table</Button>
              <Button variant="destructive">Delete app</Button>
              <Button disabled>Not available</Button>
              <Button variant="quiet" disabled>Not available</Button>
              <Button variant="ghost" disabled>In a table</Button>
              <Button variant="outline" size="icon" aria-label="Add"><PlusIcon /></Button>
              <Button variant="outline" busy={busy} onClick={() => { setBusy(true); window.setTimeout(() => setBusy(false), 3000) }}>{busy ? "Saving" : "Try busy"}</Button>
            </Row>
          </Body>
        </Tray>
        <Tray title="Status">
          <Body><Row><Status tone="good">Running</Status><Status tone="running">Deploying</Status><Status tone="warning">No HTTPS yet</Status><Status tone="bad">Failed</Status><Status tone="off">Stopped</Status></Row></Body>
        </Tray>

        <Tray title="Fields">
          <Body className="grid gap-4 sm:grid-cols-2">
            <Field label="App name" hint="Used in the free address.">{(control) => <Input {...control} defaultValue="shop" />}</Field>
            <Field label="App name" error="Use letters, numbers and dashes.">{(control) => <Input {...control} defaultValue="my shop" />}</Field>
            <Field label="Build command" hint="Empty means HostForge works it out.">{(control) => <Input {...control} placeholder="npm run build" />}</Field>
            <Field label="Branch">{(control) => <Input {...control} disabled defaultValue="main" />}</Field>
            <Field label="Notes">{(control) => <Textarea {...control} placeholder="Optional" />}</Field>
            <div className="space-y-4">
              <AppSelect aria-label="Engine" options={["PostgreSQL", "MySQL", "Redis"]} className="w-full" />
              <AppSelect aria-label="Repository" searchable options={["shop", "blog", "api"]} className="w-full" />
              <Row><Switch aria-label="Deploy on push" defaultChecked /><Switch aria-label="Daily backup" /></Row>
              <StepSlider label="Memory" steps={[0.5, 1, 2, 4, 8]} value={memory} format={(size) => `${size} GB`} onChange={setMemory} />
            </div>
            <OptionCards label="Size" className="sm:col-span-2 sm:grid-cols-3" value={size} onChange={setSize} options={[{ value: "small", label: "Small", detail: "512 MB" }, { value: "large", label: "Large", detail: "4 GB" }, { value: "huge", label: "Huge", detail: "The server has too little left", disabled: true }]} />
          </Body>
        </Tray>
        <Tray title="Dialogs and menus">
          <Body>
            <Row>
              <ConfirmationAction trigger={<Button variant="outline">Restart</Button>} title="Restart shop / web?" description="It is offline for a few seconds." confirmLabel="Restart" />
              <ConfirmationAction destructive trigger={<Button variant="destructive">Delete database</Button>} title="Delete orders-db?" description="Its data is gone at once, and nobody can get it back." confirmLabel="Delete database" confirmationText="orders-db" />
              <ActionMenu label="Actions for shop" actions={[{ label: "Rename", icon: PencilSimpleIcon, onSelect: () => {} }, { label: "Delete", icon: TrashIcon, destructive: true, onSelect: () => {} }]} />
            </Row>
          </Body>
        </Tray>

        <Tray title="Nothing here yet"><EmptyState action={<Button variant="outline"><PlusIcon />Add database</Button>}>No databases yet. Add one and connect it to an app.</EmptyState></Tray>
        <Tray title="Could not load"><LoadError what="the databases" requestID="req_8f3a91c2" onRetry={() => undefined} /></Tray>
        <Tray title="Loading"><LoadingRows label="Loading databases" /></Tray>
        <Tray title="Text sizes">
          <Body className="space-y-2">
            <p className="text-title font-semibold tracking-tight">Page title, 28</p>
            <p className="font-mono text-number font-semibold">Number 61%, 20</p>
            <p className="text-heading font-semibold">Card title, 16</p>
            <p className="text-body">Normal text, 14</p>
            <p className="font-mono text-small text-muted-foreground">Small facts, 13</p>
          </Body>
        </Tray>

        <Tray title="Colours">
          <Body className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {swatches.map((color) => <div key={color} className="flex items-center gap-2.5 text-small"><span className={cn("size-9 shrink-0 rounded-control border", color)} />{color.slice(3)}</div>)}
          </Body>
        </Tray>
        <Tray title="Menu">
          <div className="flex gap-4 overflow-x-auto p-3.5">
            <SideMenu groups={menu} active="#overview" footer={<Status tone="good">Server healthy</Status>} />
            <SideMenu groups={menu} active="#overview" collapsed />
            <div className="w-90 shrink-0 self-end"><BottomBar items={[...menu[0].items.slice(0, 2), menu[1].items[0]]} active="#overview" onMore={() => undefined} /></div>
          </div>
        </Tray>
      </div>
    </div>
  )
}
