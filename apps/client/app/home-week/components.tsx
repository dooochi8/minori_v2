import "./styles.css";

import { useState } from "react";

import type { AiRunHistoryPage } from "../ai-results/model";
import type { HomeHistoryView } from "../home-history";
import { systemNow } from "../platform/system-now";
import { countOf, homeWeek, WEEKDAYS, type HomeWeek, type ResultCount, type WeekDay } from "./model";

export function HomeWeekCard({ history }: { readonly history: HomeHistoryView }) {
  return history.kind === "ready" ? <CountedWeek page={history.page} /> : <HomeWeekPanel view={history} />;
}

function CountedWeek({ page }: { readonly page: AiRunHistoryPage }) {
  const [countedAt] = useState(systemNow);
  return <HomeWeekPanel view={{ kind: "ready", week: homeWeek(page, countedAt) }} />;
}

export type HomeWeekView = Readonly<{ kind: "loading" | "error" }> | Readonly<{ kind: "ready"; week: HomeWeek }>;

export function HomeWeekPanel({ view }: { readonly view: HomeWeekView }) {
  const week = view.kind === "ready" ? view.week : null;
  return (
    <section className="home-week" data-lit={week !== null && countOf(week.today) > 0} aria-labelledby="home-week-title" aria-busy={view.kind === "loading"}>
      <h2 id="home-week-title">今週できたAI結果</h2>
      <p className="home-week__total">
        {week === null ? <span className="home-week__number" aria-hidden="true">-</span> : (
          <><span className="home-week__number">{week.total.count}</span><span className="home-week__unit">件{orMore(week.total)}</span></>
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

function orMore({ kind }: ResultCount): string {
  return kind === "atLeast" ? "以上" : "";
}

function weekNote({ total, today }: HomeWeek): string {
  if (today.kind === "unknown") return "きょうの分はまだ数えていません";
  if (today.count > 0) return `きょう +${today.count}${orMore(today)}`;
  return total.count > 0 ? "きょうはこれからです" : "今週はこれからです";
}

function noteOf(view: HomeWeekView): string {
  switch (view.kind) {
    case "loading": return "数えています…";
    case "error": return "いまは数えられません";
    case "ready": return weekNote(view.week);
  }
}

function dayLabel({ weekday, timing, completed }: WeekDay): string {
  if (timing === "future" && countOf(completed) === 0) return `${weekday}曜日、これから`;
  return completed.kind === "unknown" ? `${weekday}曜日、数えていません` : `${weekday}曜日、${completed.count}件${orMore(completed)}`;
}

function Day({ day }: { readonly day: WeekDay }) {
  const count = countOf(day.completed);
  return (
    <li data-timing={day.timing} data-lit={count > 0} aria-current={day.timing === "today" ? "date" : undefined}>
      <span className="home-week__sun" aria-hidden="true">{count > 0 ? count : null}</span>
      <span aria-hidden="true">{day.weekday}</span>
      <span className="sr-only">{dayLabel(day)}</span>
    </li>
  );
}
