# 自動マージ（柱C）の判断材料（2026-12-06 用）

状態: 判断材料。判断はしていない。何も有効化・変更していない。追跡: Linear HIRANO-538（親 HIRANO-511、依存 HIRANO-537）。

2026-12-06 に、[factory.md](factory.md) の柱 C（強い検証を通った変更の自動マージ）をどこまで進めるかを所有者が決める予定である。この文書は、そのための前提の充足状況・選択肢・費用・止める条件を1か所にまとめる。柱 C の段階（C0〜C3）と「強い検証」の候補の定義は factory.md にあり、ここでは繰り返さない。

`{{537: …}}` の形の欄は、CI 観測（HIRANO-537、観測期間は 2026-12-06 まで）の結果を待つプレースホルダである。HIRANO-537 の完了後に埋める。

## 1. 段階3の前提の充足状況

2026-11-24 JST 時点。

| 前提 | 状態 | 根拠 |
|---|---|---|
| 段階1の検査が CI の必須チェックになっている | **未設定**。CI では全ジョブが回るが、必須チェックとして強制されていない | dooochi8 のプランは 2026-11-23 から GitHub Pro で、private のまま branch protection と rulesets を設定できる。2026-11-24 18:33 JST の読み取りでは、`GET repos/dooochi8/minori_v2/branches/main/protection` は HTTP 404（"Branch not protected"）、`GET repos/dooochi8/minori_v2/rulesets` は HTTP 200 で空配列 `[]`。必須チェックは未設定のまま。`allow_auto_merge` は false。2026-11-22 の 403（"Upgrade to GitHub Pro or make this repository public"、HIRANO-539）は Free のときの結果で、いまは当てはまらない |
| baseline が縮み続けている | 満たす | [docs/verification.md](../verification.md)「段階3の前提条件の照合」 |
| 段階2の完了条件を満たしている | 満たす | 同上 |
| 検証が決定論的である | **537待ち**。`{{537: 決定論的の判定}}` | HIRANO-537。中間集計（2026-11-22）では、11/21 以降の CI 16回で flaky 0、打ち切りは API tests の分割前の1回だけ。確定値は 537 の最終集計で埋める。`docs/verification.md` の該当行は 537 が更新する |
| エージェントのPRが人間のレビューで大きく直されていない | 満たす | docs/verification.md |
| 秘密情報と権限が分かれている | 満たす | docs/verification.md |
| Actions の利用枠が足りている | **未確認**。Actions の spending limit（予算の上限）は所有者が $5 に設定している。2026-11-22 に PR #263（`74a0bb3`）の全ジョブが開始されずに失敗した（"recent account payments have failed or your spending limit needs to be increased"） | HIRANO-537 のコメント。利用枠の消費か支払いかは、所有者が Billing で確認する（4章） |

まとめ: C1 は必須チェックの強制を要しないため、決定論的の判定と利用枠の確認がそろえば開始を検討できる。C2 以降は「必須チェックの強制」が未設定のままでは前提を満たさない。ただし Pro になったので、プラン変更なしで設定できる（3章）。設定はリポジトリ設定の変更で、所有者の判断が要る。

## 2. C1 の判定方法の案

C1 は「条件を満たした PR に merge-ready の判定を付けるだけ。マージは人」。以下は案で、採否と表示先は所有者が決める。

### 条件と確かめ方

factory.md の「強い検証」の表を使う。

| 条件 | 確かめ方 | 機械で判定できるか |
|---|---|---|
| `pnpm verify` が head のコミットで成功 | 下記の CI チェックがすべて success で、その head SHA が PR の現在の head と一致する | できる |
| 変更した画面ごとにランタイム検証の証跡がある | PR 本文の「操作手順と結果」の画面ID と、差分が触れた画面（`feature-map.json`）を照合 | 一部（画面IDの有無まで。証跡の中身は人） |
| 機能マップが最新で、検出事項が増えていない | `tests/feature-map.test.mjs`（Root tests に含まれる） | できる |
| `harness-baseline.json` の件数が増えていない | base と head の件数の比較 | できる |
| 保護対象のパスを変えていない | 差分のパスを一覧（認証・認可、課金・Usage、migration、秘密情報、CI、AGENTS.md、`harness.config.json`、`.agents/skills/`）と照合 | できる |
| 差分が小さい | 例: 300行以下、10ファイル以下 | できる |
| レビューで未解決の指摘がない | PR の未解決スレッド数が0（Thermos を含む） | できる |
| Linear イシュー ID が PR 本文にある | 本文の `HIRANO-\d+` | できる |

CI のチェック名（`.github/workflows/ci.yml` の job name）:

- `Lint, boundaries, guardrails, and typecheck`
- `Root tests`
- `API tests (1/3)`、`API tests (2/3)`、`API tests (3/3)`
- `API tests`（3 shard すべての成功を要求する集約ジョブ）
- `Drive scenarios`
- `DB tests`
- `Build Web and API workspaces`

