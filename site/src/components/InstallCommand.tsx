import { useState } from "react";

import { copyText } from "../lib/clipboard";
import { mainButton } from "../lib/ui";

const command =
  "curl -fsSL https://raw.githubusercontent.com/furious-fury/HostForge/main/scripts/bootstrap-ubuntu.sh | sudo bash";

export function InstallCommand() {
  const [label, setLabel] = useState("Copy");
  const copy = async () => {
    setLabel((await copyText(command)) ? "Copied" : "Not copied");
    window.setTimeout(() => setLabel("Copy"), 1400);
  };

  return (
    <div className="flex max-w-[560px] items-center gap-2 rounded-[14px] border border-line bg-tray p-1">
      <code tabIndex={0} aria-label="Install command" className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap rounded-control px-3 py-2.5 text-[13px] [scrollbar-width:none]">
        {command}
      </code>
      <button type="button" onClick={copy} className={`${mainButton} min-w-[104px]`}>
        <span aria-live="polite">{label}</span>
      </button>
    </div>
  );
}
