import "./back-link.css";
import { SCREEN_BACK, ScreenLink } from "./screen-transition";

type FixedBackLinkDestination = "ホーム" | "設定" | "AI結果の一覧" | "園の共有";

export type BackLinkTarget =
  | { readonly destination: FixedBackLinkDestination }
  | { readonly destination: "AI結果の詳細"; readonly to: string };

const FIXED_BACK_LINK_PATHS: { readonly [Destination in FixedBackLinkDestination]: string } = {
  ホーム: "/",
  設定: "/settings",
  AI結果の一覧: "/runs",
  園の共有: "/shared",
};

function backLinkPath(target: BackLinkTarget): string {
  return target.destination === "AI結果の詳細" ? target.to : FIXED_BACK_LINK_PATHS[target.destination];
}

export function BackLink(target: BackLinkTarget) {
  return <ScreenLink className="back-link" to={backLinkPath(target)} transition={SCREEN_BACK}>← {target.destination}へ戻る</ScreenLink>;
}
