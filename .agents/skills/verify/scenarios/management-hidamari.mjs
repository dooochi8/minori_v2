import { randomUUID } from "node:crypto";

import { MOVING_PROPERTY, keyframeProperties, motionSeen, recordMotion, seconds, settleMotion } from "./support/motion.mjs";

export const feature = "garden-admin";
export const screens = ["members", "mail", "usage", "garden-application", "settings", "ops"];

const GARDEN = "検証ひだまり園";
const WIDTHS = [1280, 320];

function surfaceOf(locator) {
  return locator.evaluate((element) => {
    const style = getComputedStyle(element);
    const probe = document.createElement("div");
    probe.style.borderRadius = getComputedStyle(document.documentElement).getPropertyValue("--radius-card").trim();
    document.body.append(probe);
    const cardRadius = getComputedStyle(probe).borderTopLeftRadius;
    probe.remove();
    return { radius: style.borderTopLeftRadius, cardRadius, borderWidth: style.borderTopWidth, shadow: style.boxShadow };
  });
}

function thumbOf(fieldset) {
  return fieldset.evaluate((element) => {
    const style = getComputedStyle(element, "::before");
    const sliding = document.getAnimations()
      .filter((animation) => animation instanceof CSSTransition && animation.effect?.target === element && animation.effect.pseudoElement === "::before")
      .map((animation) => ({ property: animation.transitionProperty, duration: animation.effect.getComputedTiming().duration }));
    return { translate: style.translate, duration: style.transitionDuration, sliding };
  });
}

async function atWidths(page, step, name, screen, ready) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 900 });
    await ready();
    await settleMotion(page);
    await step(`${screen} › ${name}（幅 ${width}）`, { screen, fullPage: true });
  }
}

