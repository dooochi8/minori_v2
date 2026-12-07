import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { bundledRouteIds, checkProductionRoutes, productionRouteProblems } from "../scripts/check-production-routes.mjs";

const routes = [
  { id: "home", path: "/", module: "routes/home.tsx", availability: "always" },
  { id: "shared-form", path: "/ai/shared-form", module: "routes/shared-form.tsx", availability: "development-only" },
];

test("開発ビルド限定の画面が本番ビルドから外れ、ほかの画面が入っていれば問題なし", () => {
  assert.deepEqual(productionRouteProblems(routes, ["root", "routes/home"]), []);
});

test("開発ビルド限定の画面が本番ビルドに入ると拒否する", () => {
  assert.deepEqual(productionRouteProblems(routes, ["root", "routes/home", "routes/shared-form"]), [
    "開発ビルド限定の画面 shared-form（/ai/shared-form）が本番ビルドに入っている",
  ]);
});

test("本番に出す画面が本番ビルドにないと拒否する", () => {
  assert.deepEqual(productionRouteProblems(routes, ["root"]), ["画面 home（/）が本番ビルドにない"]);
});

test("routes.ts の解析で読めないルートが本番ビルドにあると拒否する", () => {
  assert.deepEqual(productionRouteProblems(routes, ["root", "routes/home", "routes/layout"]), [
    "本番ビルドのルート routes/layout を apps/client/app/routes.ts の解析で読めない。route(\"パス\", \"モジュール\") の形で書く",
  ]);
});

test("React Router のルート manifest から routes のキーだけを読む", () => {
  const source = 'window.__reactRouterManifest={"entry":{"module":"/assets/entry.js","id":"not-a-route"},"routes":{"root":{"id":"root","path":""},"routes/home":{"id":"routes/home","parentId":"root","index":true}}};\n';
  assert.deepEqual(bundledRouteIds(source), ["root", "routes/home"]);
});

test("形の違う manifest は読まずに拒否する", () => {
  assert.throws(() => bundledRouteIds('export default {"routes":{}}'), /window\.__reactRouterManifest=/u);
});

const routesSource = `export default [index("routes/home.tsx")];`;

async function fixture(manifests) {
  const root = await mkdtemp(path.join(tmpdir(), "production-routes-"));
  await mkdir(path.join(root, "apps/client/app"), { recursive: true });
  await writeFile(path.join(root, "apps/client/app/routes.ts"), routesSource);
  if (manifests.length > 0) {
    await mkdir(path.join(root, "apps/client/build/client/assets"), { recursive: true });
    for (const [name, body] of manifests) await writeFile(path.join(root, "apps/client/build/client/assets", name), body);
  }
  return root;
}

const manifest = 'window.__reactRouterManifest={"routes":{"root":{"id":"root"},"routes/home":{"id":"routes/home"}}};';

test("ビルドの出力がない・manifest が複数あるときは理由を返して失敗する", async () => {
  const missing = await checkProductionRoutes(await fixture([]));
  assert.equal(missing.ok, false);
  assert.match(missing.lines[0], /manifest がちょうど1つない: 0件/u);
  const doubled = await checkProductionRoutes(await fixture([["manifest-a.js", manifest], ["manifest-b.js", manifest]]));
  assert.equal(doubled.ok, false);
  assert.match(doubled.lines[0], /manifest-a\.js、manifest-b\.js/u);
});

test("manifest が routes.ts と合えば成功し、画面の件数を返す", async () => {
  const result = await checkProductionRoutes(await fixture([["manifest-a.js", manifest]]));
  assert.deepEqual(result, { ok: true, lines: ["本番ビルドの画面: 1 件。開発ビルド限定で外れた画面: なし"] });
});
