# チャットの返事が途中で切れないことの確認（Durable Object の小さな実物）

対象イシュー: HIRANO-872。設計は [unlimited-chat.md](../implementation/unlimited-chat.md) の案 A。

## 結論（2026-12-29 JST）

**手元では、確かめる項目が全部通った。** 45秒の返事が最後まで届き、取りに来る人がいなくても終わり、6回始めても送信は1回だった。**実際の Cloudflare ではまだ確かめていない。** 30秒の打ち切り・CPU の上限・deploy の入れ替わりは手元では再現できないので、下の手順で本人が確かめる。1つでも落ちたら、案 E（Queues）に替えるかを本人に聞く。

## 試しの作り

- Durable Object `ChatRunTrial` が、始める合図でアラームをかけ、アラームの中で偽の事業者から文章を受け取る。偽の事業者は同じ Object の中で動き、0.5秒ごとに少しずつ文章を返す。外への通信も、AI の料金も発生しない。
- 途中の文章はメモリだけに置く。保存するのは状態・回数・長さ・時刻だけで、終わって1時間たつと全部消える。
- 1回の実行で D1 を50回読む（送る前に20回、書き終えてから30回）。書き込みはしない。
- 入口は `PUT /api/v1/ops/chat-run-trials/{番号}` と `GET .../partial?cursor=`。開発環境の運営者だけが使え、ほかの人・未ログイン・本番には 404 を返す。画面はない。
- チャットの実行をつなぐイシュー（HIRANO-849 の子）で、この試しは消すか置き換える。

## 手元の結果

`node scripts/verify-app.mjs launch` で起動した Worker（wrangler 4.135.0 の workerd）に、下の道具を向けた（2026-12-29 19:26 JST）。

| 確かめたこと | 結果 | 中身 |
| --- | --- | --- |
| 30秒を超える返事が最後まで届く | OK | succeeded、720/720 文字、45.3 秒 |
| 取りに来る人がいなくても終わる | OK | succeeded、720/720 文字 |
| 二重に始めても、送信は1回 | OK | 6回始めて、送信 1 回 |
| 1回の起動の DB が50回に収まる | OK | 50 回呼んで succeeded |
| 書いている間に、途中の文章を返せる | OK | 書いている間に 44 回届いた。取り損ね 0 回 |
| CPU を約0.1秒使っても止められない | OK | succeeded（手元には CPU の上限が無いので、動くことだけ） |
| ログインなしでは 404 | OK | 404・404 |

- **いまの AI の実行1回は、D1 を30回呼ぶ**（園のキーで Claude を呼ぶメール返信。Claude の応答は偽物。`apps/api/tests/ai-dispatch-query-budget.test.mjs` が50回を超えたら落ちる）。チャットの分の余りは20回。
- **途中で落ちたとき：** 書いている途中で実行環境ごと止めて起動し直すと、動き直したアラームが「結果不明」で閉じ、送り直さなかった。文章は保存領域に残っていなかった（`apps/api/tests/chat-run-trial.test.mjs`）。
- **順番の総当たり：** 始める・待つ・取りに来る・途中で落ちるの6手、4,096通りを全部試し、送信は1回まで、必ず終わる、終わり方があとから変わらない、の3つが崩れなかった（`apps/api/tests/chat-run-interruption.test.mjs`。Object のクラスをそのまま使い、保存領域と時計は偽物）。
- **版を入れ替えたとき：** wrangler dev は待たずに入れ替えるので、返事は切れて「結果不明」になり、送信は1回のままだった。実際の deploy は最大300秒待つ決まりなので、結果は違う見込み。

## 本人が確かめる手順（開発環境、deploy 2回）

この試しを入れる deploy をすると、それより前の版へ `wrangler rollback` では戻せなくなる（[リリースとロールバック](../release.md)）。

1. 運営者として登録済みのアカウントを用意する。まだなら [運営画面](../ops-console.md) の「運営者を足す・外す」で足す。
2. [開発環境の deploy 手順](../cloudflare-development.md#開発環境のdeploy手順)で main を deploy する。
3. リポジトリのルートで次を実行する。パスワード（と2段階認証のコード）を聞かれるので入れる。約1分で表が出る。

   ```bash
   node scripts/chat-run-trial.mjs --url https://minori-v2-dev.<account-subdomain>.workers.dev --email <運営者のメール>
   ```

4. `--during-deploy` を付けて、もう一度実行する。「いま、別のターミナルで deploy してください」と出たら、別のターミナルで `node scripts/cloudflare-dev.mjs deploy` を実行する。返事は約4分続くので、その間に deploy が終わればよい。

   ```bash
   node scripts/chat-run-trial.mjs --url https://minori-v2-dev.<account-subdomain>.workers.dev --email <運営者のメール> --during-deploy
   ```

5. 出た2つの表を HIRANO-872 に貼る。表に URL・メール・パスワードは入らない。

| 結果 | 次にすること |
| --- | --- |
| 手順3が全部 OK | 案 A のまま進める |
| 手順3で「30秒」「無人」「二重」「DB」「途中の文章」のどれかが NG | 案 E（Queues）に替えるかを決める |
| 手順3で「CPU」だけ NG | 無料プランの CPU 10ミリ秒が効いている。有料プランにするか、1回の実行を分けるかを決める |
| 手順4で「返事が切れない」が NG | 案 A のまま進められる。deploy の間に書いていた返事は「結果不明」になるので、使う人の少ない時間に deploy する |
| 手順4で「書いている間に deploy が入った」が NG | 間に合っていない。手順4をやり直す |
