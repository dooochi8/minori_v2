import type { RemainingGauge } from "./model";

const RING_CENTER = 18;
const RING_STROKE = 4;
const RING_RADIUS = RING_CENTER - RING_STROKE / 2;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const RING_BOX = `0 0 ${RING_CENTER * 2} ${RING_CENTER * 2}`;

export function RemainingRing({ gauge }: { readonly gauge: RemainingGauge }) {
  return (
    <div className="usage-ring" data-tone={gauge.tone}>
      <svg className="usage-ring__chart" viewBox={RING_BOX} width="56" height="56" focusable="false" aria-hidden="true">
        <circle className="usage-ring__track" cx={RING_CENTER} cy={RING_CENTER} r={RING_RADIUS} strokeWidth={RING_STROKE} />
        {gauge.share > 0 ? (
          <circle className="usage-ring__value" cx={RING_CENTER} cy={RING_CENTER} r={RING_RADIUS} strokeWidth={RING_STROKE}
            strokeDasharray={`${(gauge.share * RING_CIRCUMFERENCE).toFixed(2)} ${RING_CIRCUMFERENCE.toFixed(2)}`} />
        ) : null}
      </svg>
      <p className="usage-ring__label">{gauge.caption}<strong>{gauge.percentLabel}</strong></p>
    </div>
  );
}
