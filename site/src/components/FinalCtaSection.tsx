import { Link } from "react-router-dom";

import { GITHUB_URL, heading, page } from "../lib/ui";
import { LogoBlocks } from "./BrandMark";
import { Reveal } from "./Reveal";

const button = "inline-flex min-h-11 items-center justify-center rounded-control border border-accent-ink px-4 text-[15px] font-medium transition-opacity hover:opacity-85";
const blocks = "absolute size-[380px] max-sm:hidden opacity-10";

export function FinalCtaSection() {
  return (
    <section className={`${page} pb-10 pt-14 lg:pt-20`}>
      <Reveal className="relative overflow-hidden rounded-[28px] bg-accent px-5 py-14 text-center text-accent-ink lg:py-20">
        <LogoBlocks className={`${blocks} -bottom-[130px] -left-[110px]`} />
        <LogoBlocks className={`${blocks} -right-[110px] -top-[130px]`} />
        <div className="relative">
          <h2 className={heading}>One server. All your apps.</h2>
          <p className="mx-auto mb-7 mt-4 max-w-[46ch] text-lg">Start with a new Ubuntu server and one command.</p>
          <div className="flex flex-wrap justify-center gap-2.5">
            <Link to="/docs/installation" className={`${button} bg-accent-ink text-white`}>
              Install HostForge
            </Link>
            <a href={GITHUB_URL} target="_blank" rel="noreferrer" className={button}>
              View on GitHub
            </a>
          </div>
        </div>
      </Reveal>
    </section>
  );
}
