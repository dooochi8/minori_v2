# HIRANO-377 署名PUTの成果提出（2026-10-01 JST）

基点: PR #43 / `3d6342067205d967bdfa67bea71988ad8dad8b8c`。
branch: `codex/HIRANO-377-signed-upload`。本人承認によりcommit/push・Draft PR・Linear記録へ進める。merge/deploy・実R2・実keysは含まない。

## 成果と既存検証

署名adapterと標準createAppへの明示設定接続、unlimited限定Feature認可、署名後/commit後/replay時の最新認可を実装。PUT/key/MIME/正確な容量/期限を署名対象へ固定する。設定不備は新規保存前に拒否する。

2026-09-30のソースmanifest11ファイルを2026-10-01に独立レビュー担当がSHA照合し、全一致を確認した。今回追加した文書以外に製品コードの変更なし。同じ製品版の成功結果を再利用し、未変更の検査を繰り返さない。

| 検査 | 結果 |
| --- | --- |
| 9/30 `pnpm test` | 523/523成功: root265/API243/DB15、fail/skip/cancelled0 |
| 9/30 lint / boundary / typecheck / build | 成功。6 packages境界、Web build、Worker dry-run。deployなし |
| 10/1 独立ソースレビュー | P1/P2なし。署名・認可・冪等性・非同期失効・秘密値・依存を確認 |
| 10/1 追加の最小再現 | ネットワークなし。通常keyと`%3A`/`%2F`を含むkeyを独立Node HMACで照合し成功 |

レビュー担当は既存523件を再実行せず、ソースとの一致と最小再現を確認した。既存のローカル詳細ログは作業worktreeの`docs/verification/hirano377-signed-upload-20260930/`に保存しており、今回PRには含めない。CI結果は提出後にPR/Linearで別途記録する。

## 残Gate

実R2・実HTTP PUT・ブラウザCORS・実機・bucket/binding一致・鍵の実権限/保管は未確認。発行済みURLの即時取消は保証しない。AI添付・入力UI・保守cron・運用監視は別差分/別Gate。既存の保持期間・暗号化・削除方針は変更しない。

関連: REQ-FILE-01、REQ-SAFE-01、REQ-ORG-02 / T-FILE-01、T-TENANT-01、T-SAFE-02。ローカル検証だけでHIRANO-377全体をDoneにしない。
