import deno from "../../../icons/deno.png";
import go from "../../../icons/golang.png";
import java from "../../../icons/java.png";
import node from "../../../icons/node.png";
import php from "../../../icons/php.png";
import python from "../../../icons/python.png";
import ruby from "../../../icons/ruby.png";
import rust from "../../../icons/rust.png";
import { page } from "../lib/ui";
import { Reveal } from "./Reveal";

const stacks = [
  ["Node.js", node],
  ["Python", python],
  ["Go", go],
  ["PHP", php],
  ["Ruby", ruby],
  ["Java", java],
  ["Rust", rust],
  ["Deno", deno],
];

export function Stacks() {
  return (
    <section aria-label="Languages" className={`${page} pb-14 lg:pb-20`}>
      <Reveal className="flex flex-col gap-5 border-y border-line py-6 lg:flex-row lg:items-center lg:justify-between lg:gap-10">
        <p className="shrink-0 text-muted">
          It finds your language by itself,
          <br className="max-lg:hidden" /> or uses your Dockerfile or Compose file.
        </p>
        <ul className="grid grid-cols-2 gap-x-6 gap-y-3 sm:flex sm:flex-wrap">
          {stacks.map(([name, logo]) => (
            <li key={name} className="flex items-center gap-2 text-[15px]">
              <span className="grid size-7 place-items-center rounded-lg bg-white ring-1 ring-line">
                <img src={logo} alt="" width={18} height={18} className="size-[18px] object-contain" />
              </span>
              {name}
            </li>
          ))}
        </ul>
      </Reveal>
    </section>
  );
}
