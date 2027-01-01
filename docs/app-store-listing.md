# App Store の掲載情報の下書き

App Store への申請（G4）で App Store Connect に入れる掲載情報の下書き（HIRANO-776）。プライバシーの申告（栄養ラベル）、年齢区分の質問票の答え、説明文・サブタイトル・キーワード、画面写真の撮り方をまとめる。

- **最終の文面と申告の答えは本人が決める。** この文書は案と根拠を並べる。
- App Store Connect への入力と申請は本人が行う。明示の指示があるまで申請しない。
- Apple の要件は 2026-12-18 JST に App Store Connect ヘルプと App privacy details のページで確かめた。申請の前に同じページで変わっていないか見直す。
- 外部テスター向けの情報（Beta App Description・審査メモ・審査用のデモ環境・サポート URL とプライバシーポリシー URL）は [TestFlight の外部配布](testflight-external.md) にある。ここでは重ねて書かない。

## App のプライバシー（栄養ラベル）

### 申告する項目（案）

Apple の「collect」は、端末の外へ送ったデータを、要求の処理に必要な時間を超えて読める形で持つこと。どれも利用者のアカウントに結び付く（Linked to You）。広告やデータブローカーとの共有はしないので、追跡（Tracking）には使わない。広告・SDK・解析ツールは入っていない（`apps/client/package.json`、`apps/api/package.json`、`apps/ios/package.json` の依存は React・React Router・motion・madeofjelly・isbot・Hono・Better Auth・aws4fetch・Capacitor だけ）。

| Apple の種類 | 集めるもの | コードの根拠 | 目的 | 結び付く | 追跡 |
|---|---|---|---|---|---|
| Contact Info › Name | 登録時の名前（画面ではお名前） | `packages/db/src/auth-schema.generated.ts` の `user.name`、`apps/client/app/register-panel.ts` | App Functionality | はい | いいえ |
| Contact Info › Email Address | ログイン用のメールアドレス、招待の宛先、園の申し込みの連絡先メール。確認・招待メールの送信に Resend を使う | `auth-schema.generated.ts` の `user.email`、`packages/db/src/schema.ts` の `tenant_invitations.recipient_email`・`email_verification_challenges.email`・`organization_applications.contact_email`、`apps/api/src/resend-email.ts` | App Functionality | はい | いいえ |
| Identifiers › User ID | アカウントの ID（園・成果物・利用量の記録が指す） | `auth-schema.generated.ts` の `user.id`、`schema.ts` の `ai_runs.user_id` など | App Functionality | はい | いいえ |
| User Content › Photos or Videos | 「画像を準備する」で上げる PNG（30日保存） | `apps/api/src/domain/files/index.ts` の `USER_UPLOAD_RETENTION_MS`、`schema.ts` の `private_files`、`apps/client/app/file-upload/purpose.ts`。カメラで撮って上げることもあるので `Info.plist` に `NSCameraUsageDescription` がある | App Functionality | はい | いいえ |
| User Content › Other User Content | AI への入力、作った文章と画像（ぬりえ・イラスト）、編集した下書きと版、園内の共有、履歴の題名、評価の本文の提供（同意したときだけ）、園の申し込みの園名・都道府県・役職 | `schema.ts` の `ai_run_inputs.input_json`・`ai_run_results`・`drafts`・`artifact_versions`・`artifacts`・`ai_generated_image_staging`（生成した画像は R2 に置く）・`shared_artifacts`・`ai_run_history_preferences.title`・`feedback_submissions.snapshot_content`・`organization_applications` | App Functionality | はい | いいえ |
| Usage Data › Product Interaction | 成果物の生成・コピー・保存・共有の記録（本文なし）、評価（良い・悪い）、ホームのお気に入り、機能ごとの利用量 | `schema.ts` の `artifact_usage_events`・`feedback_submissions.rating`・`user_preferences`・`usage_ledger`、週次の数値は `apps/api/src/domain/kpi/` | App Functionality、Analytics | はい | いいえ |

上の6つは `apps/ios/ios/App/App/PrivacyInfo.xcprivacy` の `NSPrivacyCollectedDataTypes` と同じ（種類・結び付き・追跡・目的が一致）。下の「本人の判断が要る点」で申告を足すと決めたら、manifest と `tests/ios-release-readiness.test.mjs` も同じ PR で直す。

### 申告しない項目と理由

