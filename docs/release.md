# リリースとロールバック

この文書は、何を「リリース」と呼ぶか、どこにタグを打つか、問題が出たときにどう戻すかを定める。完了範囲と Gate（G0〜G4）の正本は [07 配布・移行・完了条件](requirements/v0.7/07-release-migration.md)で、この文書は書き換えずに参照する。段階3（[factory.md](harness/factory.md)）の前提4は、この文書を指す。

状態（2026-12-05 JST）: タグは Gate のタグだけを打つと決まった。Web と iOS のタグは deploy の手段が決まってから決める。タグはまだ1つもない。Cloudflare の開発環境へは 2026-12-09 JST に初回 deploy をした（[Cloudflare開発環境](cloudflare-development.md)）。以下の手順のうち、実際に確かめたものは「確認済み」、確かめていないものは「未確認」と書く。

## リリースの定義

いま打つタグは Gate のタグだけとする。G0 は文書の準備だけなのでタグを打たない。

| 節目 | 意味 | タグ | 打つ人・時点 |
|---|---|---|---|
| Gate 合格 | 07 の G1〜G4 の完了条件を満たし、判定を記録した | `gate-G1` 〜 `gate-G4`（注釈付きタグ。main の判定時点のコミット） | 所有者が判定を記録した後 |

- 打ち方: `git tag -a gate-G1 -m "G1 合格（判定の記録: HIRANO-N）" <main のコミット>` のあと `git push origin gate-G1`。注釈付きタグにするのは、打った人と日時（tagger date）と判定の記録先をタグ自体に残すため。軽量タグは使わない。
- タグは main のコミットにだけ打つ。ブランチや PR の途中には打たない。
- タグを付け替えない。誤って打ったときは削除せず、正しいコミットに `-fix` を付けた名前（例 `gate-G1-fix`、それも誤ったら `gate-G1-fix2`）で打ち直し、誤りを Linear に記録する。
- 「リリース」は、`gate-*` のタグがあるコミットを指す。タグのないコミットは、main にあってもリリースではない。
- 最新の `gate-*` は、注釈付きタグの tagger date が最も新しいものとする。`git for-each-ref --sort=-taggerdate --count=1 --format='%(refname:short)' 'refs/tags/gate-*'` で求める。Gate の番号やタグ名の並びでは決めない（`-fix` の打ち直しを正しく最新にするため）。

### Web と iOS のタグ（未決）

Web の deploy と iOS の build のタグは、deploy の手段（手動の `wrangler deploy` か Actions か、TestFlight の upload の手順）が決まってから決める。それまでは打たない。候補は Web が `web-YYYYMMDD-N`（日付は JST、同じ日の N 回目）、iOS が `ios-<build番号>`。決めたらこの節を表へ移す。

## ファジングの起点

