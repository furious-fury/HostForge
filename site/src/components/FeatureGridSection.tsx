import { motion } from "framer-motion";

type Feature = {
  eyebrow: string;
  title: string;
  body: string;
};

const FEATURES: Feature[] = [
  {
    eyebrow: "01",
    title: "GitHub → Railpack → Docker",
    body: "Select a GitHub App repository and branch, detect its stack with Railpack, and build an isolated image with BuildKit.",
  },
  {
    eyebrow: "02",
    title: "Caddy zero-downtime cutover",
    body: "Each deploy starts beside the running version and must pass a health check. Then Caddy switches, and visitors notice nothing.",
  },
  {
    eyebrow: "03",
    title: "Live WebSocket logs",
    body: "Follow a build line by line while it runs, then the logs of the running app.",
  },
  {
    eyebrow: "04",
    title: "Observability built in",
    body: "See what failed and why, how long each deploy step takes, and the CPU and memory of every service.",
  },
  {
    eyebrow: "05",
    title: "Linux host metrics",
    body: "CPU, memory, disk and network of the server that runs your apps, with 30 days of history.",
  },
  {
    eyebrow: "06",
    title: "Encrypted environment config",
    body: "Variables are encrypted on disk and reach only the app and the environment that you set them for.",
  },
  {
    eyebrow: "07",
    title: "GitHub webhooks",
    body: "The setup connects GitHub for you. After that, a push to the branch deploys it.",
  },
  {
    eyebrow: "08",
    title: "A dashboard that works on a phone",
    body: "Find anything with Ctrl K or ⌘K, in light or dark mode and with the accent color you like.",
  },
  {
    eyebrow: "09",
    title: "Databases with backups",
    body: "PostgreSQL, MySQL, MariaDB, MongoDB, Redis and Valkey, with encrypted backups to Cloudflare R2 or other S3 storage.",
  },
];

const VIEWPORT = { once: true, margin: "0px 0px -10% 0px" } as const;

export function FeatureGridSection() {
  return (
    <section id="features" className="w-full border-t border-border bg-bg" aria-labelledby="features-heading">
      <div className="mx-auto max-w-6xl px-6 py-16 md:py-24">
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={VIEWPORT}
          transition={{ duration: 0.5, ease: [0.4, 0, 0.2, 1] }}
          className="mb-12 max-w-2xl"
        >
          <p className="mb-3 font-mono text-xs font-semibold uppercase tracking-[0.22em] text-primary">Capabilities</p>
          <h2 id="features-heading" className="font-mono text-3xl font-semibold tracking-tight text-text md:text-4xl">
            Everything a single-host PaaS actually needs.
          </h2>
          <p className="mt-4 text-base text-muted md:text-lg">
            One Linux server becomes the place where your apps and databases live, and it stays yours.
          </p>
        </motion.div>

        <div className="grid grid-cols-1 border border-border sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f, i) => (
            <motion.article
              key={f.eyebrow}
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={VIEWPORT}
              transition={{ duration: 0.45, delay: Math.min(i * 0.05, 0.35), ease: [0.4, 0, 0.2, 1] }}
              className="flex flex-col border-b border-r border-border bg-surface p-6 sm:[&:nth-child(2n)]:border-r-0 lg:[&:nth-child(2n)]:border-r lg:[&:nth-child(3n)]:border-r-0"
            >
              <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-muted">
                {f.eyebrow}
              </span>
              <h3 className="mt-3 font-mono text-lg font-semibold text-text">{f.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted">{f.body}</p>
            </motion.article>
          ))}
        </div>
      </div>
    </section>
  );
}
