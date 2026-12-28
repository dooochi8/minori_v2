import { Link } from "react-router";

import type { AiKeyBlock } from "../garden-model";
import { AI_KEY_SETTINGS_PATH, aiKeyBlockCopy } from "./copy";
import "./styles.css";

export function AiKeyBlockNotice({ block }: { readonly block: AiKeyBlock | null }) {
  if (block === null) return null;
  const { title, message, link } = aiKeyBlockCopy[block];
  return (
    <div className="ai-key-block" role="status">
      <p><strong>{title}</strong>{message}</p>
      {link === null ? null : <Link to={AI_KEY_SETTINGS_PATH}>{link}</Link>}
    </div>
  );
}
