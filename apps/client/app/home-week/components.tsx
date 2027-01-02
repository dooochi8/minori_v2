import "./styles.css";

import { useState } from "react";

import type { AiRunHistoryState } from "../ai-results/hooks";
import { systemNow } from "../platform/system-now";
import { homeWeek, WEEKDAYS, type HomeWeek, type WeekDay } from "./model";

export function HomeWeekCard({ history }: { readonly history: AiRunHistoryState }) {
  const [openedAt] = useState(systemNow);
  return <HomeWeekPanel view={history.kind === "ready" ? { kind: "ready", week: homeWeek(history.page, openedAt) } : { kind: history.kind }} />;
}

export type HomeWeekView = Readonly<{ kind: "loading" | "error" }> | Readonly<{ kind: "ready"; week: HomeWeek }>;

export function HomeWeekPanel({ view }: { readonly view: HomeWeekView }) {
  const week = view.kind === "ready" ? view.week : null;
  return (
    <section className="home-week" data-lit={(week?.today ?? 0) > 0} aria-labelledby="home-week-title" aria-busy={view.kind === "loading"}>
      <h2 id="home-week-title">今週できたAI結果</h2>
      <p className="home-week__total">
        {week === null ? <span className="home-week__number" aria-hidden="true">-</span> : (
          <><span className="home-week__number">{week.total}</span><span className="home-week__unit">件{week.atLeast ? "以上" : ""}</span></>
        )}
      </p>
      <p className="home-week__note">{noteOf(view)}</p>
      <ol className="home-week__days" aria-hidden={week === null}>
        {week === null
          ? WEEKDAYS.map((weekday) => <li key={weekday}><span className="home-week__sun" /><span>{weekday}</span></li>)
          : week.days.map((day) => <Day day={day} key={day.date} />)}
      </ol>
    </section>
  );
}

function weekNote({ total, today }: HomeWeek): string {
  if (today === null) return "きょうの分はまだ数えていません";
  if (today > 0) return `きょう +${today}`;
  return total > 0 ? "きょうはこれからです" : "今週はこれからです";
}

function noteOf(view: HomeWeekView): string {
  switch (view.kind) {
    case "loading": return "数えています…";
    case "error": return "いまは数えられません";
    case "ready": return weekNote(view.week);
  }
}

function dayLabel(day: WeekDay): string {
  if (day.timing === "future") return `${day.weekday}曜日、これから`;
  return day.completed === null ? `${day.weekday}曜日、数えていません` : `${day.weekday}曜日、${day.completed}件`;
}

function Day({ day }: { readonly day: WeekDay }) {
  const lit = day.completed !== null && day.completed > 0;
  return (
    <li data-timing={day.timing} data-lit={lit} aria-current={day.timing === "today" ? "date" : undefined}>
      <span className="home-week__sun" aria-hidden="true">{lit ? day.completed : null}</span>
      <span aria-hidden="true">{day.weekday}</span>
      <span className="sr-only">{dayLabel(day)}</span>
    </li>
  );
}
