import type { Transition, Variants } from "motion/react";

/** SNAPPY — UI controls, nav, buttons (~180-220ms settle, tiny overshoot). */
export const SNAPPY: Transition = { type: "spring", stiffness: 520, damping: 32, mass: 0.7 };

/** SMOOTH — large panels/surfaces (no overshoot). */
export const SMOOTH: Transition = { type: "spring", stiffness: 280, damping: 30 };

export const panelReveal: Variants = {
  hidden: { opacity: 0, y: 10, scale: 0.985 },
  show: { opacity: 1, y: 0, scale: 1, transition: SMOOTH },
};

export const listItem: Variants = {
  hidden: { opacity: 0, y: 8 },
  show: { opacity: 1, y: 0, transition: SNAPPY },
};

export const bubbleIn: Variants = {
  hidden: { opacity: 0, y: 12, scale: 0.97 },
  show: { opacity: 1, y: 0, scale: 1, transition: SNAPPY },
};
