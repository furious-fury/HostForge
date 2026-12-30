import * as React from "react"

import { cn } from "@/lib/utils"

const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.ComponentProps<"textarea">
>(({ className, ...props }, ref) => {
  return (
    <textarea
      className={cn(
        "flex min-h-24 w-full py-2 rounded-control border border-border bg-card px-3 text-body transition-colors placeholder:text-muted-foreground hover:border-muted-foreground focus-ring aria-invalid:border-bad disabled:cursor-not-allowed disabled:opacity-50 max-md:text-heading",
        className
      )}
      ref={ref}
      {...props}
    />
  )
})
Textarea.displayName = "Textarea"

export { Textarea }