| 項目 | 理由 | 根拠 |
|---|---|---|
| Location（Precise・Coarse） | 端末の位置を取らない。園の申し込みの都道府県は園の所在地で、利用者の位置ではない | `Info.plist` に位置の説明文がない、`organization_applications.prefecture` |
| Contacts・Health・Financial・Sensitive Info・Purchases | 扱わない。アプリ内の課金はない。AI の料金は園が事業者へ直接払う（規約 第10条・第11条） | 依存と `schema.ts` の表の一覧 |
| Audio Data | 録音しない。同意の種類に `recording` はあるが、録音の機能はない | `schema.ts` の `consent_records_purpose`、`Info.plist` にマイクの説明文がない |
| Device ID | 広告 ID も端末固有の ID も取らない。ATT も使わない | `PrivacyInfo.xcprivacy` の `NSPrivacyTracking` が false |
| Search History・Browsing History | 履歴の絞り込みの条件は要求のたびにクエリで送るだけで、保存しない（Worker のログもクエリ文字列を伏せる）。アプリの外の閲覧は見ない | `apps/client/app/ai-results/model.ts`、`apps/api/wrangler.production.jsonc` の `redact_query_string` |
| Crash Data・Performance Data | 解析 SDK はない。性能の記録は送らない。画面の予期しない例外は、種類と画面名の日ごとの件数だけを自社の API へ送る（文面・URL・利用者は送らず、件数は利用者に結び付けない。HIRANO-786。送信回数の上限のため、利用者ごとの鍵つき HMAC と今の時間帯の回数だけを持つ。HIRANO-792）。申告するかは下の4で決める | 依存の一覧、`packages/contracts/src/client-errors.ts`、`schema.ts` の `client_error_counts` |
| Customer Support | 問い合わせはアプリの外のメールで受ける。アプリの中で問い合わせ本文を集めない | `apps/client/app/support/contact.ts` |
| 園の AI の API キー | AI 事業者へ接続するための資格情報で、Apple の種類に当たらない（パスワードと同じ扱い）。登録操作の回数制限のために、ハッシュと回数も持つ | `schema.ts` の `organization_ai_credentials`・`ai_key_attempt_limits` |
| 2段階認証の秘密鍵・使用済みコード | 本人確認のための仕組みで、Apple の種類に当たらない（パスワードと同じ扱い） | `auth-schema.generated.ts` の `two_factor`、`schema.ts` の `two_factor_used_codes` |

### 本人の判断が要る点

1. **受信したメールの本文（Emails or Text Messages）**：メール返信は、保護者から届いたメールの本文を「受信したメール」に貼り付けて AI へ送り、`ai_run_inputs.input_json` に保持期間（既定365日）のあいだ残す（`packages/contracts/src/mail-reply.ts` の `originalEmail`）。Apple の Emails or Text Messages は「件名・差出人・宛先・本文を含む」と定義している。今は Other User Content に含めているが、**Emails or Text Messages を足すほうが安全**と考える（足しても追跡ではないので、ラベルに「追跡に使うデータ」は出ない）。足すなら manifest も同じ PR で直す。
2. **IP アドレスと User-Agent**：Better Auth は Session に `user_agent` を保存する（`auth-schema.generated.ts` の `session`）。`ip_address` の列もあるが、新しい Session では常に空にする（`apps/api/src/auth.ts`、HIRANO-817）。それより前に作った Session には、`x-forwarded-for` の値が残っている場合がある（本番の D1 では未確認。`SELECT COUNT(*) FROM session WHERE ip_address <> '';` で分かる。Session は作成から30日で使えなくなるが、行は自動では消えない）。別に、登録の回数制限はメールアドレスと `cf-connecting-ip` のハッシュを15分の枠で3つ分持つ（`apps/api/src/auth-rate-limit.ts`、`auth_rate_limit_counters`）。Apple に IP の種類はなく、[TestFlight の外部配布](testflight-external.md) は「位置の推定にも使わないので申告しない」と決めている。**この判断を続けるなら申告は不要**。
3. **Worker のログ**：`apps/api/wrangler.production.jsonc` は `observability` を有効（全件、クエリ文字列は伏せる）にしていて、Cloudflare が要求の URL・状態・`console` の出力を一定期間残す。アプリの `console` には園の ID・ジョブの ID・失敗の種類とエラーの文面を書く（`apps/api/src/index.ts`、`apps/api/src/resend-email.ts`、`apps/api/src/transport/retention/scheduled.ts`、`apps/api/src/platform/failure.ts` の `describeError` と、それを使う `apps/api/src/domain/retention/conversation-retention.ts` の `describeFailure` は `Error` の名前と文面をそのまま書く。定期処理と `/api/health` の失敗の行もこれを使う）。捕まえていない例外の内容も Cloudflare が残す。障害対応のための記録で、エラーの文面に何が入るかをコードで絞っていないので、**Diagnostics › Other Diagnostic Data（App Functionality、結び付く）として申告するのを勧める**。申告しない案は、利用者に結び付けて使わないことを理由にする。
4. **画面の予期しない例外の件数（HIRANO-786）**：ログイン中の画面で起きた例外の種類（`TypeError` など）と画面名を、日ごとの件数として API へ送る（`client_error_counts`）。文面・URL・利用者・園は送らず、件数は利用者に結び付けない。送信回数の上限（1時間30回、HIRANO-792）のために利用者ごとの鍵つき HMAC と今の時間帯の回数を持つ（前の時間帯の回数は上書きか毎時の消去で消えるが、D1 の Time Travel の7日には残る）。件数とは結び付かず、登録の回数制限（2 の `auth_rate_limit_counters`）と同じ扱いなので申告の判断は変わらないと考える（本人の確認待ち）。Apple の Crash Data は「クラッシュのログ」を指すので、件数だけなら当たらないとも読めるが、**3 の判断と合わせて Diagnostics（Crash Data または Other Diagnostic Data、結び付けない・App Functionality）に足すのを勧める**。決まるまで申告は変えない。

