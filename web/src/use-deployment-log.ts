import { useQuery } from "@tanstack/react-query"
import { useMemo } from "react"

import { api, APIError, type DeploymentDTO, queryKeys } from "@/api"
import { isRunning, logLines } from "@/lib/deployments"
import { useDeploymentLogStream } from "@/use-deployment-log-stream"

/** The live log while the deploy runs, then the saved one. */
export function useDeploymentLog(deployment: DeploymentDTO) {
  const running = isRunning(deployment)
  const live = useDeploymentLogStream(deployment.id, running)
  const saved = useQuery({ queryKey: [...queryKeys.deployment(deployment.id), "logs"], queryFn: ({ signal }) => api.deploymentLogs(deployment.id, signal), enabled: !running, retry: false })
  // A deploy that never started has no log file. That is not an error.
  const noFile = saved.error instanceof APIError && saved.error.status === 404
  const text = saved.data?.text ?? live.text
  const lines = useMemo(() => logLines(text), [text])

  return {
    lines,
    note: running ? live.note : lines.length >= savedLines ? `Last ${savedLines} lines` : undefined,
    pending: !running && saved.isPending && !text,
    failed: !running && saved.isError && !noFile && !text,
    retry: () => void saved.refetch(),
  }
}

/** The server sends this many lines of a saved log. */
const savedLines = 1000
