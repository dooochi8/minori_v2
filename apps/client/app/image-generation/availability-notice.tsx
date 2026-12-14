import type { ImageAvailability, ImageFeatureId } from "./model";
import "./styles.css";

const FEATURE_NAMES: Readonly<Record<ImageFeatureId, string>> = { nurie: "ぬりえ", illust: "イラスト" };

interface ImageAvailabilityNoticeProps {
  readonly featureId: ImageFeatureId;
  readonly availability: ImageAvailability;
  readonly onRetry: () => void;
}

export function ImageAvailabilityNotice({ featureId, availability, onRetry }: ImageAvailabilityNoticeProps) {
  if (availability === "unavailable") {
    return (
      <p className="image-availability-notice" role="status">
        <strong>{FEATURE_NAMES[featureId]}はまだ生成できません。</strong>入力と確認までは進められます。
      </p>
    );
  }
  if (availability === "error" || availability === "retrying") {
    const retrying = availability === "retrying";
    return (
      <div className="image-availability-notice image-availability-notice--retry" role="status">
        <p><strong>{retrying ? "生成できるか確認しています…" : "生成できるか確認できません。"}</strong></p>
        <button type="button" onClick={onRetry} aria-disabled={retrying}>利用状態を再確認</button>
      </div>
    );
  }
  return null;
}
