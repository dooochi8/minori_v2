import type { Core6FeatureId } from "@minori/contracts";

import { LineIcon } from "../line-icon.js";
import type { HomeFavoritesState } from "./hooks.js";
import type { FavoriteAppIds, MoveDirection } from "./model.js";

export type FavoriteControl = MoveDirection | "toggle";

export function favoriteControlId(id: Core6FeatureId, control: FavoriteControl): string {
  return `home-favorite-${id}-${control}`;
}

const MOVE_LABEL: Readonly<Record<MoveDirection, string>> = { earlier: "前へ", later: "後ろへ" };

type FavoritesStatusLine = Readonly<{ message: string; tone: "warn" | "error" | undefined }>;

function favoritesStatusLine(state: HomeFavoritesState): FavoritesStatusLine {
  if (state.kind === "failed") return { message: "お気に入りを読み込めませんでした。いつもの並びで表示しています。", tone: "warn" };
  if (state.kind === "ready" && state.save === "failed") return { message: "お気に入りを保存できませんでした。もう一度お試しください。", tone: "error" };
  return { message: "", tone: undefined };
}

export function HomeFavoritesStatus({ state }: { readonly state: HomeFavoritesState }) {
  const { message, tone } = favoritesStatusLine(state);
  return <p className="home-favorites__status" role="status" data-tone={tone}>{message}</p>;
}

export function FavoriteControls(props: {
  readonly app: Readonly<{ id: Core6FeatureId; name: string }>;
  readonly favorites: FavoriteAppIds;
  readonly state: HomeFavoritesState;
  readonly onToggle: (id: Core6FeatureId) => void;
  readonly onMove: (id: Core6FeatureId, direction: MoveDirection) => void;
}) {
  const { app, favorites, state } = props;
  if (state.kind === "failed") return null;
  const busy = state.kind !== "ready" || state.save === "saving";
  const index = favorites.indexOf(app.id);
  const favorite = index >= 0;
  const blocked = (direction: MoveDirection) =>
    busy || (direction === "earlier" ? index <= 0 : index >= favorites.length - 1);
  return (
    <div className="home-favorite">
      <button
        type="button"
        id={favoriteControlId(app.id, "toggle")}
        className="home-favorite__toggle"
        aria-pressed={favorite}
        aria-disabled={busy}
        aria-label={`${app.name}をお気に入り`}
        onClick={() => { if (!busy) props.onToggle(app.id); }}
      >
        <LineIcon name="favorite" filled={favorite} />
        お気に入り
      </button>
      {favorite ? (
        <div className="home-favorite__order" role="group" aria-label={`${app.name}の並び順`}>
          {(["earlier", "later"] as const).map((direction) => (
            <button
              type="button"
              key={direction}
              id={favoriteControlId(app.id, direction)}
              className="home-favorite__move"
              aria-disabled={blocked(direction)}
              aria-label={`${app.name}を${MOVE_LABEL[direction]}移動`}
              onClick={() => { if (!blocked(direction)) props.onMove(app.id, direction); }}
            >
              {MOVE_LABEL[direction]}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
