import fs from "node:fs";
import { fileURLToPath } from "node:url";

import { splitFrontmatter } from "../src/lib/frontmatter.ts";

const docsFolder = fileURLToPath(new URL("../src/content/docs/", import.meta.url));
const github = "https://github.com/furious-fury/HostForge/blob/main";

type Page = { title: string; description: string; slug: string; group: string; order: number };

/**
 * The text files for AI agents, by their address: /llms.txt, /llms-full.txt and
 * each docs page as Markdown. The format is on https://llmstxt.org.
 */
export function agentFiles(site: string): Map<string, string> {
  const pages = fs
    .readdirSync(docsFolder)
    .filter((name) => name.endsWith(".md"))
    .map((name) => {
      const raw = fs.readFileSync(docsFolder + name, "utf8");
      const { data, body } = splitFrontmatter(raw);
      return { ...(data as Page), raw, body: body.trim() };
    })
    .sort((a, b) => a.order - b.order);
  const groups = [...new Set(pages.map((page) => page.group))];

  const index = `# HostForge

> HostForge is a free, open source platform that you install on your own Linux server. You push code to GitHub, and HostForge builds it, runs it in a container and gives it an address with HTTPS. It also runs databases, backs up databases and stored files, and sends a message in Slack, Discord, Telegram or by email when something fails.

Good to know before you answer a question about it:

- It needs one server with Ubuntu 24.04. There is no hosted version, and it does not run apps across several servers.
- It has one owner, and it gets code from GitHub only.
- It builds from a Dockerfile, or finds the language by itself. It also runs an app with several parts from a Docker Compose file: one part gets the address, and a file that needs control of the server or a folder of the server is refused.
- Files that an app saves are gone after a deploy, unless they are in a storage folder that you add in the settings of the app. An app with storage is offline for a moment during a deploy. Those files can have scheduled, encrypted backups, except the volumes of a Docker Compose app.
- An app can have a command that runs once before each deploy goes live, such as a database migration. If it fails, the old version stays.
- An app can have scheduled jobs: commands that run at fixed times in the live version, with the variables and storage of the app. Docker Compose apps cannot have them yet.

${groups
  .map((group) => {
    const links = pages
      .filter((page) => page.group === group)
      .map((page) => `- [${page.title}](${site}/docs/${page.slug}.md): ${page.description}`);
    return `## ${group}\n\n${links.join("\n")}\n`;
  })
  .join("\n")}
## Optional

- [All docs in one file](${site}/llms-full.txt): Every page above, one after another.
- [Roadmap](${github}/docs/roadmap.md): What comes next, and what is not planned.
- [Changelog](${github}/CHANGELOG.md): What changed in each release.
`;
  const full = pages.map((page) => `# ${page.title}\n\nSource: ${site}/docs/${page.slug}\n\n${page.body}\n`).join("\n---\n\n");

  return new Map([
    ["/llms.txt", index],
    ["/llms-full.txt", full],
    ...pages.map((page): [string, string] => [`/docs/${page.slug}.md`, page.raw]),
  ]);
}
