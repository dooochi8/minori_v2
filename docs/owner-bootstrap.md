# 最初の園と owner を作る運営 CLI

ベータは完全招待制で、利用者が自分で園を作る画面はない。最初の園とその owner は、運営者が `scripts/bootstrap-owner.mjs` で作る（D-3-10 仮決定A、REQ-ORG-01、HIRANO-562）。2人目以降の職員は、作った owner がアプリの招待で迎える。

## 何をするか

園名と、確認済みの利用者のメールを指定すると、次をひとつの D1 batch で書く。途中で1つでも失敗すれば、全体が取り消される。

- `organization` と `organization_states`（active）
- `member`（role は owner）と `membership_states`（active）
- `membership_events` の `joined`。`operation_id` は `bootstrap:<操作ID>` で、UNIQUE 制約により同じ操作IDの二重作成を防ぐ。
- 本文なしの監査行 `audit_logs`。action は `membership.owner_bootstrapped`、対象は作った所属。`actor_user_id` は運営者に利用者IDがないため NULL。

書込みは `apps/api/src/domain/tenancy/owner-bootstrap-service.ts` の `bootstrapOrganizationOwner` が行う。招待受諾やロール変更と同じく、アプリの service が `tenant_transaction_guards` の guard を batch の先頭に入れ、batch の時点で「利用者が確認済みで有効」「同じ名前の園の owner ではない」を確かめる。Better Auth の Organization plugin の書込みルートは使わない。

園の slug は操作IDから決まる `garden-` で始まる値で、指定はできない。園一覧 API は園名の長さを文字数で照合するので、「𠮷」や絵文字を含む園名でも一覧に出る。

## 前提

- 利用者は先にアプリで登録し、確認メールのリンクを開いておく。
- `pnpm exec tsc -b` で apps/api をビルドしておく。CLI はビルド結果の service を読み、ビルド結果がないかソースより古ければ止まる。
- ローカル D1 には migration を当てておく。

```bash
pnpm --filter @minori/api exec wrangler d1 migrations apply minori-v2-dev --config wrangler.dev.jsonc --env development --local
```

## 使い方（ローカル D1）

既定の対象はローカル D1 で、保存先は `wrangler dev` と同じ `apps/api/.wrangler/state`。

```bash
operation_id="bootstrap-$(date +%Y%m%d)-$(node -e 'console.log(crypto.randomUUID())')"
echo "$operation_id"
node scripts/bootstrap-owner.mjs --name "ひまわり園" --email owner@example.com --operation-id "$operation_id"
```

操作IDは英数字で始まる16〜128文字で、使える文字は英数字と `. _ : -`。実行前に控えておく。実行結果が分からなくなったら（「結果が分からない」と出た、接続が切れた等）、同じ操作IDでもう一度実行する。作成済みなら同じ園を返し、新しくは作らない（`replayed: true`）。

最初の行に、書込み先（ローカルか remote か、環境名、DB名）を表示する。成功すると次の JSON を標準出力に出し、終了コード0で終わる。

```json
{
  "organization_id": "…",
  "organization_name": "ひまわり園",
  "organization_slug": "garden-…",
  "member_id": "…",
  "user_id": "…",
  "replayed": false
}
```

`--persist-to` で別の保存先（`wrangler … --persist-to` と同じ指定）を使える。`node scripts/verify-app.mjs launch` の run を対象にするときは、その run の state ディレクトリを渡す。

## 止まる場合

次の場合は何も書かずに、理由を標準エラーに出して終了コード1で止まる。

| 理由 | 意味 |
|---|---|
| `user_not_found` | そのメールの利用者がいない |
| `email_not_verified` | メールが未確認 |
| `user_inactive` | 利用者が停止中または削除済み |
| `already_owner` | その利用者がすでに同じ名前の有効な園の owner（削除済み・停止中の園は数えない） |
| `operation_conflict` | その操作IDが別の園名・メールで使われている |
| `organization_missing` | その操作IDで作った園がもう存在しない。作り直すなら新しい操作IDを使う |
| `invalid_input` | 園名（1〜256文字、前後の空白・制御文字・ゼロ幅文字などの見えない文字なし）、メール（254文字まで）、操作IDの形式が正しくない |

引数の誤り、設定の不備、ビルド結果がない・古い場合も終了コード1で、何も書かない。ローカル D1 の保存先（`--persist-to`、省いたときは既定の state）がない・ディレクトリでないときも「入力がない」「入力を読めない」と migration の手順を出して止まる。保存先がないまま wrangler に渡すと空の保存先を作ってしまうため、先に確かめる（HIRANO-736）。確かめるのはディレクトリがあることまでで、実在する別のディレクトリを渡すと、wrangler がその中に空の `v3/` を作る。渡す前にパスを確かめる。D1 の処理の途中で失敗した場合は「結果が分からない」と出して終了コード1になる。そのときは同じ操作IDで再実行し、作成済みかどうかを確かめる。

## remote D1（本人が実行する）

remote への書込みは本人が行う。リポジトリの `apps/api/wrangler.dev.jsonc` は `account_id` と `database_id` が仮の値なので、そのままでは remote を拒否する。

1. `wrangler login` 済みであることを確かめる。
2. `account_id` と対象 DB の `database_id` を実値にした設定ファイルを、リポジトリの外かコミットしない場所に用意する。JSONC（コメント・末尾カンマ）で書いてよい。
3. まず `--remote` と `--config` だけを付けて実行する。最初の行に「対象: remote D1（Cloudflare 上）/ 環境 … / DB 名 (DB ID)」を表示し、何も書かずに止まる。
4. 対象が意図した環境なら、表示された DB 名を `--confirm-database` に付けてもう一度実行する。一致しなければ書き込まない。

```bash
node scripts/bootstrap-owner.mjs --remote --confirm-database minori-v2-dev --config ~/minori/wrangler.dev.resolved.jsonc --env development \
  --name "ひまわり園" --email owner@example.com --operation-id "$operation_id"
```

CLI は渡された設定から D1 binding だけを持つ一時設定を作り、Secret や `.env` は読まない。

実行後は同じ DB を読み戻して照合する。

```bash
pnpm --filter @minori/api exec wrangler d1 execute minori-v2-dev --config ~/minori/wrangler.dev.resolved.jsonc --env development --remote --json \
  --command "SELECT action, target_type, target_id, created_at_ms FROM audit_logs WHERE action = 'membership.owner_bootstrapped' ORDER BY created_at_ms DESC LIMIT 5"
```

## 秘密情報

引数は園名・メール・操作IDだけで、トークンやパスワードは受け取らない。出力と監査行にも秘密情報やメールアドレスは含めない。

## 試験

- `apps/api/tests/owner-bootstrap.test.mjs`：service を Miniflare の D1 で試す。作成、再実行、同時実行、操作IDの衝突、拒否の各理由、batch 直前に利用者が未確認へ戻った場合の取消、作った園がアプリの園一覧に owner として出ること（BMP 外の文字を含む園名を含む）。
- `tests/bootstrap-owner.test.mjs`：CLI の引数、対象表示、remote の拒否と確認、JSONC の設定、ビルドの鮮度、拒否理由の一覧と service の一致、wrangler のローカル D1 に対する作成・再実行・拒否。
