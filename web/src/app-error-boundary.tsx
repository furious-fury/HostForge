import { Component, type ErrorInfo, type ReactNode } from "react"
import { Link, useLocation } from "react-router-dom"

import { MessagePage } from "@/components/message-page"
import { Button } from "@/components/ui/button"

type State = { error?: Error }
type Props = { children: ReactNode; resetKey?: string }

export class AppErrorBoundary extends Component<Props, State> {
  state: State = {}

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("HostForge UI render failure", error, info.componentStack)
  }

  componentDidUpdate(previous: Props) {
    if (this.state.error && previous.resetKey !== this.props.resetKey) {
      this.setState({ error: undefined })
    }
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <MessagePage
        title="This page stopped working"
        about="What to do"
        // A reload also gets the new files after an update of HostForge.
        action={<><Button onClick={() => window.location.reload()}>Reload the page</Button><Button asChild variant="outline"><Link to="/">Go to Overview</Link></Button></>}
      >
        Your apps and your deploys are not affected. Reload the page, or go to Overview.
        {import.meta.env.DEV && <code className="mt-3 block font-mono text-small wrap-anywhere text-bad">{this.state.error.message || this.state.error.name}</code>}
      </MessagePage>
    )
  }
}

export function RouteAwareAppErrorBoundary({ children }: { children: ReactNode }) {
  const location = useLocation()
  return <AppErrorBoundary resetKey={`${location.pathname}${location.search}`}>{children}</AppErrorBoundary>
}
