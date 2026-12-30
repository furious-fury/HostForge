import { motion } from "framer-motion";
import type { ReactNode } from "react";

const from = { up: { y: 20 }, left: { x: -20 }, right: { x: 20 } };

type RevealProps = {
  children: ReactNode;
  className?: string;
  delay?: number;
  side?: keyof typeof from;
};

/** Fades its content in once, when it scrolls into view. */
export function Reveal({ children, className, delay = 0, side = "up" }: RevealProps) {
  return (
    <motion.div
      data-reveal
      className={className}
      initial={{ opacity: 0, ...from[side] }}
      whileInView={{ opacity: 1, x: 0, y: 0 }}
      viewport={{ once: true, margin: "0px 0px -10% 0px" }}
      transition={{ duration: 0.55, delay, ease: [0.4, 0, 0.2, 1] }}
    >
      {children}
    </motion.div>
  );
}
