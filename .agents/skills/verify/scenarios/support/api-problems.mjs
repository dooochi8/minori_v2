const NAVIGATION_ABORTS = /ERR_ABORTED|cancelled|Load request cancelled|NS_BINDING_ABORTED/u;
const SIGNED_OUT_STATUS = 401;

export function collectApiProblems(page) {
  const problems = [];
  const afterSignOut = [];
  let signedOut = false;
  const isApi = (request) => new URL(request.url()).pathname.startsWith("/api/");
  const describe = (request, outcome) => `${request.method()} ${new URL(request.url()).pathname} ${outcome}（画面 ${new URL(page.url()).pathname}）`;
  page.on("response", (response) => {
    if (!isApi(response.request()) || response.status() < 400) return;
    const entry = describe(response.request(), response.status());
    if (signedOut && response.status() === SIGNED_OUT_STATUS) afterSignOut.push(entry);
    else problems.push(entry);
  });
  page.on("requestfailed", (request) => {
    const reason = request.failure()?.errorText ?? "不明";
    if (isApi(request) && !NAVIGATION_ABORTS.test(reason)) problems.push(describe(request, `応答なし（${reason}）`));
  });
  return {
    problems,
    afterSignOut,
    signingOut() {
      signedOut = true;
    },
  };
}
