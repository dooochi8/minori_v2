const ACCEPT_PATH = /\/invitations\/[^/]+\/accept$/u;

export async function openMembers(page) {
  await page.goto("/members");
  await page.getByRole("heading", { name: "メンバーを招待", exact: true }).waitFor();
}

export function invitationHistoryRow(page, email) {
  return page.getByRole("region", { name: "招待履歴" }).getByRole("listitem").filter({ hasText: email });
}

export async function sendInvitation(page, email, role = "member") {
  await page.getByLabel("招待先メールアドレス", { exact: true }).fill(email);
  await page.getByRole("combobox", { name: "付与する役割", exact: true }).selectOption(role);
  const created = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/invitations") && response.request().method() === "POST");
  await page.getByRole("button", { name: "招待を送信", exact: true }).click();
  return (await created).status();
}

export async function openInvitation(page, link) {
  await page.goto(link);
  await page.getByRole("button", { name: "招待を受け入れる", exact: true }).waitFor();
}

export async function pressAccept(page) {
  const accepted = page.waitForResponse((response) => ACCEPT_PATH.test(new URL(response.url()).pathname));
  await page.getByRole("button", { name: "招待を受け入れる", exact: true }).click();
  return (await accepted).status();
}

export async function acceptInvitation(page, link) {
  await openInvitation(page, link);
  return pressAccept(page);
}

export function joinedMessage(page, gardenName) {
  return page.getByRole("status").filter({ hasText: `「${gardenName}」に参加しました。` });
}

export function anyAcceptedMessage(page) {
  return page.getByRole("status").filter({ hasText: /招待を受け入れました|に参加しました/u });
}

export async function gardenStatusAfterLoad(page) {
  await page.locator('nav[aria-busy="false"]').first().waitFor({ state: "attached" });
  const notices = page.locator(".garden-status");
  return (await notices.count()) === 0 ? null : await notices.first().innerText();
}
