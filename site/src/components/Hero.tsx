import { page } from "../lib/ui";
import { DeployBlocks } from "./DeployBlocks";
import { InstallCommand } from "./InstallCommand";
import { Reveal } from "./Reveal";

export function Hero() {
  return (
    <section className={`${page} grid grid-cols-1 items-center gap-11 pb-14 pt-8 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:gap-16 lg:pb-20 lg:pt-16`}>
      <div>
        <Reveal>
          <h1 className="text-balance text-[clamp(2.5rem,6vw,4rem)] font-semibold leading-[1.16] tracking-[-0.03em]">
            Ship from GitHub to{" "}
            <span className="inline-block rounded-[.16em] bg-accent px-[.14em] pb-[.06em] leading-[.98] text-accent-ink">your</span>{" "}
            server.
          </h1>
        </Reveal>
        <Reveal delay={0.1}>
          <p className="mb-7 mt-6 max-w-[54ch] text-pretty text-lg text-muted">
            Push your code, and HostForge builds it, runs it and gives it an address with HTTPS. Your databases live there too. One
            Linux server, and it is yours.
          </p>
        </Reveal>
        <Reveal delay={0.2}>
          <InstallCommand />
        </Reveal>
        <Reveal delay={0.3}>
          <p className="mt-3 text-sm text-muted">
            Run it on a new Ubuntu 24.04 server. Free and open source: an alternative to Heroku, Render and Railway.
          </p>
        </Reveal>
      </div>
      <Reveal delay={0.25}>
        <DeployBlocks />
      </Reveal>
    </section>
  );
}
