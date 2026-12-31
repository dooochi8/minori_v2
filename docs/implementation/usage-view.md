# 当月の利用状況表示（HIRANO-376）

## 目的・最初の実装範囲

園のowner/adminが、設定 → 利用状況でJST当月の保存済み利用枠を確認する。
REQ-COST-01/03、T-COST-01/02に対応する縦切り。取得は読み取り専用で、園の月の額だけは園長がこの画面から変えられる（HIRANO-814、`PUT …/cost-lines`）。
利用者クレジット、予約・保留、記録済みProvider原価を分離し、未記録を0に置き換えない。
価格販売、課金、上限変更、過去月、実行ごとの利用履歴、Provider請求照合は含めない。

## 実装API契約

`GET /api/v1/organizations/:organizationId/usage`。queryは受け付けず、サーバー時計のJST当月だけを返す。
v0.6のAPI設計ドラフトにある園owner/admin向けUsage取得を具体化する。
取り込み済みv0.6を再編集せず、この節と`packages/contracts/src/usage.ts`を実装差分の契約とする。
特にドラフトの必須integer原価2項目は、未記録を捏造しないため **number | nullへ精緻化**した。
この差分は次版API仕様への反映対象。旧ドラフトとの完全互換を主張しない。

| フィールド | 意味 |
| --- | --- |
| `user_id` | 取得主体。Clientは現在のSession本人と照合する |
| `organization_id` | 取得対象園。Clientは選択園と照合する |
| `period` | サーバーが決めたJST月 `YYYY-MM` |
| `as_of` | 取得開始の基準時刻（UTC ISO）。UIはJSTで表示 |
| `data_state` | `recorded` / `not_recorded`。全体に1行もなければ後者 |
| `estimated_cost_jpy_micros` | 原価単位の消費行の合計。原価行がなければnull |
| `unsettled_reservation_jpy_micros` | 原価単位の保留行の合計。原価行がなければnull |
| `balances` | user_id（nullは園共通）、feature_id、unitごとのlimit/held/consumed/remaining_amount |
| `cost_lines` | 園の月の知らせる額・止める額、版、達した段階、画像1枚の予約額（HIRANO-814） |

`quota_balances`は現在、予約の帰属scopeごとの記録であり、園共通行はユーザー行のrollupではない。
そのため原価行のみを合計する。将来rollup行を追加する場合は本取得処理も見直す。
残枠は`max(0, limit - held - consumed)`。超過消費・保留を隠さず、元の値も表示する。
利用者クレジットは別unitを合算しない。画面にunitの内部名は出さない。
unitは機能ごとのサーバー設定で1つに決まる前提で、月の途中に変えると同じAI Appのカードが見分けのつかない2枚になる。unitを変える時は利用者向けの名前の表示を合わせて決める。
`cost_lines.reached`に画面が知らない段階が来たら、段階の文を出さず、額だけを出す（HIRANO-939）。
AI Appの名前は`CORE6_FEATURES`の名前（ホームのカードと同じ）を使い、知らないfeature_idは「AI App」と書く（HIRANO-653）。
原価は円の整数へ四捨五入し、端数があれば「約」を付ける。0より大きく1円未満は0円にせず「1 円未満」と書く（HIRANO-653）。
未精算保留には実行中・結果不明の両方が含まれ、現段階では件数を分離しない。
請求照合済み金額、承認済み料金、園全体の絶対上限をこの画面から推測しない。
ドラフトの任意`credits`集約は、曖昧な値を補完せず未提供。`expensive_operations_paused`は契約から外し、`cost_lines`に置き換えた（HIRANO-814）。

## 境界・再利用の判断

