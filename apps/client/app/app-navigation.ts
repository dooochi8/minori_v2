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

const DESTINATIONS: ReadonlySet<string> = new Set<NavDestination>(["home", "members", "runs", "shared", "settings"]);

export function navItems(canManageGarden: boolean): readonly NavItem[] {
  return canManageGarden ? [HOME, MEMBERS, RUNS, SHARED, SETTINGS] : [HOME, RUNS, SHARED, SETTINGS];
}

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
