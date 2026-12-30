import type { SystemStatusDTO } from "@/api"
import { CopyButton } from "@/components/copy-button"
import { ArrowSquareOutIcon, DownloadSimpleIcon } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"

const command = "sudo hostforge update"

/** Only there when a newer release exists. HostForge does not update itself, so this shows how. */
export function UpdateNotice({ status, folded = false }: { status?: SystemStatusDTO; folded?: boolean }) {
  if (!status?.update) return null
  const { version, url } = status.update
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" size={folded ? "icon" : "default"} className={folded ? undefined : "justify-start px-3"} aria-label={`Update available, ${version}`} title={folded ? `Update available, ${version}` : undefined}>
          <DownloadSimpleIcon className="text-accent-mark" />
          {!folded && <>Update available<span className="ml-auto font-mono text-small font-normal text-muted-foreground">{version}</span></>}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Update to {version}</DialogTitle>
          <DialogDescription>This server has {status.version}. Run this on the server:</DialogDescription>
        </DialogHeader>
        <div className="flex min-h-11 items-center justify-between gap-2 rounded-control border bg-tray pl-3.5">
          <code className="font-mono text-body select-all wrap-anywhere">{command}</code>
          <CopyButton text={command} label="Copy the command" />
        </div>
        <p className="text-body text-muted-foreground">Your apps keep running. HostForge restarts, so let running deploys finish first. Reload this page after the update.</p>
        <DialogFooter>
          <Button asChild variant="outline"><a href={url} target="_blank" rel="noreferrer">What is new<ArrowSquareOutIcon /></a></Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
