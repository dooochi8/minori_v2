import http from "node:http";

export const RUN_EVENTS_PATH = /^\/api\/v1\/ai-runs\/([^/]+)\/events$/u;
const TERMINAL_EVENT_TYPES = Object.freeze(["completed", "failed", "cancelled"]);

export function splitSseFrames(body) {
  const frames = [];
  let rest = body;
  let separator = rest.indexOf("\n\n");
  while (separator >= 0) {
    frames.push(rest.slice(0, separator + 2));
    rest = rest.slice(separator + 2);
    separator = rest.indexOf("\n\n");
  }
  return { frames, rest };
}

function frameField(frame, name) {
  const prefix = `${name}: `;
  const line = frame.split("\n").find((candidate) => candidate.startsWith(prefix));
  return line === undefined ? null : line.slice(prefix.length);
}

export function frameSequence(frame) {
  const id = frameField(frame, "id");
  return id === null ? null : Number(id);
}

export function frameType(frame) {
  return frameField(frame, "event");
}

export function eventsRequest(url) {
  const match = RUN_EVENTS_PATH.exec(url.pathname);
  if (match === null) return null;
  const cursor = url.searchParams.get("cursor");
  return { runId: decodeURIComponent(match[1]), cursor: cursor === null ? 0 : Number(cursor) };
}

const deliver = (frame) => ({ write: frame, delivered: true, cut: false });
const half = (frame) => frame.slice(0, Math.max(1, Math.floor(frame.length / 2)));

const FAULT_PLANS = Object.freeze({
  pass: { beforeResponse: false, beforeFrames: () => false, frame: deliver, cutsAtEnd: false },
  "reset-before-response": { beforeResponse: true },
  "reset-after-frames": {
    beforeResponse: false,
    beforeFrames: (fault) => fault.frames === 0,
    frame: (frame, deliveredCount, fault) => ({ write: frame, delivered: true, cut: deliveredCount + 1 >= fault.frames }),
    cutsAtEnd: true,
  },
  "reset-mid-terminal": {
    beforeResponse: false,
    beforeFrames: () => false,
    frame: (frame) => TERMINAL_EVENT_TYPES.includes(frameType(frame)) ? { write: half(frame), delivered: false, cut: true } : deliver(frame),
    cutsAtEnd: true,
  },
});

export function cutsBeforeResponse(fault) {
  const plan = FAULT_PLANS[fault.kind];
  if (plan === undefined) throw new Error(`中継が知らない切断の種類: ${fault.kind}`);
  return plan.beforeResponse;
}

export function createFramePlayer(fault) {
  if (cutsBeforeResponse(fault)) throw new Error(`${fault.kind} は応答の前に切るので本文を作らない`);
  const plan = FAULT_PLANS[fault.kind];
  const delivered = [];
  return {
    cutsBeforeFrames: plan.beforeFrames(fault),
    delivered,
    push(frame) {
      const step = plan.frame(frame, delivered.length, fault);
      if (step.delivered) delivered.push(frameSequence(frame));
      return { write: step.write, cut: step.cut };
    },
    finish: () => ({ cut: plan.cutsAtEnd, applied: !plan.cutsAtEnd }),
  };
}

export function playFrames(fault, frames) {
  const player = createFramePlayer(fault);
  if (player.cutsBeforeFrames) return { writes: [], delivered: [], cut: true, applied: true };
  const writes = [];
  for (const frame of frames) {
    const step = player.push(frame);
    writes.push(step.write);
    if (step.cut) return { writes, delivered: [...player.delivered], cut: true, applied: true };
  }
  return { writes, delivered: [...player.delivered], ...player.finish() };
}

function upstreamRequest(request, url) {
  const headers = { ...request.headers, host: url.host };
  delete headers["proxy-connection"];
  return http.request({ host: url.hostname, port: url.port, method: request.method, path: `${url.pathname}${url.search}`, headers });
}

function closingHeaders(headers) {
  const copy = { ...headers, connection: "close" };
  delete copy["keep-alive"];
  return copy;
}

function pipeThrough(request, response, url) {
  const upstream = upstreamRequest(request, url);
  upstream.on("response", (answer) => {
    response.writeHead(answer.statusCode ?? 502, closingHeaders(answer.headers));
    answer.pipe(response);
  });
  upstream.on("error", () => response.destroy());
  request.pipe(upstream);
}

function resetSocket(socket) {
  if (socket?.destroyed === false) socket.resetAndDestroy();
}

export const CUT_AFTER_DATA_MS = 50;

async function cutBody(socket) {
  await new Promise((resolve) => { setTimeout(resolve, CUT_AFTER_DATA_MS); });
  if (socket?.destroyed === false) socket.destroy();
}

function write(response, chunk) {
  if (response.destroyed) return Promise.resolve(false);
  return new Promise((resolve) => { response.write(chunk, (error) => resolve(error == null)); });
}

async function faultEvents(request, response, url, fault) {
  if (cutsBeforeResponse(fault)) {
    request.resume();
    resetSocket(request.socket);
    return { status: null, delivered: [], applied: true };
  }
  const upstream = upstreamRequest(request, url);
  request.pipe(upstream);
  const answer = await new Promise((resolve, reject) => {
    upstream.on("response", resolve);
    upstream.on("error", reject);
  });
  const status = answer.statusCode ?? null;
  const headers = closingHeaders(answer.headers);
  delete headers["content-length"];
  response.writeHead(status ?? 502, headers);
  response.flushHeaders();
  if (!(answer.headers["content-type"] ?? "").includes("text/event-stream")) {
    answer.pipe(response);
    await new Promise((resolve) => { answer.on("end", resolve); });
    return { status, delivered: [], applied: false };
  }
  const player = createFramePlayer(fault);
  const cut = async (applied, extra = {}) => {
    answer.destroy();
    await cutBody(response.socket);
    return { status, delivered: [...player.delivered], applied, ...extra };
  };
  if (player.cutsBeforeFrames) return cut(true);
  let buffer = "";
  answer.setEncoding("utf8");
  for await (const chunk of answer) {
    const { frames, rest } = splitSseFrames(buffer + chunk);
    buffer = rest;
    for (const frame of frames) {
      const before = player.delivered.length;
      const step = player.push(frame);
      if (!await write(response, step.write)) return cut(false, { aborted: true, delivered: player.delivered.slice(0, before) });
      if (step.cut) return cut(true);
    }
  }
  const ending = player.finish();
  if (ending.cut) return cut(false);
  response.end(buffer);
  return { status, delivered: [...player.delivered], applied: true };
}

export async function startFaultProxy() {
  let decide = () => ({ kind: "pass" });
  const connections = [];
  const sockets = new Set();
  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? "/", `http://${request.headers.host}`);
    const target = eventsRequest(url);
    if (target === null) return pipeThrough(request, response, url);
    const index = connections.filter((entry) => entry.runId === target.runId).length;
    const entry = { ...target, index, at: Date.now(), fault: null, status: null, delivered: [], applied: null };
    connections.push(entry);
    void (async () => {
      const fault = await decide(entry);
      entry.fault = fault.kind;
      Object.assign(entry, await faultEvents(request, response, url, fault));
      entry.finishedAt = Date.now();
      fault.after?.();
    })().catch((error) => {
      entry.error = error.message;
      response.destroy();
    });
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    setDecider: (next) => { decide = next; },
    connections: (runId) => connections.filter((entry) => entry.runId === runId),
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