### プライバシーポリシーとの照合

`apps/client/app/legal/documents.ts` のプライバシーポリシー（HIRANO-656 の本文）とコードを比べた。直すのは HIRANO-656 の側で、ここでは食い違いだけを挙げる。

| ポリシーの箇所 | 書いてあること | コードの実際 |
|---|---|---|
| 4. 外部の事業者に送る情報 | 文章の作成は Anthropic（Claude API）、画像の作成は Google（Gemini API） | 2026-12-28 時点の Provider は `apps/api/src/domain/ai/worker-providers.ts` の `WORKER_PROVIDERS` にある `synthetic`・`gemini`（画像だけ）・`claude`（文章だけ）で、どれも開発環境だけ。本番で動く Provider は1つもない。本番の Provider は HIRANO-610 で決まるので、そのときに表を合わせる |
| 2. 取り扱う情報 | 入力と生成物、同意、利用の記録、端末の情報 | 「画像を準備する」で上げる画像（30日保存）、評価（良い・悪い）と同意して提供した本文、Session の User-Agent と IP アドレス（IP は HIRANO-817 より前の Session に値が残っている場合）、登録の回数制限のためのメールアドレスと送信元 IP のハッシュ（15分の枠を3つ分）、API キーの操作の回数制限のための利用者・園ごとのハッシュと回数（`ai_key_attempt_limits`）、ホームのお気に入り（`user_preferences`）、履歴に付けた題名（`ai_run_history_preferences.title`）、サポートに見せる許可の相談の内容と記録（`support_access_grants`。7. の表にはある）が書かれていない |
| 7. 保存する期間 | 入力と生成物、版、共有、端末、サポートに見せる許可（相談の内容は許可が終わって90日）、利用の記録 | 上げた画像の30日と、提供した本文の90日（`packages/contracts/src/feedback.ts` の `FEEDBACK_SNAPSHOT_RETENTION_DAYS`）が表にない |
| 4. 外部の事業者に送る情報（契約者） | AI 事業者と契約するのは園で、運営者は園のキーで送る。Google へは、契約者が見る利用の記録に、入力と生成物を保存しない指定を付ける（HIRANO-815） | キーは園ごとに持ち、別の園や運営者のキーへ切り替えない（`apps/api/src/domain/ai-keys/run-key.ts`）。Gemini には `store: false` を付ける（`apps/api/src/domain/ai/gemini-generate-content.ts`）。Claude への要求には同じ指定がない。事業者の画面で実際に見えないことは、HIRANO-610 で実 API を使うときに確かめる |
| 2. 取り扱う情報（同意の記録） | 文書の本文や IP アドレスは記録しない | 同意の記録（`consent_records`）には確かに IP がない。Session にも新しい IP は入らない（HIRANO-817）が、登録の回数制限は送信元 IP のハッシュを持つので、2. の書き方は「同意の記録には」に限っていることが読み手に分かるようにする |

