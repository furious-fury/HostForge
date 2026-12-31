import { motion } from "framer-motion";
import type { ReactNode } from "react";

import mariadb from "../../../icons/db/mariadb.png";
import mongodb from "../../../icons/db/mongodb.png";
import mysql from "../../../icons/db/mysql.png";
import postgresql from "../../../icons/db/postgresql.png";
import redis from "../../../icons/db/redis.png";
import valkey from "../../../icons/db/valkey.png";
import { heading, page } from "../lib/ui";
import { Reveal } from "./Reveal";
import { Tray } from "./Tray";

const databases = [
  ["PostgreSQL", "18, 17, 16", postgresql],
  ["MySQL", "8.4", mysql],
  ["MariaDB", "11.4", mariadb],
  ["MongoDB", "8.0", mongodb],
  ["Redis", "8.8, 8.4", redis],
  ["Valkey", "9.0, 8.1", valkey],
];
const addresses = [
  ["web-shop.198-51-100-7.sslip.io", "Free"],
  ["shop.example.com", "Yours"],
  ["staging.example.com", "Yours"],
  ["api.example.com", "Yours"],
];
const variables = ["DATABASE_URL", "SESSION_SECRET", "MAIL_API_KEY", "PUBLIC_URL"].map((name) => [name, "••••••••••••"]);
const environments = [
  ["production", "main"],
  ["staging", "develop"],
];
const log = [
  ["0:00", "Getting commit 4f1c9ab from main"],
  ["0:02", "Found Node.js. Installing packages"],
  ["0:19", "Building the app"],
  ["0:41", "Image ready. Starting the new version"],
  ["0:44", "GET / answered 200"],
  ["0:45", "Live"],
];
// Drawn numbers, 0 to 10. They only show the shape of the charts.
const cpu = [2, 2, 3, 2, 3, 4, 3, 3, 5, 7, 8, 6, 5, 4, 4, 3, 3, 2, 3, 3, 4, 3, 2, 3];
const memory = [4, 4, 4, 5, 5, 5, 5, 5, 6, 6, 7, 7, 7, 6, 6, 6, 6, 5, 5, 5, 6, 6, 6, 6];

const more = [
  ["Private network", "Apps reach their databases inside the server. No database is open to the internet unless you turn it on."],
  ["Sign in with GitHub", "Or with a password. One command on the server lets you back in if you lose both."],
  ["A message when something fails", "In Slack, Discord, Telegram or by email: a failed deploy, a crashed app, a failed backup or job, or a disk that is almost full."],
  ["A limit for each app", "Set the memory and CPU, so one app cannot take the whole server. Old images and logs go away by themselves."],
  ["Scheduled jobs", "Run a command of your app every night or every five minutes. You see its output live, and why it failed."],
  ["Works on your phone", "Every page of the dashboard, in light or dark, with the color you like."],
];

