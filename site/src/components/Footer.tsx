import { Link } from "react-router-dom";

import { GITHUB_URL, page } from "../lib/ui";

const link = "inline-flex min-h-11 items-center hover:text-text";

export function Footer() {
  return (
    <footer className={`${page} flex flex-wrap items-center justify-between gap-x-6 gap-y-1 py-6 text-sm text-muted`}>
      <p>HostForge, on your own server.</p>
      <nav aria-label="More" className="flex flex-wrap gap-x-5">
        <Link to="/docs/introduction" className={link}>
          Docs
        </Link>
        <a href={`${GITHUB_URL}/blob/main/docs/roadmap.md`} target="_blank" rel="noreferrer" className={link}>
          Roadmap
        </a>
        <a href={`${GITHUB_URL}/blob/main/CHANGELOG.md`} target="_blank" rel="noreferrer" className={link}>
          Changelog
        </a>
        <a href={`${GITHUB_URL}/blob/main/LICENSE`} target="_blank" rel="noreferrer" className={link}>
          License
        </a>
        <a href="/llms.txt" className={link}>
          For AI agents
        </a>
      </nav>
    </footer>
  );
}
