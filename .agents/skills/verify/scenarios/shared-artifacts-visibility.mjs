export const feature = "shared-artifacts";
export const screens = ["mail", "shared", "shared-artifact"];

const GARDEN = "検証ふたば園";
const SUBJECT = "園庭開放の中止について";

async function generateMail(page, expect) {
  await page.goto("/ai/mail");
  await page.getByRole("heading", { name: "返信の材料を入力", exact: true }).waitFor();
  await page.getByLabel("受信したメール").fill("園庭開放は中止です。振替日は未定です。");
  await page.getByLabel("返信で伝える要点").fill("了解した。振替日が決まってから案内する。");
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  await page.getByRole("heading", { name: "入力内容を確認しました", exact: true }).waitFor();
  await page.getByRole("button", { name: "返信文面を生成", exact: true }).click();
  await page.getByRole("heading", { name: "生成した返信文面", exact: true }).waitFor({ timeout: 60_000 });
  const editor = page.getByRole("region", { name: "下書きの編集と保存" });
  await editor.getByText("下書きを保存しました。", { exact: true }).waitFor({ timeout: 30_000 });
  expect(await editor.getByRole("alert").count() === 0, `下書きエディタにエラーが出ている: ${await editor.textContent()}`);
  return editor;
}

async function share(page, editor, buttonName, expect) {
  const response = page.waitForResponse((candidate) => /\/artifacts\/[^/]+\/shares$/u.test(new URL(candidate.url()).pathname) && candidate.request().method() === "POST");
  await editor.getByRole("button", { name: buttonName, exact: true }).click();
  const status = (await response).status();
  expect(status === 201, `共有の作成は201のはず: ${status}`);
  await editor.getByRole("region", { name: "共有snapshot" }).waitFor();
}

async function switchUser(page, context, login, signedInHome, user, expect) {
  await context.clearCookies();
  expect(await login(user) === 200, `${user.name} のログインに失敗した`);
  await signedInHome();
  await page.goto("/");
  await page.getByRole("heading", { name: "使いたいサポートを選ぶ", exact: true }).waitFor();
}

async function serverItems(page, organizationId) {
  return page.evaluate(async (id) => {
    const response = await fetch(`/api/v1/organizations/${encodeURIComponent(id)}/shared-artifacts`, {
      credentials: "same-origin",
      headers: { "X-Minori-Organization-Id": id },
    });
    return { status: response.status, items: (await response.json()).items };
  }, organizationId);
}

async function openShared(page, organizationId, expect) {
  await page.getByRole("navigation").filter({ visible: true }).getByRole("link", { name: "園の共有", exact: true }).click();
  await page.getByRole("heading", { name: "園の共有", exact: true, level: 1 }).waitFor();
  const server = await serverItems(page, organizationId);
  expect(server.status === 200, `共有一覧のAPIは200のはず: ${server.status}`);
  return { body: server, list: page.getByRole("list", { name: "園の共有一覧" }) };
}

