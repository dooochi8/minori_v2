const REGION = { name: "外部のAI事業者へ送る許可" };

function answerTo(page, path) {
  return page.waitForResponse((response) => path.test(new URL(response.url()).pathname) && response.request().method() === "POST");
}

async function assertAnswered(answer, status, what) {
  const answered = await answer;
  if (answered.status() !== status) throw new Error(`${what}は ${status} のはず: ${answered.status()}`);
}

export async function allowExternalAi(page) {
  const recorded = answerTo(page, /\/api\/v1\/consents$/u);
  recorded.catch(() => undefined);
  await page.getByRole("region", REGION).getByRole("button", { name: "許可してAIを使う", exact: true }).click();
  await assertAnswered(recorded, 201, "許可の記録");
}

export async function withdrawExternalAi(page) {
  await page.goto("/settings");
  const consent = page.getByRole("region", REGION);
  await consent.getByRole("button", { name: "許可を取り消す", exact: true }).click();
  const withdrawn = answerTo(page, /\/api\/v1\/consents\/[^/]+\/withdraw$/u);
  withdrawn.catch(() => undefined);
  await consent.getByRole("button", { name: "許可を取り消す", exact: true }).click();
  await assertAnswered(withdrawn, 200, "許可の取り消し");
  await consent.getByText("許可を取り消しました", { exact: true }).waitFor();
}
