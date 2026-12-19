import type { MouseEvent, ReactNode } from "react";
import { NavLink, type NavLinkProps } from "react-router";

type ScreenTransition = "forward" | "back" | "open-app";

type ScreenLinkProps = Omit<NavLinkProps, "viewTransition" | "className" | "style" | "children" | "end"> & {
  readonly className?: string;
  readonly children: ReactNode;
  readonly transition: ScreenTransition;
};

const OPENING_CLASS = "screen-link--opening";

function opensInPlace(event: MouseEvent<HTMLAnchorElement>): boolean {
  return !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

export function ScreenLink({ transition, className, onClick, ...props }: ScreenLinkProps) {
  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    if (opensInPlace(event)) document.documentElement.dataset.screenTransition = transition;
  }
  function classFor({ isTransitioning }: { readonly isTransitioning: boolean }): string | undefined {
    if (transition !== "open-app" || !isTransitioning) return className;
    return className ? `${className} ${OPENING_CLASS}` : OPENING_CLASS;
  }
  return <NavLink {...props} end viewTransition className={classFor} onClick={handleClick} />;
}
