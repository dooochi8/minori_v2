import { errorBody, NO_STORE_HEADERS } from "../../auth-http.js";
import { parseMaintenanceMode } from "../../maintenance.js";
import { systemClock } from "../../platform/clock.js";
import { errorName } from "../../platform/failure.js";
import { fakeReply, streamFakeReply } from "./fake-provider.js";
import { parseCursor, readPartial } from "./partial.js";
import { parseTrialPlan, requestedTrial, TRIAL_DATABASE_CALLS, type TrialRecord } from "./trial-record.js";

const RECORD_KEY = "trial";
const PROVIDER_SENDS_KEY = "provider_sends";
const KEEP_FINISHED_MS = 60 * 60 * 1_000;
const CPU_LOAD_ROUNDS = 100_000_000;

function burnCpu(): number {
  let value = 1;
  for (let round = 0; round < CPU_LOAD_ROUNDS; round += 1) value = (Math.imul(value, 1_103_515_245) + 12_345) | 0;
  return value;
}

function refused(status: 400 | 404 | 409, code: string, message: string): Response {
  return Response.json(errorBody(code, message), { status, headers: NO_STORE_HEADERS });
}

export class ChatRunTrial implements DurableObject {
  readonly #storage: DurableObjectStorage;
  readonly #bindings: CloudflareBindings;
  #text: string | undefined;

  constructor(state: DurableObjectState, bindings: CloudflareBindings) {
    this.#storage = state.storage;
    this.#bindings = bindings;
  }

  async fetch(request: Request): Promise<Response> {
    return request.method === "PUT"
      ? this.#start(await request.json())
      : this.#partial(new URL(request.url).searchParams.get("cursor"));
  }

  async alarm(): Promise<void> {
    const record = await this.#read();
    if (record === undefined) return;
    if (record.status === "preparing") await this.#run(record);
    else if (record.status === "writing") await this.#finish(record, "unknown");
    else {
      this.#text = undefined;
      await this.#storage.deleteAll();
    }
  }

  #read(): Promise<TrialRecord | undefined> {
    return this.#storage.get<TrialRecord>(RECORD_KEY);
  }

  async #start(body: unknown): Promise<Response> {
    const plan = parseTrialPlan(body);
    if (plan === null) return refused(400, "INVALID_CHAT_RUN_TRIAL", "秒数と CPU の負荷の指定を確認してください。");
    const existing = await this.#read();
    if (existing !== undefined) return this.#respond(existing, 0);
    const now = systemClock.epochMs();
    const record = requestedTrial(plan, new Date(now).toISOString());
    await Promise.all([this.#storage.put(RECORD_KEY, record), this.#storage.setAlarm(now)]);
    return this.#respond(record, 0);
  }

  async #partial(cursorText: string | null): Promise<Response> {
    const cursor = parseCursor(cursorText);
    if (cursor === null) return refused(400, "INVALID_CHAT_RUN_CURSOR", "受け取り済みの位置を確認してください。");
    const record = await this.#read();
    if (record === undefined) return refused(404, "CHAT_RUN_TRIAL_NOT_FOUND", "この試しは見つかりません。");
    const interrupted = record.status === "writing" && this.#text === undefined;
    return this.#respond(interrupted ? await this.#finish(record, "unknown") : record, cursor);
  }

  async #respond(record: TrialRecord, cursor: number): Promise<Response> {
    const providerSends = await this.#providerSends();
    const partial = this.#text === undefined ? { kind: "ok" as const, text: "", nextCursor: cursor } : readPartial(this.#text, cursor);
    if (partial.kind === "unusable_cursor") return refused(409, "CHAT_RUN_CURSOR_UNUSABLE", "受け取り済みの位置から続きを返せません。");
    return Response.json({
      text: partial.text,
      next_cursor: partial.nextCursor,
      status: record.status,
      trial: {
        seconds: record.seconds,
        cpu_load: record.cpuLoad,
        provider_sends: providerSends,
        database_calls: record.databaseCalls,
        reply_length: fakeReply(record.seconds).length,
        written_length: record.writtenLength,
        requested_at: record.requestedAt,
        started_at: record.startedAt,
        finished_at: record.finishedAt,
        object_version: this.#bindings.CF_VERSION_METADATA.id,
      },
    }, { headers: NO_STORE_HEADERS });
  }

  async #providerSends(): Promise<number> {
    return await this.#storage.get<number>(PROVIDER_SENDS_KEY) ?? 0;
  }

  async #run(requested: TrialRecord): Promise<void> {
    let record: TrialRecord = { ...requested, startedAt: systemClock.isoString() };
    const callDatabase = async (times: number) => {
      for (let call = 0; call < times; call += 1) {
        record = { ...record, databaseCalls: record.databaseCalls + 1 };
        await this.#bindings.DB.prepare("SELECT 1 AS reachable").first();
      }
    };
    try {
      await callDatabase(TRIAL_DATABASE_CALLS.beforeSending);
      if (parseMaintenanceMode(this.#bindings.MAINTENANCE_MODE) === "closed") {
        await this.#finish(record, "failed");
        return;
      }
      this.#text = "";
      record = { ...record, status: "writing" };
      await this.#storage.put(RECORD_KEY, record);
      await this.#storage.put(PROVIDER_SENDS_KEY, await this.#providerSends() + 1);
      for await (const piece of streamFakeReply(record.seconds)) this.#text += piece;
      record = { ...record, writtenLength: this.#text.length };
      await callDatabase(TRIAL_DATABASE_CALLS.afterReply);
      if (record.cpuLoad) burnCpu();
      await this.#finish(record, "succeeded");
    } catch (error) {
      console.warn(JSON.stringify({ event: "chat_run_trial_failed", error: errorName(error) }));
      await this.#finish(record, record.status === "writing" ? "unknown" : "failed");
    }
  }

  async #finish(record: TrialRecord, status: "succeeded" | "failed" | "unknown"): Promise<TrialRecord> {
    const now = systemClock.epochMs();
    const finished: TrialRecord = { ...record, status, finishedAt: new Date(now).toISOString() };
    if (status !== "succeeded") this.#text = undefined;
    await Promise.all([this.#storage.put(RECORD_KEY, finished), this.#storage.setAlarm(now + KEEP_FINISHED_MS)]);
    return finished;
  }
}
