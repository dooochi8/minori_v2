# リリースとロールバック

この文書は、何を「リリース」と呼ぶか、どこにタグを打つか、問題が出たときにどう戻すかを定める。完了範囲と Gate（G0〜G4）の正本は [07 配布・移行・完了条件](requirements/v0.7/07-release-migration.md)で、この文書は書き換えずに参照する。段階3（[factory.md](harness/factory.md)）の前提4は、この文書を指す。

状態（2026-11-27 JST）: 定義の提案。タグはまだ1つもなく、Cloudflare への deploy も1回もしていない（[Cloudflare開発環境](cloudflare-development.md)）。以下の手順のうち、実際に確かめたものは「確認済み」、確かめていないものは「未確認」と書く。

## リリースの定義

| 節目 | 意味 | タグ | 打つ人・時点 |
|---|---|---|---|
| Gate 合格 | 07 の G1〜G4 の完了条件を満たし、判定を記録した | `gate-G1` 〜 `gate-G4`（軽量タグ、main の判定時点のコミット） | 所有者が判定を記録した後 |
| Web の deploy | 固定の仮URL（`minori-v2-dev`）へ deploy した main のコミット | `web-YYYYMMDD-N`（同じ日の N 回目） | deploy した人が、deploy の直後 |
| iOS の build | App Store Connect へ upload した build | `ios-<build番号>` | upload した人が、upload の直後 |

- タグは main のコミットにだけ打つ。ブランチや PR の途中には打たない。
- タグを付け替えない。誤って打ったときは削除せず、正しいコミットに `-fix` を付けた名前で打ち直し、誤りを Linear に記録する。
- 「リリース」は、上の3つのどれかのタグがあるコミットを指す。タグのないコミットは、main にあってもリリースではない。

## ファジングの起点

[HIRANO-543](https://linear.app/dooochi/issue/HIRANO-543) のファジングの起点は、最新の `gate-*` タグとする。`gate-*` がまだないあいだは、最新の `web-*` タグとする。どちらもないあいだは、起点がないものとして扱い、main の先頭で回した結果は「起点なし」と記録する。

## ロールバック

### コードの変更（main）

- main は squash マージだけなので、1つの PR は main 上の1コミットになる。戻すときは、そのコミットを `git revert` する PR を作る。main へ直接 push しない。
- revert PR のタイトルは `revert: <元のタイトル>`、本文に元の PR 番号と、戻す理由、元の Linear イシューを書く。元のイシューは Done から戻さず、原因と再発防止を新しいイシューにする。
- revert PR も通常の PR と同じく `pnpm verify` と CI を通す。
- 確認状況: 手順は既存の GitHub の操作だけで成り立つ。この文書の作成時点で実際の revert は行っていない（未確認）。

### Web（Cloudflare Workers）

- 戻し方の第一候補は、Wrangler の `rollback` で直前の version へ戻すこと。そのあと、戻した先の main のコミットに `web-YYYYMMDD-N` を打ち直す。
- 第二候補は、戻したいコミットを revert した main を、通常の deploy 手順でもう一度 deploy すること。
- 確認状況: **未確認**。deploy を1回もしていないので、どちらも実行していない。固定版の Wrangler 4.135.0 に `wrangler rollback [version-id]`（Worker の version を指定して戻す）があることは、`wrangler rollback --help` で確かめた（2026-11-27）。実際に戻ること、`--config apps/api/wrangler.dev.jsonc --env development` で対象を指定できること、Static Assets も一緒に戻るかは、初回の deploy 後に確かめてこの節を更新する。
- deploy と rollback は Cloudflare への外部変更なので、既存の承認条件（[Cloudflare開発環境](cloudflare-development.md)の「認証回復後の最短手順」）に従う。

### D1（データベース）

- D1 の migration は戻さない。[Database migration](database.md) の Recovery rule どおり、適用済みの migration は編集せず、直すときは新しい migration を足して前へ進める。
- コードだけを revert すると、新しい列や表が残ったままになる。revert する PR が migration を含む場合は、古いコードが新しい schema で動くか（列の追加だけなら通常は動く）を `pnpm --filter @minori/db test` とローカル D1 で確かめてから revert する。
- 確認状況: migration の失敗時の rollback と復旧はローカル D1 の試験で確認済み（`docs/database.md`）。remote D1 は未適用で、未確認。

### iOS（TestFlight）

- 配布済みの build は取り消さず、直した build を上げ直す。TestFlight で問題の build の配布を止める操作は、所有者が App Store Connect で行う。
- 確認状況: 未確認（TestFlight は未実施）。

## 自動マージ（C）を止めたとき

[factory.md](harness/factory.md) の止める条件（自動マージした変更を1件でも revert した等）に当たったら、次の順で戻す。いまは自動マージを有効にしていないので、この節は C1 以降を始めるときの手順である。

1. 自動マージを止め、段階を C0（判定を付けるだけ）に戻す。止め方は C を有効にした手段（GitHub の設定か Actions）の逆の操作で、その手段は C を始めるときにこの節へ追記する。
2. 上の「コードの変更」の手順で revert PR を作る。
3. 原因を 指摘の台帳（HIRANO-554 で追加する `docs/harness/mistakes.md`）に記録し、`mistake-to-rule` で lint・型・試験・harness のルールに変える。
4. Linear の HIRANO-538 系のイシューに、止めた日、revert した PR、原因、再開の条件を記録する。
5. 再開は所有者が判断する。

## 決めていないこと

- タグを打つ運用そのものの採否（所有者の判断）。採らない場合は、Gate の判定記録のコミット SHA を Linear に書く運用で代える。
- Web の deploy の手段（手動の `wrangler deploy` か、Actions か）。決まったら、この文書の Web の節とタグの打ち方を更新する。
