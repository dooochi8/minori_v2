export const feature = "auth";
export const screens = ["invitation"];

const SESSION_ROUTE = "**/api/auth/get-session";
const invitationLink = (invitationId) => `/invitation/${invitationId}#token=verify-only-token`;
const SIGNED_OUT_HEADING = "園への招待があります";

const SESSION_FAILURES = [
  {
    kind: "error",
    answer: { status: 503, contentType: "application/json", body: JSON.stringify({ code: "UNAVAILABLE", message: "unavailable" }) },
    heading: "ログイン状態を確認できません",
  },
  {
    kind: "consent_required",
    answer: { status: 403, contentType: "application/json", body: JSON.stringify({ code: "CONSENT_REQUIRED", message: "consent required" }) },
    heading: "利用規約とプライバシーポリシーへの同意",
  },
];

export default async function authInvitationSessionCheck({ page, step, expect }) {
  for (const failure of SESSION_FAILURES) {
    const answer = (route) => route.fulfill(failure.answer);
    await page.route(SESSION_ROUTE, answer);
    await page.goto(invitationLink(`verify-only-${failure.kind}`));
    await page.getByRole("heading", { name: failure.heading }).waitFor();
    const signedOutHeadings = await page.getByRole("heading", { name: SIGNED_OUT_HEADING }).count();
    expect(signedOutHeadings === 0, `${failure.kind} で未ログイン向けの招待案内が出た`);
    expect(new URL(page.url()).hash === "", `${failure.kind} で招待Tokenが URL に残った`);
    await step(`get-session を ${failure.answer.status} にして招待リンクを開く → 見出し「${failure.heading}」、未ログイン向けの案内は 0 件`, { screen: "invitation", fullPage: false });
    await page.unroute(SESSION_ROUTE, answer);
  }

  const session = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/auth/get-session");
  await page.goto(invitationLink("verify-only-signed-out"));
  const sessionResponse = await session;
  const sessionStatus = await page.evaluate(async () => (await (await fetch("/api/auth/get-session", { credentials: "same-origin", cache: "no-store" })).json()).status ?? null);
  expect(sessionResponse.status() === 200 && sessionStatus === "signed_out", `get-session が 200 signed_out でない: ${sessionResponse.status()} ${sessionStatus}`);
  await page.getByRole("heading", { name: SIGNED_OUT_HEADING }).waitFor();
  await page.getByRole("link", { name: "ログイン", exact: true }).waitFor();
  expect(new URL(page.url()).hash === "", "招待Tokenが URL に残ってはいけない");
  await step(`未ログインで招待リンクを開く → get-session は 200 signed_out、見出し「${SIGNED_OUT_HEADING}」とリンク「ログイン」`, { screen: "invitation", fullPage: false });
}
