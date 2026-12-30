import type { ReactNode } from "react";

import { GITHUB_URL, heading, page } from "../lib/ui";
import { Reveal } from "./Reveal";

const link = "text-text underline decoration-button-line underline-offset-4 hover:decoration-text";

const questions: [string, ReactNode][] = [
  ["Is there a hosted version?", "No. You install HostForge on your own Linux server, and your code, databases and traffic stay there."],
  ["What does it cost?", "HostForge is free and open source, under Apache 2.0. You pay for your server, not for each app. Run as many as the server can carry."],
  ["Which server do I need?", "A new server with Ubuntu 24.04 and more than 10 GB of free disk. There are builds for x86 and ARM."],
  [
    "What can it not do yet?",
    <>
      It runs on one server, has one owner, and gets code from GitHub only. It backs up its
      databases, but not the files of your apps or a database in a Docker Compose file.{" "}
      <a href={`${GITHUB_URL}/blob/main/docs/roadmap.md`} target="_blank" rel="noreferrer" className={link}>
        The roadmap
      </a>{" "}
      says what comes next.
    </>,
  ],
  ["What happens to my apps during an update?", "They keep running. The menu tells you when a new version is out, and you run one command on the server."],
  ["What if I stop using HostForge?", "Your code is still on GitHub, and your databases are the normal versions of PostgreSQL, MySQL and the others. Their own tools can copy the data out."],
];

export function FaqSection() {
  return (
    <section id="faq" className={`${page} grid gap-5 py-14 lg:grid-cols-[1fr_2fr] lg:gap-16 lg:py-20`}>
      <Reveal>
        <h2 className={heading}>Questions</h2>
      </Reveal>
      <Reveal delay={0.08}>
        {questions.map(([question, answer], index) => (
          <details key={question} open={index === 0} className="group border-b border-line">
            <summary className="flex min-h-[60px] cursor-pointer list-none items-center justify-between gap-4 rounded-control text-[17px] font-medium [&::-webkit-details-marker]:hidden">
              {question}
              <span aria-hidden className="font-mono text-[22px] text-muted">
                <span className="group-open:hidden">+</span>
                <span className="hidden group-open:inline">−</span>
              </span>
            </summary>
            <p className="max-w-[68ch] pb-5 pr-12 text-muted">{answer}</p>
          </details>
        ))}
      </Reveal>
    </section>
  );
}
