import { useState, type ReactNode } from "react";

import "./passing-status.css";

export function PassingStatus({
  occurrence,
  passing,
  children,
}: {
  readonly occurrence: object;
  readonly passing: boolean;
  readonly children: ReactNode;
}) {
  const [shown, setShown] = useState({ occurrence, count: 0 });
  if (shown.occurrence !== occurrence) setShown({ occurrence, count: shown.count + 1 });
  if (!passing) return children;
  return <span key={shown.count} className="passing-status">{children}</span>;
}
