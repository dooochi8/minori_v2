export const feature = "support";
export const screens = ["support", "login", "register", "settings"];

const PHONE = Object.freeze({ width: 390, height: 844 });
const DESKTOP = Object.freeze({ width: 1280, height: 900 });
const SESSION_PATH = "/api/auth/get-session";

function recordNoise(page) {
  const noise = [];
  page.on("console", (message) => { if (message.type() === "error") noise.push(`console: ${message.text()}`); });
  page.on("response", (response) => { if (response.status() >= 400) noise.push(`${response.status()} ${new URL(response.url()).pathname}`); });
  return noise;
}

function recordSessionChecks(page) {
  const checks = [];
  page.on("request", (request) => { if (new URL(request.url()).pathname === SESSION_PATH) checks.push(new URL(page.url()).pathname); });
  return checks;
}

function readMailto(href) {
  const match = /^mailto:([^?]+)\?(.*)$/u.exec(href ?? "");
  if (match === null) return { address: null, query: "", subject: null, body: null };
  const fields = Object.fromEntries(match[2].split("&").map((pair) => pair.split("=")).map(([key, value]) => [key, decodeURIComponent(value)]));
  return { address: decodeURIComponent(match[1]), query: match[2], subject: fields.subject ?? null, body: fields.body ?? null };
}

async function readSupportPage(page) {
  await page.getByRole("heading", { level: 1, name: "サポート" }).waitFor();
  const contact = page.getByRole("region", { name: "お問い合わせ先" });
  const mail = readMailto(await contact.getByRole("link", { name: "メールで問い合わせる", exact: true }).getAttribute("href"));
  return {
    path: new URL(page.url()).pathname,
    mail,
    shownAddress: await contact.getByRole("link", { name: /@/u }).textContent(),
    replyGuide: await contact.getByText(/営業日以内/u).textContent(),
    sections: await page.getByRole("heading", { level: 2 }).allTextContents(),
    termsHref: await page.getByRole("link", { name: "利用規約", exact: true }).getAttribute("href"),
    privacyHref: await page.getByRole("link", { name: "プライバシーポリシー", exact: true }).getAttribute("href"),
    settingsHref: await page.getByRole("region", { name: "アカウントの削除" }).getByRole("link", { name: "設定", exact: true }).getAttribute("href"),
    overflow: await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
  };
}

function expectSupportPage(expect, read, situation) {
  expect(read.path === "/support", `${situation}: /support に着かない（${read.path}）`);
  expect(JSON.stringify(read.sections) === JSON.stringify(["お問い合わせ先", "メールに書いてほしいこと", "アカウントの削除", "規約とポリシー"]), `${situation}: 区画の見出しが違う: ${read.sections.join(" / ")}`);
  expect(read.mail.address !== null && read.mail.address === read.shownAddress, `${situation}: 「メールで問い合わせる」の宛先が表示の問い合わせ先と違う: ${read.mail.address} / ${read.shownAddress}`);
  expect(/^[\x21-\x7e]+$/u.test(read.mail.query) && !read.mail.query.includes("+"), `${situation}: mailto の件名・本文が ASCII に符号化されていないか、+ を含む: ${read.mail.query}`);
  expect(read.mail.subject === "minori へのお問い合わせ", `${situation}: メールの件名が違う: ${read.mail.subject}`);
  for (const item of ["園名：", "お使いの端末：", "いつ・どの画面で・何をしたか：", "表示されたメッセージ：", "子どもや保護者の名前"]) {
    expect(read.mail.body?.includes(item) === true, `${situation}: メールの本文に「${item}」がない`);
  }
  expect(read.replyGuide.includes("2営業日以内") && read.replyGuide.includes("即時の対応はお約束できません"), `${situation}: 返答の目安が違う: ${read.replyGuide}`);
  expect(read.termsHref === "/legal/terms" && read.privacyHref === "/legal/privacy", `${situation}: 規約とポリシーへのリンクが違う: ${read.termsHref} / ${read.privacyHref}`);
  expect(read.settingsHref === "/settings", `${situation}: アカウントの削除の案内が設定へつながらない: ${read.settingsHref}`);
  expect(read.overflow <= 0, `${situation}: 横にはみ出す（${read.overflow}px）`);
}

