import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Fragment, type MouseEvent, type ReactNode, useEffect, useRef, useState } from "react"
import { Link, useLocation, useNavigate } from "react-router-dom"

import { api, queryKeys } from "@/api"
import { BrandMark } from "@/components/brand-mark"
import { Alert } from "@/components/alert"
import { BottomBar } from "@/components/bottom-bar"
import { ActivityIcon, ArchiveIcon, CaretRightIcon, ChartBarIcon, DatabaseIcon, DeployIcon, FolderIcon, GearSixIcon, GlobeIcon, HeartbeatIcon, JobsIcon, MagnifyingGlassIcon, PlusIcon, SidebarFoldIcon, SidebarOpenIcon, SignOutIcon, SquaresFourIcon, StorageIcon } from "@/components/icons"
import { type MenuGroup, type MenuItem, SideMenu } from "@/components/side-menu"
import { Status } from "@/components/status"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { failedChecks } from "@/lib/problems"
import { oldProjectPages } from "@/lib/links"
import { cn } from "@/lib/utils"
import { useDeployments, useServerAddress, useSystemStatus } from "@/project-queries"
import { Search } from "@/search"
import { useServerTime } from "@/server-clock"
import { ThemeSwitcher } from "@/theme-switcher"
import { useToast } from "@/toast-provider"
import { UpdateNotice } from "@/update-notice"

const foldedKey = "hostforge-menu"
const searchKeys = navigator.userAgent.includes("Mac") ? "⌘ K" : "Ctrl K"

/** The menu, search and top bar around every page. docs/ui-revamp-plan.md, "The map". */
export function AppShell({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  const [folded, setFolded] = useState(() => window.localStorage.getItem(foldedKey) === "folded")
  const [searchOpen, setSearchOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const { running } = useDeployments()

  useEffect(() => {
    const openSearch = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "k") return
      event.preventDefault()
      setMoreOpen(false)
      setSearchOpen(true)
    }
    window.addEventListener("keydown", openSearch)
    return () => window.removeEventListener("keydown", openSearch)
  }, [])

  const fold = (next: boolean) => {
    setFolded(next)
    window.localStorage.setItem(foldedKey, next ? "folded" : "open")
  }

  const overview: MenuItem = { label: "Overview", href: "/", icon: SquaresFourIcon }
  const projects: MenuItem = { label: "Projects", href: "/projects", icon: FolderIcon }
  const databases: MenuItem = { label: "Databases", href: "/databases", icon: DatabaseIcon }
  const storage: MenuItem = { label: "Storage", href: "/storage", icon: StorageIcon }
  const jobs: MenuItem = { label: "Jobs", href: "/jobs", icon: JobsIcon }
  const domains: MenuItem = { label: "Domains", href: "/domains", icon: GlobeIcon }
  const deployments: MenuItem = { label: "Deployments", href: "/deployments", icon: DeployIcon, count: running.length }
  const activity: MenuItem = { label: "Activity", href: "/activity", icon: ActivityIcon }
  // An item joins when its page works. The full list is in the plan.
  const menu: MenuGroup[] = [
    { label: "Workspace", items: [overview, projects, databases, storage, jobs, domains] },
    { label: "History", items: [deployments, activity] },
    { label: "Server", items: [
      { label: "Observability", href: "/observability", icon: ChartBarIcon },
      { label: "Backups", href: "/backups", icon: ArchiveIcon },
      { label: "Health", href: "/health", icon: HeartbeatIcon },
      { label: "Settings", href: "/settings", icon: GearSixIcon },
    ] },
  ]
  const active = pathname === "/" ? "/" : `/${pathname.split("/")[1]}`

  return (
    <div className="min-h-svh bg-background text-foreground">
      <div className="fixed inset-y-0 left-0 z-40 max-lg:hidden">
        <SideMenu
          groups={menu}
          active={active}
          collapsed={folded}
          className="pt-4.5"
          header={
            <div className={cn("flex items-center gap-1", folded && "flex-col gap-2")}>
              <Brand folded={folded} />
              <Button variant="ghost" size="icon" className="text-muted-foreground" aria-label={folded ? "Open the menu" : "Fold the menu"} title={folded ? "Open the menu" : "Fold the menu"} onClick={() => fold(!folded)}>
                {folded ? <SidebarOpenIcon className="size-4.5" /> : <SidebarFoldIcon className="size-4.5" />}
              </Button>
            </div>
          }
          footer={<MenuFooter folded={folded} />}
        />
      </div>

      <div className={cn("max-lg:pb-20", folded ? "lg:pl-18" : "lg:pl-68")}>
        {/* Both sides are as wide as the widest one needs, so the search stays in the middle. */}
        <header className="sticky top-0 z-30 grid h-18 grid-cols-[1fr_auto_auto] items-center gap-3 border-b bg-background px-4 sm:grid-cols-[minmax(9.5rem,1fr)_minmax(0,42rem)_minmax(9.5rem,1fr)] md:grid-cols-[minmax(11.75rem,1fr)_minmax(0,42rem)_minmax(11.75rem,1fr)] sm:h-20 sm:px-6 lg:gap-6 lg:px-8">
          <div className="flex items-center gap-3">
            <div className="lg:hidden"><Brand folded /></div>
            <ServerTime />
          </div>
          <button type="button" aria-haspopup="dialog" onClick={() => setSearchOpen(true)} className="focus-ring flex h-11 min-w-11 items-center justify-center gap-2.5 rounded-control border bg-tray px-3 text-body text-muted-foreground hover:text-foreground sm:justify-start sm:px-3.5">
            <MagnifyingGlassIcon size={18} aria-hidden="true" />
            <span className="max-sm:sr-only">Find anything</span>
            <kbd className="ml-auto font-mono text-small max-lg:hidden">{searchKeys}</kbd>
          </button>
          <div className="flex justify-end gap-2">
            <ThemeSwitcher />
            <Button asChild variant="outline" className="max-md:hidden"><Link to="/projects/new"><PlusIcon />New project</Link></Button>
          </div>
        </header>
        <Breadcrumbs />
        <ConnectionNotice />
        {children}
      </div>

      <div className="fixed inset-x-0 bottom-0 z-40 lg:hidden">
        <BottomBar items={[overview, projects, activity]} active={active} onMore={() => setMoreOpen(true)} />
      </div>
      <Dialog open={moreOpen} onOpenChange={setMoreOpen}>
        <DialogContent aria-describedby={undefined} className="top-auto bottom-0 max-h-[90svh] w-full max-w-none translate-y-0 overflow-y-auto rounded-b-none p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
          <DialogTitle className="flex min-h-9 items-center">Menu</DialogTitle>
          <div onClick={(event: MouseEvent) => { if ((event.target as Element).closest("a")) setMoreOpen(false) }}>
            <SideMenu groups={menu} active={active} footer={<MenuFooter />} className="h-auto w-full border-r-0 bg-transparent p-0" />
          </div>
        </DialogContent>
      </Dialog>
      <Search open={searchOpen} onOpenChange={setSearchOpen} menu={menu} />
    </div>
  )
}

