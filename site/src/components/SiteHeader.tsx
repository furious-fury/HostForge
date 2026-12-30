import { Link, NavLink } from "react-router-dom";

import { GITHUB_URL, page, quietButton } from "../lib/ui";
import { BrandMark } from "./BrandMark";
import { ThemeToggle } from "./ThemeToggle";

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-20 bg-bg/90 backdrop-blur">
      <div className={`${page} flex h-[72px] items-center justify-between gap-3`}>
        <Link to="/" className="flex min-h-11 items-center gap-2.5 rounded-control font-semibold">
          <BrandMark />
          HostForge
        </Link>
        <nav aria-label="Website" className="-mr-3 flex items-center">
          <a href="/#how-it-works" className={`${quietButton} max-sm:hidden`}>
            How it works
          </a>
          <NavLink
            to="/docs/introduction"
            className={({ isActive }) => `${quietButton} max-sm:px-2.5 ${isActive ? "!text-text" : ""}`}
          >
            Docs
          </NavLink>
          <a href={GITHUB_URL} target="_blank" rel="noreferrer" className={`${quietButton} max-sm:px-2.5`}>
            GitHub
          </a>
          <ThemeToggle />
        </nav>
      </div>
    </header>
  );
}
