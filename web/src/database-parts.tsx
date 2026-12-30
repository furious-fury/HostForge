import { useQuery } from "@tanstack/react-query"
import { Link } from "react-router-dom"

import type { DatabaseBackupDTO } from "@/api"
import { Status } from "@/components/status"
import { When } from "@/components/when"
import { backupPill } from "@/lib/databases"
import { textLink } from "@/lib/links"
import { backupsQuery } from "@/project-queries"

/** The newest backup, with a link to all of them. */
export function LastBackup({ instanceID, href }: { instanceID: string; href: string }) {
  const { data: last, isPending, isError } = useQuery({ ...backupsQuery(instanceID), select: ({ backups }) => backups[0] ?? null })
  if (isPending) return "Loading"
  if (isError && last === undefined) return "Could not load"
  return <BackupState last={last} href={href} />
}

/** The state and the age of a backup, or that there is none. */
export function BackupState({ last, href }: { last?: Pick<DatabaseBackupDTO, "status" | "created_at"> | null; href: string }) {
  if (!last) return <Link to={href} className={textLink}>None yet</Link>
  const { tone, label } = backupPill(last.status)
  return (
    <Link to={href} className={`${textLink} inline-flex items-center gap-2 whitespace-nowrap`}>
      <Status tone={tone}>{label}</Status>
      <span className="font-mono text-small font-normal text-muted-foreground"><When at={last.created_at} /></span>
    </Link>
  )
}
