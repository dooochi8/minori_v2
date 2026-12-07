import assert from "node:assert/strict";
import test from "node:test";

import { bundledRouteIds, productionRouteProblems } from "../scripts/check-production-routes.mjs";

const routes = [
  { id: "home", path: "/", module: "routes/home.tsx", availability: "always" },
  { id: "shared-form", path: "/ai/shared-form", module: "routes/shared-form.tsx", availability: "development-only" },
];

test("開発ビルド限定の画面が本番ビルドから外れ、ほかの画面が入っていれば問題なし", () => {
  assert.deepEqual(productionRouteProblems(routes, ["root", "routes/home"]), []);
});

test("開発ビルド限定の画面が本番ビルドに入ると拒否する", () => {
  assert.deepEqual(productionRouteProblems(routes, ["routes/home", "routes/shared-form"]), [
    "開発ビルド限定の画面 shared-form（/ai/shared-form）が本番ビルドに入っている",
  ]);
});

test("本番に出す画面が本番ビルドにないと拒否する", () => {
  assert.deepEqual(productionRouteProblems(routes, []), ["画面 home（/）が本番ビルドにない"]);
});

test("React Router のルート manifest からルートIDを読む", () => {
  const source = 'window.__reactRouterManifest={"routes":{"root":{"id":"root","path":""},"routes/home":{"id":"routes/home","parentId":"root","index":true}}};';
  assert.deepEqual(bundledRouteIds(source), ["root", "routes/home"]);
});
