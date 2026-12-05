import { useThemePreference } from "./app-shell-hooks";

export const RENDER_ERROR_TITLE = "問題が発生しました | minori";

export function RenderErrorScreen() {
  useThemePreference();
  return (
    <main className="session-entry" aria-labelledby="render-error-title">
      <title>{RENDER_ERROR_TITLE}</title>
      <section className="session-entry__card">
        <a className="brand brand--compact" href="/">minori</a>
        <p className="step-label">ERROR</p>
        <h1 id="render-error-title">問題が発生しました</h1>
        <p>画面を表示できませんでした。再読み込みしても直らないときは、ホームから開き直してください。</p>
        <div className="session-entry__actions">
          <button type="button" className="primary-link session-entry__reload" onClick={() => window.location.reload()}>再読み込み</button>
          <a className="secondary-link" href="/">ホームへ戻る</a>
        </div>
      </section>
    </main>
  );
}