食い違いのない点：名前・メールアドレス・園の申し込みの項目、共有の範囲、保持期間の既定365日（`packages/contracts/src/retention.ts`）、Resend でのメール送信、端末の未送信の入力。

## 年齢区分（質問票の答えの案）

App Store Connect の年齢区分は2025年の新しい質問票（4+・9+・13+・16+・18+）。答えは内容の頻度（なし・まれ・頻繁）と機能の有無で決まる。

| 区分 | 質問 | 答えの案 | 理由 |
|---|---|---|---|
| In-App Controls | Parental Controls | なし | 保護者向けの管理機能はない |
| In-App Controls | Age Assurance | なし | 年齢を確かめる仕組みはない。規約 第3条は18歳以上の園の職員に限っている |
| Capabilities | Unrestricted Web Access | なし | アプリは自分の画面だけを開く。外部へのリンクはメール（`mailto:`）だけで、自由にページを開く機能はない。キーの登録欄にある事業者のページへのリンクは、アプリには出さない（HIRANO-831） |
| Capabilities | User-Generated Content | なし（本人判断） | 共有は招待制の同じ園の職員の中だけで、不特定多数へ配らない（Apple の定義は「broad distribution」）。「あり」でも区分は4+のまま。ただし「あり」にすると、Guideline 1.2 の通報・ブロックの仕組みを審査で問われうる |
| Capabilities | Messaging and Chat | なし | 利用者どうしの会話機能はない。「minori AI」（相談）は準備中で、人どうしの会話ではない |
| Capabilities | Social Media・Shared Location・Advertising | なし | ない |
| Mature Themes | Profanity or Crude Humor・Horror/Fear・Alcohol, Tobacco, or Drug Use・Dating and Relationships | なし | 保育の文章・教材だけを作る。劇の台本も園児向けの題材 |
| Medical or Wellness | Medical or Treatment Information・Health or Wellness Topics | なし | 規約 第7条で医療の判断に使えないと書いている。指導要録は発達の記録で、医療情報ではない |
| Sexuality or Nudity | すべて | なし | |
| Violence | Cartoon or Fantasy Violence ほか | なし（本人判断） | 劇の台本で昔話の鬼退治などを AI が書く可能性はある。審査で指摘されたら「まれ」（9+）に上げる |
| Chance-Based Activities | すべて | なし | |

結果の案は **4+**。年齢区分は内容の区分で、利用できる人（規約の18歳以上）とは別。子ども向けのカテゴリ（Kids）は選ばない。

## 掲載文（案）

本人が案を選んで直す。キーワードは UTF-8 で100バイトまで（日本語は1文字3バイト）、各語は3文字以上（Apple の「each greater than two characters」）。App 名と会社名（App Store Connect に登録した開発者名）は検索の対象なのでキーワードに重ねない。下の表の長さは `tests/app-store-listing.test.mjs` が数え直し、上限・各語の長さ・App 名との重なりを確かめる（会社名は本人が決めるので試験では見ない）。上限を超えると `pnpm verify` が落ちる。表を直したら長さの列も直す。

| 項目 | 案 | 長さ |
|---|---|---|
| 名前 | minori | 6文字 |
| 名前 | minori 保育の文章と教材をAIで下書き | 22文字 |
| サブタイトル | 保育の文章と教材づくりをAIで | 15文字 |
| サブタイトル | 保護者へのメールも劇の台本もAIで下書き | 20文字 |
| サブタイトル | 保育園・幼稚園の職員のためのAI下書き | 19文字 |
| キーワード | 保育園,幼稚園,保育士,メール返信,製作遊び,ぬりえ,イラスト,指導要録 | 94バイト |
| キーワード | 保育士,幼稚園教諭,保護者対応,製作遊び,ぬりえ,指導要録,発表会,劇の台本 | 100バイト |
| キーワード | 保育園,保育士,幼稚園,保護者,メール文例,発表会,劇の台本,ぬりえ | 88バイト |
| プロモーションテキスト | 保護者へのメール返信、製作の案、ぬりえ、イラスト、指導要録の文案、劇の台本を、入力した内容からAIが下書きします。作ったものは園の中で共有できます。 | 74文字 |
| プロモーションテキスト | 毎日の文章づくりと教材の準備を、AIの下書きで軽くします。下書きは必ず人が確かめてから使う前提で、編集と版の保存ができます。 | 62文字 |

