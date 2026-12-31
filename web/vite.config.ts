import path from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

export default defineConfig({
  plugins: [react(), tailwindcss()],
  publicDir: path.resolve(import.meta.dirname, "../icons"),
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  server: {
    proxy: {
      // The live logs use a WebSocket.
      "/api": { target: "http://127.0.0.1:8080", changeOrigin: true, ws: true },
      "/auth": "http://127.0.0.1:8080",
      "/hooks": "http://127.0.0.1:8080",
    },
  },
})
