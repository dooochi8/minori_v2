# リリースマトリクス（対応端末・ブラウザの表）

REQ-PLAT-01 は、対応する OS・ブラウザの版を実機と試験の結果でこの表に固定することを求めている（[01](requirements/v0.7/01-product-requirements.md)）。対象は Web（iPhone の Safari、Android の Chrome、PC の Safari・Chrome・Edge）と iOS アプリ（iPhone・iPad）。Firefox と Android アプリは対象外。

確かめる操作は T-PLAT-01 の主要操作に画像 AI を足したもの：ログイン → 園の選択 → テキスト AI（メール返信）の実行と結果の取得 → 画像 AI（ぬりえ）の実行 → ログアウト。自動ではシナリオ [`platform-main-flow`](../.agents/skills/verify/scenarios/platform-main-flow.mjs) が通し、途中の API が 4xx・5xx を1件でも返したら失敗にする（「端末差による契約外の応答0件」）。

追跡：HIRANO-772（この表と自動の行）。実機の行は本人が確かめて埋める（[外部ベータ前の確認表](beta-readiness.md) の BR-01）。

## 自動で確かめる行

Playwright のブラウザエンジンと端末の模擬（UA・画面・画素の倍率・タッチ）で、合成モード（AI は合成 Provider）のローカル環境に対して回す。模擬は本物の Safari・Chrome ではない。WebKit は iOS の Safari と同じエンジンだが、iOS 固有の挙動（ソフトウェアキーボード、safe area、押し心地、PWA、Capacitor の WebView）は確かめられない。

| 行 | 端末（模擬） | OS（UA） | ブラウザ | 版 | 確かめた日 | 確かめ方 | 結果 |
|---|---|---|---|---|---|---|---|
| `webkit-iphone` | iPhone 16（393x659、倍率3、タッチ） | iOS 18.7 | Safari 相当（WebKit） | Playwright 1.63.0 の WebKit | 2026-12-19 | 自動（CI の Browser matrix） | CI の結果を待つ |
| `webkit-ipad` | iPad Pro 11（834x1194、倍率2、タッチ） | iPadOS 12.2 | Safari 相当（WebKit） | Playwright 1.63.0 の WebKit | 2026-12-19 | 自動（CI の Browser matrix） | CI の結果を待つ |
| `chromium-android` | Pixel 7（412x839、倍率2.625、タッチ） | Android 14 | Chrome 相当（Chromium） | Chromium 158.0.8127.88 | 2026-12-19 | 自動（CI の Browser matrix、手元） | 成功（手元 9.2 秒） |
| `suite` | PC（1280x800） | Linux | Chrome 相当（Chromium） | Chromium 158.0.8127.88 | 2026-12-19 | 自動（CI の Drive scenarios） | 成功（手元） |

OS の列は Playwright の端末一覧の UA に書かれた版で、エンジンの版とは別。iPad Pro 11 の UA は Playwright の一覧のまま古い版を名乗る。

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

`matrix` は合成モードで起動し、行ごとに `platform-main-flow` を回して、表を `.artifacts/verify-app/<run>/evidence/matrix.md` と標準出力に出し、必ず cleanup する。1行でも失敗したら終了コード 1。行の定義は [scripts/release-matrix.mjs](../scripts/release-matrix.mjs)。WebKit の行は `playwright install --with-deps webkit` 済みの環境が要る。クラウドの作業環境には Chromium しかないので、WebKit の行は CI の `Browser matrix (WebKit and Android Chrome)` ジョブで回る（PR の毎回の push と main への push、証跡は artifact `browser-matrix-evidence`）。

## 表の更新

- 自動の行：CI の Browser matrix のログ（`matrix.md` の表）から、版・日・結果を写す。Playwright の版を上げたら、WebKit と Chromium の版をこの表で更新する。
- WebKit でだけ落ちるものが見つかったら、直すか、イシューを起票して結果の列にイシュー番号を書く。
- 実機の行：本人が確かめた日に、OS とブラウザの版と結果を書く。手順は [外部ベータ前の確認表](beta-readiness.md) の「本人が確かめる手順」BR-01。