async function followSupportLink(page, name) {
  await page.getByRole("link", { name, exact: true }).click();
  await page.waitForURL("**/support");
  await page.waitForLoadState("networkidle");
}

export default async function supportEntry({ page, step, login, signedInHome, account, options, expect }) {
  const noise = recordNoise(page);
  const sessionChecks = recordSessionChecks(page);
  const expectQuiet = (situation) => expect(noise.length === 0, `${situation}までにコンソールエラーまたは 400 以上の応答が出た: ${noise.join(" / ")}`);

  await page.setViewportSize(PHONE);
  await page.goto("/support");
  await page.waitForLoadState("networkidle");
  expectSupportPage(expect, await readSupportPage(page), "未ログインで /support を直接開く（スマホ幅）");
  expectQuiet("未ログインの /support");
  await step("未ログイン・スマホ幅（390px）で /support を開く → 見出し「サポート」、問い合わせ先、件名と項目入りのメール、規約・設定へのリンク", { screen: "support" });

  await page.setViewportSize(DESKTOP);
  await page.reload();
  await page.waitForLoadState("networkidle");
  expectSupportPage(expect, await readSupportPage(page), "未ログインで /support を開く（PC幅）");
  await step("未ログイン・PC幅（1280px）で /support を開く → 同じ内容が横にはみ出さず出る", { screen: "support" });

  await page.setViewportSize(PHONE);
  await page.goto("/login");
  await page.getByRole("button", { name: "ログイン", exact: true }).waitFor();
  await step("未ログインで /login を開く → 紹介文の下に「困ったときはサポートへ」", { screen: "login", fullPage: false });
  await followSupportLink(page, "サポート");
  expectSupportPage(expect, await readSupportPage(page), "ログイン画面のリンク「サポート」から");
  await step("ログイン画面のリンク「サポート」→ /support", { screen: "support", fullPage: false });

  await page.goto("/register");
  await page.getByRole("button", { name: "アカウントを作成", exact: true }).waitFor();
  await step("未ログインで /register を開く → 紹介文の下に「困ったときはサポートへ」", { screen: "register", fullPage: false });
  await followSupportLink(page, "サポート");
  expectSupportPage(expect, await readSupportPage(page), "登録画面のリンク「サポート」から");
  await step("登録画面のリンク「サポート」→ /support", { screen: "support", fullPage: false });
  expectQuiet("ログイン前の導線を通る");
  expect(!sessionChecks.includes("/support"), "未ログインの /support がログイン状態の確認を呼んだ");

  const user = account(options.as);
  expect(user.verified, "seed-user --verified で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();
  await page.goto("/settings");
  const card = page.getByRole("region", { name: "サポート" });
  const openSupport = card.getByRole("link", { name: "サポートを開く", exact: true });
  await openSupport.waitFor();
  await openSupport.scrollIntoViewIfNeeded();
  await step("ログインして /settings を開く → カード「サポート」とリンク「サポートを開く」", { screen: "settings", fullPage: false });
  await openSupport.click();
  await page.waitForURL("**/support");
  expectSupportPage(expect, await readSupportPage(page), "設定のリンク「サポートを開く」から");
  await step("設定のリンク「サポートを開く」→ /support（ログイン中でも同じ内容）", { screen: "support", fullPage: false });
  await page.getByRole("region", { name: "アカウントの削除" }).getByRole("link", { name: "設定", exact: true }).click();
  await page.waitForURL("**/settings");
  const deletion = page.getByRole("heading", { level: 2, name: "アカウントの削除" });
  await deletion.waitFor();
  await deletion.scrollIntoViewIfNeeded();
  await step("サポートのリンク「設定」→ 設定の「アカウントの削除」に届く", { screen: "settings", fullPage: false });
  expectQuiet("ログイン後の導線を通る");
}
