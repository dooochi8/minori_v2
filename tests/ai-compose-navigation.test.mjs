import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { mailComposeReturn } from "../apps/client/dist/types/app/mail-compose/model.js";

const homeEntryRoutes = ["seisaku", "nurie", "illust", "youroku"];
const routeSource = (name) => readFile(new URL(`../apps/client/app/routes/${name}.tsx`, import.meta.url), "utf8");

test("ホームから入るAI App入力画面はナビでホームを選び、戻り先もホームにする", async () => {
  for (const name of homeEntryRoutes) {
    const source = await routeSource(name);
    assert.match(source, /active="home"/u, name);
    assert.doesNotMatch(source, /active="runs"/u, name);
    assert.match(source, new RegExp(`<Link className="${name}-compose-back" to="/">← ホームへ戻る</Link>`, "u"), name);
    assert.doesNotMatch(source, /AI結果へ戻る/u, name);
  }
});

test("メール返信は来た道に合わせてナビの選択と戻り先を決める", async () => {
  const source = await routeSource("mail");
  assert.match(source, /active=\{composeReturn\.kind === "source-run" \? "runs" : "home"\}/u);
  assert.match(source, /<Link className="mail-compose-back" to=\{composeReturn\.to\}>\{composeReturn\.label\}<\/Link>/u);
  assert.doesNotMatch(source, /AI結果へ戻る/u);
});

test("メール返信の戻り先は元の結果があるときだけAI結果の詳細になる", () => {
  assert.deepEqual(mailComposeReturn(new URLSearchParams("")), { kind: "home", to: "/", label: "← ホームへ戻る" });
  assert.deepEqual(mailComposeReturn(new URLSearchParams("?organizationId=garden-one")), { kind: "home", to: "/", label: "← ホームへ戻る" });
  assert.deepEqual(mailComposeReturn(new URLSearchParams("?sourceRunId=run-one")), { kind: "home", to: "/", label: "← ホームへ戻る" });
  assert.deepEqual(mailComposeReturn(new URLSearchParams("?runId=run-two&organizationId=garden-one")), { kind: "home", to: "/", label: "← ホームへ戻る" });
  assert.deepEqual(mailComposeReturn(new URLSearchParams("?sourceRunId=run-one&organizationId=garden-one")), {
    kind: "source-run",
    to: "/runs/run-one?organizationId=garden-one",
    label: "← AI結果の詳細へ戻る",
  });
  assert.deepEqual(mailComposeReturn(new URLSearchParams("?sourceRunId=run%2F1&organizationId=garden%261")), {
    kind: "source-run",
    to: "/runs/run%2F1?organizationId=garden%261",
    label: "← AI結果の詳細へ戻る",
  });
});
