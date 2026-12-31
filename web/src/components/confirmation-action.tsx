import { type MouseEvent, type ReactElement, type ReactNode, type RefObject, useState } from "react"

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { buttonVariants } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

type ConfirmationActionProps = {
  /** Not there when something else opens the dialog, with `open`. */
  trigger?: ReactElement
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /** Gets the focus back when there is no trigger. */
  returnFocus?: RefObject<HTMLElement | null>
  title: string
  description: string
  confirmLabel: string
  /** For a question about cancelling, where "Cancel" is not clear. */
  cancelLabel?: string
  destructive?: boolean
  onConfirm?: () => void
  /** Asks for this text to be typed. On a phone it asks for a second tap instead. */
  confirmationText?: string
  /** What to look at or fill in before the answer. A function gets a way to close the dialog. */
  children?: ReactNode | ((close: () => void) => ReactNode)
  /** False while something in `children` is not filled in. */
  valid?: boolean
  onOpen?: () => void
}

export function ConfirmationAction({ trigger, open: openNow, onOpenChange, returnFocus, title, description, confirmLabel, cancelLabel = "Cancel", destructive = false, onConfirm, confirmationText, children, valid = true, onOpen }: ConfirmationActionProps) {
  const [openedHere, setOpenedHere] = useState(false)
  const open = openNow ?? openedHere
  const [typed, setTyped] = useState("")
  const [tapped, setTapped] = useState(false)

  const changeOpen = (next: boolean) => {
    setOpenedHere(next)
    onOpenChange?.(next)
    setTyped("")
    setTapped(false)
    if (next) onOpen?.()
  }

  const onPhone = open && window.matchMedia("(max-width: 767px)").matches
  const asksToType = Boolean(confirmationText) && !onPhone
  const asksTwice = Boolean(confirmationText) && onPhone

  const confirm = (event: MouseEvent) => {
    if (asksTwice && !tapped) {
      event.preventDefault()
      setTapped(true)
      return
    }
    onConfirm?.()
  }

  return (
    <AlertDialog open={open} onOpenChange={changeOpen}>
      {trigger && <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger>}
      <AlertDialogContent onCloseAutoFocus={() => returnFocus?.current?.focus()}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {typeof children === "function" ? children(() => changeOpen(false)) : children}
        {asksToType && (
          <label className="block text-body font-medium">
            Type <span className="font-mono">{confirmationText}</span> to confirm
            <Input className="mt-2 font-mono" value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" />
          </label>
        )}
        {asksTwice && <p role="status" className="text-body font-medium text-bad">{tapped && `Tap again to confirm for ${confirmationText}.`}</p>}
        <AlertDialogFooter>
          <AlertDialogCancel>{cancelLabel}</AlertDialogCancel>
          <AlertDialogAction disabled={!valid || (asksToType && typed !== confirmationText)} onClick={confirm} className={cn(destructive && buttonVariants({ variant: "destructive" }))}>
            {tapped ? "Yes, I am sure" : confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
