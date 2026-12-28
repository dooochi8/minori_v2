# mutation testing（試験の検出力を測る）

製品コードをわざと1か所だけ書き換え、試験が落ちるかを見る。落ちなければ、その誤りは今の試験では見つからない。行の網羅率では分からない「通るだけの試験」と「試験の漏れ」を見つけるために使う。

状態（2026-12-28 JST）: 手動で使う段階。`pnpm verify` と CI には入れていない。広げるかは所有者が決める（[段階](#導入計画)）。

## 使い方

```bash
pnpm install --frozen-lockfile && pnpm typegen && pnpm exec tsc -b   # リポジトリ側の準備
pnpm --dir tools/mutation install --frozen-lockfile                  # 道具を入れる（初回だけ）

pnpm --dir tools/mutation mutate                                     # 既定の対象（園の権限の判定）
pnpm --dir tools/mutation mutate --include apps/api/src/domain/usage/index.ts
pnpm --dir tools/mutation mutate --since origin/main --include 'apps/api/src/domain/**/*.ts' --time-budget 300
pnpm --dir tools/mutation check                                      # つなぎの検査（版を上げたとき・node-test.mjs を直したとき）
```

- 結果は端末と `.mutator/report/mutation.json`（Git に入れない）に出る。途中で止めても、同じコマンドで続きから進む。
- `mutator.config.mjs` の `critical` に書いたファイルは、見つからない書き換えが1つでもあれば終了コード 2 で終わる。

| 結果 | 意味 | すること |
|---|---|---|
| Killed | 試験が誤りを見つけた | なし |
| Survived | 試験は通るが誤りを見つけない | 守りたい振る舞いなら試験を足す |
| NoCoverage | その行を通る試験がない | 同じ。使われていないコードなら消す |
| CompileError | 型検査が止める | なし（点数に入らない） |

- 見つからなかったものを直すときは、書き換えに合わせず、呼び出し側から見える約束を試験に書く。エラーの文言だけの書き換えのように、守る約束がないものは残してよい。点数は目標にしない。
- どんな入力でも結果が変わらない書き換え（等価）だけを、`pnpm --dir tools/mutation accept <id> --reason "変わらない理由"` で `mutator.accepted.json` に受理する。`id` は `mutation.json` にある。

## 仕組みと限界

`@mizchi/mutator` は Vitest などを使い、`node:test` に対応していない。試験は書き換えず、`tools/mutation` のつなぎで Vitest の上に載せる。

- `node-test.mjs`: `node:test` の代わり。知らない機能（`skip`、`done`、`t.plan` など）は黙って通さず失敗させる。
- `vitest.config.mjs`: `dist/*.js` の import を元の `src/*.ts` へ読み替える。
- `without-vitest-env.mjs`: Vitest が入れる `NODE_ENV=test` と `TEST` を消す。残すと better-auth が試験用の動きに変わり、T-SAFE-02 の結果が本来と変わる。
- `test-files.mjs`: 載せる試験を選ぶ。`tests/` のうち製品の `dist` を読むものから、client の試験・子プロセスを使う試験・約40秒かかる T-SAFE-02 を除く。`apps/api/tests` と `packages/db/tests` も載せていない。Survived は「載せた試験では見つからない」という意味なので、漏れと決める前に、除いた試験が見つけないかを確かめる。

道具は `tools/mutation` に独立した lockfile で入れる。ルートの devDependencies に足すと、better-auth と wrangler の解決（peer）まで変わった。

## 最初の結果（園の権限の判定）

対象は `apps/api/src/domain/tenancy/policy.ts`（331 行、書き換え 505 個、うち型検査が止めるもの 131 個）。4 CPU のクラウド環境で初回 約50秒、変更なしの再実行 約1秒。

| | 見つけた | 見つけない | 受理 |
|---|---|---|---|
| 試験を足す前 | 332 | 42 | 0 |
| 足した後 | 370 | 0 | 4 |

製品の不具合は見つかっていない。見つかったのは、壊しても試験が通る場所である。代表の5つを `apps/api` の D1 を使う試験（`tenant-db`・`membership-router` の 61 件）でも確かめた。

| 壊し方 | 足す前の単体試験 | D1 を使う試験 |
|---|---|---|
| 別の園の所属でロール変更・退出を通す | 全部通る | 全部通る |
| admin が member を退出させられない | 全部通る | 全部通る |
| owner を owner のまま指定すると拒否する | 全部通る | 全部通る |
| owner が2人いても owner が退出できない | 全部通る | 3 件落ちる |
| owner が1人だと member のロールを変えられない | 全部通る | 15 件落ちる |

1つ目は今の呼び出し側が同じ園の行だけを渡し、SQL の条件でも止めるので、実際の越境にはならない。

つなぎの正しさは次で確かめた。

- 載せた 43 ファイルは、`node --test` と Vitest で同じ件数が通る（`check` が毎回比べる）。
- policy.ts の型を通る 374 個の書き換えを、`node --test` 相当の実行で1つずつやり直し、374 個とも同じ判定だった。
- policy.ts と usage/index.ts で、StrykerJS（`node:test` のまま実行）と共通の 999 個の判定がすべて一致した。
- 受理した 4 個は、所属・園・ロール・状態の組合せ（3 個は約 485 万通り、1 個は約 75 万通り）で元のコードと結果が一致した。

## 道具の比較

2026-12-28 に、policy.ts と usage/index.ts、同じ試験2ファイルで比べた。

| 候補 | `node:test` | 初回 | 変更なしの再実行 | 型で起きない書き換え | 判断 |
|---|---|---|---|---|---|
| `@mizchi/mutator` 0.5.15 | 非対応（つなぎが要る） | 87 秒（型検査なしで 101 秒） | 約1秒 | 364 個を除外 | ロジックに採用 |
| StrykerJS 10.3.0（tap-runner） | 対応 | 48 秒（型検査なし） | 未計測 | 未計測（typescript-checker がある） | 予備。pnpm の構成では作業ツリーを直接書き換える `inPlace` が要り、途中で止めると壊れたコードが残りうる |
| TanStack Oracles | — | — | — | — | 道具ではなく、別の実装やモデルと答えを比べる試験の書き方。プロパティテストに取り入れる |

mutator を選んだ理由は、型で起きない書き換えを見なくて済むこと、変更した行だけを調べられること、受理を理由つきで残せること、作業ツリーを書き換えないこと。0.x の版なので固定し、上げるときは `check` を通す。合わなくなれば `tools/mutation` と `mutator.accepted.json` を消すだけで戻せる。

## 導入計画

| 段階 | すること | 始める条件 |
|---|---|---|
| 1（この文書の範囲） | 手動。権限の判定だけを `critical` にする | 導入済み |
| 2 | 利用量と費用（`usage/index.ts`、見つけない 222 個。文言だけのものを含む）、AI 実行の状態（`ai/run.ts`、`ai/outcome.ts`）の順に漏れを埋め、`critical` に足す | 段階1の承認 |
| 3 | `apps/api/tests` の D1 を使う試験も載せる。`membership-router` の 10 件はそのまま通ることを確認済み（約40秒）。遅いので対象ファイルごとに試験を選ぶ | 段階2で単体試験だけでは判断できない漏れが多いとき |
| 4 | PR の変更した行だけを `--since` と `--time-budget` で調べ、結果を PR に出す。落とさない | 所有者の判断（CI の変更） |
| 5 | `critical` のファイルだけを必須にする | 段階4を続けて、誤った失敗がないと分かってから、所有者の判断 |

`domain`・`contracts`・`features` の全体は書き換えが約3万個ある。毎回全部は回さない。

### 画面とブラウザ

今は入れない。client の試験はつなぎに載せると react-router が二重に読み込まれて失敗し、`pnpm drive` は1シナリオが長く、書き換えの数だけ回せない。先に client のうち React を使わない判定（`model.ts` など）を載せる。画面そのものが必要になったら、mutator の Playwright 対応（試験的）と StrykerJS を、`critical` にしたい画面1つで比べる。

### プロパティテストとモデルベース

mutation testing は「今ある試験が何を見逃すか」を示し、プロパティテストは「思いつかなかった入力」を試す。見つけない書き換えの多い場所を、次のプロパティの候補にする。`fast-check` は導入済みで、書き方は [property-testing.md](property-testing.md)。

| 候補 | 形 | 理由 |
|---|---|---|
| ロール変更・退出の `policy.ts` と `membership-service.ts` の SQL の条件 | 2つの実装の答えを比べる（Oracles の考え方） | 同じ規則が TypeScript と SQL に別々に書かれ、一致を直接比べる試験は見当たらない |
| 複数人のロール変更・退出の操作列 | モデルベース（`fc.commands`） | 「有効な owner が常に1人以上」を操作の順番によらず確かめられる |
| 利用量の月の境目と費用の計算 | プロパティ | 年月の範囲と JST の月の計算に、単体試験が通らない行がある（D1 を使う試験は未確認） |
