const ANSWER_LIMIT_MS = 30_000;
const BLANK_PAGE = "about:blank";

const pathOf = (request) => new URL(request.url()).pathname;
const isApi = (url) => url.pathname.startsWith("/api/");
const refuse = (route) => route.abort();

function followPage(page) {
  const open = new Map();
  const end = (request) => {
    open.get(request)?.resolve();
    open.delete(request);
  };
  const endAll = () => { for (const request of open.keys()) end(request); };
  let leaving = false;
  page.on("request", (request) => {
    if (request.isNavigationRequest()) leaving = true;
    else if (isApi(new URL(request.url()))) open.set(request, Promise.withResolvers());
  });
  page.on("requestfinished", end);
  page.on("requestfailed", end);
  page.on("framenavigated", () => {
    if (!leaving) return;
    leaving = false;
    endAll();
  });
  page.on("close", endAll);
  return open;
}

export function watchApi(context, { limitMs = ANSWER_LIMIT_MS } = {}) {
  const pages = context.pages();
  if (pages.some((page) => page.url() !== BLANK_PAGE)) throw new Error("watchApi は、最初の画面を開く前に呼ぶ。後から呼ぶと、先に送られた要求を数えられない");
  const followed = pages.map(followPage);
  context.on("page", (page) => followed.push(followPage(page)));
  const unanswered = () => followed.flatMap((open) => [...open]);

  async function settled() {
    const limit = Promise.withResolvers();
    limit.promise.catch(() => undefined);
    AbortSignal.timeout(limitMs).addEventListener("abort", () => {
      limit.reject(new Error(`API の応答が ${limitMs}ms 以内に返らない: ${unanswered().map(([request]) => `${request.method()} ${pathOf(request)}`).join("、")}`));
    });
    for (let waiting = unanswered(); waiting.length > 0; waiting = unanswered()) {
      await Promise.race([Promise.all(waiting.map(([, answer]) => answer.promise)), limit.promise]);
    }
  }

  return {
    settled,
    async changeBetweenRequests(change, ...args) {
      await context.route(isApi, refuse);
      try {
        await settled();
        return await change(...args);
      } finally {
        await context.unroute(isApi, refuse);
      }
    },
  };
}
