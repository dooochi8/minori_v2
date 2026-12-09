import { Link } from "react-router";
import "./back-link.css";

export type BackLinkDestination = "ホーム" | "設定" | "AI結果の一覧" | "AI結果の詳細" | "園の共有";

export function BackLink({ to, destination }: { readonly to: string; readonly destination: BackLinkDestination }) {
  return <Link className="back-link" to={to}>← {destination}へ戻る</Link>;
}
