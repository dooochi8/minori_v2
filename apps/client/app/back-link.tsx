import { Link } from "react-router";
import "./back-link.css";

export function BackLink({ to, destination }: { readonly to: string; readonly destination: string }) {
  return <Link className="back-link" to={to}>← {destination}へ戻る</Link>;
}