function Brand({ folded = false }: { folded?: boolean }) {
  const address = useServerAddress()

  return (
    <Link to="/" aria-label="HostForge, go to Overview" className="focus-ring flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-control">
      <BrandMark />
      {!folded && (
        <span className="min-w-0">
          <span className="block text-body font-semibold">HostForge</span>
          <span className="block min-h-5 truncate font-mono text-small text-muted-foreground" title={address}>{address}</span>
        </span>
      )}
    </Link>
  )
}

/** The server keeps no time zone for HostForge, so this is UTC, like its logs. */
function ServerTime() {
  const time = useServerTime()?.toISOString()
  if (!time) return null
  return (
    <time dateTime={time} title={`Server time, ${time.slice(0, 10)}`} className="font-mono text-small whitespace-nowrap text-muted-foreground">
      <span className="sr-only">Server time </span>
      {time.slice(11, 16)}<span className="max-sm:hidden">{time.slice(16, 19)}</span> UTC
    </time>
  )
}

function MenuFooter({ folded = false }: { folded?: boolean }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const toast = useToast()
  const status = useSystemStatus()
  const signOut = useMutation({
    mutationFn: api.logout,
    onSuccess: () => { queryClient.clear(); navigate("/login", { replace: true }) },
    onError: () => toast("Could not sign out. Try again.", { tone: "error" }),
  })
  const failed = status.data ? failedChecks(status.data.checks).length : 0
  const health = status.isError
    ? { tone: "bad" as const, label: "No answer" }
    : !status.data
      ? { tone: "running" as const, label: "Checking" }
      : failed
        ? { tone: "warning" as const, label: failed === 1 ? "1 check failed" : `${failed} checks failed` }
        : { tone: "good" as const, label: "Server healthy" }

  return (
    <div className={cn("flex flex-col gap-2 border-t pt-3", folded && "items-center")}>
      {!folded && (
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 px-1">
          <Status tone={health.tone}>{health.label}</Status>
          <span className="font-mono text-small text-muted-foreground">{status.data?.version}</span>
        </div>
      )}
      <UpdateNotice status={status.data} folded={folded} />
      <Button variant="ghost" size={folded ? "icon" : "default"} className={cn("text-muted-foreground", !folded && "justify-start px-3")} aria-label="Sign out" title={folded ? "Sign out" : undefined} busy={signOut.isPending} onClick={() => signOut.mutate()}>
        {!signOut.isPending && <SignOutIcon />}
        {!folded && "Sign out"}
      </Button>
    </div>
  )
}

