import http from "node:http";
import net from "node:net";

export const RUN_EVENTS_PATH = /^\/api\/v1\/ai-runs\/([^/]+)\/events$/u;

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

export function eventsRequest(url) {
  const match = RUN_EVENTS_PATH.exec(url.pathname);
  if (match === null) return null;
  const cursor = url.searchParams.get("cursor");
  return { runId: decodeURIComponent(match[1]), cursor: cursor === null ? null : Number(cursor) };
}

export const FAULTS = Object.freeze(["pass", "reset-before-response", "reset-after-frames", "reset-mid-frame"]);

export function plannedBody(frames, fault) {
  if (fault.kind === "pass") return { chunks: frames, reset: false };
  if (fault.kind === "reset-after-frames") return { chunks: frames.slice(0, fault.frames), reset: true };
  if (fault.kind === "reset-mid-frame") {
    const last = frames.at(-1);
    if (last === undefined) throw new Error("途中で切る frame がない（応答に frame が1つもない）");
    return { chunks: [...frames.slice(0, -1), last.slice(0, Math.max(1, Math.floor(last.length / 2)))], reset: true };
  }
  throw new Error(`本文を作れない切断の種類: ${fault.kind}`);
}

function readAll(stream) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    stream.on("data", (chunk) => chunks.push(chunk));
    stream.on("end", () => resolve(Buffer.concat(chunks)));
    stream.on("error", reject);
  });
}

function upstreamRequest(request, url) {
  const headers = { ...request.headers, host: url.host };
  delete headers["proxy-connection"];
  return http.request({ host: url.hostname, port: url.port, method: request.method, path: `${url.pathname}${url.search}`, headers });
}

function pipeThrough(request, response, url) {
  const upstream = upstreamRequest(request, url);
  upstream.on("response", (answer) => {
    response.writeHead(answer.statusCode ?? 502, answer.headers);
    answer.pipe(response);
  });
  upstream.on("error", () => response.destroy());
  request.pipe(upstream);
}

async function faultEvents(request, response, url, fault) {
  if (fault.kind === "reset-before-response") {
    request.resume();
    request.socket.destroy();
    return { status: null, delivered: [] };
  }
  const upstream = upstreamRequest(request, url);
  request.pipe(upstream);
  const answer = await new Promise((resolve, reject) => {
    upstream.on("response", resolve);
    upstream.on("error", reject);
  });
  const body = (await readAll(answer)).toString("utf8");
  const { frames } = splitSseFrames(body);
  const isStream = (answer.headers["content-type"] ?? "").includes("text/event-stream");
  const plan = isStream ? plannedBody(frames, fault) : { chunks: [body], reset: false };
  const headers = { ...answer.headers };
  delete headers["content-length"];
  response.writeHead(answer.statusCode ?? 502, headers);
  for (const chunk of plan.chunks) response.write(chunk);
  if (plan.reset) {
    await new Promise((resolve) => { response.write("", resolve); });
    response.socket?.destroy();
  } else {
    response.end();
  }
  return {
    status: answer.statusCode ?? null,
    delivered: plan.chunks.filter((chunk) => chunk.endsWith("\n\n")).map(frameSequence),
  };
}

export async function startFaultProxy({ decide }) {
  const connections = [];
  const sockets = new Set();
  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? "/", `http://${request.headers.host}`);
    const target = eventsRequest(url);
    if (target === null) return pipeThrough(request, response, url);
    const index = connections.filter((entry) => entry.runId === target.runId).length;
    const entry = { ...target, index, at: Date.now(), fault: null, status: null, delivered: [] };
    connections.push(entry);
    void (async () => {
      const fault = await decide(entry);
      entry.fault = fault.kind;
      const outcome = await faultEvents(request, response, url, fault);
      Object.assign(entry, outcome);
    })().catch((error) => {
      entry.error = error.message;
      response.destroy();
    });
  });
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
