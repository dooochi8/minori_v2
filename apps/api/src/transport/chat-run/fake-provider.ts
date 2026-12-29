import { wait } from "../../platform/scheduler.js";

const PIECE_INTERVAL_MS = 500;
const LAST_SENTENCE = "これで終わりです。";

export function fakeReply(seconds: number): string {
  const sentences = Array.from({ length: seconds }, (_, index) => `${index + 1}つ目の文です👩‍🏫🌱。`);
  return [...sentences, LAST_SENTENCE].join("");
}

export async function* streamFakeReply(seconds: number): AsyncGenerator<string> {
  const reply = fakeReply(seconds);
  const pieces = (seconds * 1_000) / PIECE_INTERVAL_MS;
  for (let piece = 0; piece < pieces; piece += 1) {
    await wait(PIECE_INTERVAL_MS);
    yield reply.slice(Math.floor((reply.length * piece) / pieces), Math.floor((reply.length * (piece + 1)) / pieces));
  }
}
