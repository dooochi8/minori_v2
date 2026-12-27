import http from "node:http";
import net from "node:net";

export const RUN_EVENTS_PATH = /^\/api\/v1\/ai-runs\/([^/]+)\/events$/u;
export const TERMINAL_EVENT_TYPES = Object.freeze(["completed", "failed", "cancelled"]);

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

export function frameSequence(frame) {
  const line = frame.split("\n").find((candidate) => candidate.startsWith("id: "));
  return line === undefined ? null : Number(line.slice(4));
}

export function frameType(frame) {
  const line = frame.split("\n").find((candidate) => candidate.startsWith("event: "));
  return line === undefined ? null : line.slice(7);
}

export function eventsRequest(url) {
  const match = RUN_EVENTS_PATH.exec(url.pathname);
  if (match === null) return null;
  const cursor = url.searchParams.get("cursor");
  return { runId: decodeURIComponent(match[1]), cursor: cursor === null ? null : Number(cursor) };
}

export const FAULTS = Object.freeze(["pass", "reset-before-response", "reset-after-frames", "reset-mid-terminal"]);

export function createFramePlan(fault) {
  let delivered = 0;
  return {
    resetsBeforeFrames: fault.kind === "reset-after-frames" && fault.frames === 0,
    next(frame) {
      if (fault.kind === "pass") return { write: frame, reset: false };
      if (fault.kind === "reset-after-frames") {
        delivered += 1;
        return { write: frame, reset: delivered >= fault.frames };
      }
      if (fault.kind === "reset-mid-terminal") {
        if (!TERMINAL_EVENT_TYPES.includes(frameType(frame))) return { write: frame, reset: false };
        return { write: frame.slice(0, Math.max(1, Math.floor(frame.length / 2))), reset: true };
      }
      throw new Error(`本文を作れない切断の種類: ${fault.kind}`);
    },
    end() {
      if (fault.kind === "reset-after-frames") return { reset: true, applied: false };
      if (fault.kind === "reset-mid-terminal") return { reset: true, applied: false };
      return { reset: false, applied: true };
    },
  };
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
  if (socket !== null && socket !== undefined && !socket.destroyed) socket.resetAndDestroy();
}

function cutBody(socket) {
  if (socket !== null && socket !== undefined && !socket.destroyed) socket.destroy();
}

async function faultEvents(request, response, url, fault) {
  if (fault.kind === "reset-before-response") {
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
  const headers = closingHeaders(answer.headers);
  delete headers["content-length"];
  response.writeHead(answer.statusCode ?? 502, headers);
  const isStream = (answer.headers["content-type"] ?? "").includes("text/event-stream");
  if (!isStream) {
    answer.pipe(response);
    await new Promise((resolve) => { answer.on("end", resolve); });
    return { status: answer.statusCode ?? null, delivered: [], applied: false };
  }
  const plan = createFramePlan(fault);
  if (plan.resetsBeforeFrames) {
    response.flushHeaders();
    await new Promise((resolve) => { response.write("", resolve); });
    answer.destroy();
    cutBody(response.socket);
    return { status: answer.statusCode ?? null, delivered: [], applied: true };
  }
  const delivered = [];
  let buffer = "";
  answer.setEncoding("utf8");
  const written = (chunk) => new Promise((resolve) => { response.write(chunk, resolve); });
  for await (const chunk of answer) {
    buffer += chunk;
    const { frames, rest } = splitSseFrames(buffer);
    buffer = rest;
    for (const frame of frames) {
      const step = plan.next(frame);
      if (step.write !== "") await written(step.write);
      if (step.write === frame) delivered.push(frameSequence(frame));
      if (step.reset) {
        answer.destroy();
        cutBody(response.socket);
        return { status: answer.statusCode ?? null, delivered, applied: true };
      }
    }
  }
  const ending = plan.end();
  if (ending.reset) {
    cutBody(response.socket);
  } else {
    response.end(buffer);
  }
  return { status: answer.statusCode ?? null, delivered, applied: ending.applied };
}

export async function startFaultProxy({ decide }) {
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
  server.keepAliveTimeout = 0;
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  server.on("upgrade", (request, socket, head) => {
    const url = new URL(request.url ?? "/", `http://${request.headers.host}`);
    const upstream = net.connect(Number(url.port), url.hostname, () => {
      const lines = [`${request.method} ${url.pathname}${url.search} HTTP/1.1`, ...Object.entries(request.headers).map(([name, value]) => `${name}: ${value}`)];
      upstream.write(`${lines.join("\r\n")}\r\n\r\n`);
      upstream.write(head);
      socket.pipe(upstream).pipe(socket);
    });
    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    connections: (runId) => connections.filter((entry) => entry.runId === runId),
    async close() {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
