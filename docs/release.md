# リリースとロールバック

この文書は、何を「リリース」と呼ぶか、どこにタグを打つか、問題が出たときにどう戻すかを定める。完了範囲と Gate（G0〜G4）の正本は [07 配布・移行・完了条件](requirements/v0.7/07-release-migration.md)で、この文書は書き換えずに参照する。段階3（[factory.md](harness/factory.md)）の前提4は、この文書を指す。

状態（2026-12-15 JST）: Gate のタグに加え、Web の deploy と iOS の TestFlight 提出にもタグを打つと決まった（所有者の決定、HIRANO-555）。Web の deploy 手段は、本人の Mac で `node scripts/cloudflare-dev.mjs deploy` を実行する手動の手順とする。タグはまだ1つもない。Cloudflare の開発環境へは 2026-12-09 JST に初回 deploy をした（[Cloudflare開発環境](cloudflare-development.md)）。以下の手順のうち、実際に確かめたものは「確認済み」、確かめていないものは「未確認」と書く。

## リリースの定義

タグは次の3種類を打つ。G0 は文書の準備だけなのでタグを打たない。

| 節目 | 意味 | タグ | 打つ人・時点 |
|---|---|---|---|
| Gate 合格 | 07 の G1〜G4 の完了条件を満たし、判定を記録した | `gate-G1` 〜 `gate-G4`（注釈付きタグ。main の判定時点のコミット） | 所有者が判定を記録した後 |
| Web の deploy | 下の「Web の deploy」の手順で Cloudflare へ deploy した | `web-YYYYMMDD-N`（注釈付きタグ。deploy した作業ツリーの HEAD＝置換前の main のコミット。日付は JST、同じ日の N 回目は 1 から） | deploy した人が、Cloudflare開発環境の deploy 手順10（固定URLの受入表）を確かめた後 |
| iOS の提出 | TestFlight へ build を upload した | `ios-<MARKETING_VERSION>-<build番号>`（注釈付きタグ。build した作業ツリーの HEAD＝main のコミット。build 番号は upload した値で、リポジトリの `CURRENT_PROJECT_VERSION` とは違う。[TestFlight の内部配布](testflight-internal.md) の「Build 番号」。例 `ios-1.0-12`） | 提出した人が、App Store Connect で build が処理済みになったのを確かめた後 |

- 打ち方: `git tag -a gate-G1 -m "G1 合格（判定の記録: HIRANO-N）" <main のコミット>`。Web は `git tag -a web-20261212-1 -m "Web deploy（Cloudflare の version-id: <id>、記録: HIRANO-N）" HEAD`、iOS は `git tag -a ios-1.0-12 -m "TestFlight 提出（記録: HIRANO-N）" HEAD` のように、戻すときに要る対応（Web は version-id）をタグのメッセージに残す。どのタグも打った後に `git push origin <タグ名>` で push する。注釈付きタグにするのは、打った人と日時（tagger date）と判定の記録先をタグ自体に残すため。軽量タグは使わない。
- タグは main のコミットにだけ打つ。ブランチや PR の途中には打たない。
- タグを付け替えない。誤って打ったときは削除せず、正しいコミットに `-fix` を付けた名前（例 `gate-G1-fix`、それも誤ったら `gate-G1-fix2`）で打ち直し、誤りを Linear に記録する。
- 「リリース」は、`gate-*` のタグがあるコミットを指す。タグのないコミットは、main にあってもリリースではない。`web-*` と `ios-*` は「どのコミットを配った（deploy・提出した）か」の記録で、リリースの判定には使わない。
- 最新の `gate-*` は、注釈付きタグの tagger date が最も新しいものとする。`git for-each-ref --sort=-taggerdate --count=1 --format='%(refname:short)' 'refs/tags/gate-*'` で求める。Gate の番号やタグ名の並びでは決めない（`-fix` の打ち直しを正しく最新にするため）。

### Web の deploy

