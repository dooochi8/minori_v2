# 修正版のレビューと残ゲート

対象headは `ab72b1d8a886d8f4d9462a09f59c8468c405e72d`。同じ2担当へ同じ追加入力を渡した。`review-input-2.md` のSHA256は `27e75bc6550a308240a5bf04502ce33ca0b45c1f966d0f45fc603736d1e77694`。

| 所見 | 担当 | 主担当判断と結果 |
|---|---|---|
| logout時一時読取拒否の候補復活 | A・B | 修正済み。redを観測後に順序修正。34試験成功、通常画面の永続候補のみ→logout時getItem拒否→再loginでも物理候補なし・fallbackAを確認 |
| URL表示B→hook既定Aの明示切替を保存しない | A、Bの追認は独立性なし | 残件。通常mailでcacheがnullのままである失敗を観測。consumer表示scope連携が専有path外で必要。勝手に変更しない |
| 並び替え検査が名前だけを変更していた | A | 採用。実APIのORDER BYはmember.created_at/id。検査をソート列更新へ修正し、option/HTTP由来ID順が変わったassertを追加。旧「並び替えpass」はその条件の証拠として無効にする |

## 独立性の失敗

Bの最初の全差分取得に、参照禁止の `review-round1.md` 本文が混入した。本人が申告し、実行ログでも全差分取得を確認した。この追認を未参照の独立レビューとして数えない。Aは他回答を未参照で、取得pathも製品/試験/指定harnessへ絞られていた。元42c761への初回2レビューの独立性は維持されるが、最終製品版への独立2本は未成立である。

原因は、回答を同じGit差分へ格納した後に全差分を入力としたこと。今後の新contextレビューは回答ファイルを入力パッケージから構造的に除外する必要がある。同contextに「忘れる」と指示して独立扱いにはしない。新規childは許可された2本を既に使っているため、追加を自動起動しない。親の追加許可または親側の新contextレビューが必要。

## 実行境界

両担当の2turnともturn_contextでgpt-6.1-sol/highを照合した。内部推論深度は不明。ログのtool inputを監査し、read、git show/diff/grep、hash等の読み取りだけを確認した。build/test、書込、子起動、外部mutationはない。OSによるread-only強制は保証しない。詳細はローカル `reviewer-runtime-audit.json`。

これらの結果はmerge-ready判定ではない。未解決consumer条件と独立レビューゲートを閉じず、HIRANO-378全体をDoneへしない。