function Rows({ rows }: { rows: string[][] }) {
  return (
    <dl className="grid h-full auto-rows-fr divide-y divide-line font-mono text-[13px]">
      {rows.map(([name, value]) => (
        <div key={name} className="flex items-center justify-between gap-4 px-5">
          <dt className="min-w-0 truncate">{name}</dt>
          <dd className="shrink-0 text-muted">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Chart({ name, values }: { name: string; values: number[] }) {
  return (
    <div className="flex flex-1 flex-col gap-2 font-mono text-[13px]">
      <span className="text-muted">{name}</span>
      <motion.div className="flex flex-1 gap-[3px]" initial="empty" whileInView="full" viewport={{ once: true }}>
        {values.map((value, index) => (
          <span key={index} className="relative flex-1 overflow-hidden rounded bg-block">
            <motion.i
              data-reveal
              className={`absolute inset-0 origin-bottom rounded ${index === values.length - 1 ? "bg-accent" : "bg-text"}`}
              variants={{ empty: { scaleY: 0 }, full: { scaleY: value / 10 } }}
              transition={{ duration: 0.45, delay: 0.3 + index * 0.022, ease: [0.2, 1.2, 0.4, 1] }}
            />
          </span>
        ))}
      </motion.div>
    </div>
  );
}

type FeatureProps = { title: string; aside: string; picture: ReactNode; name: string; text: string; wide?: boolean; delay?: number };

function Feature({ title, aside, picture, name, text, wide, delay }: FeatureProps) {
  return (
    <Reveal delay={delay} className={wide ? "lg:col-span-7" : "lg:col-span-5"}>
      <Tray title={title} aside={aside}>
        <div className="min-h-[216px] border-b border-line [&>*]:min-h-[216px]">{picture}</div>
        <div className="px-5 pb-6 pt-4">
          <h3 className="text-[17px] font-semibold">{name}</h3>
          <p className="mt-1.5 text-pretty text-[15px] text-muted">{text}</p>
        </div>
      </Tray>
    </Reveal>
  );
}

export function Features() {
  return (
    <section id="features" className={`${page} py-14 lg:py-20`}>
      <Reveal className="mb-10">
        <h2 className={heading}>What an app needs, on one server.</h2>
      </Reveal>
      <div className="grid gap-4 lg:grid-cols-12">
        <Feature
          wide
          title="Databases"
          aside="with backups"
          name="A database in one form"
          text="Copy one address into your app and it is connected. Backups are encrypted before they go to Cloudflare R2 or other S3 storage. Uploads and SQLite files of an app can stay after a deploy, and get the same backups."
          picture={
            <dl className="grid auto-rows-fr font-mono text-[13px] sm:grid-cols-2">
              {databases.map(([name, versions, logo]) => (
                <div key={name} className="flex min-h-12 items-center gap-3 border-b border-line px-5 last:border-b-0 sm:odd:border-r sm:[&:nth-last-child(2)]:border-b-0">
                  <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-white ring-1 ring-line">
                    <img src={logo} alt="" width={18} height={18} className="size-[18px] object-contain" />
                  </span>
                  <dt className="flex-1">{name}</dt>
                  <dd className="text-muted">{versions}</dd>
                </div>
              ))}
            </dl>
          }
        />
        <Feature
          delay={0.08}
          title="Domains"
          aside="HTTPS"
          name="An address from the first deploy"
          text="You need no domain to start. Add your own when you are ready, and the certificate comes by itself."
          picture={<Rows rows={addresses} />}
        />
        <Feature
          title="Variables"
          aside="encrypted"
          name="Secrets stay secret"
          text="HostForge encrypts a value when you save it and never shows it again. Your app gets it when it starts."
          picture={<Rows rows={variables} />}
        />
        <Feature
          wide
          delay={0.08}
          title="Build log"
          aside="live"
          name="Watch it, or go back"
          text="Follow every line while it builds. If you do not like the result, put an earlier version live with one button."
          picture={
            <div aria-hidden className="px-5 py-[18px] font-mono text-[13px] leading-[2.05]">
              {log.map(([time, line], index) => (
                <motion.p
                  key={time}
                  data-reveal
                  className="flex gap-3.5"
                  initial={{ opacity: 0 }}
                  whileInView={{ opacity: 1 }}
                  viewport={{ once: true, margin: "0px 0px -10% 0px" }}
                  transition={{ duration: 0.15, delay: 0.4 + index * 0.5 }}
                >
                  <span className="text-muted">{time}</span>
                  <span className={line === "Live" ? "text-good" : ""}>{line}</span>
                </motion.p>
              ))}
            </div>
          }
        />
        <Feature
          wide
          title="Metrics"
          aside="30 days"
          name="See what your server does"
          text="CPU and memory of every app and database, and the history of the whole server. No other tool to set up."
          picture={
            <div aria-hidden className="flex flex-col gap-4 p-5">
              <Chart name="CPU" values={cpu} />
              <Chart name="Memory" values={memory} />
            </div>
          }
        />
        <Feature
          delay={0.08}
          title="Environments"
          aside="two in each project"
          name="Try it in staging first"
          text="Production and staging each have their own branch, variables, databases and address."
          picture={<Rows rows={environments.map(([name, branch]) => [name, `branch ${branch}`])} />}
        />
      </div>
      <dl className="mt-14 grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
        {more.map(([name, text], index) => (
          <Reveal key={name} delay={(index % 3) * 0.08}>
            <dt className="text-[17px] font-semibold">{name}</dt>
            <dd className="mt-1.5 text-pretty text-[15px] text-muted">{text}</dd>
          </Reveal>
        ))}
      </dl>
    </section>
  );
}