export default async function managementHidamari({ page, context, step, login, signedInHome, seed, addMember, grantOperator, expect, expectNoProblems }) {
  const owner = await seed({ verified: true, garden: GARDEN, role: "owner", name: "検証 園長" });
  const member = await seed({ verified: true, name: "検証 保育士" });
  await addMember(member, owner.garden, "member");
  const operator = await seed({ verified: true, name: "検証 運営" });
  await grantOperator(operator);
  const surfaces = [];
  const measure = async (name, locator) => {
    await locator.first().waitFor();
    surfaces.push([name, await surfaceOf(locator.first())]);
  };

  expect(await login(owner) === 200, "owner のログインに失敗した");
  await signedInHome();

  await page.goto("/members");
  const history = page.getByRole("region", { name: "招待履歴", exact: true });
  const invite = async (email) => {
    await page.getByLabel("招待先メールアドレス", { exact: true }).fill(email);
    await page.getByRole("button", { name: "招待を送信", exact: true }).click();
    await history.getByRole("listitem").filter({ hasText: email }).waitFor();
    await page.waitForFunction((text) => [...document.querySelectorAll("li")].some((item) => item.textContent?.includes(text) && !item.hasAttribute("data-arrived")), email);
    return (await motionSeen(page)).filter((entry) => entry.text.includes(email));
  };
  await page.getByRole("heading", { name: "メンバーを招待", exact: true }).waitFor();
  const rise = await keyframeProperties(page, "motion-rise");
  const glow = await keyframeProperties(page, "motion-glow");
  expect(rise.some((property) => MOVING_PROPERTY.test(property)) && glow.length > 0 && glow.every((property) => property === "opacity"), `入りは位置、光は透明度だけを動かすはず: ${JSON.stringify({ rise, glow })}`);

  await recordMotion(page, "li", "data-arrived");
  const invitee = `hidamari-${randomUUID()}@example.invalid`;
  const arrivals = await invite(invitee);
  const arrival = arrivals[0];
  expect(arrivals.length === 1 && arrival.own.name === "motion-rise" && arrival.after.name === "motion-glow", `招待した行が1回だけ入って光るはず: ${JSON.stringify(arrivals)}`);
  expect([arrival.own.duration, arrival.after.duration].every((value) => seconds(value) >= 0.1 && seconds(value) <= 0.25), `入りと光は 100〜250ms のはず: ${JSON.stringify(arrival)}`);
  expect(arrival.running.some((animation) => animation.name === "motion-glow" && animation.pseudo === "::after"), `光は実際に再生されるはず: ${JSON.stringify(arrival.running)}`);
  await step("members › ボタン「招待を送信」→ 新しい行が入って光り、終わると印が外れる", { screen: "members" });

  await atWidths(page, step, "メンバーと招待の一覧", "members", () => page.getByRole("heading", { name: "招待履歴", exact: true }).waitFor());
  await measure("メンバー", page.getByRole("region", { name: "メンバー", exact: true }));
  await measure("招待履歴", history);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  await history.getByRole("listitem").filter({ hasText: invitee }).waitFor();
  await recordMotion(page, "li", "data-arrived");
  const reducedInvitee = `hidamari-reduce-${randomUUID()}@example.invalid`;
  const reducedArrivals = await invite(reducedInvitee);
  const everything = await motionSeen(page);
  expect(reducedArrivals.length === 1 && reducedArrivals[0].own.name === "none" && reducedArrivals[0].after.name === "motion-glow", `reduce では招待した行を動かさず光らせるだけのはず: ${JSON.stringify(reducedArrivals)}`);
  expect(everything.every((entry) => !entry.text.includes(invitee)), `前に招待した行はもう光らないはず: ${JSON.stringify(everything)}`);
  await step("members › reduce で2件目を招待 → 新しい行は動かず光るだけ、1件目は光らない", { screen: "members" });
  await page.emulateMedia({ reducedMotion: "no-preference" });

  await page.goto("/ai/mail");
  await page.getByLabel("受信したメール").fill("園庭開放は中止です。振替日は未定です。");
  await page.getByLabel("返信で伝える要点").fill("了解した。振替日が決まってから案内する。");
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  await page.getByRole("button", { name: "返信文面を生成", exact: true }).click();
  await page.getByRole("heading", { name: "生成した返信文面", exact: true }).waitFor({ timeout: 60_000 });
  await step("mail › 利用状況に載せる記録を1件作る", { screen: "mail" });

  await page.goto("/usage");
  await atWidths(page, step, "利用状況", "usage", () => page.getByRole("heading", { name: "利用者クレジット", exact: true }).waitFor());
  await measure("利用状況のカード", page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "メール返信", exact: true }) }));

  await page.goto("/garden-application");
  await page.getByLabel("園名", { exact: true }).fill("検証ひだまり第二園");
  await page.getByLabel("都道府県", { exact: true }).selectOption("東京都");
  await page.getByLabel("あなたの役職", { exact: true }).fill("園長");
  await page.getByLabel("連絡先のメールアドレス", { exact: true }).fill(owner.email);
  await page.getByRole("button", { name: "申請する", exact: true }).click();
  const application = page.getByRole("listitem").filter({ hasText: "検証ひだまり第二園" });
  await atWidths(page, step, "申請と履歴", "garden-application", () => application.getByText("審査中", { exact: true }).waitFor());
  await measure("申請の履歴", application);

  await page.goto("/settings");
  const twoFactor = page.getByRole("region", { name: "2段階認証", exact: true });
  const retention = page.getByRole("region", { name: "会話の保持期間", exact: true });
  await atWidths(page, step, "設定の一覧", "settings", async () => {
    await twoFactor.getByText("無効", { exact: true }).waitFor();
    await retention.getByText("365日", { exact: true }).waitFor();
  });
  for (const name of ["2段階認証", "プロフィール", "表示テーマ"]) await measure(name, page.getByRole("region", { name, exact: true }));

  await page.setViewportSize({ width: 1280, height: 900 });
  const themes = page.getByRole("group", { name: "表示テーマを選択" });
  const before = await thumbOf(themes);
  await themes.getByText("ダーク", { exact: true }).click();
  await page.locator("html[data-theme=dark]").waitFor({ state: "attached" });
  const sliding = await thumbOf(themes);
  await settleMotion(page);
  const after = await thumbOf(themes);
  expect(sliding.sliding.some((transition) => transition.property === "translate" && transition.duration === 150) && before.translate !== after.translate, `つまみは 150ms で滑って位置が替わるはず: ${JSON.stringify({ before, sliding, after })}`);
  await themes.scrollIntoViewIfNeeded();
  await step("settings › 表示テーマ「ダーク」→ つまみが滑る", { screen: "settings" });

  const diagHistogram = {};
  for (let iteration = 0; iteration < 50; iteration += 1) {
    for (const [reducedMotion, label, theme] of [["no-preference", "ダーク", "dark"], ["reduce", "システム", "system"]]) {
      await page.emulateMedia({ reducedMotion });
      await themes.getByText(label, { exact: true }).click();
      await page.locator(`html[data-theme=${theme}]`).waitFor({ state: "attached" });
      const outcome = await settleMotion(page).then(() => "ok", (error) => error.message);
      if (outcome !== "ok") console.log(`DIAG-788 ${iteration} ${theme}\n${outcome}`);
      diagHistogram[`${theme}:${outcome === "ok" ? "ok" : "fail"}`] = (diagHistogram[`${theme}:${outcome === "ok" ? "ok" : "fail"}`] ?? 0) + 1;
    }
  }
  console.log(`DIAG-788 histogram ${JSON.stringify(diagHistogram)}`);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await themes.getByText("ダーク", { exact: true }).click();
  await settleMotion(page).catch(() => undefined);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await themes.getByText("システム", { exact: true }).click();
  await page.locator("html[data-theme=system]").waitFor({ state: "attached" });
  const reducedSliding = await thumbOf(themes);
  const reducedTransitions = await page.evaluate(() => document.getAnimations().filter((animation) => animation instanceof CSSTransition).length);
  expect(reducedTransitions === 0, `reduce では表示テーマを替えても遷移を1本も作らないはず（継承する色が祖先から1段ずつ遷移し直すと、待ちが DOM の深さぶん続く）: ${reducedTransitions} 本`);
  await settleMotion(page);
  const reducedThumb = await thumbOf(themes);
  expect(reducedSliding.sliding.every((transition) => transition.duration < 1) && reducedThumb.translate === before.translate, `reduce ではつまみを滑らせず位置だけ替えるはず: ${JSON.stringify({ reducedSliding, reducedThumb })}`);
  await step("settings › reduce で表示テーマ「システム」→ つまみは滑らずに移る", { screen: "settings" });
  await page.emulateMedia({ reducedMotion: "no-preference" });

  await context.clearCookies();
  expect(await login(operator) === 200, "運営者のログインに失敗した");
  await signedInHome();
  await page.goto("/ops");
  await atWidths(page, step, "運営者の運営画面", "ops", () => page.getByRole("heading", { name: "運営", exact: true, level: 1 }).waitFor());
  await measure("運営の表", page.getByRole("table").first().locator(".."));

  expectNoProblems("日だまりのカード", surfaces.flatMap(([name, surface]) => [
    ...(surface.radius === surface.cardRadius ? [] : [`${name} の角丸が --radius-card でない: ${surface.radius} / ${surface.cardRadius}`]),
    ...(surface.borderWidth === "0px" ? [] : [`${name} に枠線が残っている: ${surface.borderWidth}`]),
    ...(surface.shadow !== "none" ? [] : [`${name} に --shadow-card の影がない`]),
  ]));
  await step("ops › 5画面のカードの角丸・枠線・影を確かめた", { screen: "ops" });
}
