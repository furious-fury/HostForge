import * as Menu from "@radix-ui/react-dropdown-menu"
import type { Ref } from "react"
import { Link } from "react-router-dom"

import { type Icon, MoreIcon } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

type Action = {
  label: string
  icon: Icon
  /** Last in the menu, below a line. */
  destructive?: boolean
} & ({ href: string } | { onSelect: () => void })

type ActionMenuProps = {
  /** What the actions are for, such as "Actions for shop". */
  label: string
  actions: readonly Action[]
  className?: string
  /** For a dialog that gives the focus back when it closes. */
  buttonRef?: Ref<HTMLButtonElement>
}

/** Three dots with the actions of one item in a list. */
export function ActionMenu({ label, actions, className, buttonRef }: ActionMenuProps) {
  return (
    <Menu.Root>
      <Menu.Trigger asChild>
        <Button ref={buttonRef} variant="ghost" size="icon" aria-label={label} className={cn("text-muted-foreground hover:text-foreground data-[state=open]:bg-tray data-[state=open]:text-foreground", className)}><MoreIcon className="size-5" /></Button>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="end" sideOffset={4} collisionPadding={12} className="z-50 min-w-52 origin-(--radix-dropdown-menu-content-transform-origin) rounded-card border bg-card p-1 text-body shadow-raised duration-100 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 motion-reduce:animate-none">
          {actions.map((action) => {
            const content = <><action.icon className={cn("size-4", !action.destructive && "text-muted-foreground")} />{action.label}</>
            const item = <Menu.Item key={action.label} asChild={"href" in action} onSelect={"href" in action ? undefined : action.onSelect} className={cn("flex min-h-11 cursor-pointer items-center gap-2.5 rounded-control px-3 outline-none data-highlighted:bg-tray", action.destructive && "text-bad")}>{"href" in action ? <Link to={action.href}>{content}</Link> : content}</Menu.Item>
            return action.destructive ? [<Menu.Separator key="line" className="-mx-1 my-1 h-px bg-border" />, item] : item
          })}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}
