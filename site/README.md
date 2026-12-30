# HostForge marketing + docs site

Static **Vite + React + TypeScript + Tailwind** app in `site/`, separate from the dashboard in `web/`. It has the look of the dashboard: the same colors, **Geist** and **Geist Mono**, trays that hold cards, and lime as the accent. The colors are in `src/index.css` and must match `web/src/index.css`. Light and dark come from **`hf-prefs.theme`**; anything else, such as `system`, shows as dark until the visitor changes it.

What the landing page says must be true for the current release. Check it when a feature changes: `src/components/Features.tsx` and `FaqSection.tsx`.

## Commands

```bash
npm install
npm run dev      # vite-react-ssg dev (SSR in dev)
npm run build    # SSG + files for AI agents + sitemap
npm run preview  # vite preview (serves dist/)
```

## Markdown rendering

Docs HTML is produced with **remark → rehype → rehype-stringify** (GFM, heading slugs, autolinked headings). Syntax highlighting is intentionally plain `<pre><code>` to keep the client bundle smaller than pulling **Shiki** into the browser.

Frontmatter is parsed with the **`yaml`** package (browser-safe). **`gray-matter` is not used** in the client bundle because it depends on Node’s `Buffer`.

## Link preview picture

`public/og-cover.png` (1200 × 630) is what other sites show for a link to this one. Make a new one when the headline or the logo changes.

## Absolute URLs in sitemap / llms

Post-build scripts use **`SITE_URL`** (no trailing slash), defaulting to `https://hostforge.example` if unset:

```bash
SITE_URL=https://docs.yourdomain.com npm run build
```

## Deploying `dist/`

`dist/` is a static bundle suitable for any static host or `file_server` behind Caddy. Not wired into `hostforge-server` by default.

Artifacts for AI agents:

- `/docs/<slug>.md` — raw Markdown (with frontmatter) from `src/content/docs/*.md`
- `/llms.txt` — what HostForge is, its limits, and links to the Markdown pages. Written in `scripts/agent-files.ts`; keep the limits true for the current release
- `/llms-full.txt` — concatenated doc bodies (no frontmatter)
- `/sitemap.xml` — URLs derived from slugs