[HIRANO-543](https://linear.app/dooochi/issue/HIRANO-543) のファジングの起点は、上の方法で求めた最新の `gate-*` タグとする。[factory.md](harness/factory.md) のファジングの流れも、この起点を指す。`gate-*` がまだないあいだは起点がないものとして扱い、main の先頭で回した結果は「起点なし」と記録する。

## ロールバック

### コードの変更（main）

- main への PR は squash マージで入れる運用なので、#263 以降の1つの PR は main 上の1コミットになる。ただしリポジトリの設定では merge commit と rebase も有効なままで、squash は強制されていない。戻すときは、そのコミットを `git revert` する PR を作る。main へ直接 push しない。
- 例外: #262 以前には merge commit で main に入った PR が混ざる（squash のものもある）。merge commit かどうかは `git log -1 --format=%P <sha>` で親が2つあるかで確かめ、merge commit なら親を指定して `git revert -m 1 <sha>` にする（1 は main 側の親）。
- revert PR のタイトルは `revert: <元のタイトル>` とし、元のタイトルにあるイシュー ID（`(HIRANO-N)`）は外す。残すとマージで元のイシューに結び付くため。本文に元の PR 番号、戻す理由、元の Linear イシュー、原因を記録する新しいイシュー（`Part of HIRANO-N`）を書く。元のイシューは Done から戻さず、原因と再発防止を新しいイシューにする。
- 戻す PR が D1 の migration（`packages/db/drizzle/`）を含むときは、migration のファイルを revert の対象から外す。`git revert --no-commit <sha>` のあと `git checkout HEAD -- packages/db/drizzle` をしてからコミットする。schema も戻す必要があるときは、下の「D1」の方針どおり新しい migration を足す。
- revert PR も通常の PR と同じく `pnpm verify` と CI を通す。
- 確認状況: 手順は既存の GitHub の操作だけで成り立つ。この文書の作成時点で実際の revert は行っていない（未確認）。

### Web（Cloudflare Workers）

- 戻し方の第一候補は、Wrangler の `rollback` で戻したい version を指定して戻すこと。[Cloudflare開発環境](cloudflare-development.md)と同じくリポジトリルートで `pnpm --filter @minori/api exec` を通して実行する（実行時のカレントディレクトリは `apps/api` になる）。戻し先の version-id は `pnpm --filter @minori/api exec wrangler deployments list --config wrangler.dev.jsonc --env development` で調べ、`pnpm --filter @minori/api exec wrangler rollback <version-id> --config wrangler.dev.jsonc --env development -m "<戻す理由>"` で戻す。Web のタグを決めた後は、戻した先のコミットとタグの対応もここに書く。
- 第二候補は、戻したいコミットを revert した main を、通常の deploy 手順でもう一度 deploy すること。
- 確認状況: **未確認**。開発環境への初回 deploy は 2026-12-09 に済んだが、`deployments list` と rollback はどちらもまだ実行していない。固定版の Wrangler 4.135.0 に `wrangler rollback [version-id]`（Worker の version を指定して戻す）があることは、`wrangler rollback --help` で確かめた（2026-11-27 と 2026-12-05。`[version-id]`、`--config`、`--env`、`-m` を受け付ける。`deployments list` は未実行）。実際に戻ること、`--config wrangler.dev.jsonc --env development` で対象を指定できること、Static Assets も一緒に戻るかは、確かめたらこの節を更新する。
- deploy と rollback は Cloudflare への外部変更なので、AGENTS.md の既存の merge・deploy・実費利用の承認条件に従う。実行の前提（対象 account と権限の確認）は [Cloudflare開発環境](cloudflare-development.md)の「開発環境のdeploy手順」を参照する。

### D1（データベース）

- D1 の migration は戻さない。[Database migration](database.md) の Recovery rule どおり、適用済みの migration は編集せず、直すときは新しい migration を足して前へ進める。
- コードだけを revert すると、新しい列や表が残ったままになる。revert する PR が migration を含む場合は、古いコードが新しい schema で動くかを確かめてから revert する。NULL を許すか既定値のある列や、新しい表の追加だけなら古いコードは動く。`NOT NULL` で既定値のない列を足していると、古いコードの INSERT は失敗する。確かめ方は、migration を当てたローカル D1 で、revert 後のコードの `pnpm verify` を通すこと。
- 確認状況: migration の適用が途中で失敗したときの巻き戻しと再適用は、ローカル D1 の試験で確認済み（[Database migration](database.md)）。適用済みの schema を戻す手段は持たない。remote D1 は未適用で、未確認。

### iOS（TestFlight）

- 配布済みの build は取り消さず、直した build を上げ直す。TestFlight で問題の build の配布を止める操作は、所有者が App Store Connect で行う。
- 確認状況: 未確認（TestFlight は未実施）。

## Claude がマージした変更を revert したとき

所有者の指示により、Claude は [GitHub手順の「マージ」](github.md#マージ) の条件を満たした PR を squash マージする。これは所有者がマージを任せている運用で、[factory.md](harness/factory.md) の自動マージの段階（現在は C0）とは別に扱う。そのため factory.md の C0〜C2 の段階はこの節では変えず、同書の止める条件（自動マージした変更を revert したら C0 に戻す）は C2 以降の自動マージが対象で、この運用には直接は当たらない。続けるかどうかは下の手順4のとおり所有者が判断する。

Claude がマージした PR を revert したときは、次の順に進める。

1. 上の「コードの変更」の手順で revert PR を作る。revert PR のマージも、通常の PR と同じ条件に従う。
2. 原因と再発防止のための新しい Linear イシューを作り、元の PR、revert PR、戻した理由、自己レビューとレビュー役がその問題を見落とした理由を記録する。元のイシューは Done から戻さない。
3. 原因を指摘の台帳（harness/mistakes.md）に記録し、`mistake-to-rule` で lint・型・試験・harness のルールに変える。
4. Claude がマージを続けるか、任せる条件を変えるかは所有者が判断する。この文書では決めない。

## 決めていないこと

- Web の deploy の手段（手動の `wrangler deploy` か、Actions か）と、それに合わせた Web・iOS のタグ。決まったら「Web と iOS のタグ」と Web のロールバックの節を更新する。
