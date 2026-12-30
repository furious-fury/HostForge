import { useReducedMotion } from "framer-motion";
import { useEffect, useState } from "react";

/** The seven moments of a deploy, in order. Their places form the H of the logo. */
const moments = [
  { name: "Push", says: "You push to GitHub", place: "col-start-1 row-start-1" },
  { name: "Code", says: "Getting your code", place: "col-start-1 row-start-2" },
  { name: "Build", says: "Building the image", place: "col-start-1 row-start-3" },
  { name: "Start", says: "Starting beside the old version", place: "col-start-2 row-start-2" },
  { name: "Check", says: "Checking that it answers", place: "col-start-3 row-start-3" },
  { name: "Switch", says: "Moving visitors over", place: "col-start-3 row-start-2" },
  { name: "Live", says: "Live at shop.example.com", place: "col-start-3 row-start-1" },
];
const firstMoment = 700;
const oneMoment = 750;

/** Plays one deploy, block by block. At the end the blocks are the logo. */
export function DeployBlocks() {
  const still = useReducedMotion();
  const [run, setRun] = useState(0);
  // -1 is before the push. One past the last moment is the finished logo.
  const [now, setNow] = useState(-1);
  const live = now === moments.length;

  useEffect(() => {
    if (still) {
      setNow(moments.length);
      return;
    }
    setNow(-1);
    const timers = Array.from({ length: moments.length + 1 }, (_, index) =>
      window.setTimeout(() => setNow(index), firstMoment + index * oneMoment),
    );
    return () => timers.forEach(window.clearTimeout);
  }, [run, still]);

  const block = (index: number) => {
    if (live) return "bg-accent-ink text-accent";
    if (index === now) return "-translate-y-[7px] bg-accent text-accent-ink";
    return index < now ? "bg-text text-bg" : "bg-block text-muted";
  };

  return (
    <div className="mx-auto w-full max-w-[416px]">
      <div
        role="img"
        aria-label="A deploy in seven blocks: push, code, build, start, check, switch and live. Together they form the HostForge logo."
        className={`grid aspect-square grid-cols-3 grid-rows-3 gap-[4.6%] rounded-[28px] border p-[11%] font-mono text-[13px] transition-colors duration-500 ${
          live ? "border-accent bg-accent" : "border-line bg-tray"
        }`}
      >
        {moments.map(({ name, place }, index) => (
          <span
            key={name}
            className={`grid place-items-center rounded-[16%] transition-[background-color,color,transform] duration-300 ${place} ${block(index)}`}
          >
            {name}
          </span>
        ))}
      </div>
      <div className="mt-3 flex min-h-11 items-center justify-between gap-3 text-sm">
        <span className="font-mono text-muted">{moments[Math.min(now, moments.length - 1)]?.says ?? "Waiting for a push"}</span>
        {live && !still && (
          <button
            type="button"
            onClick={() => setRun(run + 1)}
            className="min-h-11 shrink-0 rounded-control font-medium underline decoration-button-line underline-offset-4 hover:decoration-text"
          >
            Deploy again
          </button>
        )}
      </div>
    </div>
  );
}
