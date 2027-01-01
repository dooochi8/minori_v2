const BLANK_PAGE = "about:blank";

const isApi = (url) => url.pathname.startsWith("/api/");

export async function watchApi(context) {
  if (context.pages().some((page) => page.url() !== BLANK_PAGE)) throw new Error("watchApi は、最初の画面を開く前に呼ぶ。後から呼ぶと、先に送られた要求を数えられない");
  const answers = new Set();
  let changing = false;
  const relay = async (route) => {
    if (changing) return route.abort();
    const answer = route.fetch({ maxRedirects: 0 });
    answers.add(answer);
    await answer.then((response) => route.fulfill({ response }), () => route.abort()).catch(() => undefined);
    answers.delete(answer);
  };
  await context.route(isApi, relay);

  return async function changeAfterAnswers(change, ...args) {
    if (changing) throw new Error("changeAfterAnswers は1回だけ呼ぶ。変えた後は中継を外すので、2回目は残っている要求を待てない");
    changing = true;
    try {
      await Promise.all(answers);
      return await change(...args);
    } finally {
      await context.unroute(isApi, relay);
    }
  };
}