### 説明文（案A：機能を並べる）

> minori は、保育園・幼稚園で働く職員のための、文章づくりと教材準備のアプリです。入力した内容をもとに AI が下書きを作り、職員が確かめて仕上げます。
>
> できること
> ・メール返信：保護者から届いたメールと伝えたい要点から、返信の下書きを作ります。
> ・製作レシピ：素材・年齢・季節から、製作の案を考えます。
> ・ぬりえ・イラスト：テーマや画風から、園で使える画像を作ります。
> ・指導要録：今年のエピソードから、文案と見直しの点を作ります。
> ・劇脚本メーカー：学年・人数・長さ・テーマから、配役と台本を作ります。
>
> 園で使うために
> ・園ごとに使います。園長などの管理者が職員を招待します。
> ・作ったものは「園全員」または「管理者のみ」を選んで園の中で共有できます。共有していないものは本人だけが見られます。
> ・下書きは編集でき、版を保存して戻せます。
> ・AI に送る前に、子どもの実名など個人情報らしい入力に注意を出します。
>
> ご注意
> ・AI の下書きには誤りが含まれることがあります。使う前に必ず内容を確かめてください。
> ・園の作成は申し込み制で、運営の承認のあとに使えるようになります。
> ・AI の機能を使うには、園が AI の事業者（Anthropic・Google）と契約し、その API キーを登録する必要があります。AI の料金は、事業者から園に請求されます。

### 説明文（案B：短く）

> 保護者へのメール返信、製作の案、ぬりえ・イラスト、指導要録の文案、劇の台本。保育の現場で毎日書くものを、AI の下書きから始められます。作ったものは編集・版の保存・園の中での共有ができます。園ごとの招待制で、共有していない入力と結果は本人だけが見られます。AI の機能を使うには、園が AI の事業者（Anthropic・Google）と契約し、その API キーを登録する必要があります。AI の下書きは、使う前に必ず内容を確かめてください。

説明文は、申請する build で本番に実際に動く機能だけを書く（Guideline 2.3.1）。2026-12-18 時点では本番の AI Provider が決まっていない（HIRANO-610）ので、申請の前に機能の一覧を見直す。準備中の「minori AI」（相談）は書かない。API キーの登録は Web だけで行い、アプリには登録欄を置かない（2026-12-28 本人決定、HIRANO-831）。

### そのほかの項目（案）

| 項目 | 案 | 理由 |
|---|---|---|
| 主カテゴリ | 仕事効率化 | 職員の文章・教材づくりの道具 |
| 副カテゴリ | 教育 | 保育・幼児教育の現場向け |
| 著作権 | `<年> <運営者名>`（規約の運営者と同じ名前） | |
| 配信する国 | 日本だけ | 2026-12-16 本人決定（[TestFlight の外部配布](testflight-external.md)） |
| サポート URL・プライバシーポリシー URL | [TestFlight の外部配布](testflight-external.md) の「URL とフィードバックの宛先」と同じ | |

## 画面写真

### 撮り方

```bash
pnpm install --frozen-lockfile
pnpm --filter @minori/contracts exec tsc -b
pnpm store:screenshots                    # iPhone と iPad の両方
pnpm store:screenshots --device ipad-13   # 1端末だけ
```

`scripts/app-store-screenshots.mjs` が次を順に行う。

1. drive の run を合成モード（`launch --synthetic`）で起動する。開発用の D1・R2・秘密情報は使わない。
2. 見本の利用者（見本 はな、`hana@example.com`）と園（ひだまり保育園）を作る。
3. drive のシナリオ `app-store-screenshots`（`.agents/skills/verify/scenarios/app-store-screenshots.mjs`）を端末ごとに `--device` で回し、ホーム・メール返信の下書き・ぬりえ・劇の台本・履歴・園の共有を、画面に見えている範囲で撮る。各写真の前に、例示用でない（`example.com` などでない）メールアドレスが画面の文字と入力欄の中にないことを確かめ、あれば失敗する。画像の中の文字、全角の「＠」、途中に空白や改行が入った書き方は見ないので、掲載前に写真を目で確かめる。入力と結果は合成 Provider の固定の文面で、実在の子ども・保護者・園は写らない。最後に作った共有を解除する。
4. PNG を `.artifacts/app-store-screenshots/<run>/<端末>/NN-<画面>.png` に写し、App Store の受け付ける画素数と透過なしを確かめて、同じ場所の `README.md` に表を書く。シナリオが失敗した端末も NG の行として表に残し、残りの端末は撮り続ける。1行でも NG なら終了コード 1。`--keep` を付けなければ最後に cleanup する。

