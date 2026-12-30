/* eslint-disable react-refresh/only-export-components */
import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
import { SpinnerIcon } from "@/components/icons"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

/** Grey but readable, never a faded copy. A busy button keeps its own colours. */
const off = "disabled:not-aria-busy:border-border disabled:not-aria-busy:bg-tray disabled:not-aria-busy:text-muted-foreground disabled:not-aria-busy:shadow-none"

const buttonVariants = cva(
  "focus-ring inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-control border text-body font-semibold transition-colors disabled:pointer-events-none aria-busy:opacity-70 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        /** The main action. One on a page. */
        default: `border-accent bg-accent text-accent-foreground shadow-raised hover:bg-accent/90 ${off}`,
        /** Second choice. */
        outline: `border-button-border bg-button text-foreground shadow-raised hover:border-muted-foreground ${off}`,
        /** Third choice, such as Cancel. */
        quiet: `border-transparent bg-muted/60 text-foreground hover:bg-muted dark:bg-muted dark:hover:bg-button-border ${off}`,
        /** No shape of its own: icons, menu items and buttons in a table row. */
        ghost: "border-transparent hover:bg-tray disabled:not-aria-busy:bg-tray disabled:not-aria-busy:text-muted-foreground",
        destructive: `border-bad bg-card text-bad shadow-raised hover:bg-bad/10 ${off}`,
      },
      size: {
        default: "h-(--control) px-4",
        icon: "size-(--control)",
        /** Old screens only. New screens use the default size. */
        sm: "h-8 px-3 text-small",
        /** Old screens only. New screens use the default size. */
        lg: "h-10 px-6",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
)

type ButtonProps = React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
    /** Shows a spinner and blocks clicks. Not for use with asChild. */
    busy?: boolean
  }

function Button({ className, variant, size, asChild = false, busy = false, disabled, children, ...props }: ButtonProps) {
  const classes = cn(buttonVariants({ variant, size, className }))

  if (asChild) return <Slot className={classes} {...props}>{children}</Slot>

  return (
    <button className={classes} disabled={disabled || busy} aria-busy={busy || undefined} {...props}>
      {busy && <SpinnerIcon className="animate-spin motion-reduce:animate-none" />}
      {children}
    </button>
  )
}

export { Button, buttonVariants }
