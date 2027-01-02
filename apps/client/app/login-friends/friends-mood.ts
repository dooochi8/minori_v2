export type FriendsMood = "resting" | "watching" | "hiding" | "sending" | "delighted" | "puzzled";

export type WatchedField = "email" | "password";

export type SignInMoment = "waiting" | "sending" | "verifying" | "accepted" | "failed";

const MOOD_OF_FIELD: Readonly<Record<WatchedField, FriendsMood>> = { email: "watching", password: "hiding" };

const MOOD_OF_MOMENT: Readonly<Record<SignInMoment, FriendsMood>> = {
  waiting: "resting",
  sending: "sending",
  verifying: "watching",
  accepted: "delighted",
  failed: "puzzled",
};

export function friendsMood(moment: SignInMoment, field: WatchedField | null): FriendsMood {
  return field === null ? MOOD_OF_MOMENT[moment] : MOOD_OF_FIELD[field];
}

const JST_HOUR = new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: "Asia/Tokyo" });

export function greetingAt(now: Date): string {
  const hour = Number(JST_HOUR.format(now));
  if (hour >= 4 && hour < 11) return "おはよう";
  if (hour >= 11 && hour < 18) return "こんにちは";
  return "こんばんは";
}
