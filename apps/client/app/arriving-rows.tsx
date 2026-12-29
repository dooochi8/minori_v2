import { createContext, useContext, useState, type ReactNode } from "react";
import { motion, MotionConfig } from "motion/react";

import { EASE_OUT, MOTION_BASE_SECONDS } from "./motion-tokens";

const ARRIVING_ROW = {
  initial: { opacity: 0, y: 12 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: MOTION_BASE_SECONDS, ease: EASE_OUT },
} as const;

const Arrivals = createContext<ReadonlySet<string> | null>(null);

export function ArrivingList({
  loadedKeys,
  className,
  label,
  children,
}: {
  readonly loadedKeys: readonly string[];
  readonly className: string;
  readonly label: string;
  readonly children: ReactNode;
}) {
  const [present] = useState<ReadonlySet<string>>(() => new Set(loadedKeys));
  return (
    <MotionConfig reducedMotion="user">
      <Arrivals.Provider value={present}>
        <ul className={className} aria-label={label}>{children}</ul>
      </Arrivals.Provider>
    </MotionConfig>
  );
}

export function ArrivingItem({
  itemKey,
  className,
  children,
}: {
  readonly itemKey: string;
  readonly className: string;
  readonly children: ReactNode;
}) {
  const present = useContext(Arrivals);
  if (present === null || present.has(itemKey)) return <li className={className} data-still-on-load="arriving-row">{children}</li>;
  return <motion.li className={className} data-still-on-load="arriving-row" {...ARRIVING_ROW}>{children}</motion.li>;
}
