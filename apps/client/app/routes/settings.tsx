import { Link } from "react-router";
import { AppFrame, SessionEntry, SignOutButton } from "../app-shell";
import { ConsentSettingsCard } from "../consent/components";
import { RetentionSettingsCard } from "../retention/components";
import { useSession, useThemePreference } from "../app-shell-hooks";
import type { ThemePreference } from "../app-shell-model";
import { useGardens } from "../garden-hooks";
import { shellGardenStatus } from "../garden-model";
import { MANAGER_ROLES_LABEL } from "../role-labels";

export function meta() {
  return [
    { title: "設定 | minori" },
    { name: "description", content: "minoriの表示とログイン状態の設定" },
  ];
}

const themes: Array<{ value: ThemePreference; label: string; description: string }> = [
  { value: "light", label: "ライト", description: "明るい背景で表示" },
  { value: "dark", label: "ダーク", description: "暗い背景で表示" },
  { value: "system", label: "システム", description: "端末の設定に合わせる" },
];

export default function Settings() {
  const session = useSession();
  const { theme, setTheme } = useThemePreference();
  const gardens = useGardens({
    enabled: session.state.kind === "authenticated",
    identityKey: session.state.kind === "authenticated" ? session.state.session.user.id : "",
    onUnauthorized: session.refresh,
  });
  if (session.state.kind !== "authenticated") {
    return <SessionEntry state={session.state} refresh={session.refresh} />;
  }
  const gardenState = gardens.state;
  const selectedGarden = gardenState.kind === "ready"
    ? gardenState.gardens.find((garden) => garden.id === gardenState.selectedGardenId)
    : undefined;
  const ownedGarden = selectedGarden?.role === "owner" ? selectedGarden : undefined;

  return (
    <AppFrame
      active="settings"
      user={session.state.session.user}
      gardenStatus={shellGardenStatus(gardens.state)}
      onUserAction={session.recordActivity}
    >
      <header className="settings-heading">
        <p className="eyebrow">PREFERENCES</p>
        <h1>設定</h1>
        <p>表示方法と、この端末のログイン状態を管理します。</p>
      </header>

      <div className="settings-grid">
        {gardens.state.kind === "ready" && gardens.state.gardens.some((garden) => garden.role === "owner" || garden.role === "admin") ? (
          <section className="settings-card" aria-labelledby="usage-settings-title">
            <p className="settings-card__icon" aria-hidden="true">枠</p>
            <div>
              <p className="step-label">USAGE</p>
              <h2 id="usage-settings-title">園の利用状況</h2>
              <p>当月のクレジット・残枠・原価の記録を確認できます。{MANAGER_ROLES_LABEL}向けの読み取り専用画面です。</p>
              <Link className="secondary-button settings-card__link" to="/usage">利用状況を確認する</Link>
            </div>
          </section>
        ) : null}
        {ownedGarden ? (
          <RetentionSettingsCard key={ownedGarden.id} organizationId={ownedGarden.id} gardenName={ownedGarden.name} onUnauthorized={session.refresh} />
        ) : null}
        <section className="settings-card" aria-labelledby="profile-title">
          <p className="settings-card__icon" aria-hidden="true">人</p>
          <div>
            <p className="step-label">ACCOUNT</p>
            <h2 id="profile-title">プロフィール</h2>
            <dl className="profile-list">
              <div><dt>お名前</dt><dd>{session.state.session.user.name}</dd></div>
              <div><dt>メール</dt><dd>{session.state.session.user.email}</dd></div>
            </dl>
            <p className="settings-note">プロフィール編集は準備中です。</p>
          </div>
        </section>

        <section className="settings-card" aria-labelledby="theme-title">
          <p className="settings-card__icon" aria-hidden="true">◐</p>
          <div>
            <p className="step-label">APPEARANCE</p>
            <h2 id="theme-title">表示テーマ</h2>
            <fieldset className="theme-options">
              <legend className="sr-only">表示テーマを選択</legend>
              {themes.map((option) => (
                <label className="theme-option" key={option.value}>
                  <input
                    type="radio"
                    name="theme"
                    value={option.value}
                    checked={theme === option.value}
                    onChange={() => {
                      setTheme(option.value);
                      void session.recordActivity();
                    }}
                  />
                  <span><strong>{option.label}</strong><small>{option.description}</small></span>
                </label>
              ))}
            </fieldset>
            <p className="settings-note">テーマ設定はこの端末に保存します。ログイン情報は、画面のプログラムからは読み取れない形でこのブラウザに保持します。</p>
          </div>
        </section>

        <ConsentSettingsCard userId={session.state.session.user.id} onSignedOut={session.markSignedOut} />

        <section className="settings-card settings-card--danger" aria-labelledby="session-settings-title">
          <p className="settings-card__icon" aria-hidden="true">↪</p>
          <div>
            <p className="step-label">SESSION</p>
            <h2 id="session-settings-title">ログアウト</h2>
            <p>このブラウザからログアウトします。他の端末のログイン状態には影響しません。</p>
            <SignOutButton onSignedOut={session.markSignedOut} />
          </div>
        </section>
      </div>
    </AppFrame>
  );
}
