const NAVIGATION_ABORTS = /ERR_ABORTED|cancelled|Load request cancelled|NS_BINDING_ABORTED/u;

export function collectApiProblems(page) {
  const problems = [];
  const isApi = (request) => new URL(request.url()).pathname.startsWith("/api/");
  page.on("response", (response) => {
    if (isApi(response.request()) && response.status() >= 400) problems.push(`${response.request().method()} ${new URL(response.url()).pathname} ${response.status()}`);
  });
  page.on("requestfailed", (request) => {
    const reason = request.failure()?.errorText ?? "不明";
    if (isApi(request) && !NAVIGATION_ABORTS.test(reason)) problems.push(`${request.method()} ${new URL(request.url()).pathname} 応答なし（${reason}）`);
  });
  return problems;
}
