const RING_CENTER = 18;
const RING_RADIUS = 15;
const RING_PATH_LENGTH = 100;
const LOW_SHARE = 0.2;

export function remainingShare(remaining: number, limit: number): number {
  if (limit <= 0) return 0;
  return Math.min(1, Math.max(0, remaining / limit));
}

export function formatRemainingShare(remaining: number, limit: number): string {
  const share = remainingShare(remaining, limit);
  const percent = Math.floor(share * 100);
  return share > 0 && percent === 0 ? "1%未満" : `${percent}%`;
}

export function RemainingRing({ remaining, limit }: { readonly remaining: number; readonly limit: number }) {
  const share = remainingShare(remaining, limit);
  return (
    <div className="usage-ring" data-low={share <= LOW_SHARE || undefined}>
      <svg className="usage-ring__chart" viewBox="0 0 36 36" width="56" height="56" focusable="false" aria-hidden="true">
        <circle className="usage-ring__track" cx={RING_CENTER} cy={RING_CENTER} r={RING_RADIUS} />
        {share > 0 ? (
          <g transform={`rotate(-90 ${RING_CENTER} ${RING_CENTER})`}>
            <circle className="usage-ring__value" cx={RING_CENTER} cy={RING_CENTER} r={RING_RADIUS}
              pathLength={RING_PATH_LENGTH} strokeDasharray={`${share * RING_PATH_LENGTH} ${RING_PATH_LENGTH}`} />
          </g>
        ) : null}
      </svg>
      <p className="usage-ring__label">残り<strong>{formatRemainingShare(remaining, limit)}</strong></p>
    </div>
  );
}
