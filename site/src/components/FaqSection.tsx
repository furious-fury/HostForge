import { motion } from "framer-motion";

type QA = { q: string; a: string };

const FAQS: QA[] = [
  {
    q: "Is HostForge self-hosted only?",
    a: "Yes. There is no managed service. You install it on your own Linux server, and everything stays there: the code, the databases and the traffic.",
  },
  {
    q: "Which operating systems are supported?",
    a: "Ubuntu 24.04. The installer is tested on a clean Ubuntu 24.04 machine, and other systems are not supported.",
  },
  {
    q: "Do I have to use Caddy?",
    a: "Yes. The installer sets it up for you, and it gets the HTTPS certificates by itself. Traefik and nginx are not supported.",
  },
  {
    q: "How do I sign in?",
    a: "With a password that the installer makes for you, or with your GitHub account. One of the two is enough. HostForge has one owner today, so there are no accounts for a team yet.",
  },
  {
    q: "How do I upgrade HostForge itself?",
    a: "The menu tells you when a new version is out. Run sudo hostforge update on the server. Your apps keep running, and HostForge saves a copy of its database before it changes it.",
  },
];

const VIEWPORT = { once: true, margin: "0px 0px -10% 0px" } as const;

export function FaqSection() {
  return (
    <section id="faq" className="w-full border-t border-border bg-bg" aria-labelledby="faq-heading">
      <div className="mx-auto max-w-4xl px-6 py-16 md:py-24">
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={VIEWPORT}
          transition={{ duration: 0.5, ease: [0.4, 0, 0.2, 1] }}
          className="mb-10"
        >
          <p className="mb-3 font-mono text-xs font-semibold uppercase tracking-[0.22em] text-primary">FAQ</p>
          <h2 id="faq-heading" className="font-mono text-3xl font-semibold tracking-tight text-text md:text-4xl">
            Answers before you clone.
          </h2>
        </motion.div>

        <div>
          {FAQS.map((qa, i) => (
            <motion.div
              key={qa.q}
              initial={{ opacity: 0, y: 10 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={VIEWPORT}
              transition={{ duration: 0.45, delay: Math.min(i * 0.08, 0.4), ease: [0.4, 0, 0.2, 1] }}
              className="border border-t-0 border-border bg-surface p-6 first:border-t"
            >
              <p className="font-mono text-xs font-semibold uppercase tracking-[0.18em] text-primary">Q</p>
              <h3 className="mt-1 font-mono text-lg font-semibold text-text">{qa.q}</h3>
              <p className="mt-3 text-sm leading-relaxed text-muted">{qa.a}</p>
            </motion.div>
          ))}
        </div>
      </div>
    </section>
  );
}