export default async function sharedArtifactsVisibility({ page, context, run, step, login, signedInHome, seed, addMember, expect }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const owner = await seed({ verified: true, garden: GARDEN, role: "owner", name: "検証 園長" });
  const member = await seed({ verified: true, name: "検証 保育士" });
  await addMember(member, owner.garden, "member");

  await switchUser(page, context, login, signedInHome, owner, expect);
  await share(page, await generateMail(page, expect), "管理者に共有", expect);
  await step("mail › ボタン「管理者に共有」（owner）", { screen: "mail" });

  await switchUser(page, context, login, signedInHome, member, expect);
  await share(page, await generateMail(page, expect), "園内に共有", expect);
  await step("mail › ボタン「園内に共有」（member）", { screen: "mail" });

  await page.goto("/");
  await page.getByRole("heading", { name: "使いたいサポートを選ぶ", exact: true }).waitFor();
  const memberView = await openShared(page, owner.garden.organizationId, expect);
  const memberBody = memberView.body;
  expect(memberBody.items.length === 1 && memberBody.items[0].visibility === "organization", `member にはサーバーが園全員の共有だけを返すはず: ${JSON.stringify(memberBody.items.map((item) => item.visibility))}`);
  await memberView.list.waitFor();
  const memberItems = memberView.list.getByRole("listitem");
  expect(await memberItems.count() === 1, "member の一覧は1件のはず");
  const memberText = await memberItems.first().textContent();
  expect(memberText.includes("園全員") && memberText.includes("検証 保育士") && memberText.includes("自分の共有") && !memberText.includes("園長（管理者）と副管理者のみ"), `member の一覧の項目: ${memberText}`);
  await step("shared › member には自分の「園全員」の共有だけ（owner の管理者限定は返らない）", { screen: "shared" });

  await memberItems.first().getByRole("link").click();
  await page.waitForURL((url) => url.pathname.startsWith("/shared/"));
  const content = page.getByRole("region", { name: "共有された内容" });
  await content.waitFor();
  expect((await content.getByRole("term").allTextContents()).join("/") === "件名/本文", "詳細は件名と本文の見出しで表示するはず");
  const contentText = await content.textContent();
  expect(contentText.includes(SUBJECT) && !/[{}]|local-result:|"subject"/u.test(contentText), `詳細にJSONや内部IDを出さないはず: ${contentText}`);
  expect(await page.locator('a[href^="/runs/"], a[href^="/ai/"]').count() === 0, "元の会話・AI結果へのリンクを出さないはず");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const copySubject = content.getByRole("button", { name: "件名をコピー", exact: true });
  await copySubject.click();
  await copySubject.locator(".jelly-done-mark[data-done]").waitFor();
  await content.getByText("件名をコピーしました。", { exact: true }).waitFor();
  expect(await page.evaluate(() => navigator.clipboard.readText()) === SUBJECT, "件名だけがコピーされるはず");
  await step("shared-artifact › 項目ごとの本文とボタン「件名をコピー」", { screen: "shared-artifact" });
  const detailUrl = page.url();

  await switchUser(page, context, login, signedInHome, owner, expect);
  const ownerView = await openShared(page, owner.garden.organizationId, expect);
  const ownerBody = ownerView.body;
  expect(ownerBody.items.length === 2, `owner には2件が返るはず: ${ownerBody.items.length}`);
  await ownerView.list.waitFor();
  const ownerText = await ownerView.list.textContent();
  expect(ownerText.includes("園長（管理者）と副管理者のみ") && ownerText.includes("園全員") && ownerText.includes("検証 保育士") && ownerText.includes("検証 園長"), `owner の一覧: ${ownerText}`);
  await step("shared › owner には管理者限定と園全員の2件", { screen: "shared" });

  await page.goto(new URL(detailUrl).pathname + new URL(detailUrl).search);
  await page.getByRole("region", { name: "共有された内容" }).waitFor();
  expect(await page.getByRole("button", { name: "共有を解除", exact: true }).count() === 0, "owner は member の共有の解除を持たないはず");
  await step("shared-artifact › owner が member の共有を開く（解除の操作なし）", { screen: "shared-artifact" });

  await switchUser(page, context, login, signedInHome, member, expect);
  await page.goto(new URL(detailUrl).pathname + new URL(detailUrl).search);
  const revoke = page.getByRole("region", { name: "共有の解除" });
  await revoke.getByRole("button", { name: "共有を解除", exact: true }).click();
  const deletion = page.waitForResponse((candidate) => /\/shared-artifacts\/[^/]+$/u.test(new URL(candidate.url()).pathname) && candidate.request().method() === "DELETE");
  await revoke.getByRole("button", { name: "解除する", exact: true }).click();
  const deletionStatus = (await deletion).status();
  expect(deletionStatus === 200, `解除は200のはず: ${deletionStatus}`);
  await page.getByRole("heading", { name: "共有を解除しました", exact: true }).waitFor();
  await page.getByRole("heading", { name: "共有された成果物", exact: true, level: 1 }).waitFor();
  const backToShared = page.getByRole("link", { name: "← 園の共有へ戻る", exact: true });
  expect(await backToShared.count() === 1 && await backToShared.getAttribute("class") === "back-link", "解除後も見出しの上に共通の戻るリンク「← 園の共有へ戻る」を1つ出すはず");
  expect(await page.getByRole("link", { name: "園の共有へ戻る", exact: true }).count() === 0, "解除後の札に「園の共有へ戻る」のボタンを出さないはず");
  await step("shared-artifact › ボタン「共有を解除」→「解除する」（member）、見出しと「← 園の共有へ戻る」", { screen: "shared-artifact" });
  await backToShared.click();
  await page.waitForURL((url) => url.pathname === "/shared");
  await page.getByRole("heading", { name: "園の共有", exact: true, level: 1 }).waitFor();
  await step("shared-artifact › リンク「← 園の共有へ戻る」→ shared", { screen: "shared" });

  const afterRevoke = await openShared(page, owner.garden.organizationId, expect);
  expect(afterRevoke.body.items.length === 0, "解除した共有は一覧に返らないはず");
  await page.getByRole("heading", { name: "まだ共有はありません", exact: true }).waitFor();
  await step("shared › 解除後の member は0件", { screen: "shared" });
  await page.getByRole("link", { name: "ホームでAI Appを選ぶ", exact: true }).click();
  await page.getByRole("heading", { name: "使いたいサポートを選ぶ", exact: true }).waitFor();
  const landed = new URL(page.url());
  expect(landed.pathname === "/" && landed.hash === "#apps-title", `空の状態の主操作はホームの AI App 一覧へ進むはず: ${page.url()}`);
  await step("home › 0件の園の共有からリンク「ホームでAI Appを選ぶ」", { screen: "home" });

  await switchUser(page, context, login, signedInHome, owner, expect);
  const ownerAfter = await openShared(page, owner.garden.organizationId, expect);
  const ownerAfterBody = ownerAfter.body;
  expect(ownerAfterBody.items.length === 1 && ownerAfterBody.items[0].visibility === "administrators", "owner にも解除した共有は返らないはず");
  await ownerAfter.list.waitFor();
  await step("shared › 解除後の owner は管理者限定の1件", { screen: "shared" });
}
