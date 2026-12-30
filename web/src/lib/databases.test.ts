import { describe, expect, it } from "vitest"

import type { DatabaseInstanceDTO, DatabaseOperationDTO } from "@/api"
import { databaseOverallPill } from "@/lib/databases"

const overall = (statuses: DatabaseInstanceDTO["status"][], job?: string) => databaseOverallPill(
  statuses.map((status) => ({ status }) as DatabaseInstanceDTO),
  job ? { operation_type: job, status: "running" } as DatabaseOperationDTO : undefined,
)

describe("databaseOverallPill", () => {
  it.each(["provision", "start", "stop", "restart", "restore", "upgrade", "delete", "restore_deleted", "purge"])("is never green during %s", (job) => {
    expect(overall(["healthy"], job).tone).toBe("running")
  })

  it.each(["backup", "rotate_credentials"])("stays healthy during %s", (job) => {
    expect(overall(["healthy", "healthy"], job)).toEqual({ tone: "good", label: "Healthy" })
  })

  it("names the environment that needs attention first", () => {
    expect(overall(["healthy", "provisioning"]).label).toBe("Setting up")
    expect(overall(["healthy", "unhealthy"]).label).toBe("Not healthy")
    expect(overall(["healthy", "stopped"]).label).toBe("Stopped")
    expect(overall(["healthy", "deleted"]).label).toBe("Healthy")
    expect(overall(["deleted", "deleted"]).label).toBe("Deleted")
  })
})
