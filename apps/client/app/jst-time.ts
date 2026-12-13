const JST_DATE_TIME = new Intl.DateTimeFormat("ja-JP", {
  year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Tokyo",
});

export function formatJstDateTime(value: string): string {
  return JST_DATE_TIME.format(new Date(value));
}