- 既存の管理者read認可を薄い公開関数で再利用。別の認可SQLや依存を追加しない。
- 本人Session、メール確認、ユーザー状態、園状態、現在の所属状態、owner/adminを取得前後に確認する。
- 別園、member、停止/削除、失効Sessionは成功応答にしない。取得中に剥奪を検知したらデータを破棄する。
- 明示Originがある場合は既存の同一Origin方針を適用。応答はno-store/no-cache。
- 個人本文、氏名、メール、Run/Provider Request ID、秘密情報をSELECT/返却しない。利用者IDは集計scopeのメタデータのみ。
- 園・当月をbindした1回の読取SQL。返却行128件、文字列128文字、Client受信256KiBが安全境界であり商品枠ではない。
- 129行以上、壊れた額、safe integer超過、重複scopeは503。切り捨てた合計や一部成功は返さない。大規模園のページングは後続課題。
- 未認証401、権限外403、不正path/query400、取得不能503。raw例外を表示しない。
- Clientはuser/園/roleで表示をkey分離し、unmountで取得をabort。応答のuser/園不一致を拒否。保存領域にUsageを残さない。
- Web標準・既存React/Hono/D1だけを利用する。暖色・ダークテーマと既存ボタンの操作規則を再利用し、無用な動きを追加しない。

## 検証記録（2026-09-30 JST）

実装先行・E2E一括実施の方針に従い、今回ローカルで単体/結合/E2E・ブラウザ実操作を実行しない。
必須CIは変更・無効化しない。型/lint/境界/Web・Worker buildと差分レビューの結果をPR/Linearへ記録する。
型検査で園stateのクロージャ内絞り込みエラーを検出し、安定したローカル変数へ変更した。
Worker dry-runの初回は、Web buildと並列実行したためassets生成待ちで失敗した。WorkerはWebの生成物に依存するので、以後Web → Workerの順で検査する。

| コマンド | 最終結果 |
| --- | --- |
| `pnpm typecheck` | 成功（上記修正後） |
| `pnpm lint` | 成功 |
| `pnpm check:boundaries` | 成功、6 packages |
| `pnpm --filter @minori/client build:web` | 成功、Usageを含むWeb assetsを生成 |
| `pnpm --filter @minori/api build:worker` | 成功、Web生成後のdry-runのみ |
| `git diff --check` | 成功 |

React Routerの既存envFile非推奨・v8移行予告は継続。依存更新は今回行っていない。

### 差分レビュー

正しさ（null/0・整数・月境界）、要件（読み取り専用・料金を捏造しない）、単純化（既存認可再利用）、テスト範囲（後日実施）を確認した。
認可/Origin/no-store・bind SQL・返却フィールド・主体切替の境界はソースで確認。実行による拒否ケースはまだ未確認。
設定への導線がログイン画面専用のCSSを参照していたため、設定内のリンクと戻るリンクへ44px以上の操作領域を付けた。
テスト未追加・未実施はマージ前の検証課題として残す。読み取りレビューを実行保証・セキュリティ受入の代わりにしない。

### 後続検証（未実施、HIRANO-421の後続枠）

初回E2E対象を無制限に増やさず、Usageはその後の追加検証枠として対象commitを固定する。

1. 合成owner/admin/member、園A/B、active/suspended/deleted、失効Sessionで認可を確認する。
2. 未記録/null、記録済み0、creditのみ/原価のみ、複数unit・user・機能、超過額、1microを確認する。
3. JST月境界前後、前月予約の後日精算が当月へ移らないことを確認する。
4. 読取中の権限剥奪、園切替、本人切替、ログアウト、遅延応答、再取得を確認する。
5. 128/129行、長い識別子、不正額/合計overflow、scope重複、DB失敗、HTTP/JSON/256KiB超過を確認する。
6. 非許可Origin/任意query拒否、no-store、本文/メール/Provider IDが応答にないことを確認する。
7. 設定導線、memberの直URL、園なし/取得失敗、keyboard、狭幅、ライト/ダーク表示を確認する。

実Provider、実請求、外部メール、remote D1/R2、公開配置は今回実行しない。
EPIC受入・セキュリティ受入・表示品質の確認は未完であり、Done/公開可とは判定しない。
