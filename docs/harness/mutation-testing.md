# mutation testing（試験の検出力を測る）

製品コードをわざと1か所だけ書き換え、試験が落ちるかを見る。落ちなければ、その誤りは今の試験では見つからない。行の網羅率では分からない「通るだけの試験」と「試験の漏れ」を見つけるために使う。

今は手動で使う。`pnpm verify` と CI には入れていない。対象は、見逃すと権限の穴になる園の権限の判定（`apps/api/src/domain/tenancy/policy.ts`）から始めた。

## 使い方

```bash
pnpm install --frozen-lockfile && pnpm typegen && pnpm exec tsc -b   # リポジトリ側の準備
pnpm --dir tools/mutation install --frozen-lockfile                  # 道具を入れる（初回だけ）

pnpm --dir tools/mutation mutate                                     # 権限の判定。1分弱、変更がなければ約1秒
pnpm --dir tools/mutation mutate --include apps/api/src/domain/usage/index.ts
```

結果は端末と `.mutator/report/mutation.json`（Git に入れない）に出る。途中で止めても、同じコマンドで続きから進む。

| 結果 | 意味 | すること |
|---|---|---|
| Killed、Timeout、RuntimeError | 試験が誤りを見つけた | なし |
| Survived | 試験は通るが誤りを見つけない | 守りたい振る舞いなら試験を足す |
| NoCoverage | その行を通る試験がない | 同じ。使われていないコードなら消す |
| CompileError | 型検査が止める | なし（点数に入らない） |
| Ignored | 理由つきで受理した、またはログだけのコード | なし（点数に入らない） |

- 試験を足すときは、書き換えに合わせず、呼び出し側から見える約束を書く。エラーの文言だけの書き換えのように、守る約束がないものは残してよい。点数は目標にしない。
- どんな入力でも結果が変わらない書き換えだけを、`pnpm --dir tools/mutation accept <id> --reason "変わらない理由"` で `mutator.accepted.json` に受理する。`id` は `mutation.json` にある。
- `mutator.config.mjs` の `critical` に書いたファイルは、試験も受理もない書き換えや、時間切れで調べ残した書き換えが1つでもあると終了コード 2 で終わる。

## 対象を広げるとき

`tools/mutation/vitest.config.mjs` の `include` に、対象のコードを試す試験を足す。Survived は「ここに書いた試験では見つからない」という意味なので、漏れと決める前に、`apps/api/tests` などほかの試験が見つけないかを確かめる。

`@mizchi/mutator` は `node:test` に対応していないため、試験を書き換えずに Vitest で動かしている（`node:test` を Vitest の `test` に、`dist/*.js` の import を元の `src/*.ts` に読み替える）。今の2ファイルは `test(名前, 関数)` しか使わない。次の試験を足すときは、読み替えも足す。

- `t.mock`・`t.test`・`after` を使う試験は、そのままでは失敗する。
- Vitest は `NODE_ENV=test` と `TEST` を入れる。better-auth はこれを見て試験用の動きに変わるので、認証を通す試験では消す。
- `@minori/contracts` のようなパッケージ名の import は、元の `src` ではなくビルド済みの `dist` を読む。`packages/*` を対象にすると書き換えが届かない。
- client の試験は、react-router が二重に読み込まれて失敗する。
- 子プロセスで動くコードには、書き換えが届かない。

## 道具の選択

| 候補 | 判断 | 理由 |
|---|---|---|
| `@mizchi/mutator` | ロジックに採用 | 型で起きない書き換えを除き、変更した行だけを調べられ、作業ツリーを書き換えない。0.x なので版を固定する |
| StrykerJS | 予備 | `node:test` に対応し、初回は速い。この構成では作業ツリーを直接書き換える設定（`inPlace`）が要り、途中で止めると壊れたコードが残りうる |
| TanStack Oracles | 書き方として取り入れる | 道具ではなく、別の実装やモデルと答えを比べる試験の考え方 |

道具は `tools/mutation` に独立した lockfile で入れた。ルートの devDependencies に足すと、better-auth と wrangler の依存の解決まで変わる。やめるときは `tools/mutation`、`mutator.accepted.json`、`.gitignore` の `.mutator/`、この文書と [README.md](README.md) の行を消す。

## 広げる順番の案

どこまで進めるかは所有者が決める。CI を変えるのは 4 から。

1. 権限の判定を手動で調べる（ここまで導入済み）。
2. 利用量と費用（`usage/index.ts`）、AI 実行の状態（`ai/run.ts`、`ai/outcome.ts`）の漏れを埋め、`critical` に足す。
3. D1 を使う `apps/api/tests` も載せる。1回が数十秒かかるので、対象ごとに試験を選ぶ。
4. PR で変更した行だけを `--since` と `--time-budget` で調べ、結果を見せる。落とさない。
5. 4 で誤った失敗が出ないと分かったら、`critical` のファイルだけを必須にする。

画面は、React を使わない判定（`model.ts` など）を先に載せる。画面そのものは1回の試験が長く、書き換えの数だけ回せない。必要になったら、mutator の Playwright 対応（試験的）と StrykerJS を画面1つで比べる。

プロパティテスト（[property-testing.md](property-testing.md)、`fast-check` は導入済み）は、思いつかなかった入力を試す。見つからない書き換えの多い場所を次の候補にする。

- `policy.ts` と `membership-service.ts` の SQL の条件は、同じ規則を別々に書いている。ランダムな役割の組合せで、2つの答えが同じかを比べる（Oracles の考え方）。
- 複数人のロール変更と退出を順不同に行い、有効な owner が常に1人以上いることを確かめる（モデルベース、`fc.commands`）。
- 利用量の月の境目（JST）と費用の計算が、どの日時と金額でも合うことを確かめる。
