import "./styles.css";

import { useId, useState } from "react";

import type { HomeApp } from "../home-ai-status";
import { LineIcon, StrokeIcon } from "../line-icon";
import { ScreenLink } from "../screen-transition";

export type QuickApp = HomeApp & Readonly<{ href: string }>;

export const QUICK_APPS_PER_ROW = 4;

function QuickTiles({ apps }: { readonly apps: readonly QuickApp[] }) {
  return (
    <ul className="home-quick__row">
      {apps.map((app) => (
        <li key={app.id}>
          <ScreenLink className="home-quick__app" to={app.href} transition="forward">
            <span className="home-quick__icon" data-ai-app={app.id}><LineIcon name={app.id} /></span>
            <span className="home-quick__name">{app.name}</span>
          </ScreenLink>
        </li>
      ))}
    </ul>
  );
}

export function HomeQuickApps({ apps }: { readonly apps: readonly QuickApp[] }) {
  const [expanded, setExpanded] = useState(false);
  const moreId = useId();
  const first = apps.slice(0, QUICK_APPS_PER_ROW);
  const more = apps.slice(QUICK_APPS_PER_ROW, QUICK_APPS_PER_ROW * 2);
  if (first.length === 0) return null;
  return (
    <section className="home-quick" aria-labelledby="home-quick-title">
      <div className="home-quick__heading">
        <h2 id="home-quick-title">すぐ使う</h2>
        {more.length === 0 ? null : (
          <button type="button" className="home-quick__toggle" aria-expanded={expanded} aria-controls={moreId} onClick={() => setExpanded((shown) => !shown)}>
            {expanded ? "とじる" : "もっと見る"}
            <StrokeIcon className="home-quick__chevron" d="M6 9.5l6 6 6-6" />
          </button>
        )}
      </div>
      <QuickTiles apps={first} />
      {more.length === 0 ? null : (
        <div className="home-quick__more" id={moreId} data-expanded={expanded} inert={!expanded}>
          <QuickTiles apps={more} />
        </div>
      )}
    </section>
  );
}