Web の deploy は、本人の Mac で [Cloudflare開発環境](cloudflare-development.md#開発環境のdeploy手順)の「開発環境のdeploy手順」に従い `node scripts/cloudflare-dev.mjs deploy` を実行する手動の手順とする。GitHub Actions からの deploy は行わない（Cloudflare の API Token を GitHub の Secret に置くことと CI の変更が要るため。所有者の決定、2026-12-15、HIRANO-555）。

- deploy の前に `git fetch origin` を行い、`git rev-parse HEAD` が `git rev-parse origin/main` と一致することを確かめる。deploy の作業ツリーにはコミットしない config の置換（`account_id`・`database_id`・`AUTH_TRUSTED_ORIGIN`、Resend を使うときは `AUTH_EMAIL_DELIVERY`）が入るので、`git status --porcelain` に出る行が ` M apps/api/wrangler.dev.jsonc` の1行だけであることも確かめる（`git diff --stat` は staged の変更と未追跡のファイルを見ないので、build に入るのにタグの HEAD にない変更を見落とす）。`web-*` タグはこの HEAD に打つ。
- タグのメッセージには、deployment の ID ではなく version の ID を書く（`rollback` が受け取るのは version-id）。deploy の出力と `wrangler deployments list` のどの行に version-id が出るかは**未確認**で、次の deploy で確かめてここに書く。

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

- 戻し方の第一候補は、Wrangler の `rollback` で戻したい version を指定して戻すこと。[Cloudflare開発環境](cloudflare-development.md)と同じくリポジトリルートで `pnpm --filter @minori/api exec` を通して実行する（実行時のカレントディレクトリは `apps/api` になる）。リポジトリの config の `account_id` はプレースホルダなので、deploy 手順5と同じく作業ツリーで `account_id` を実値に置換してから実行し、終わったら `git checkout -- apps/api/wrangler.dev.jsonc` で戻す。手順は次のとおり。
  1. 戻したい `web-*` タグのメッセージから version-id を取る（`git tag -n9 'web-*'`）。
  2. `pnpm --filter @minori/api exec wrangler deployments list --config wrangler.dev.jsonc --env development` で、その version が残っていることを確かめる（直近の deployment に出ない古い version は `wrangler versions list` で探す。どちらの出力も未確認）。
  3. `pnpm --filter @minori/api exec wrangler rollback <version-id> --config wrangler.dev.jsonc --env development -m "<戻す理由>"` で戻す。
  4. 戻した先のタグと理由を Linear に記録する。rollback では新しいコミットを deploy していないのでタグを打たない。そのため rollback の後は、最新の `web-*` タグがいま動いている版とは限らない。いまの版は `deployments list` と Linear の記録で判断する。
- 戻す範囲に remote D1 の migration を当てた deploy が含まれるときは、Worker を戻しても schema は戻らない。下の「D1」と同じく、古いコードが新しい schema で動くかを先に確かめる。
- 第二候補は、戻したいコミットを revert した main を、通常の deploy 手順でもう一度 deploy すること。
- 確認状況: **未確認**。開発環境への初回 deploy は 2026-12-09 に済んだが、`deployments list` と rollback はどちらもまだ実行していない。固定版の Wrangler 4.135.0 に `wrangler rollback [version-id]`（Worker の version を指定して戻す）があることは、`wrangler rollback --help` で確かめた（2026-11-27 と 2026-12-05。`[version-id]`、`--config`、`--env`、`-m` を受け付ける）。実際に戻ること、`--config wrangler.dev.jsonc --env development` で対象を指定できること、Static Assets も一緒に戻るかは、確かめたらこの節を更新する。
- deploy と rollback は Cloudflare への外部変更なので、AGENTS.md の既存の merge・deploy・実費利用の承認条件に従う。実行の前提（対象 account と権限の確認）は [Cloudflare開発環境](cloudflare-development.md)の「開発環境のdeploy手順」を参照する。

### D1（データベース）

- D1 の migration は戻さない。[Database migration](database.md) の Recovery rule どおり、適用済みの migration は編集せず、直すときは新しい migration を足して前へ進める。
- コードだけを revert すると、新しい列や表が残ったままになる。revert する PR が migration を含む場合は、古いコードが新しい schema で動くかを確かめてから revert する。NULL を許すか既定値のある列や、新しい表の追加だけなら古いコードは動く。`NOT NULL` で既定値のない列を足していると、古いコードの INSERT は失敗する。確かめ方は、migration を当てたローカル D1 で、revert 後のコードの `pnpm verify` を通すこと。
- 確認状況: migration の適用が途中で失敗したときの巻き戻しと再適用は、ローカル D1 の試験で確認済み（[Database migration](database.md)）。適用済みの schema を戻す手段は持たない。remote D1 は未適用で、未確認。
- データを失った・壊したときに D1 を過去の時点へ戻す手順（Time Travel、R2 の合わせ方、公開前の再適用）は [復旧手順と障害の連絡](recovery.md) にある。schema ではなくデータを戻す手順で、migration の方針（前へ進める）は変えない。

### iOS（TestFlight）

- 本人への内部配布（Archive から upload、インストールと更新の確認）は [TestFlight の内部配布](testflight-internal.md) にある。
- 外部テスター（園の職員）への配布の準備と審査に出す情報は [TestFlight の外部配布](testflight-external.md) にある。
- 配布済みの build は取り消さず、直した build を上げ直す。TestFlight で問題の build の配布を止める操作は、所有者が App Store Connect で行う。
- 確認状況: 未確認（TestFlight は未実施）。

## Claude がマージした変更を revert したとき

所有者の指示により、Claude は [GitHub手順の「マージ」](github.md#マージ) の条件を満たした PR を squash マージする。これは所有者がマージを任せている運用で、[factory.md](harness/factory.md) の自動マージの段階（現在は C0）とは別に扱う。そのため factory.md の C0〜C2 の段階はこの節では変えず、同書の止める条件（自動マージした変更を revert したら C0 に戻す）は C2 以降の自動マージが対象で、この運用には直接は当たらない。続けるかどうかは下の手順4のとおり所有者が判断する。

Claude がマージした PR を revert したときは、次の順に進める。

1. 上の「コードの変更」の手順で revert PR を作る。revert PR のマージも、通常の PR と同じ条件に従う。
2. 原因と再発防止のための新しい Linear イシューを作り、元の PR、revert PR、戻した理由、自己レビューとレビュー役がその問題を見落とした理由を記録する。元のイシューは Done から戻さない。
3. 原因を指摘の台帳（harness/mistakes.md）に記録し、`mistake-to-rule` で lint・型・試験・harness のルールに変える。
4. Claude がマージを続けるか、任せる条件を変えるかは所有者が判断する。この文書では決めない。

## まだ確かめていないこと

- Web の `deployments list` と `rollback` の実行（上の「Web（Cloudflare Workers）」の確認状況）。確かめたら同じ節を更新する。
- deploy の出力と `deployments list` のどこに version-id が出るか（上の「Web の deploy」）。
- iOS の TestFlight への提出と `ios-*` タグ（TestFlight は未実施）。