注意: HIRANO-539 以降、draft の PR ではこれらのジョブは skipped になる。C1 の判定は Ready for review 後の実行だけを対象にし、skipped を success とみなさない。また draft で skipped になったとき、matrix のジョブは展開されず、チェック名が `API tests (${{ matrix.shard }}/3)` の1件になる（PR #266 の check runs で確認）。必須チェックを後で設定するときは、展開後の3つの名前と、集約の `API tests` のどちらを指定するかを決める。

### 判定を出す場所（表示先）の候補

| 候補 | 必要な権限・変更 | 長所 | 短所 |
|---|---|---|---|
| A. kashira の Thermos レビューの最後に判定を書く | CI・権限の変更なし | 既存の流れに乗る。リポジトリ設定を変えない | 判定の手順がプロンプト側にあり、決定論的な検査ではない |
| B. CI に読み取り専用の判定ジョブを足し、Job summary に表を出す | ci.yml の変更（AGENTS.md の CI 変更の扱い）。`contents: read` のまま可 | 決定論的。誤判定の集計がしやすい | PR の一覧から見えにくい |
| C. 判定ジョブが `merge-ready` ラベルを付ける | ci.yml の変更に加え `pull-requests: write` | 一覧で分かる | 権限拡大。ラベルが古い head に残る扱いを決める必要がある |
| D. Linear イシューへのコメント | CI 変更なし（Linear MCP） | 進捗の正本に残る | GitHub 上のレビューの場からは遠い |

誤判定の記録: 判定と、人が実際にマージ・差戻しした結果を PR ごとに並べる（例: Linear のコメントか、この文書への追記）。「merge-ready としたが人が差し戻した」「merge-ready でないとしたが人はそのままマージした」を誤判定として数える。

## 3. C2 以降の強制手段

GitHub の自動マージ機能（`allow_auto_merge`）は、branch protection の必須チェックや必須レビューを待ってからマージする仕組みで、必須チェックがなければ「CI が通るまで待つ」ことを保証しない。そのため C2 以降は、必須チェックを強制する手段が先に要る（factory.md）。

| 手段 | 費用 | 必要な権限・判断 | 影響 |
|---|---|---|---|
| A. branch protection または rulesets で必須チェックを強制する | 追加費用なし（2026-11-23 から Pro で、private のまま使える） | 所有者によるリポジトリ設定の変更（main の branch protection か ruleset の作成）。どのチェック名を必須にするか（2章の注意: matrix の展開後の3つか、集約の `API tests` か）。AGENTS.md の「GitHub Free」の記述は現在のプランと合わないため、改訂するかも所有者が決める | 必須チェックを通らない PR はマージできなくなり、`allow_auto_merge` が CI を待つ前提ができる。draft で skipped のチェックや、ドキュメントだけの PR で CI を省く案（4章）との組み合わせを決める必要がある |
| B. リポジトリの公開 | 0。public リポジトリでは標準ランナーの Actions は無料 | 公開範囲の判断。履歴全体の秘密情報の確認 | branch protection と rulesets が使え、Actions 分数の制約もなくなる。コード・履歴・docs・Issue・PR が誰でも読める。公開は取り消しても複製やキャッシュが残りうる |
| C. Actions で条件を再検査し、API でマージ | 0（ただし Actions 分数を追加で使う） | ワークフローの追加（CI 変更）と、`permissions` を現在の `contents: read` から `contents: write` と `pull-requests: write` へ広げること | 強制ではなく「正しい経路」を作るだけ。人や他の経路が直接マージすることは止められない。`GITHUB_TOKEN` で行ったマージは他のワークフローを起動しない（いまは push トリガーのワークフローがないため直接の影響はない） |

どれも人間の判断事項で、この文書では選ばない。A と B は必須チェックを本当に強制できる。C は強制にならない。

Free の前提では「必須チェックを強制する手段にはプラン変更か公開が要り、現実に選べるのは C1 まで」だった。Pro になったため、この前提はもう成り立たない。A は追加費用も公開も要らない C2 の候補になった。残る条件は、所有者がリポジトリ設定を変えるかどうかと、決定論的の判定・利用枠（1章）である。C1 から始めるか、A を設定して C2 を検討するかは、所有者が決める。

## 4. Actions 分数の見積りと確保方法

### 公式の利用枠（所有者の確認が必要）

GitHub の現行の説明では、利用枠は分数ではなく金額で表される。

- GitHub Pro（2026-11-23 からの dooochi8 のプラン）: private リポジトリの標準ランナーに月 $18 相当の included compute usage。
- GitHub Free（2026-11-22 まで）: 月 $12 相当。
- Linux 2-core の単価は $0.006/分（GitHub の価格計算機）。$12 は Linux 2-core で約2,000分に当たる（計算値）。
- public リポジトリの標準ランナーは無料。

このセッションからは docs.github.com に直接接続できず、検索結果の要約と価格計算機から上の値を得た。所有者が Billing と公式文書で確認すること。Billing の操作（支払い方法、spending limit、プラン）はこの文書の作業では行っていない。

