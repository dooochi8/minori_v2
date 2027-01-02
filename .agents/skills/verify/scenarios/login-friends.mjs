import { holdRequests } from "./support/held-acceptance.mjs";
import { settleMotion } from "./support/motion.mjs";
import { lowestTextContrast } from "./support/surface-contrast.mjs";

export const feature = "auth";
export const screens = ["login", "home"];

const SCENE = ".login-friends";
const FRIEND_COUNT = 5;
const MIN_TEXT_CONTRAST = 4.5;
const MAX_EMAIL_TOP = 640;
const SIGN_IN = { method: "POST", path: /\/api\/auth\/sign-in\/email$/u };
const SESSION = { method: "GET", path: /\/api\/auth\/get-session$/u };
const LAYOUTS = Object.freeze([
  { width: 1280, height: 800, towardForm: "right" },
  { width: 667, height: 375, towardForm: "down" },
  { width: 481, height: 800, towardForm: "down" },
  { width: 390, height: 844, towardForm: "down" },
  { width: 320, height: 640, towardForm: "down" },
]);

function readScene(page) {
  return page.locator(SCENE).evaluate((scene) => {
    const shown = (element) => element.checkVisibility({ opacityProperty: true });
    const origin = scene.getBoundingClientRect();
    const faces = [...scene.querySelectorAll(".login-friend__face")].map((face) => {
      const box = face.getBoundingClientRect();
      return { x: box.x + box.width / 2 - origin.x, y: box.y + box.height / 2 - origin.y };
    });
    const motion = (selector) => [...new Set([...scene.querySelectorAll(selector)].map((element) => getComputedStyle(element).animationName))].join(",");
    return {
      mood: scene.dataset.mood,
      line: [...scene.querySelectorAll(".login-friends__words")].filter(shown).map((element) => element.textContent).join("／"),
      friends: scene.querySelectorAll(".login-friend").length,
      openEyes: scene.querySelectorAll(".login-friend__glint").length / 2,
      faces,
      arrival: motion(".login-friend__figure"),
      idle: [motion(".login-friend__blink"), motion(".login-friend__beam"), motion(".login-friends__words"), motion(".login-friends__bit")].join(","),
      drifting: getComputedStyle(scene.querySelector(".login-friends__bit")).animationPlayState === "running",
    };
  });
}

function placement(page) {
  return page.evaluate((selector) => {
    const box = (target) => document.querySelector(target).getBoundingClientRect();
    const overlaps = (first, second) => first.left < second.right && second.left < first.right && first.top < second.bottom && second.top < first.bottom;
    const panel = box(".registration-intro");
    const bubble = box(`${selector}__bubble`);
    const boxes = (targets) => [...document.querySelectorAll(targets)].map((element) => element.getBoundingClientRect());
    const pieces = [bubble, ...boxes(".login-friend")];
    return {
      emailTop: Math.round(box("#email").top + window.scrollY),
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      outside: pieces.filter((piece) => piece.left < panel.left || piece.right > panel.right || piece.top < panel.top || piece.bottom > panel.bottom).length,
      onLogo: [bubble, ...boxes(`${selector}__bit`)].filter((piece) => overlaps(piece, box(".registration-intro .brand"))).length,
      onHeading: pieces.filter((piece) => overlaps(piece, box("#page-title"))).length,
    };
  }, SCENE);
}

