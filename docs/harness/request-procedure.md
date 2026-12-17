# 依頼の共通手順

イシューを1つ受けて実装からマージまで進めるときの共通手順。依頼文は、下の基本指示に続けて件ごとの数行だけを書き、残りはこの文書に従う（所有者の決定、2026-12-16）。

```text request-format
<基本指示>

HIRANO-N タイトル
Linear: <イシューの URL>
予約番号: <migration・契約変更の番号、またはなし>
この件だけの注意:
- …
```

## 基本指示

作業スレッドへ送る文の冒頭には、毎回この基本指示をそのまま入れる（所有者の決定、2026-12-17）。最初の依頼文だけでなく、途中の連絡・追加の依頼・レビュー指摘の転送も同じにする。途中の連絡は `handoff-brief` を通らないので、リポジトリのルートで `node -e 'import("./scripts/handoff-brief.mjs").then((m) => console.log(m.baseInstruction()))'` の出力をそのまま冒頭に貼り、送る前に入っているかを確かめる。基本指示が `/poteto-mode` で始まるので、件ごとの行には `/poteto-mode` を重ねない。`handoff-brief` の出力は、この節の原文から始まる。原文は `tests/handoff-brief.test.mjs` が全文で固定していて、変えるには所有者の確認が要る。

```text base-instruction
/poteto-mode このアプリに全てを賭けています。100点ではなく120点の仕事で、実証的に改善してください。
- 改善の効果は、数字・テスト結果・画面で示す（推測で「良くなった」と言わない）
- 検証は 検証Skill・e2eテスト・Fuzzing で行い、効く機能は形式検証も使う
- CIが最後の関門。CIが緑で、自己レビューの指摘がすべて片付いたPRだけ自動でマージしてよい
- たまに落ちるテストは再実行でごまかさず、原因を直すPRを先に出す
- 画面が変わるPRには操作動画を付ける
- 新しいルールや仕様を足すPRは自動でマージせず、私の確認を待つ
- 外部のライブラリやスキルは中身を読んでから、バージョンを固定して入れる
```

このプロジェクトの指示文（Claude のプロジェクト設定にある指示）と [AGENTS.md](../../AGENTS.md) に従って、1イシュー・1PRで進める。受け入れ条件と「対象外」は Linear の本文に従う。マージの承認境界はプロジェクト指示文を優先する。

playbook はイシューの種類に合わせて選ぶ（バグ＝`bug-fix`、新機能・UI＝`feature`、整理・移行＝`refactoring`、大規模な移行＝`figure-it-out` スキル）。省いた工程は理由を残す。

## 着手前

- `/in-your-own-words` で、依頼と Linear の受け入れ条件を自分の言葉で言い直してスレッドに書く。食い違いがあれば実装に入らず止まる。
- `node -v`（24系）と `pnpm -v`（11.19.0）を確かめる。スレッド名を「HIRANO-N タイトル」にし、Linear を In Progress にする。ブランチ名は `codex/issue-N-slug`（[AGENTS.md](../../AGENTS.md) の「Git and GitHub workflow」。作業スレッドが作った `claude/` ブランチはそのままでよい）。
- 予約番号に migration や契約変更の番号があれば、その番号を使う。ほかの番号に変えない（足りない・重なるときは理由を書いて止まる）。予約番号が「なし」なのに migration や契約変更が要ると分かったら、番号を決めずに止まる。
- `node scripts/parallel-check.mjs --a <自分の変更予定パス> --b <相手の変更予定パス>` で、作業中のほかのイシューと変更予定パスを照合する（相手の変更予定パスは、そのイシューの Linear 本文にある。相手ごとに1回）。直列パス（正本は `scripts/parallel-check.mjs` の `SERIAL_PATHS`、説明は [parallel-sessions.md](parallel-sessions.md#直列にするパス)）に触るのにほかに作業中のイシューがある、またはほかと重なるときは、実装に入らず理由を書いて止まる。

## 工程（この順で）

1. 調査：`how`。設計の理由や回帰の経緯が要るときは `why`。バグは自分で再現してから直す。
2. 設計：`architect`。小さなバグ修正で `bug-fix` playbook の focused-fix exception に当たるときだけ省いてよい。設計が割れたら PR を出す前に `interrogate`。
3. 実装：`tdd` を基本にする。
4. コミット前に `deslop`、`/correct`、`/no-prose`。ハーネス・AGENTS.md・スキルを変える案はこの PR に入れず、PR 本文の「ハーネス提案」に書くだけにする（Eng Lead が所有者に聞く）。
5. verify：最後の変更のあとに `verify` で実物を確かめ（挙動が変わったら `/maintain-verification-skill`、形式検証があれば `/maintain-formal-verification-skill`）、`CI=true pnpm verify` を回す。画面変更は `pnpm drive run` の表を貼る。終了コードと件数を PR 本文に貼る。
6. Draft のまま PR を作る。タイトルの `(HIRANO-N)` と本文の `Part of` は、[AGENTS.md](../../AGENTS.md) の「Git and GitHub workflow」どおり（完了条件が PR の外に残るときはタイトルに入れず、本文に `Part of HIRANO-N`）。クラウドセッションでは PR の作成と参照を `gh pr` ではなく、組み込みの作成か `gh api` の REST で行う（コマンドは [GitHub手順の「マージ」](../github.md#マージ)）。
7. レビュー：Draft のまま `thermos` と Opus のレビュー役。認証・認可・外部入力・秘密情報・決済に触れたら `security-review`。指摘は Low・Nit まで同じブランチで直し、採らないものは理由を PR に残す。直したら verify をやり直す。
8. 新しいルールや仕様を足す PR（規則・手順・要件・仕様の文書に決まりを足す PR と、lint・型・`harness.config.json` のルールを足す PR）は、指摘が解消しても Draft を外さず、自動マージも予約しないで、所有者の確認を待つ（基本指示）。それ以外は、指摘が解消したら Draft を外し、自動マージを squash で予約する（base が main の PR だけ。コマンドと、予約後に直すときの取り消しは [GitHub手順の「マージ」](../github.md#マージ)）。`CI result` が緑なら自動でマージされるので張り付かない。赤なら同じブランチで直す。
9. 終了時に結果を同じ Linear イシューに記録し、マージ後の状態を読み戻す。

## そのほか

- 課金など、コードと無関係な CI 失敗は直さず、スレッドで知らせて止まる。
- 迷ったら `/poteto-help`。詰まったら fable のアドバイザー役に相談する。
- Codex のレビューは待たない。自動レビューが付いたら（失敗や上限の自動コメントは除く。[GitHub手順の「レビュー」](../github.md#レビュー)）、ほかのレビュー指摘と同じく、直すか、採らない理由を PR に返信する。
- 仕様・範囲・優先度の判断が要るときは、論点と選択肢を書いて止まる（Eng Lead が所有者に聞いて、答えをそのまま返す）。
