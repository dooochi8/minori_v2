export const feature = "home-shell";
export const screens = ["home", "members", "mail"];

const OWNED = "検証さくら園";
const JOINED = "検証もみじ園";
const ORIGINAL_EMAIL = "園庭開放は中止です。振替日は未定です。";

export default async function gardenSwitchLeave({ page, step, login, seed, joinGarden, expect }) {
  const user = await seed({ verified: true, garden: OWNED, role: "owner" });
  const joined = joinGarden(user, { garden: JOINED, role: "member" });
  expect(await login(user) === 200, "2つの園に所属する利用者のログインに失敗した");
  await page.getByText("SIGNED IN", { exact: true }).waitFor();

  const gardenPanel = page.getByRole("region", { name: "所属する園" });
  const gardenSelect = gardenPanel.getByRole("combobox", { name: "利用する園を選択" });
  const selectedGarden = () => gardenSelect.inputValue();

  await page.goto("/");
  await gardenSelect.waitFor();
  expect(await gardenSelect.getByRole("option").count() === 2, "所属する2つの園を選べるはず");
  await gardenSelect.selectOption(user.garden.organizationId);
  await gardenPanel.getByText("owner", { exact: true }).waitFor();
  await step("home › 「利用する園を選択」で owner の園", { screen: "home" });

  await page.getByRole("navigation").filter({ visible: true }).getByRole("link", { name: "園の管理", exact: true }).click();
  await page.getByRole("heading", { name: "メンバーを招待", exact: true }).waitFor();
  expect(await selectedGarden() === user.garden.organizationId, "画面を移っても選んだ園のままのはず");
  await step("members › owner の園では管理画面", { screen: "members" });

  await gardenSelect.selectOption(joined.organizationId);
  await page.getByRole("alert").filter({ hasText: "園の管理画面は園長（管理者）または副管理者のみ利用できます。" }).waitFor();
  expect(await page.getByRole("heading", { name: "メンバーを招待", exact: true }).count() === 0, "member の園では招待の操作を見せないはず");
  await step("members › 「利用する園を選択」で member の園 → 管理画面を見せない", { screen: "members" });

  await gardenSelect.selectOption(user.garden.organizationId);
  await page.getByRole("heading", { name: "メンバーを招待", exact: true }).waitFor();

  const leaveDialog = page.getByRole("dialog", { name: "入力内容を破棄しますか？" });
  const originalEmail = page.getByLabel("受信したメール");
  await page.goto("/ai/mail");
  await originalEmail.fill(ORIGINAL_EMAIL);

  await gardenSelect.selectOption(joined.organizationId);
  await leaveDialog.waitFor();
  expect((await leaveDialog.textContent()).includes("園を切り替えると"), "園の切替の確認であることを示すはず");
  await step("mail › 入力中に「利用する園を選択」→ 確認ダイアログ", { screen: "mail" });
  await leaveDialog.getByRole("button", { name: "編集を続ける", exact: true }).click();
  await leaveDialog.waitFor({ state: "hidden" });
  expect(await originalEmail.inputValue() === ORIGINAL_EMAIL, "「編集を続ける」で入力は残るはず");
  expect(await selectedGarden() === user.garden.organizationId, "「編集を続ける」で園は切り替わらないはず");
  await step("mail › ボタン「編集を続ける」→ 入力と園はそのまま", { screen: "mail" });

  await gardenSelect.selectOption(joined.organizationId);
  await leaveDialog.getByRole("button", { name: "破棄して園を切り替える", exact: true }).click();
  await leaveDialog.waitFor({ state: "hidden" });
  await gardenPanel.getByText("member", { exact: true }).waitFor();
  await originalEmail.waitFor();
  expect(await originalEmail.inputValue() === "", "破棄して園を切り替えると入力は消えるはず");
  await step("mail › ボタン「破棄して園を切り替える」→ member の園で入力が空", { screen: "mail" });

  await originalEmail.fill(ORIGINAL_EMAIL);
  await page.getByRole("navigation").filter({ visible: true }).getByRole("link", { name: "ホーム", exact: true }).click();
  await leaveDialog.waitFor();
  expect((await leaveDialog.textContent()).includes("この編集画面から移動すると"), "画面移動の確認であることを示すはず");
  await leaveDialog.getByRole("button", { name: "編集を続ける", exact: true }).click();
  await leaveDialog.waitFor({ state: "hidden" });
  expect(new URL(page.url()).pathname === "/ai/mail", "「編集を続ける」で画面に留まるはず");
  expect(await originalEmail.inputValue() === ORIGINAL_EMAIL, "「編集を続ける」で入力は残るはず");
  await step("mail › 入力中にナビ「ホーム」→「編集を続ける」で留まる", { screen: "mail" });

  await page.getByRole("navigation").filter({ visible: true }).getByRole("link", { name: "ホーム", exact: true }).click();
  await leaveDialog.getByRole("button", { name: "破棄して移動", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/");
  await page.getByRole("heading", { name: "使いたいサポートを選ぶ", exact: true }).waitFor();
  expect(await selectedGarden() === joined.organizationId, "移動したあとも切り替えた園のままのはず");
  await step("mail › ボタン「破棄して移動」→ home（切り替えた園のまま）", { screen: "home" });
}
