import { isCore6FeatureId, type Core6FeatureId } from "@minori/contracts";

export type LineIconName = Core6FeatureId | "all" | "favorite" | "document" | "alert" | "check";

const LINE_ICON_PATHS: Readonly<Record<LineIconName, string>> = {
  mail: "M4 5.5h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1ZM3.5 7l8.5 6 8.5-6",
  seisaku: "M9 7.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0ZM9 16.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0ZM8.6 9 20 18M8.6 15 20 6",
  nurie: "M14.5 4.5l5 5L9 20H4v-5L14.5 4.5ZM12.5 6.5l5 5",
  illust: "M4 4.5h16a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1ZM3 16l5-5 4 4 3-3 6 6M15.5 9h.01",
  unlimited: "M4 4.5h16a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-8.5L7 19.5v-4H4a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1Z",
  youroku: "M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM14 3v5h5M9 13h6M9 17h6",
  geki: "M3 5.5h5.5A3.5 3.5 0 0 1 12 9v11a2.5 2.5 0 0 0-2.5-2.5H3ZM21 5.5h-5.5A3.5 3.5 0 0 0 12 9v11a2.5 2.5 0 0 1 2.5-2.5H21Z",
  otayori: "M4 4.5h13v14a1.5 1.5 0 0 0 1.5 1.5H5.5A1.5 1.5 0 0 1 4 18.5ZM17 9h3.5v9.5a1.5 1.5 0 0 1-3 0M7.5 8.5h6M7.5 12h6M7.5 15.5h3.5",
  denwa: "M6.5 3.5h3l1.5 4-2 1.5a11 11 0 0 0 6 6l1.5-2 4 1.5v3a2 2 0 0 1-2 2A15.5 15.5 0 0 1 4.5 5.5a2 2 0 0 1 2-2Z",
  hiyari: "M9 4.5H6a1 1 0 0 0-1 1V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V5.5a1 1 0 0 0-1-1h-3M9 3h6v3.5H9ZM12 10.5v4M12 17.5h.01",
  asobi: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM5.6 5.6c3.6 3.4 3.6 9.4 0 12.8M18.4 5.6c-3.6 3.4-3.6 9.4 0 12.8",
  hattatsu: "M12 21v-9M12 12C12 8 9 5.5 4 5.5 4 9.5 7 12 12 12ZM12 14.5c0-3.5 2.6-5.5 7.5-5.5 0 3.5-2.5 5.5-7.5 5.5ZM7 21h10",
  ehon: "M6.5 3.5H19v17H6.5A1.5 1.5 0 0 1 5 19V5a1.5 1.5 0 0 1 1.5-1.5ZM5 18.5A1.5 1.5 0 0 1 6.5 17H19M12.3 6.5l1.1 2.3 2.5.3-1.8 1.7.5 2.5-2.3-1.2-2.3 1.2.5-2.5-1.8-1.7 2.5-.3Z",
  kotoba: "M12 4c5 0 9 3.1 9 7s-4 7-9 7c-1 0-2-.1-2.9-.4L5 20l.6-3.7C4 15 3 13.1 3 11c0-3.9 4-7 9-7ZM12 14.4l-2.9-2.8a1.8 1.8 0 0 1 2.9-2 1.8 1.8 0 0 1 2.9 2Z",
  all: "M4 4h6v6H4ZM14 4h6v6h-6ZM4 14h6v6H4ZM14 14h6v6h-6Z",
  favorite: "M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9Z",
  document: "M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM14 3v5h5",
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
