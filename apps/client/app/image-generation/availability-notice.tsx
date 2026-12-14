import { imageAvailabilityNotice } from "./copy";
import type { ImageAvailability, ImageFeatureId } from "./model";
import "./styles.css";

interface ImageAvailabilityNoticeProps {
  readonly featureId: ImageFeatureId;
  readonly availability: ImageAvailability;
  readonly onRetry: () => void;
}

export function ImageAvailabilityNotice({ featureId, availability, onRetry }: ImageAvailabilityNoticeProps) {
  const notice = imageAvailabilityNotice(featureId, availability);
  if (notice === null) return null;
  if (notice.layout === "message") {
    return (
      <p className="image-availability-notice" role="status">
        <strong>{notice.title}</strong>{notice.message}
      </p>
    );
  }
  return (
    <div className="image-availability-notice image-availability-notice--retry" role="status">
      <p><strong>{notice.title}</strong></p>
      <button type="button" onClick={onRetry} aria-disabled={availability === "retrying"}>{notice.retryButton}</button>
    </div>
  );
}
