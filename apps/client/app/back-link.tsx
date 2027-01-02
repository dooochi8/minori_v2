import "./back-link.css";
import { ScreenLink } from "./screen-transition";

type FixedBackLinkDestination = "ホーム" | "設定" | "園の共有";

export type BackLinkTarget =
  | { readonly destination: FixedBackLinkDestination }
  | { readonly destination: "AI結果の一覧" | "AI結果の詳細"; readonly to: string };

const FIXED_BACK_LINK_PATHS: { readonly [Destination in FixedBackLinkDestination]: string } = {
  ホーム: "/",
  設定: "/settings",
  園の共有: "/shared",
};

function backLinkPath(target: BackLinkTarget): string {
  return "to" in target ? target.to : FIXED_BACK_LINK_PATHS[target.destination];
}

export function BackLink(target: BackLinkTarget) {
  return <ScreenLink className="back-link" to={backLinkPath(target)} transition="back">← {target.destination}へ戻る</ScreenLink>;
}