### spending limit（予算の上限）

Actions の spending limit は所有者が $5 に設定している。included compute usage を使い切ると、上限の $5 までは課金で実行される。$5 も使い切ると、新しいジョブは開始されない。2026-11-22 の `74a0bb3`（PR #263）では、全ジョブがこの形で開始されずに失敗した（"recent account payments have failed or your spending limit needs to be increased"。利用枠と支払いのどちらが原因かは未確認）。開始されなかったジョブは失敗として表示されるため、必須チェックを設定した後は、上限に達するとマージもできなくなる。上限の変更を含め、Billing の変更は所有者が行う。

### 1回の CI の見積り

1回の Ready 済み PR の実行は8ジョブ（API tests は3 shard と集約1つ）。ジョブごとに分単位で切り上げて課金される前提で、

```text
1回の分数 ≒ Σ ceil(各ジョブの所要分)
月の分数 ≒ 1回の分数 × (Ready 化と push の回数 / 月)
```

| ジョブ | 所要時間 |
|---|---|
| API tests (1/3)・(2/3)・(3/3) | 中間集計で各 3.3〜5.2分（HIRANO-537、11/22） |
| DB tests | 3.1〜4.2分（同） |
| Drive scenarios | 1.6〜4.5分（同） |
| Lint, boundaries, guardrails, and typecheck / Root tests / Build Web and API workspaces / API tests（集約） | `{{537: 所要時間}}` |
| 1回の合計 | `{{537: 1回の分数}}` |
| 月の実行回数 | `{{537: 回数}}` |
| 月の合計と利用枠に対する割合 | `{{537: 月の分数 / 利用枠}}` |

HIRANO-539（draft では CI を走らせない）で、draft の間の push は分数を使わなくなった。

### 確保方法の選択肢

1. draft の運用を続け、Ready 化の回数を減らす（実施済みの HIRANO-539 の効果を 537 で測る）。
2. ドキュメントだけの PR で CI を省く（paths-ignore 等）。CI の変更で、必須チェックを後で付けると skipped の扱いと衝突しうる。
3. 利用枠を増やす: spending limit の $5 を上げる（追加予算）、公開（3章 B）。いずれも所有者の判断。

537 への依頼: 12/6 の最終集計で、上の表の空欄（ジョブごとの所要時間、1回の分数、月の実行回数）と、11/22 の開始されなかった失敗の原因（利用枠か支払いか）を記録してほしい。

## 5. 止める条件と rollback

factory.md の止める条件をそのまま使う。

- 自動マージした変更を1件でも revert した。
- 本番相当の不具合が自動マージ由来と分かった。

その時点で C0（自動マージなし）に戻す。戻し方は、選んだ強制手段ごとに異なる。

| 手段 | C0 への戻し方 |
|---|---|
| C1（判定だけ） | 判定の表示をやめる。マージは元から人なので戻す変更はない |
| 3章 A・B（GitHub の自動マージ） | `allow_auto_merge` を false に戻し、開いている PR の auto-merge を解除する |
| 3章 C（Actions マージ） | マージ用ワークフローを無効化（`disabled_manually`）し、権限を `contents: read` に戻す |

戻したあと、原因を検査（lint・型・テスト・harness ルール）に変換してから、再開を判断する。C1 では、誤判定が出た時点で判定条件を見直す。

## 6. 12/6 判断用の閾値

数字は 537 の結果を見て所有者が決める。

| 項目 | 閾値 | 観測値 |
|---|---|---|
| flaky（再実行で通った失敗）の回数 | `{{閾値: flaky}}` | `{{537: flaky}}` |
| 制限時間による打ち切りの回数 | `{{閾値: 打ち切り}}` | `{{537: 打ち切り}}` |
| 利用枠不足でジョブが開始されなかった回数 | `{{閾値: 利用枠不足}}` | `{{537: 利用枠不足}}`（11/22 に少なくとも1回） |

観測期間の注記: factory.md は C1 の開始前提に「判定の誤りを測る期間（例 4週間）」を置いている。一方、537 の CI 観測は 2026-11-21〜12-06 の約2週間（16日）で、4週間に届かない。また、この期間の観測は CI の決定論性であり、C1 の判定の誤りそのものではない。C1 の誤判定の観測は C1 を始めてから数える。

## 人間が決めること

- C1 を始めるか。始めるなら表示先（2章の A〜D）。
- C2 以降に進むか。進むなら強制手段（3章の A〜C）と、AGENTS.md の承認条件・予算の改訂。
- 6章の閾値。
- Actions の利用枠の確保方法（4章）。

## この文書で変更していないもの

AGENTS.md、`.github/workflows/`、GitHub のリポジトリ設定（branch protection、`allow_auto_merge`、公開範囲）、プラン、Billing、`docs/verification.md`。自動マージの有効化、マージ、main への直接 push は行っていない。
