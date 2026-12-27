import { isCore6FeatureId, type Core6FeatureId } from "@minori/contracts";

export type LineIconName = Core6FeatureId | "all" | "favorite" | "document" | "inbox" | "alert" | "check";

const LINE_ICON_PATHS: Readonly<Record<LineIconName, string>> = {
  mail: "M4 5.5h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1ZM3.5 7l8.5 6 8.5-6",
  seisaku: "M9 7.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0ZM9 16.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0ZM8.6 9 20 18M8.6 15 20 6",
  nurie: "M14.5 4.5l5 5L9 20H4v-5L14.5 4.5ZM12.5 6.5l5 5",
  illust: "M4 4.5h16a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1ZM3 16l5-5 4 4 3-3 6 6M15.5 9h.01",
  unlimited: "M4 4.5h16a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-8.5L7 19.5v-4H4a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1Z",
  youroku: "M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM14 3v5h5M9 13h6M9 17h6",
  geki: "M3 5.5h5.5A3.5 3.5 0 0 1 12 9v11a2.5 2.5 0 0 0-2.5-2.5H3ZM21 5.5h-5.5A3.5 3.5 0 0 0 12 9v11a2.5 2.5 0 0 1 2.5-2.5H21Z",
  all: "M4 4h6v6H4ZM14 4h6v6h-6ZM4 14h6v6H4ZM14 14h6v6h-6Z",
  favorite: "M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9Z",
  document: "M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM14 3v5h5",
  inbox: "M3 13h5l1.5 2.5h5L16 13h5M5.5 5h13L21 13v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-5Z",
  alert: "M12 3.5l9.5 16.5h-19ZM12 10v4.5M12 17.5h.01",
  check: "M4.5 12.5l5 5 10-11",
};

export function featureIconName(featureId: string): Core6FeatureId | "document" {
  return isCore6FeatureId(featureId) ? featureId : "document";
}

type StrokeIconProps = { readonly d: string; readonly className: string; readonly icon?: string; readonly filled?: boolean };

export function StrokeIcon({ d, className, icon, filled = false }: StrokeIconProps) {
  return (
    <svg
      className={className}
      data-icon={icon}
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={d} />
    </svg>
  );
}

type LineIconProps =
  | { readonly name: "favorite"; readonly filled: boolean }
  | { readonly name: Exclude<LineIconName, "favorite"> };

export function LineIcon(props: LineIconProps) {
  const filled = props.name === "favorite" && props.filled;
  return <StrokeIcon d={LINE_ICON_PATHS[props.name]} className="line-icon" icon={props.name} filled={filled} />;
}
