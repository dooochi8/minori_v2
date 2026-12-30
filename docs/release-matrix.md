# リリースマトリクス（対応端末・ブラウザの表）

REQ-PLAT-01 は、対応する OS・ブラウザの版を実機と試験の結果でこの表に固定することを求めている（[01](requirements/v0.7/01-product-requirements.md)）。対象は Web（iPhone の Safari、Android の Chrome、PC の Safari・Chrome・Edge）と iOS アプリ（iPhone・iPad）。Firefox と Android アプリは対象外。

確かめる操作は T-PLAT-01 の主要操作に画像 AI を足したもの：ログイン → 園の選択 → テキスト AI（メール返信）の実行と結果の取得 → 画像 AI（ぬりえ）の実行 → ログアウト。自動ではシナリオ [`platform-main-flow`](../.agents/skills/verify/scenarios/platform-main-flow.mjs) が通し、途中の API が 4xx・5xx を1件でも返したら失敗にする（「端末差による契約外の応答0件」）。

追跡：HIRANO-772（この表と自動の行）。実機の行は本人が確かめて埋める（[外部ベータ前の確認表](beta-readiness.md) の BR-01）。

## 自動で確かめる行

Playwright のブラウザエンジンと端末の模擬（UA・画面・画素の倍率・タッチ）で、合成モード（AI は合成 Provider）のローカル環境に対して回す。模擬は本物の Safari・Chrome ではない。WebKit は iOS の Safari と同じエンジンだが、iOS 固有の挙動（ソフトウェアキーボード、safe area、押し心地、PWA、Capacitor の WebView）は確かめられない。

