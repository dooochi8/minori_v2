import "../garden-applications/styles.css";

import { AppFrame, SessionEntry } from "../app-shell";
import { useSession } from "../app-shell-hooks";
import { GardenApplicationPanel } from "../garden-applications/components";
import { useGardens } from "../garden-hooks";
import { PhraseText } from "../phrase-text";

export function meta() {
  return [
    { title: "園の新設申請 | minori" },
    { name: "description", content: "minoriで自分の園を作るための申請" },
  ];
}

export default function GardenApplication() {
  const session = useSession();
  const gardens = useGardens({
    enabled: session.state.kind === "authenticated",
    identityKey: session.state.kind === "authenticated" ? session.state.session.user.id : "",
    onUnauthorized: session.refresh,
  });
  if (session.state.kind !== "authenticated") {
    return <SessionEntry state={session.state} refresh={session.refresh} />;
  }
  return (
    <AppFrame
      active="garden-application"
      user={session.state.session.user}
      gardenState={gardens.state}
      onUserAction={session.recordActivity}
    >
      <section className="garden-application" aria-labelledby="garden-application-title">
        <h1 id="garden-application-title"><PhraseText phrases={["園の", "新設申請"]} /></h1>
        <p className="garden-application__lede">招待を受けていなくても、自分の園を作る申請ができます。園は運営の承認後に使えるようになります。</p>
        <GardenApplicationPanel identityKey={session.state.session.user.id} onUnauthorized={session.refresh} />
      </section>
    </AppFrame>
  );
}
