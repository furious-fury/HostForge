import { useEffect, useRef, useState } from "react"

type ConnectionState = "idle" | "connecting" | "connected" | "reconnecting" | "ended" | "error"

type LogMessage = {
  t?: "hello" | "chunk" | "heartbeat" | "resync" | "end" | "error"
  d?: string
  end?: number
  eof?: number
  code?: string
  msg?: string
  resume?: boolean
  reason?: string
  status?: string
  deployment_id?: string
  application_id?: string
  service_id?: string
  environment_id?: string
}

const maxBufferedCharacters = 1_000_000
/** A proxy without WebSockets can leave a connection open for minutes, without an answer. */
const connectTimeout = 5_000

export function useDeploymentLogStream(deploymentID: string, enabled: boolean, source: "build" | "container" = "build", part = "") {
  const [text, setText] = useState("")
  const [connection, setConnection] = useState<ConnectionState>("idle")
  const [error, setError] = useState("")
  const [everConnected, setEverConnected] = useState(false)
  const cursor = useRef(0)

  useEffect(() => {
    if (!enabled || !deploymentID) {
      return
    }

    let socket: WebSocket | undefined
    let reconnectTimer: number | undefined
    let connectTimer: number | undefined
    let stopped = false
    let attempts = 0
    let opened = false
    // An app log always starts again with its last lines. They replace the old
    // text only when they arrive, so the page does not go empty in between.
    let replaces = false

    const connect = () => {
      if (stopped) return
      setConnection(attempts ? "reconnecting" : "connecting")
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:"
      const params = new URLSearchParams({ source, format: "json", cursor: String(cursor.current), ...(part && { part }) })
      socket = new WebSocket(`${protocol}//${window.location.host}/api/deployments/${encodeURIComponent(deploymentID)}/logs/live?${params}`)
      connectTimer = window.setTimeout(() => socket?.close(), connectTimeout)
      socket.onopen = () => {
        window.clearTimeout(connectTimer)
        opened = true
        setEverConnected(true)
        replaces = source === "container"
        attempts = 0
        setError("")
        setConnection("connected")
      }
      socket.onmessage = (event) => {
        let message: LogMessage
        try {
          message = JSON.parse(String(event.data)) as LogMessage
        } catch {
          setError("The server returned an invalid log frame.")
          setConnection("error")
          return
        }
        if (message.t === "chunk") {
          if (typeof message.end === "number") cursor.current = message.end
          if (message.d) {
            const before = replaces
            replaces = false
            setText((current) => ((before ? "" : current) + message.d).slice(-maxBufferedCharacters))
          }
        } else if (message.t === "resync") {
          cursor.current = 0
          setText("")
          socket?.close()
        } else if (message.t === "end") {
          if (typeof message.eof === "number") cursor.current = message.eof
          stopped = true
          setConnection("ended")
          socket?.close()
        } else if (message.t === "error") {
          setError(message.msg || message.code || "The log stream failed.")
          setConnection("error")
        }
      }
      socket.onclose = () => {
        window.clearTimeout(connectTimer)
        if (stopped) return
        attempts += 1
        if (attempts >= 6) {
          stopped = true
          setError(opened ? "The live log stopped. Reload the page to try again." : "The live log cannot connect. A proxy in front of HostForge may block WebSockets.")
          setConnection("error")
          return
        }
        setConnection("reconnecting")
        reconnectTimer = window.setTimeout(connect, Math.min(10_000, 500 * 2 ** attempts))
      }
      socket.onerror = () => socket?.close()
    }

    connect()
    return () => {
      stopped = true
      window.clearTimeout(reconnectTimer)
      window.clearTimeout(connectTimer)
      socket?.close()
    }
  }, [deploymentID, enabled, source, part])

  const state = enabled ? connection : "idle"
  /** One line that says if new text can come. */
  const note = { idle: "Waiting", connecting: "Connecting", connected: "Live", reconnecting: everConnected ? "Connection lost. Trying again." : "The live log does not connect. Trying again.", ended: "Finished", error }[state]

  return { text, connection: state, note, error, clear: () => setText("") }
}
