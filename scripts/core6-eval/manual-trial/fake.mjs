import path from "node:path";
import { isRecord } from "../../../packages/contracts/src/record.ts";
import { requireInput } from "../../cli-input.mjs";
import { isNonBlankText } from "../../text-value.mjs";
import { PAGE_HEADER } from "./prompts.mjs";
import { utf8Bytes, withoutSpaces } from "./search.mjs";

const isWords = (words) => Array.isArray(words) && words.every(isNonBlankText);

function parseReplies(value) {
  if (!isRecord(value) || !isRecord(value.words) || !Object.values(value.words).every(isWords)) throw new Error("words は「質問の id: 言葉の配列」の表にする");
  if (!isRecord(value.scans) || !Object.values(value.scans).every((text) => typeof text === "string")) throw new Error("scans は「画像の名前: 読み取った文字」の表にする");
  return value;
}

export function readReplies(directory) {
  return requireInput("偽の応答", path.join(directory, "fake-replies.json"), { kind: "json", parse: parseReplies });
}

function answerFromPrompt(prompt, evidence) {
  const headers = [...prompt.matchAll(PAGE_HEADER)];
  const cited = headers.flatMap((header, index) => {
    const body = prompt.slice(header.index + header[0].length, headers[index + 1]?.index);
    const place = evidence.find(({ quote }) => withoutSpaces(body).includes(withoutSpaces(quote)));
    return place === undefined ? [] : [{ text: `${place.quote}（偽の答え）`, page: Number(header[1]), quote: place.quote }];
  });
  return { found: cited.length > 0, sentences: cited.slice(0, 1) };
}

export function messageResponse(output, inputTokens) {
  return Response.json({
    type: "message", role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(output) }],
    usage: { input_tokens: inputTokens, output_tokens: utf8Bytes(JSON.stringify(output)), inference_geo: "global" },
  });
}

export function createFakeClaude(trial) {
  const replies = readReplies(trial.root);
  const replyTo = {
    rewrite: (id) => ({ words: replies.words[id] ?? [] }),
    answer: (id, prompt) => answerFromPrompt(prompt, trial.questions.find((question) => question.id === id).evidence),
    scan: (number) => ({ pages: trial.scanGroups[Number(number) - 1].images.map(({ name }, index) => ({ number: index + 1, text: replies.scans[name] ?? "" })) }),
  };
  return (name) => async (_url, { body }) => {
    const [kind, id] = name.split(":");
    const [{ content }] = JSON.parse(body).messages;
    const prompt = typeof content === "string" ? content : content.at(-1).text;
    return messageResponse(replyTo[kind](id, prompt), Math.ceil(prompt.length * 1.5));
  };
}
