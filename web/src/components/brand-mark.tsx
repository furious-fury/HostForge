import { CubeIcon } from "@/components/icons"

/** The logo. The name stands next to it, so a screen reader skips it. */
export function BrandMark() {
  return <span className="grid size-9 shrink-0 place-items-center rounded-control bg-accent text-accent-foreground"><CubeIcon size={20} aria-hidden="true" /></span>
}
