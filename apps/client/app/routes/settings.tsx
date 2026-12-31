import { ScreenLink } from "../screen-transition";
import { AppFrame, SessionEntry, SignOutButton } from "../app-shell";
import { AccountDeletionCard } from "../account-deletion/components";
import { AiKeySettingsCard } from "../ai-keys/components";
import { ConsentSettingsCard } from "../consent/components";
import { ExternalAiConsentSettingsCard } from "../consent/external-ai";
import { RetentionSettingsCard } from "../retention/components";
import { SupportAccessSettingsCard } from "../support-access/panel";
import { TwoFactorSettingsCard } from "../two-factor/components";
import { useSession, useThemePreference } from "../app-shell-hooks";
import { ThemeOptions } from "../theme-options";
import { useGardens } from "../garden-hooks";
import { canManageAnyGarden, managesGarden, selectedGarden, selectedManagedGarden, selectedOwnedGarden } from "../garden-model";
import { MANAGER_ROLES_LABEL, ROLE_LABELS } from "../role-labels";

export function meta() {
  return [
    { title: "設定 | minori" },
    { name: "description", content: "minoriの表示とログイン状態の設定" },
  ];
}

export default function Settings() {
  const session = useSession();
  const { theme, setTheme } = useThemePreference();
  const gardens = useGardens({
    enabled: session.state.kind === "authenticated",
    identityKey: session.state.kind === "authenticated" ? session.state.session.user.id : "",
    onUnauthorized: session.refresh,
  });
  if (session.state.kind !== "authenticated") {
    return <SessionEntry {...session} />;
  }
  const gardenState = gardens.state;
  const currentGarden = selectedGarden(gardenState);
  const ownedGarden = selectedOwnedGarden(gardenState);
  const managedGarden = selectedManagedGarden(gardenState);

  return (
    <AppFrame
      active="settings"
      user={session.state.session.user}
      gardenState={gardenState}
      onUserAction={session.recordActivity}
    >
      <header className="settings-heading">
        <h1>設定</h1>
        <p>表示方法と、この端末のログイン状態、アカウントを管理します。</p>
      </header>

      <div className="settings-grid">
        {managedGarden ? (
          <AiKeySettingsCard key={`ai-keys:${managedGarden.id}`} organizationId={managedGarden.id} gardenName={managedGarden.name}
            accountEmail={session.state.session.user.email} onSessionRecheck={session.refresh} />
        ) : null}
        {canManageAnyGarden(gardenState) ? (
          <section className="settings-card" aria-labelledby="usage-settings-title">
            <div>
              <h2 id="usage-settings-title">園の利用状況</h2>
              <p>今月の利用額・残枠・原価の記録を確認できます。{MANAGER_ROLES_LABEL}向けの画面で、画像を止める額は{ROLE_LABELS.owner}が変えられます。</p>
              <ScreenLink className="secondary-button settings-card__link" to="/usage" transition="forward">利用状況を確認する</ScreenLink>
            </div>
          </section>
        ) : null}
        {ownedGarden ? (
          <RetentionSettingsCard key={ownedGarden.id} organizationId={ownedGarden.id} gardenName={ownedGarden.name} onSessionRecheck={session.refresh} />
        ) : null}
        <section className="settings-card" aria-labelledby="profile-title">
          <div>
            <h2 id="profile-title">プロフィール</h2>
            <dl className="profile-list">
              <div><dt>お名前</dt><dd>{session.state.session.user.name}</dd></div>
              <div><dt>メール</dt><dd>{session.state.session.user.email}</dd></div>
            </dl>
            <p className="settings-note">プロフィール編集は準備中です。</p>
          </div>
        </section>

        <section className="settings-card" aria-labelledby="theme-title">
          <div>
            <h2 id="theme-title">表示テーマ</h2>
            <ThemeOptions theme={theme} onChoose={(next) => {
              setTheme(next);
              void session.recordActivity();
            }} />
            <p className="settings-note">テーマ設定はこの端末に保存します。ログイン情報は、画面のプログラムからは読み取れない形でこのブラウザに保持します。</p>
          </div>
        </section>

        <TwoFactorSettingsCard key={session.state.session.user.id} onUnauthorized={session.refresh} />

        <ConsentSettingsCard userId={session.state.session.user.id} onSignedOut={session.markSignedOut} onSessionExpired={session.markSessionExpired} />

        <ExternalAiConsentSettingsCard userId={session.state.session.user.id} onUnauthorized={session.refresh} />

        <section className="settings-card" aria-labelledby="support-settings-title">
          <div>
            <h2 id="support-settings-title">サポート</h2>
            <p>問い合わせ先のメールアドレスと返答の目安、メールに書いてほしいことを確認できます。</p>
            <ScreenLink className="secondary-button settings-card__link" to="/support" transition="forward">サポートを開く</ScreenLink>
          </div>
        </section>

        {currentGarden ? (
          <SupportAccessSettingsCard key={`support-access:${currentGarden.id}`} organizationId={currentGarden.id} gardenName={currentGarden.name}
            managed={managesGarden(currentGarden)} />
        ) : null}

        <section className="settings-card settings-card--danger" aria-labelledby="session-settings-title">
          <div>
            <h2 id="session-settings-title">ログアウト</h2>
            <p>このブラウザからログアウトします。他の端末のログイン状態には影響しません。</p>
            <SignOutButton onSignedOut={session.markSignedOut} />
          </div>
        </section>

        <AccountDeletionCard
          key={`deletion:${session.state.session.user.id}`}
          userId={session.state.session.user.id}
          onSignedOut={session.markSignedOut}
          onSessionExpired={session.markSessionExpired}
          signOut={<SignOutButton onSignedOut={session.markSignedOut} />}
        />
      </div>
    </AppFrame>
  );
}
