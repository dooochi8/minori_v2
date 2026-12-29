# 受け入れ判定

PR やコミットが Linear イシューの受け入れ条件を満たすかを、利用者と同じ操作で判定する手順。QA の担当（bot を含む）、ready にする前の作業スレッド、人のだれが行っても同じ結論になるように、毎回決めることを下の既定で固定する。既定で決まることを人に聞かない。起動・操作・証跡の細部は[ランタイム検証](runtime.md)、機能ごとの操作は[検証レシピ](../features/README.md)に従う。

## 毎回決めることの既定

### 対象コミット

PR の状態を `gh api repos/dooochi8/minori_v2/pulls/<番号> --jq '.state, .merged, .head.sha, .head.ref, .base.ref, .merge_commit_sha'` で読み、次の表で対象と計画の起点を決める。どの場合も先に `git fetch origin main` する。

| PR の状態 | 対象コミット | 取得 | 計画の `--base` |
|---|---|---|---|
| 開いている | `head.sha` | `git fetch origin <head.ref>` | `origin/<base.ref>`（ふつうは `origin/main`。重ねた PR では親のブランチ） |
| マージ済み | `merge_commit_sha` | `git fetch origin main` で足りる | `<merge_commit_sha>^` |
| PR がない | `origin/main` の先頭 | — | `<sha>^`（main は squash マージだけなので、先頭は1つの PR）。`gh api repos/dooochi8/minori_v2/commits/<sha>/pulls --jq '.[0].number'` で PR を引き、マージ済みの行として扱う |

判定の途中で PR に新しいコミットが積まれたら、出した結論は古いコミットに対するものとして書き、新しいコミットで最初からやり直す。2つのコミットの結果を混ぜない。

### 受け入れ条件

- PR タイトルの `(HIRANO-N)` か、本文の `Part of HIRANO-N` が指す Linear イシューの本文を、Linear MCP の `get_issue` で読んでファイルに保存する。名前がちょうど「完了条件」「受け入れ条件」「受入条件」「Acceptance criteria」の見出しの下（その下の小見出しを含む）の箇条書きを1行ずつ条件にする。入れ子の行は親の行に含める。コードブロック、`>>>` の折りたたみの中、小見出し「対象外」「背景」「目的」の下、ほかの見出しの行は条件にしない。この読み取りは `acceptance-plan` の `--criteria` が行う。
- `Part of` の PR では、PR 本文が「PR の外に残る」と書いた行を判定「PR の外」にし、残りの行で判定する。
- イシューがない PR と、イシューに上の見出しがない場合は、PR 本文の `## Purpose` の箇条書きを条件にする。見出しの下に箇条書きのない本文を `--criteria` に渡すと、`acceptance-plan` は読めない入力として終了コード 1 で止まるので、`--criteria` を外して計画を出す。箇条書きがなければ、条件は「計画と追加で回したシナリオがすべて成功し、対象コミットの `CI result` が成功」の1行とする。
- 条件の文が2通りに読めるときは、利用者から見て素直なほうで判定し、表の根拠の欄にその読み方を書く。読み方を理由に判定を止めない。

### テスト用データ