function ConnectionNotice() {
  const toast = useToast()
  const queryClient = useQueryClient()
  const status = useSystemStatus()
  // A new try turns an error without data back into "pending", so this counts
  // errors: the notice stays until an answer comes.
  const down = !status.isSuccess && status.errorUpdateCount > 0
  const wasDown = useRef(false)

  useEffect(() => {
    if (wasDown.current && !down) {
      toast("HostForge answers again.")
      void queryClient.invalidateQueries()
    }
    wasDown.current = down
  }, [down, queryClient, toast])

  if (!down) return null
  return (
    <div className="mx-auto max-w-[1600px] px-4 pt-6 sm:px-6 lg:px-8">
      <Alert title="HostForge does not answer" action={<Button variant="outline" onClick={() => void status.refetch()}>Try now</Button>}>
        {status.dataUpdatedAt ? `What you see is from ${new Date(status.dataUpdatedAt).toLocaleTimeString()}. ` : ""}Your apps can still be running. HostForge tries again every few seconds.
      </Alert>
    </div>
  )
}

const capitalize = (word: string) => word[0].toUpperCase() + word.slice(1)

/** Where a page inside a project is. Pages in the menu need no trail. */
function Breadcrumbs() {
  const { pathname } = useLocation()
  const [root, id, ...rest] = pathname.split("/").filter(Boolean)
  const projectID = root === "projects" && id !== "new" ? id : undefined
  // The rebuilt pages have the environment in this place: /projects/:project/:env/:svc.
  const rebuilt = Boolean(projectID && rest[0] && !oldProjectPages.includes(rest[0]))
  const projectTab = rebuilt && rest.length === 2 && ["domains", "variables"].includes(rest[1]) ? rest[1] : undefined
  const serviceID = projectID && rest[1] && rest[1] !== "new" && !projectTab ? rest[1] : undefined
  const project = useQuery({ queryKey: queryKeys.application(projectID ?? ""), queryFn: ({ signal }) => api.application(projectID!, signal), enabled: Boolean(projectID) })
  const service = useQuery({ queryKey: queryKeys.service(serviceID ?? ""), queryFn: ({ signal }) => api.service(serviceID!, signal), enabled: Boolean(serviceID) })
  const jobID = rebuilt && rest[2] === "jobs" ? rest[3] : undefined
  const job = useQuery({ queryKey: queryKeys.appScheduledJobs(serviceID ?? "", rest[0] ?? ""), queryFn: ({ signal }) => api.appScheduledJobs(serviceID!, rest[0], signal), enabled: Boolean(jobID && jobID !== "new") }).data?.jobs.find((item) => item.id === jobID)
  // The tabs of Observability, and those of Settings, are one page.
  if (!id || root === "observability" || root === "settings") return null

  const projectHref = `/projects/${projectID}`
  const name = (page: string) => page === "environment" ? "Variables" : capitalize(page)
  const crumbs: Array<{ label: string; href?: string }> = root === "deployments"
    ? [{ label: "Deployments", href: "/deployments" }, { label: id.slice(0, 8) }]
    : root === "projects"
      ? [{ label: "Projects", href: "/projects" }]
      : root === "databases"
        ? [{ label: "Databases", href: "/databases" }, { label: "Add a database" }]
        : root === "jobs"
          ? [{ label: "Jobs", href: "/jobs" }, { label: "Add a job" }]
        : root === "backups"
          ? [{ label: "Backups", href: "/backups" }, { label: rest[0] === "new" ? "Add a bucket" : "Edit bucket" }]
          : []
  if (root === "projects" && id === "new") crumbs.push({ label: "New project" })
  if (projectID) crumbs.push({ label: project.data?.application.name ?? "Project", href: rebuilt ? `${projectHref}/${rest[0]}` : projectHref })
  if (projectID && rest[0] && !rebuilt && rest[1] !== "new") crumbs.push({ label: name(rest[0]), href: `${projectHref}/${rest[0]}` })
  if (projectTab) crumbs.push({ label: name(projectTab) })
  if (rest[1] === "new") crumbs.push({ label: "Add a service" })
  if (serviceID) crumbs.push({ label: service.data?.service.name ?? "Service", href: `${projectHref}/${rest[0]}/${serviceID}` })
  if (serviceID && rest[2]) crumbs.push({ label: name(rest[2]), href: `${projectHref}/${rest[0]}/${serviceID}/${rest[2]}` })
  if (rebuilt && rest[3]) crumbs.push({ label: jobID === "new" ? "Add a job" : jobID ? job?.name ?? "Job" : rest[3].slice(0, 8) })

  return (
    <nav aria-label="Breadcrumb" className="flex min-h-11 items-center gap-1 overflow-x-auto border-b px-3 text-body whitespace-nowrap [scrollbar-width:none] sm:px-5 lg:px-7">
      {crumbs.map(({ label, href }, index) => {
        const last = index === crumbs.length - 1
        return (
          <Fragment key={index}>
            {index > 0 && <CaretRightIcon size={14} aria-hidden="true" className="text-muted-foreground" />}
            {last || !href
              ? <span aria-current={last ? "page" : undefined} className="px-1 font-semibold">{label}</span>
              : <Link to={href} className="focus-ring flex min-h-11 items-center rounded-control px-1 text-muted-foreground -outline-offset-2! hover:text-foreground">{label}</Link>}
          </Fragment>
        )
      })}
    </nav>
  )
}
