import type { ImageAvailability } from "./model";
import "./styles.css";

interface ImageAvailabilityNoticeProps {
  readonly feature: string;
  readonly availability: ImageAvailability;
  readonly onRetry: () => void;
}

export function ImageAvailabilityNotice({ feature, availability, onRetry }: ImageAvailabilityNoticeProps) {
  if (availability === "unavailable") {
    return (
      <p className="image-availability-notice" role="status">
        <strong>{feature}はまだ生成できません。</strong>入力と確認までは進められます。
      </p>
    );
  }
  if (availability === "error") {
    return (
      <div className="image-availability-notice" role="status">
        <p><strong>生成できるか確認できません。</strong>接続を確かめて、もう一度確認してください。</p>
        <button type="button" onClick={onRetry}>利用状態を再確認</button>
      </div>
    );
  }
  return null;
}
