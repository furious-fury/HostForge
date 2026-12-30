import { Link } from "react-router-dom";

import { heading, lead, outlineButton, page } from "../lib/ui";
import { Reveal } from "./Reveal";
import { Tray } from "./Tray";

const steps = [
  ["Sign in", "With the password from the installer."],
  ["Choose an address", "A free one, or your own domain."],
  ["Connect GitHub", "You pick what HostForge may read."],
  ["Deploy your first app", "Pick a repository and a branch."],
];

export function InstallSection() {
  return (
    <section id="install" className={`${page} grid grid-cols-1 items-center gap-11 py-14 lg:grid-cols-2 lg:gap-16 lg:py-20`}>
      <Reveal side="left">
        <h2 className={heading}>One command, then your browser.</h2>
        <p className={`${lead} mb-6 mt-3.5`}>
          The installer sets up everything on the server and prints an address and a password. You do the rest on a page.
        </p>
        <Link to="/docs/installation" className={outlineButton}>
          Read the install guide
        </Link>
      </Reveal>
      <Reveal side="right" delay={0.1}>
        <Tray title="First visit" aside={`${steps.length} steps`}>
          <ol className="divide-y divide-line">
            {steps.map(([name, text], index) => (
              <li key={name} className="flex gap-4 p-4">
                <span aria-hidden className="font-mono text-muted">
                  {index + 1}
                </span>
                <div>
                  <p className="font-medium">{name}</p>
                  <p className="text-[15px] text-muted">{text}</p>
                </div>
              </li>
            ))}
          </ol>
        </Tray>
      </Reveal>
    </section>
  );
}
