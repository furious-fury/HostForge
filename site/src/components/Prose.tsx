import { useEffect, useRef } from "react";

import { copyText } from "../lib/clipboard";

const classes = [
  "prose mt-8 max-w-[68ch]",
  "prose-headings:font-semibold prose-headings:tracking-tight",
  "prose-h2:mb-4 prose-h2:mt-11 prose-h2:text-2xl prose-h3:mb-3 prose-h3:mt-8 prose-h3:text-lg",
  "prose-a:font-medium prose-a:decoration-button-line prose-a:underline-offset-4 hover:prose-a:decoration-text",
  "[&_a.anchor-heading]:font-semibold [&_a.anchor-heading]:no-underline",
  "prose-code:rounded-md prose-code:bg-tray prose-code:px-1.5 prose-code:py-0.5 prose-code:font-normal prose-code:[overflow-wrap:anywhere]",
  "prose-code:before:content-none prose-code:after:content-none",
  "prose-pre:my-0 prose-pre:min-w-0 prose-pre:flex-1 prose-pre:rounded-none prose-pre:bg-transparent prose-pre:text-[13px] prose-pre:leading-relaxed",
  "prose-pre:whitespace-pre-wrap [&_pre_code]:p-0",
  "max-md:prose-table:block max-md:prose-table:overflow-x-auto prose-th:px-3 prose-td:px-3 first:prose-th:pl-0 first:prose-td:pl-0",
].join(" ");

const buttonClasses =
  "m-1.5 min-h-9 shrink-0 rounded-lg border border-button-line bg-button px-3 text-[13px] font-medium text-text hover:bg-block";

/** Shows the HTML of a docs page, and adds a copy button to each block of code. */
export function Prose({ html }: { html: string }) {
  const article = useRef<HTMLElement>(null);

  useEffect(() => {
    article.current?.querySelectorAll("pre").forEach((pre) => {
      if (pre.parentElement?.dataset.code) return;
      const box = document.createElement("div");
      box.dataset.code = "true";
      box.className = "my-6 flex items-start overflow-hidden rounded-[14px] border border-line bg-tray";
      pre.replaceWith(box);

      const button = document.createElement("button");
      button.type = "button";
      button.className = buttonClasses;
      button.textContent = "Copy";
      button.setAttribute("aria-live", "polite");
      button.addEventListener("click", async () => {
        button.textContent = (await copyText(pre.textContent ?? "")) ? "Copied" : "Not copied";
        window.setTimeout(() => (button.textContent = "Copy"), 1400);
      });
      box.append(pre, button);
    });
  }, [html]);

  // The key makes a new article for each page, so no copy button of the last page stays.
  return <article key={html} ref={article} className={classes} dangerouslySetInnerHTML={{ __html: html }} />;
}
