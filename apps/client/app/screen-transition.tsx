import type { Core6FeatureId } from "@minori/contracts";
import type { MouseEvent } from "react";
import { Link, type LinkProps } from "react-router";

import { usePrefersReducedMotion } from "./platform/use-prefers-reduced-motion";

export type ScreenTransition =
  | { readonly kind: "forward" }
  | { readonly kind: "back" }
  | { readonly kind: "open-app"; readonly app: Core6FeatureId };

export function markScreenTransition(transition: ScreenTransition): void {
  const { dataset } = document.documentElement;
  dataset.screenTransition = transition.kind;
  if (transition.kind === "open-app") dataset.screenSource = transition.app;
  else delete dataset.screenSource;
}

export type ScreenLinkProps = Omit<LinkProps, "viewTransition"> & {
  readonly transition: ScreenTransition;
};

export function ScreenLink({ transition, onClick, ...props }: ScreenLinkProps) {
  const reducedMotion = usePrefersReducedMotion();
  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    if (!event.defaultPrevented) markScreenTransition(transition);
  }
  return <Link {...props} viewTransition={!reducedMotion} onClick={handleClick} />;
}

export const SCREEN_FORWARD: ScreenTransition = { kind: "forward" };
export const SCREEN_BACK: ScreenTransition = { kind: "back" };
