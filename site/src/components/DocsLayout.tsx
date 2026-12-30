import type { DocMeta } from "../lib/docs";
import type { TocItem } from "../lib/mdRender";
import { page } from "../lib/ui";
import { DocsPhoneMenu, DocsSidebar } from "./DocsSidebar";
import { DocsTOC } from "./DocsTOC";
import { Footer } from "./Footer";
import { Prose } from "./Prose";
import { SiteHeader } from "./SiteHeader";

type DocsLayoutProps = {
  meta: DocMeta;
  slug: string;
  headings: TocItem[];
  html: string;
};

export function DocsLayout({ meta, slug, headings, html }: DocsLayoutProps) {
  return (
    <>
      <SiteHeader />
      <div className={`${page} flex gap-10`}>
        <DocsSidebar />
        <main className="min-w-0 flex-1 pb-16 pt-4 md:pt-10">
          <DocsPhoneMenu slug={slug} title={meta.title} />
          <h1 className="text-balance text-[clamp(1.875rem,4vw,2.5rem)] font-semibold leading-[1.15] tracking-[-0.03em]">
            {meta.title}
          </h1>
          <p className="mt-3 max-w-[68ch] text-pretty text-lg text-muted">{meta.description}</p>
          <Prose html={html} />
          <a
            href={`/docs/${slug}.md`}
            target="_blank"
            rel="noreferrer"
            className="mt-12 inline-flex min-h-11 items-center text-sm text-muted hover:text-text"
          >
            View this page as Markdown
          </a>
        </main>
        <DocsTOC items={headings} />
      </div>
      <Footer />
    </>
  );
}
