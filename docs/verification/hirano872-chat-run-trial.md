# チャットの返事が途中で切れないことの確認（Durable Object の小さな実物）

対象イシュー: HIRANO-872。設計は [unlimited-chat.md](../implementation/unlimited-chat.md) の案 A。

## 結論（2026-12-29 JST）

**手元では、手順3の7項目が全部通った。** 45秒の返事が最後まで届き、取りに来る人がいなくても終わり、6回始めても送信は1回だった。**実際の Cloudflare ではまだ確かめていない。** 30秒の打ち切り・CPU の上限・deploy の入れ替わりは手元では再現できないので、下の手順で本人が確かめる。OK でない行が出たら、「[結果ごとの次の行動](#結果ごとの次の行動)」の表を見る。

## 試しの作り

- Durable Object `ChatRunTrial` が、始める合図でアラームをかけ、アラームの中で偽の事業者から文章を受け取る。偽の事業者は同じ Object の中で動き、0.5秒ごとに少しずつ文章を返す。外への通信も、AI の料金も発生しない。
- 途中の文章はメモリだけに置く。保存するのは状態・回数・長さ・時刻だけで、終わって1時間たつと全部消える。
- 1回の実行で D1 を50回読む（送る前に20回、書き終えてから30回）。書き込みはしない。
- 入口は `PUT /api/v1/ops/chat-run-trials/{番号}` と `GET .../partial?cursor=`。開発環境の運営者だけが使え、ほかの人・未ログイン・本番には 404 を返す。画面はない。
- チャットの実行をつなぐイシュー（HIRANO-849 の子）で、この試しは消す（「[試しの消し方](#試しの消し方)」）。

## 手元の結果

`node scripts/verify-app.mjs launch` で起動した Worker（wrangler 4.135.0 の workerd）に、下の道具を向けた（2026-12-29 19:58 JST）。

| 確かめたこと | 結果 | 中身 |
| --- | --- | --- |
| 30秒を超える返事が最後まで届く | OK | 最後まで書いた、720/720 文字、45.3 秒 |
| 取りに来る人がいなくても終わる | OK | 最後まで書いた、720/720 文字 |
| 二重に始めても、送信は1回 | OK | 6回始めて、送信 1 回 |
| 1回の起動で DB を50回呼んでも終わる | OK | 50 回呼んで、最後まで書いた |
| 書いている間に、途中の文章を返せる | OK | 書いている間に 44 回届いた。取り損ね 0 回 |
| CPU を約0.1秒使っても止められない | OK | 最後まで書いた（手元には CPU の上限が無いので、動くことだけ） |
| ログインなしでは 404 | OK | 404・404 |

- **いまの AI の実行1回は、D1 を30回呼ぶ**（園のキーで Claude を呼ぶメール返信。Claude の応答は偽物。`apps/api/tests/ai-dispatch-query-budget.test.mjs` が50回を超えたら落ちる）。チャットの分の余りは20回。
- **途中で落ちたとき：** 書いている途中で実行環境ごと止めて起動し直すと、動き直したアラームが「結果不明」で閉じ、送り直さなかった。文章は保存領域に残っていなかった（`apps/api/tests/chat-run-trial.test.mjs`）。
- **順番の総当たり：** 始める・待つ・取りに来る・途中で落ちるの6手、4,096通りを全部試し、送信は1回まで、必ず終わる、終わり方があとから変わらない、の3つが崩れなかった（`apps/api/tests/chat-run-interruption.test.mjs`。Object のクラスをそのまま使い、保存領域と時計は偽物）。
- **版を入れ替えたとき：** wrangler dev は待たずに入れ替えるので、返事は 216/5001 文字で切れて「結果不明」になり、送信は1回のままだった。道具は「deploy しても返事が切れない」を NG と出した。実際の deploy は、古い版を最大300秒動かし続ける決まりなので、結果は違う見込み。

## 本人が確かめる手順（開発環境、deploy 2回）

この試しを入れる deploy をすると、それより前の版へ `wrangler rollback` では戻せなくなる（[リリースとロールバック](../release.md)）。

コマンドはどれもリポジトリのルートで実行する。`<account-subdomain>` と `<運営者のメール>` は、`< >` ごと自分の値に替える。`<運営者のメール>` は、固定 URL のアプリに登録し、メールの確認と規約への同意を済ませた自分のアカウントのもの。

1. [開発環境の deploy 手順](../cloudflare-development.md#開発環境のdeploy手順)で main を deploy する。**ただし、その手順5の最後の「`git checkout` で設定を戻す」は、ここではまだしない。** 戻すと、下の手順2と手順4が止まる。
2. 自分のアカウントを、開発環境の運営者にする（リモートの D1 に1行書く。もう運営者なら何も変わらない）。

   ```bash
   pnpm --filter @minori/api exec wrangler d1 execute minori-v2-dev --config wrangler.dev.jsonc --env development --remote \
     --command "INSERT OR IGNORE INTO platform_operators (user_id, created_at_ms) SELECT id, unixepoch() * 1000 FROM user WHERE email = '<運営者のメール>';"
   ```

   足せたことを、次の結果が 1 になることで確かめる。0 なら、メールのつづりか、アカウントの登録を確かめる。

   ```bash
   pnpm --filter @minori/api exec wrangler d1 execute minori-v2-dev --config wrangler.dev.jsonc --env development --remote \
     --command "SELECT count(*) AS operators FROM platform_operators JOIN user ON user.id = platform_operators.user_id WHERE user.email = '<運営者のメール>';"
   ```

3. 次を実行する。パスワード（と2段階認証のコード）を聞かれるので入れる。約1分で表が出る。

   ```bash
   node scripts/chat-run-trial.mjs --url "https://minori-v2-dev.<account-subdomain>.workers.dev" --email "<運営者のメール>"
   ```

4. ターミナルを2つ、どちらもリポジトリのルートで開く。1つ目で次を実行する。

   ```bash
   node scripts/chat-run-trial.mjs --url "https://minori-v2-dev.<account-subdomain>.workers.dev" --email "<運営者のメール>" --during-deploy
   ```

   「いま、別のターミナルで deploy してください」と出たら、2つ目で次を実行する。中身は同じままでよい。150秒以内に終わればよく、返事は始めてから約5分で終わる。

   ```bash
   node scripts/cloudflare-dev.mjs deploy
   ```

5. `git checkout -- :/apps/api/wrangler.dev.jsonc` で設定を戻し、`git diff` が空であることを確かめる。
6. 出た2つの表を HIRANO-872 に貼る。表に URL・メール・パスワードは入らない。

手順4で見るのは「deploy のあと100秒書き続けられるか」。本物の返事は長くても100秒で打ち切る。古い版が動き続ける最大300秒を過ぎたときにどうなるかは、確かめない。

## 結果ごとの次の行動

「未確認」は、確かめる前に終わったという意味で、合格でも不合格でもない。

| 出た行 | 結果 | 次にすること |
| --- | --- | --- |
| 手順3・4の全部の行 | OK | 案 A のまま進める |
| どれか | 未確認 | 同じ手順をもう一度実行する。2回続いたら、表を貼って止まる |
| 30秒を超える返事が最後まで届く／取りに来る人がいなくても終わる／1回の起動で DB を50回呼んでも終わる／書いている間に、途中の文章を返せる | NG | 案 E（Queues）に替えるかを、本人が決める |
| 二重に始めても、送信は1回／deploy しても、送信は1回 | NG | 二重に請求されるおそれがある。原因が分かるまで、案 A を先へ進めない |
| CPU を約0.1秒使っても止められない | NG（ほかは OK） | 無料プランの CPU 10ミリ秒が効いている。有料プランにするか、1回の実行を分けるかを、本人が決める |
| ログインなしでは 404 | NG | 入口が開いている。main を revert して deploy し直す |
| deploy しても返事が切れない | NG | 案 A のまま進められる。deploy の間に書いていた返事は「結果不明」になるので、使う人の少ない時間に deploy する |
| 表が出ずに止まった | — | 出た文のとおりに直す。「入口が 404」なら、手順1の deploy と手順2の結果を確かめる |

## 試しの消し方

Object の種類は、設定の行を消すだけでは消えない（[公式の手順](https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/)）。

1. `apps/api/src/transport/chat-run/` の試しのクラスと入口、`apps/api/src/index.ts` の import・route・export を消す。
2. `apps/api/wrangler.dev.jsonc` の `durable_objects` の binding を消し、`exports` の `ChatRunTrial` を `{ "type": "durable-object", "state": "deleted" }` に替える。クラスがコードに残っていると、この deploy は拒否される。
3. deploy する。試しの記録は完全に消え、戻せない。この deploy をまたぐ `wrangler rollback` もできない。
4. 次の PR で `exports` の行も消す。
5. 一緒に消すもの：`scripts/chat-run-trial.mjs` と `scripts/cli-inputs.json` の行、`tests/chat-run-trial.test.mjs`、`apps/api/tests/` の `chat-run-*` と `tenant-isolation.test.mjs` の除外の2行、`tests/api-contract-routes.allowlist.json` の2行、`docs/cloudflare-development.md` の表の行。`tests/cloudflare-dev.test.mjs` の「本番の設定に Object が無い」試験は、本番に入れるときに直す。
