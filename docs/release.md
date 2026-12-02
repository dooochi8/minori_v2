# リリースとロールバック

この文書は、何を「リリース」と呼ぶか、どこにタグを打つか、問題が出たときにどう戻すかを定める。完了範囲と Gate（G0〜G4）の正本は [07 配布・移行・完了条件](requirements/v0.7/07-release-migration.md)で、この文書は書き換えずに参照する。段階3（[factory.md](harness/factory.md)）の前提4は、この文書を指す。

状態（2026-12-02 JST）: タグは Gate のタグだけを打つと決まった。Web と iOS のタグは deploy の手段が決まってから決める。タグはまだ1つもなく、Cloudflare への deploy も1回もしていない（[Cloudflare開発環境](cloudflare-development.md)）。以下の手順のうち、実際に確かめたものは「確認済み」、確かめていないものは「未確認」と書く。

## リリースの定義

いま打つタグは Gate のタグだけとする。

| 節目 | 意味 | タグ | 打つ人・時点 |
|---|---|---|---|
| Gate 合格 | 07 の G1〜G4 の完了条件を満たし、判定を記録した | `gate-G1` 〜 `gate-G4`（注釈付きタグ。main の判定時点のコミット） | 所有者が判定を記録した後 |

- 打ち方: `git tag -a gate-G1 -m "G1 合格（判定の記録: HIRANO-N）" <main のコミット>` のあと `git push origin gate-G1`。注釈付きタグにするのは、打った人と日時（tagger date）と判定の記録先をタグ自体に残すため。軽量タグは使わない。
- タグは main のコミットにだけ打つ。ブランチや PR の途中には打たない。
- タグを付け替えない。誤って打ったときは削除せず、正しいコミットに `-fix` を付けた名前（例 `gate-G1-fix`）で打ち直し、誤りを Linear に記録する。
- 「リリース」は、`gate-*` のタグがあるコミットを指す。タグのないコミットは、main にあってもリリースではない。
- 最新の `gate-*` は、注釈付きタグの tagger date が最も新しいものとする。`git for-each-ref --sort=-taggerdate --count=1 --format='%(refname:short)' 'refs/tags/gate-*'` で求める。Gate の番号やタグ名の並びでは決めない（`-fix` の打ち直しを正しく最新にするため）。

### Web と iOS のタグ（未決）

Web の deploy と iOS の build のタグは、deploy の手段（手動の `wrangler deploy` か Actions か、TestFlight の upload の手順）が決まってから決める。それまでは打たない。候補は Web が `web-YYYYMMDD-N`（日付は JST、同じ日の N 回目）、iOS が `ios-<build番号>`。決めたらこの節を表へ移す。

## ファジングの起点

[HIRANO-543](https://linear.app/dooochi/issue/HIRANO-543) のファジングの起点は、上の方法で求めた最新の `gate-*` タグとする。`gate-*` がまだないあいだは起点がないものとして扱い、main の先頭で回した結果は「起点なし」と記録する。

## ロールバック

### コードの変更（main）

- main は squash マージだけなので、1つの PR は main 上の1コミットになる。戻すときは、そのコミットを `git revert` する PR を作る。main へ直接 push しない。
- 例外: squash に絞る前の #257〜#262 などは merge commit で main に入っている。これらを戻すときは、親を指定して `git revert -m 1 <merge commit>` にする（1 は main 側の親）。merge commit かどうかは `git log --merges` で確かめる。
- revert PR のタイトルは `revert: <元のタイトル>`、本文に元の PR 番号と、戻す理由、元の Linear イシューを書く。元のイシューは Done から戻さず、原因と再発防止を新しいイシューにする。
- revert PR も通常の PR と同じく `pnpm verify` と CI を通す。
- 確認状況: 手順は既存の GitHub の操作だけで成り立つ。この文書の作成時点で実際の revert は行っていない（未確認）。

### Web（Cloudflare Workers）

- 戻し方の第一候補は、Wrangler の `rollback` で直前の version へ戻すこと。他の文書と同じく `apps/api` で実行する形にすると、`pnpm --filter @minori/api exec wrangler rollback <version-id> --config wrangler.dev.jsonc --env development` になる。Web のタグを決めた後は、戻した先のコミットとタグの対応もここに書く。
- 第二候補は、戻したいコミットを revert した main を、通常の deploy 手順でもう一度 deploy すること。
- 確認状況: **未確認**。deploy を1回もしていないので、どちらも実行していない。固定版の Wrangler 4.135.0 に `wrangler rollback [version-id]`（Worker の version を指定して戻す）があることは、`wrangler rollback --help` で確かめた（2026-11-27）。実際に戻ること、`--config wrangler.dev.jsonc --env development` で対象を指定できること、Static Assets も一緒に戻るかは、初回の deploy 後に確かめてこの節を更新する。
- deploy と rollback は Cloudflare への外部変更なので、既存の承認条件（[Cloudflare開発環境](cloudflare-development.md)の「認証回復後の最短手順」）に従う。

### D1（データベース）

- D1 の migration は戻さない。[Database migration](database.md) の Recovery rule どおり、適用済みの migration は編集せず、直すときは新しい migration を足して前へ進める。
- コードだけを revert すると、新しい列や表が残ったままになる。revert する PR が migration を含む場合は、古いコードが新しい schema で動くか（列の追加だけなら通常は動く）を `pnpm --filter @minori/db test` とローカル D1 で確かめてから revert する。
- 確認状況: migration の失敗時の rollback と復旧はローカル D1 の試験で確認済み（`docs/database.md`）。remote D1 は未適用で、未確認。

### iOS（TestFlight）

- 配布済みの build は取り消さず、直した build を上げ直す。TestFlight で問題の build の配布を止める操作は、所有者が App Store Connect で行う。
- 確認状況: 未確認（TestFlight は未実施）。

## 自動マージ（C）を止めたとき

[factory.md](harness/factory.md) の段階では、C0 が自動マージなし（現在）、C1 が merge-ready の判定を付けるだけでマージは人、自動マージが始まるのは C2 以降である。止める条件（自動マージした変更を1件でも revert した等）に当たるのは C2 以降なので、この節は C2 を始めるときの手順である。

1. 自動マージを止め、段階を C0（自動マージなし）に戻す。止め方は C2 を有効にした手段（GitHub の設定か Actions）の逆の操作で、その手段は C2 を始めるときにこの節へ追記する。
2. 上の「コードの変更」の手順で revert PR を作る。
3. 原因を[指摘の台帳](harness/mistakes.md)に記録し、`mistake-to-rule` で lint・型・試験・harness のルールに変える。
4. Linear の HIRANO-538 系のイシューに、止めた日、revert した PR、原因、再開の条件を記録する。
5. 再開（C1 の判定からやり直すか、C2 に戻るか）は所有者が判断する。

## 決めていないこと

- Web の deploy の手段（手動の `wrangler deploy` か、Actions か）と、それに合わせた Web・iOS のタグ。決まったら「Web と iOS のタグ」と Web のロールバックの節を更新する。
