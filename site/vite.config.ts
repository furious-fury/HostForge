import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

import { agentFiles } from "./scripts/agent-files.ts";

/** Serves llms.txt and the Markdown pages in dev. The build writes them to dist/. */
const agentFilesInDev: Plugin = {
  name: "agent-files",
  configureServer(server) {
    server.middlewares.use((request, response, next) => {
      const address = (request.url ?? "").split("?")[0];
      if (!/^\/(llms(-full)?\.txt|docs\/[^/]+\.md)$/.test(address)) return next();
      const text = agentFiles(`http://${request.headers.host}`).get(address);
      if (!text) return next();
      response.setHeader("Content-Type", "text/plain; charset=utf-8");
      response.end(text);
    });
  },
};

export default defineConfig({
  plugins: [react(), agentFilesInDev],
  ssgOptions: {
    entry: "src/main.tsx",
    dirStyle: "nested",
  },
});