| 行 | 端末（模擬） | OS（UA） | ブラウザ | 版 | 確かめた日 | 確かめ方 | 結果 |
|---|---|---|---|---|---|---|---|
| `webkit-iphone` | iPhone 16（393x659、倍率3、タッチ） | iOS 18.7 | Safari 相当（WebKit） | WebKit 26.6（Playwright 1.63.0） | 2026-12-19 | 自動（CI の Browser matrix、[run 50477117126](https://github.com/dooochi8/minori_v2/actions/runs/50477117126)） | 成功（19.9 秒） |
| `webkit-ipad` | iPad Pro 11（834x1194、倍率2、タッチ） | iPadOS 12.2 | Safari 相当（WebKit） | WebKit 26.6（Playwright 1.63.0） | 2026-12-19 | 自動（CI の Browser matrix、同じ run） | 成功（11.8 秒） |
| `chromium-android` | Pixel 7（412x839、倍率2.625、タッチ） | Android 14 | Chrome 相当（Chromium） | Chromium 153.0.8010.12（Playwright 1.63.0） | 2026-12-19 | 自動（CI の Browser matrix、同じ run） | 成功（6.9 秒） |
| `suite` | PC（1280x800） | Linux | Chrome 相当（Chromium） | Chromium 153.0.8010.12（Playwright 1.63.0） | 2026-12-19 | 自動（CI の Drive scenarios、同じ run） | 成功 |

OS の列は Playwright の端末一覧の UA に書かれた版で、エンジンの版とは別。iPhone 16 の UA は OS 18.7 と Safari 26.6 を名乗り、iPad Pro 11 の UA は Playwright の一覧のまま古い版（12.2）を名乗る。版の列は CI の `matrix.md` の値。クラウドの作業環境の Chromium は 158.0.8127.88 で、CI と版が違う。

HIRANO-772 の時点で、WebKit でだけ落ちたものはない。手元（クラウドの作業環境の Chromium）では `chromium-android` を5回、PC の 1280x800 と 320x640 を1回ずつ続けて回し、7回とも成功した（6.1〜7.7 秒）。CI では最初の push で全行が1回目で成功した。

## 実機で確かめる行

| 端末 | OS | ブラウザ／アプリ | 版 | 確かめた日 | 確かめ方 | 結果 |
|---|---|---|---|---|---|---|
| iPhone | 未確認 | Safari | 未確認 | — | 実機 | 未確認 |
| iPad | 未確認 | Safari | 未確認 | — | 実機 | 未確認 |
| iPhone | 未確認 | iOS アプリ（Capacitor 8.5.2、最低 iOS 15.0 でビルド） | 未確認 | — | 実機 | 未確認 |
| iPad | 未確認 | iOS アプリ（Capacitor 8.5.2、最低 iOS 15.0 でビルド） | 未確認 | — | 実機 | 未確認 |
| Android | 未確認 | Chrome | 未確認 | — | 実機 | 未確認 |
| PC（Mac） | 未確認 | Safari | 未確認 | — | 実機 | 未確認 |
| PC（Windows か Mac） | 未確認 | Chrome | 未確認 | — | 実機 | 未確認 |
| PC（Windows） | 未確認 | Edge | 未確認 | — | 実機 | 未確認 |

iOS アプリの「最低 iOS 15.0」は Xcode の配布先の設定（`IPHONEOS_DEPLOYMENT_TARGET`）で、確かめた最低条件ではない。v0.5 の暫定 iOS 16 も検証済みの最低条件として扱わない。実機で通った OS の版を書いたときに、対応の最低条件をこの表で決める。

## 回し方

```bash
pnpm drive matrix                          # 全行（WebKit が要る）
pnpm drive matrix --rows chromium-android  # 行を絞る
pnpm drive run platform-main-flow --matrix webkit-iphone --run-id <起動中の run>
```

`matrix` は合成モードで起動し、行ごとに `platform-main-flow` を回して、表を `.artifacts/verify-app/<run>/evidence/matrix.md` と標準出力に出し、必ず cleanup する。1行でも失敗したら終了コード 1。行の定義は [scripts/release-matrix.mjs](../scripts/release-matrix.mjs)。WebKit の行は `playwright install --with-deps webkit` 済みの環境が要る。1行の失敗で残りの行を止めず、ブラウザが起動しなかった行も失敗の行として表に残す。失敗した行は trace と動画つきで撮り直す（判定に使わない）。クラウドの作業環境には Chromium しかないので（WebKit の行は「シナリオを始める前に止まった」で失敗になる）、WebKit の行は CI の `Browser matrix (WebKit and Android Chrome)` ジョブで回る（証跡は artifact `browser-matrix-evidence`）。

CI に入れるかは所要時間を測って決めた。2026-12-19 の最初の run で、ジョブ全体は2分17秒（依存とブラウザの導入39秒、build 16秒、matrix 約60秒）。同じ run の Drive scenarios（約6.5〜8分）と並行に動くので、CI 全体の待ち時間は延びない。そのため main への push だけに絞らず、PR の毎回の push と main への push で回し、`CI result` の判定に入れた。 main が PR の CI の結果を使い回したとき（[github.md](github.md#main-での使い回し)）は、main では回らないので、`CI result` のログに出る PR の実行を見る。

2026-12-28 の [run 52312060230](https://github.com/dooochi8/minori_v2/actions/runs/52312060230) では、Ubuntu の apt からの取得が遅く、WebKit の OS パッケージの導入だけでジョブの上限15分に達して止まった。drive と同じく（HIRANO-833）、OS パッケージは Playwright・OS・イメージの版ごとの cache（drive と別の key）から apt なしで入れ、cache がないときだけ apt から取って matrix の前に残す。cache がない初回も apt の遅さで落ちないよう、ジョブの上限を drive と同じ20分にした。

## 表の更新

- 自動の行：CI の Browser matrix のログ（`matrix.md` の表）から、版・日・結果を写す。Playwright の版を上げたら、WebKit と Chromium の版をこの表で更新する。
- WebKit でだけ落ちるものが見つかったら、直すか、イシューを起票して結果の列にイシュー番号を書く。
- 実機の行：本人が確かめた日に、OS とブラウザの版と結果を書く。手順は [外部ベータ前の確認表](beta-readiness.md) の「本人が確かめる手順」BR-01。