async function openLogin(page) {
  await page.goto("/login");
  await page.getByLabel("メールアドレス", { exact: true }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  await settleMotion(page);
}

async function sceneAfter(page, mood) {
  await page.locator(`${SCENE}[data-mood="${mood}"]`).waitFor();
  await settleMotion(page);
  return readScene(page);
}

function movedToward(direction, before, after) {
  const axis = direction === "right" ? "x" : "y";
  return after.faces.every((face, index) => face[axis] > before.faces[index][axis] + 1);
}

export default async function loginFriends({ page, step, seed, signedInHome, expect }) {
  const user = await seed({ verified: true, name: "キャラ 検証" });
  const email = page.getByLabel("メールアドレス", { exact: true });
  const password = page.getByLabel("パスワード", { exact: true });
  const submit = page.getByRole("button", { name: "ログイン", exact: true });

  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme, reducedMotion: "no-preference" });
    for (const { width, height, towardForm } of LAYOUTS) {
      await page.setViewportSize({ width, height });
      await openLogin(page);
      const resting = await readScene(page);
      const place = await placement(page);
      expect(resting.mood === "resting" && resting.friends === FRIEND_COUNT && resting.arrival === "login-friend-arrive" && resting.drifting, `開いたら5体が弾んで登場し、待機の動きになるはず: ${JSON.stringify(resting)}`);
      expect(place.overflow <= 0 && place.outside === 0 && place.onLogo === 0 && place.onHeading === 0, `幅${width}px でキャラと吹き出しは面の中に収まり、ロゴと見出しに重ならないはず: ${JSON.stringify(place)}`);
      expect(place.emailTop <= MAX_EMAIL_TOP, `幅${width}px でキャラがフォームを押し下げすぎている: メール欄の上端 ${place.emailTop}px > ${MAX_EMAIL_TOP}px`);
      await email.focus();
      const watching = await sceneAfter(page, "watching");
      expect(movedToward(towardForm, resting, watching) && watching.openEyes === FRIEND_COUNT && !watching.drifting, `メール欄に入ると、全員の顔がフォームの方（${towardForm}）へ寄り、漂う飾りは止まるはず: ${JSON.stringify({ resting, watching })}`);
      const contrast = await lowestTextContrast(page, `${SCENE}__bubble`);
      expect(contrast.ratio >= MIN_TEXT_CONTRAST, `吹き出しの文字のコントラストが ${MIN_TEXT_CONTRAST} 未満: ${JSON.stringify(contrast)}`);
      await password.focus();
      const hiding = await sceneAfter(page, "hiding");
      expect(hiding.openEyes === 0 && hiding.line === "見てないよ", `パスワード欄では全員が目を閉じるはず: ${JSON.stringify(hiding)}`);
      await step(`${colorScheme} 幅${width}px の login › メール欄で顔がフォームの方へ寄り、パスワード欄で全員が目を閉じる（吹き出しのコントラスト ${contrast.ratio.toFixed(1)}）`, { screen: "login", fullPage: false });
    }
  }

  await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 1280, height: 800 });
  await openLogin(page);
  await step("login › 待っている間は5体が瞬きし、吹き出しで挨拶する", { screen: "login", fullPage: false });
  await email.fill(user.email);
  await password.fill(`${user.password}-wrong`);
  const rejected = await holdRequests(page, SIGN_IN);
  await password.press("Enter");
  await rejected.asked;
  const sending = await sceneAfter(page, "sending");
  expect(sending.openEyes === FRIEND_COUNT && sending.line === "まっててね", `送信中は目を開けて待つはず: ${JSON.stringify(sending)}`);
  await rejected.dispose();
  await page.getByRole("alert").filter({ hasText: "パスワード、または確認状態を確認してください。" }).waitFor();
  const puzzled = await sceneAfter(page, "puzzled");
  expect(puzzled.line === "あれれ？", `断られたら首をかしげるはず: ${JSON.stringify(puzzled)}`);
  await step("login › 違うパスワード → 今までどおり role=alert で案内し、キャラは首をかしげる", { screen: "login", fullPage: false });

  await page.evaluate((scene) => {
    window.__friendArrivals = 0;
    document.querySelector(scene).addEventListener("animationstart", (event) => {
      if (event.animationName === "login-friend-arrive") window.__friendArrivals += 1;
    });
  }, SCENE);
  const unavailable = async (route) => {
    await sceneAfter(page, "delighted");
    await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ code: "UNAVAILABLE", message: "unavailable" }) });
  };
  await page.route("**/api/auth/get-session", unavailable);
  await password.fill(user.password);
  await submit.click();
  await page.getByRole("alert").filter({ hasText: "ログイン状態を確認できませんでした。" }).waitFor();
  await sceneAfter(page, "puzzled");
  const arrivals = await page.evaluate(() => window.__friendArrivals);
  expect(arrivals === 0, `確認に失敗して表情が戻っても、登場をやり直さないはず: ${arrivals} 回`);
  await page.unroute("**/api/auth/get-session", unavailable);
  await step("login › サインインのあとの確認が 503 → role=alert で案内し、キャラは消えずに首をかしげる", { screen: "login", fullPage: false });

  const session = await holdRequests(page, SESSION);
  await submit.click();
  await session.asked;
  const delighted = await sceneAfter(page, "delighted");
  expect(delighted.arrival === "login-friend-arrive, login-friend-jump" && delighted.line === "やったね", `サインインが通ったら跳ねて喜ぶはず: ${JSON.stringify(delighted)}`);
  await step("login › 正しいパスワード → ホームへ移る前の確認の間だけ、跳ねて喜ぶ", { screen: "login", fullPage: false });
  await session.dispose();
  await signedInHome();
  await step("login › 確認が済む → 今までどおり home へ自動で移る", { screen: "home", fullPage: false });

  await page.context().clearCookies();
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await openLogin(page);
  const still = await readScene(page);
  expect(still.arrival === "none" && [...new Set(still.idle.split(","))].join() === "none" && still.line === "おかえり", `reduce では登場・瞬き・漂い・交代を止め、挨拶は1つだけのはず: ${JSON.stringify(still)}`);
  await password.focus();
  const stillHiding = await sceneAfter(page, "hiding");
  expect(stillHiding.openEyes === 0, `reduce でも表情は替わるはず: ${JSON.stringify(stillHiding)}`);
  await step("login › 動きを減らす設定 → 動かさず、表情と言葉だけが替わる", { screen: "login", fullPage: false });
}
