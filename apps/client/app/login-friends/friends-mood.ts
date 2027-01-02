export type FriendsMood = "resting" | "watching" | "hiding" | "sending" | "delighted" | "puzzled";

export type Attention = "email" | "password" | "left" | "none";

export function friendsMood(attention: Attention, outsideFields: FriendsMood): FriendsMood {
  switch (attention) {
    case "email":
      return "watching";
    case "password":
      return "hiding";
    case "left":
      return outsideFields === "puzzled" ? "resting" : outsideFields;
    case "none":
      return outsideFields;
  }
}

const JST_HOUR = new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone: "Asia/Tokyo" });

export function greetingAt(now: Date): string {
  const hour = Number(JST_HOUR.format(now));
  if (hour >= 4 && hour < 11) return "おはよう";
  if (hour >= 11 && hour < 18) return "こんにちは";
  return "こんばんは";
}
