import fs from "node:fs";

import { agentFiles } from "./agent-files.ts";

const site = (process.env.SITE_URL ?? "https://hostforge.example").replace(/\/$/, "");
const files = agentFiles(site);

for (const [address, text] of files) {
  fs.writeFileSync(new URL(`../dist${address}`, import.meta.url), text);
}
console.log(`write-agent-files: wrote ${files.size} files (SITE_URL=${site})`);
