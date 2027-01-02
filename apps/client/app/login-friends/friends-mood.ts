export type FriendsMood = "resting" | "watching" | "hiding" | "sending" | "delighted" | "puzzled";

export type WatchedField = "email" | "password";

const MOOD_OF_FIELD: Readonly<Record<WatchedField, FriendsMood>> = { email: "watching", password: "hiding" };

export function friendsMood(field: WatchedField | null, outsideFields: FriendsMood): FriendsMood {
  return field === null ? outsideFields : MOOD_OF_FIELD[field];
}

const JST_HOUR = new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: "Asia/Tokyo" });

export function greetingAt(now: Date): string {
  const hour = Number(JST_HOUR.format(now));
  if (hour >= 4 && hour < 11) return "おはよう";
  if (hour >= 11 && hour < 18) return "こんにちは";
  return "こんばんは";
}