- CI の Drive scenarios と同じ前提を使う。`launch --synthetic` で起動し、`seed-user --verified --garden 検証ひまわり園 --role owner` で owner を1人作る。別の役割、2人目、別の園、運営者は、シナリオの中の `seed`・`joinGarden`・`addMember`・`grantOperator` が作る（[検証レシピの前提](../features/README.md#前提)）。
- 既存のシナリオに足りない前提は、リポジトリの外に置いた一時シナリオ（`node scripts/verify-app.mjs run /tmp/<名前>.mjs`）の中で、同じ `seed` などを使って作る。新しい fixtures や固定のデータファイルはリポジトリに足さない。それでも作れない前提だけ、その行を「未確認」にする。
- 実 Provider、実際のメール配送、remote の D1/R2、固定 URL の開発環境、本番は使わない。条件がこれらを必要とするとき（実端末の iOS、実際に届くメール、deploy 後の確認など）は、その行を「人の受入」にする。

### どこまで見るか

計画は、最新の `origin/main` を checkout した作業ツリーで作る。対象コミットにこのスクリプトがなくても、またスクリプト自体を変える PR でも、同じ版で判定するため。計画は対象コミットの中身を git から読むので、対象を checkout しなくてよく、build も要らない。

```bash
git switch --detach origin/main
node scripts/acceptance-plan.mjs --head <対象コミット> --base <上の表の起点> --criteria <イシュー本文を保存したファイル>
```

`scripts/acceptance-plan.mjs` は、起点との merge-base から対象コミットまでの変更ファイルを、対象コミットの[機能マップ](../../../../docs/harness/feature-map.md)の画面と、client・シナリオ・検証ドライバの import のつながりで対応づけ、手元で回すシナリオとそのコマンド、受け入れ条件の判定表の枠を出す。選んだ理由は表の「選んだ理由」列と、一括にした理由の文に出る。差分が空なら止まるので、表の `--base` を見直す。見る範囲は次の4つで全部とする。

1. **CI**：対象コミットの check run `CI result` が成功している。`pnpm verify` 相当の検査と、Drive scenarios (1〜2/2) ジョブの全シナリオを含む。読み方は `gh api 'repos/dooochi8/minori_v2/commits/<sha>/check-runs?check_name=CI%20result' --jq '.check_runs | sort_by(.started_at) | last | .status, .conclusion, .html_url'`（再実行で複数あるときは最後に始まったものを使う）。`status` が `completed` でなければ、10分おきに読み直して最大30分待つ。
2. **手元のシナリオ**：計画が出したコマンドを対象コミットの作業ツリーで実行し、各 `summary.md` とスクリーンショットを読む。
3. **条件が名指しするもの**：条件の行がシナリオ名や画面を名指ししていれば、計画になくても回す。
4. **条件ごとの根拠**：判定表の各行に、根拠を1つ以上書く。根拠は、上の CI の結果、シナリオの step（`<シナリオ> の step N「…」`）、一時シナリオの証跡のどれか。一時シナリオはリポジトリの外に置き、コミットしない。コードの形や PR 本文の記載を問う条件だけは、対象コミットの差分（`git show --stat <sha>` など）や PR 本文の該当行を根拠にしてよい。

計画が選ばなかった画面の見た目、「対象外」の行、デザインの好みは判定に入れない。気づいたことは報告の「所見」に分けて書く。

## 判定

条件の行ごとの判定は次のどれか。

| 行の判定 | 意味 |
|---|---|
| 合格 | 対象コミットで実行した結果が条件どおりだった |
| 不合格 | 実行した結果（一時シナリオを含む）が条件と違った。差を引用する |
| 人の受入 | 実端末・実サービス・deploy 後の確認、または人の判断が要る。だれが何を見るかを書く |
| PR の外 | `Part of` の PR で、本文が PR の外に残すと書いた行 |
| 未確認 | 一時シナリオでも根拠を作れなかった。試したコマンドと足りない前提を書く |

総合の判定は、上から順に最初に当てはまるもの。

1. **FAIL**：不合格の行がある、計画か追加で回したシナリオが失敗した、または `CI result` がコードの理由で失敗した。未確認の行が残っていても FAIL を優先する。失敗したシナリオは同じコミットで1回だけ回し直し、両方の結果を書く。1回でも失敗したら合格にしない。
2. **BLOCKED**：判定そのものができない。理由は次の4つだけ。
   1. `launch` か `doctor` が、[失敗したとき](runtime.md#失敗したとき)の手順を試しても NG のまま。
   2. `CI result` が30分待っても完了しない、または失敗したジョブのログ（`gh api repos/dooochi8/minori_v2/actions/jobs/<job_id>/logs`）がコードと関係のない理由（課金、runner、ネットワーク）を示す。このときは手元で `CI=true pnpm verify` と `pnpm drive:ci` を回し、両方の終了コードが0なら CI の代わりの根拠にして判定を続けてよい。回せなければ BLOCKED。
   3. 対象の PR やコミットが取得できない。
   4. 未確認の行がある。
3. **PASS**：すべての行が合格・人の受入・PR の外のどれかで、計画と追加で回したシナリオがすべて成功し、`CI result`（または上の代わりの根拠）が成功。人の受入の行があれば、その件数と内容を一緒に書く。PR タイトルに `(HIRANO-N)` があるのに人の受入か PR の外の行があるときは、マージで Linear が Done になってしまうので、「タイトルからイシュー ID を外し、本文を `Part of HIRANO-N` にする」を所見に必ず書く。

条件の読み方が曖昧、テスト用データが決まっていない、どこまで見るか分からない、は BLOCKED の理由にしない（上の既定で決まる）。BLOCKED のときは、番号と、満たせなかったものを具体的に書く。

## 報告

PR のコメントか Linear イシューのコメントに、次の形で書く。

```markdown
## 受け入れ判定：PASS | FAIL | BLOCKED

- 対象：PR #N（head `<sha>`）／ HIRANO-N
- CI result：success（<check run の URL>）
- 手元の run：`<runId>`、シナリオ X 本（成功 X / 失敗 Y）

| # | 条件 | 根拠 | 判定 |
|---|---|---|---|
| 1 | … | `ai-mail-generate` の step 3「…」 | 合格 |

### 人の受入
- …（なければ「なし」）

### 所見
- …（判定に入れない気づき。なければ「なし」）
```

証跡のファイルは Git に入れない。スクリーンショットは Linear イシューのコメントに添付する。最後に `node scripts/verify-app.mjs cleanup --run-id <runId>` を実行し、`evidence/` が残っていることを確かめる。
