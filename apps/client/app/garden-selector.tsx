import "./garden.css";

import { GardenApplicationEntry } from "./garden-applications/components";
import { type GardenState } from "./garden-model";
import { ROLE_LABELS } from "./role-labels";

export interface GardenSelectorProps {
  readonly state: GardenState;
  readonly onSelect: (gardenId: string) => void;
  readonly onRetry: () => void;
  readonly applicationIdentityKey?: string;
}

export function GardenSelector({ state, onSelect, onRetry, applicationIdentityKey }: GardenSelectorProps) {
  if (state.kind === "loading") {
    return (
      <section className="garden-panel garden-panel--compact" aria-label="所属する園">
        <div className="garden-panel__line" role="status" aria-live="polite">
          <span className="garden-panel__dot" aria-hidden="true" />
          <p>園情報を確認しています…</p>
        </div>
      </section>
    );
  }

  const selectedGarden = state.kind === "ready"
    ? state.gardens.find((garden) => garden.id === state.selectedGardenId)
    : undefined;

  if (selectedGarden !== undefined && state.kind === "ready" && state.gardens.length === 1) {
    return (
      <section className="garden-panel garden-panel--compact" aria-label="所属する園">
        <p className="garden-panel__line">
          <span className="garden-panel__label">表示中の園</span>
          <strong>{selectedGarden.name}</strong>
          <span>{ROLE_LABELS[selectedGarden.role]}</span>
        </p>
      </section>
    );
  }

  return (
    <section className="garden-panel" aria-labelledby="garden-panel-title">
      <div className="garden-panel__heading">
        <div>
          <h2 id="garden-panel-title">所属する園</h2>
        </div>
      </div>

      {state.kind === "unconnected" ? (
        <div className="garden-panel__status" role="status" aria-live="polite">
          <p>園情報の接続準備中です。現在はAI Appを実行できません。</p>
        </div>
      ) : null}

      {state.kind === "empty" ? (
        <div className="garden-panel__status" role="status" aria-live="polite">
          <p>現在所属している園はありません。招待を確認してください。</p>
          {applicationIdentityKey === undefined ? null : <GardenApplicationEntry identityKey={applicationIdentityKey} />}
        </div>
      ) : null}

      {state.kind === "failed" ? (
        <div className="garden-panel__status garden-panel__status--error" role="alert">
          <p>{state.message}</p>
          <button type="button" onClick={onRetry}>もう一度確認する</button>
        </div>
      ) : null}

      {state.kind === "ready" ? (
        <div className="garden-panel__content">
          <label className="garden-panel__field">
            <span>利用する園を選択</span>
            <select
              value={state.selectedGardenId}
              onChange={(event) => onSelect(event.currentTarget.value)}
            >
              {state.gardens.map((garden) => (
                <option key={garden.id} value={garden.id}>{garden.name}</option>
              ))}
            </select>
          </label>
          <div className="garden-panel__selected" aria-live="polite">
            <div>
              <strong>{selectedGarden?.name ?? "園を選択してください"}</strong>
              {selectedGarden ? <span>{ROLE_LABELS[selectedGarden.role]}</span> : null}
            </div>
            <small>表示中の園</small>
          </div>
        </div>
      ) : null}
    </section>
  );
}
