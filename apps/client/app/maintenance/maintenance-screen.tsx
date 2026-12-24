import { BrandLink } from "../brand-mark";
import { PhraseText } from "../phrase-text";

export function MaintenanceScreen({ onRetry }: { onRetry: () => void }) {
  return (
    <main className="session-entry" aria-labelledby="maintenance-title" data-maintenance="closed">
      <section className="session-entry__card">
        <BrandLink size="compact" />
        <h1 id="maintenance-title"><PhraseText phrases={["ただいま", "メンテナンス", "中です"]} /></h1>
        <p role="status">復旧の作業のため、表示と保存を一時的に止めています。</p>
        <p>作業が終わると、これまでどおり使えます。しばらくしてから、もう一度確認してください。</p>
        <button type="button" onClick={onRetry}>もう一度確認する</button>
        <a className="text-link" href="/support">サポートを開く</a>
      </section>
    </main>
  );
}