シナリオは `scenarios/` にあるので、CI の drive（suite）でも既定の画面の大きさで同じ経路を毎回通す。画面の文言が変わって撮れなくなれば CI で分かる。

| 端末（`--device`） | エミュレーション | 画素 | App Store の枠 |
|---|---|---|---|
| `iphone-6.9` | 440×956、倍率3 | 1320×2868 | iPhone の Dynamic Island の大きい画面（6.9インチ）。小さい iPhone の枠はこれを縮めて使われる |
| `ipad-13` | 1032×1376、倍率2 | 2064×2752 | iPad 13インチ。アプリは iPad にも対応している（`TARGETED_DEVICE_FAMILY = "1,2"`）ので必須 |

大きさの要件は App Store Connect ヘルプ「Screenshot specifications」（1〜10枚、JPEG か PNG、透過なし）。端末のエミュレーションは `scripts/drive-devices.mjs`、画素と透過の判定は `scripts/app-store-screenshot-rules.mjs` で、`tests/app-store-screenshots.test.mjs` がエミュレーションの画素が受け付ける大きさに入ることと判定を確かめる。drive の `run` に `--device iphone-6.9|ipad-13` を渡すと、ほかのシナリオも同じ端末で撮れる。

### 撮った結果（2026-12-18 JST、クラウド環境）

12枚（2端末×6画面）すべてが要件に合った。

| 端末 | 01-home | 02-mail | 03-nurie | 04-geki | 05-runs | 06-shared |
|---|---|---|---|---|---|---|
| iphone-6.9 | 1320×2868 OK | OK | OK | OK | OK | OK |
| ipad-13 | 2064×2752 OK | OK | OK | OK | OK | OK |

画像は Git に入れない。PR に貼らず、Linear の HIRANO-776 に添付する。

### 掲載に使う前に

- **ぬりえの画像は白紙になる。** 合成 Provider の画像は無地なので、掲載にはそのままでは使えない。開発環境の画像生成を通す `pnpm store:screenshots --ai-env` で撮り直すか、ぬりえの写真を外す。`--ai-env` は `launch --ai-env` と同じで、`AI_PUBLISHED_FEATURES`・`AI_FEATURE_CONFIG` と画像生成の鍵が要る。`gemini` は画像しか作らないので、`AI_FEATURE_CONFIG` で mail と geki を `synthetic` に当てる（[Cloudflare の開発環境](cloudflare-development.md) の「AI生成の受付と実行」）。`--ai-env` での撮影はクラウド環境に鍵がないため試していない。
- **状態バーがない。** ブラウザで撮るので、時計・電池の状態バーと安全領域の余白がない。Apple は状態バーを必須にしていない。実機と同じ見た目が要るなら、本人の Mac の Simulator（iPhone 17 Pro Max、iPad Pro 13インチ）で `xcrun simctl io booted screenshot <ファイル>` で撮る。この2機種の画面の画素は上の表と同じ枠に入るが、透過の有無は Simulator では確かめていない。
- **AI結果の日付の欄が `mm/dd/yyyy` と出る。** Chromium の日付入力の表示で、iPhone・iPad の WebView では見た目が違う。気になるならこの写真だけ Simulator で撮る。
- **ホームに「生成の準備中のAppがあります」が出る。** 「minori AI」が準備中のため。申請する build の状態のまま撮る。
- 枠や文字入れの加工はしない（HIRANO-776 の対象外）。

## 本人の作業（申請の前）

1. 上の「本人の判断が要る点」の3つを決める。申告を足すなら manifest と試験を同じ PR で直す。
2. 掲載文の案を選んで直す。
3. 年齢区分の答えを決める。
4. 本番の AI Provider（HIRANO-610）とポリシー（HIRANO-656）がそろってから画面写真を撮り直し、App Store Connect に入れる。
