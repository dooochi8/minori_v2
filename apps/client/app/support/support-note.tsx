import { SUPPORT_PATH } from "./contact";
import "./support-note.css";

export function SupportNote() {
  return <p className="support-note">困ったときは<a className="touch-target" href={SUPPORT_PATH}>サポート</a>へ</p>;
}
