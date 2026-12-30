# 05 AI機能仕様

- [Core 6・minori AI・増やした7つの仕様](core6.md)
- [minori AIの仕様](unlimited.md)
- [園マニュアルAIの仕様](manual.md)
- [Dify資産棚卸し台帳](dify-inventory.md)
- [評価Rubric原案](evaluation-rubric.md)

## Feature Manifest

各Appにid、表示名、route、UI type、入力Schema、出力Schema、Prompt version、Tool allowlist、model policy、safety policy、context policy、max input／output、timeout、利用枠種別、評価Fixture参照を持たせる。ManifestはGitで管理し、型・Schema・クライアント表示用情報とサーバー専用Prompt／Secretsを分離する。

UIが自由にProvider名・model・system promptを渡して上限を回避できるAPIにはしない。featureIdから決定的に対応Handlerを選ぶ。必要なら1つのApp内部でToolや複数工程を使うが、汎用のマルチAgent基盤を初期必須にしない。

## 最小の実行フロー

本人・所属・feature認可 → 入力検証／警告 → 原価・クレジット予約 → Prompt構築 → Provider実行 → 出力Schema／機械的検証 → 保存・精算 → 結果表示。

原則1操作1回の主要生成。機能固有の校正等が必要ならManifestへ工程数を明示する。要約、検索、画像処理、Fallbackも無料とはみなさず各Attempt／Tool費用を台帳へ記録する。

## 昇格・再試行のルール

機械的に判定可能なSchema不一致、必須項目不足、重大な文字数／段落違反、必須出典欠落、空出力、Providerの一時障害のみが自動修復・昇格候補。最大1回。引用の存在だけで内容の正しさが検証できたとはみなさない。

「何となく質が低い」ことを毎回別LLMで判定しない。モデル変更の質はオフライン比較で評価する。ユーザーの別案要求は新Runとして扱う。

**安全上の拒否・危険入力は昇格対象外。** 403等の恒久エラーや受付成否不明のtimeoutも単純な再送対象にしない。Provider側受付を確認できないケースはADR-052に従う。昇格先は、同じ園のキーで使えるモデルに限る。キーの無効・支払い・上限による失敗は昇格しない（REQ-AI-05、ADR-054）。

## 検索

検索可能なAppだけに自動／ON／OFFを設ける。いつも検索するehonには設けない（01のREQ-AI-03）。自動は軽い決定的条件や同じ主要生成のTool選択を優先し、別の分類LLMを必ず1回呼ぶ構成にしない。ONでも上限・安全性・権限は優先する。unlimited の検索の回数と、検索できないときの動きは[unlimited](unlimited.md)（HIRANO-871）。

実際に検索したURL・title・取得時刻・参照箇所を保存し、検索済みの根拠がない出典を表示しない。検索なしで最新情報を断定しない。キャッシュを使う場合も取得時刻を持ち、園固有・個人固有の質問／出力を他園と共有キャッシュしない。

## 履歴と形式

会話の正本は自前DB。送るのは許可された当該会話の履歴と必要な添付・コンテキストだけ。文字数固定ではなくToken予算で直近の履歴を選ぶ。要約は作らない（2026-12-29 本人決定、HIRANO-871。範囲は[unlimited](unlimited.md)）。後で要約を足すときは、要約作成も原価計上し、削除済み内容を要約に残し続けない。

フォーム出力は原則構造化JSON、チャットは安全なテキスト／Markdown＋構造化Citation／Artifact。画像URLを自由文から正規表現抽出する実装を移植しない。

## Provider選定

Claude／Geminiを主Providerとするが、具体モデルID・単価は未確定。採用日の公式仕様、Capability、保持条件、実測品質、原価をmodel-policyへ記録する。過去会話の概算価格やモデル名を確定料金表に流用しない。Previewモデル依存の可否も採用時に判断する。

文章の機能（mail、seisaku、youroku、geki）は Claude、画像の機能（nurie、illust）は Gemini を使う（2026-12-16 本人決定、HIRANO-656）。増やした7つ（[core6](core6.md)）は文章の機能で、Claude を使う（2026-12-28 本人決定、HIRANO-850）。manual（[園マニュアルAI](manual.md)）は、質問の言い換え・答え・スキャンの読み取りのどれにも Claude を使う（2026-12-29 本人決定、HIRANO-884）。unlimited も Claude を使う（HIRANO-871）。モデルは Haiku 5.5 で始め、同じ相談30問の答えを Sonnet 5.6 と比べ、足りなければ替える（2026-12-29 本人決定。比べる費用の OK は別に取る。HIRANO-875）。呼び出しには、Run の園が登録したキーだけを使う（REQ-AI-05）。モデルはサーバーが決め、園には選ばせない。園の契約で使えないモデルに当たったときは、別の事業者へ切り替えずに失敗にする。
