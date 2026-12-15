export const feature = "ai-compose";
export const screens = ["mail"];

const PRIVATE_EMAIL = "山田様\n明日のお迎えは祖母が行きます。何かあれば090-1234-5678か yamada@example.com へ連絡ください。";
const PRIVATE_POINTS = "たろうくんのお迎えの件、承知しました。";
const PLAIN_EMAIL = "来週の遠足は12月14日 9:30 集合、参加費は1,000円です。";
const PLAIN_POINTS = "了解しました。3-4歳クラスで参加します。";

export default async function aiMailPrivacyHints({ page, step, login, signedInHome, account, options, expect }) {
  const user = account(options.as);
  expect(user.verified && user.garden, "seed-user --verified --garden <園名> で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  await page.goto("/ai/mail");
  await page.getByRole("heading", { name: "返信の材料を入力", exact: true }).waitFor();
  const outgoing = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/") && request.method() !== "GET") outgoing.push(`${request.method()} ${new URL(request.url()).pathname}`);
  });

  await page.getByLabel("受信したメール").fill(PRIVATE_EMAIL);
  await page.getByLabel("返信で伝える要点").fill(PRIVATE_POINTS);
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("heading", { name: "個人情報の確認", exact: true }).waitFor();
  const hints = page.locator("#mail-privacy-hints");
  await hints.waitFor();
  const items = await hints.getByRole("listitem").allTextContents();
  for (const label of ["名前", "電話番号", "メールアドレス"]) {
    expect(items.some((item) => item.startsWith(`${label}らしい文字があります`)), `「${label}らしい文字があります」が出るはず: ${JSON.stringify(items)}`);
  }
  const shown = items.join("\n");
  for (const raw of ["山田", "たろう", "090-1234-5678", "1234", "yamada", "example"]) {
    expect(!shown.includes(raw), `見つかった部分は伏せて示すはず（${raw} が見えている）: ${shown}`);
  }
  expect(shown.includes("●●様") && shown.includes("●●●くん"), `名前は敬称を残して伏せるはず: ${shown}`);
  expect(await page.getByRole("button", { name: "確認して続ける", exact: true }).isEnabled(), "見つかっても確認して続けられるはず");
  expect(outgoing.length === 0, `確認の表示までに API へ送信していないはず: ${JSON.stringify(outgoing)}`);
  await step("mail › ボタン「確認へ進む」（個人情報らしい入力）→ 名前・電話番号・メールアドレスを伏せて示し、続けられる", { screen: "mail" });

  await page.getByRole("button", { name: "入力に戻る", exact: true }).click();
  await page.getByLabel("受信したメール").fill(PLAIN_EMAIL);
  await page.getByLabel("返信で伝える要点").fill(PLAIN_POINTS);
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("heading", { name: "個人情報の確認", exact: true }).waitFor();
  expect(await page.locator("#mail-privacy-hints").count() === 0, "日付・時刻・金額・年齢だけの入力では案内を出さないはず");
  await page.getByText("入力に個人情報が含まれるときは、実行前に確認します。ここで確認するだけでは生成を開始しません。", { exact: true }).waitFor();
  expect(outgoing.length === 0, `確認の表示までに API へ送信していないはず: ${JSON.stringify(outgoing)}`);
  await step("mail › ボタン「確認へ進む」（日付・金額・年齢だけ）→ 今までと同じ確認の文言だけ", { screen: "mail" });
}
