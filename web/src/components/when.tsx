import { relativeTime } from "@/lib/format"

/** "3m ago", with the exact time on hover. For lists. */
export function When({ at }: { at: string }) {
  return <time dateTime={at} title={new Date(at).toLocaleString()} className="whitespace-nowrap">{relativeTime(at)}</time>
}
