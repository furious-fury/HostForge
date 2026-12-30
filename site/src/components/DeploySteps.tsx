import { motion } from "framer-motion";

import { heading, lead, page } from "../lib/ui";
import { Reveal } from "./Reveal";

const steps = [
  ["Get code", "The exact commit that you pushed."],
  ["Build", "It works out how to build your app."],
  ["Start", "The new version runs beside the old one."],
  ["Health check", "It must answer before anyone sees it."],
  ["Go live", "Visitors move over. The old one stops."],
];

export function DeploySteps() {
  return (
    <section id="how-it-works" className={`${page} py-14 lg:py-20`}>
      <Reveal className="mb-10 max-w-[640px]">
        <h2 className={heading}>Your visitors never see a deploy.</h2>
        <p className={`${lead} mt-3.5`}>
          The new version starts beside the old one. Visitors move over only when it is healthy. If a step fails, the old version
          stays.
        </p>
      </Reveal>
      <div className="relative">
        <motion.div
          aria-hidden
          data-reveal
          className="absolute left-0 right-[20%] top-[19px] h-0.5 origin-left bg-button-line max-lg:hidden"
          initial={{ scaleX: 0 }}
          whileInView={{ scaleX: 1 }}
          viewport={{ once: true, margin: "0px 0px -10% 0px" }}
          transition={{ duration: 1.1, ease: [0.4, 0, 0.2, 1] }}
        />
        <ol className="relative grid gap-5 lg:grid-cols-5 lg:gap-3">
          {steps.map(([name, text], step) => (
            <li key={name}>
              <Reveal delay={0.15 + step * 0.12} className="grid grid-cols-[auto_1fr] items-center gap-x-4 lg:block lg:pr-3">
                <span aria-hidden className="flex w-max gap-[3px] bg-bg py-1 lg:py-3 lg:pr-3">
                  {steps.map((_, block) => (
                    <i
                      key={block}
                      className={`size-4 rounded ${block > step ? "bg-block" : step === steps.length - 1 ? "bg-accent" : "bg-text"}`}
                    />
                  ))}
                </span>
                <h3 className="text-[17px] font-semibold">{name}</h3>
                <p className="col-span-2 mt-1.5 text-[15px] text-muted">{text}</p>
              </Reveal>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
