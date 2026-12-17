import type { NavigationType } from "react-router";

export type NavDestination = "home" | "members" | "runs" | "shared" | "settings";

export type NavItem = {
  readonly id: NavDestination;
  readonly to: string;
  readonly label: string;
};

const HOME: NavItem = { id: "home", to: "/", label: "ホーム" };
const MEMBERS: NavItem = { id: "members", to: "/members", label: "園の管理" };
const RUNS: NavItem = { id: "runs", to: "/runs", label: "AI結果" };
const SHARED: NavItem = { id: "shared", to: "/shared", label: "園の共有" };
const SETTINGS: NavItem = { id: "settings", to: "/settings", label: "設定" };

export function navItems(canManageGarden: boolean): readonly NavItem[] {
  return canManageGarden ? [HOME, MEMBERS, RUNS, SHARED, SETTINGS] : [HOME, RUNS, SHARED, SETTINGS];
}

const DESTINATIONS: ReadonlySet<string> = new Set(navItems(true).map((item) => item.id));

export type NavOriginState = { readonly navOrigin: NavDestination };

export function navOriginState(origin: NavDestination): NavOriginState {
  return { navOrigin: origin };
}

function isNavDestination(value: unknown): value is NavDestination {
  return typeof value === "string" && DESTINATIONS.has(value);
}

export function readNavOrigin(state: unknown): NavDestination | null {
  if (typeof state !== "object" || state === null || !("navOrigin" in state)) return null;
  return isNavDestination(state.navOrigin) ? state.navOrigin : null;
}

export function navPillOffset({
  items,
  active,
  origin,
  navigationType,
}: {
  readonly items: readonly NavItem[];
  readonly active: string;
  readonly origin: NavDestination | null;
  readonly navigationType: NavigationType;
}): number {
  if (navigationType !== "PUSH" || origin === null) return 0;
  const to = items.findIndex((item) => item.id === active);
  const from = items.findIndex((item) => item.id === origin);
  return to < 0 || from < 0 ? 0 : from - to;
}

export type NavPillFrame = { readonly transform: string; readonly opacity: number };

export const NAV_PILL_REST: NavPillFrame = { transform: "translateX(0%)", opacity: 1 };
const NAV_PILL_FADE_IN: NavPillFrame = { transform: NAV_PILL_REST.transform, opacity: 0 };
const NAV_PILL_SLIDE_OPACITY = 0.6;

export function navPillStart(offset: number, reduceMotion: boolean): NavPillFrame | false {
  if (offset === 0) return false;
  if (reduceMotion) return NAV_PILL_FADE_IN;
  return { transform: `translateX(${offset * 100}%)`, opacity: NAV_PILL_SLIDE_OPACITY };
}
