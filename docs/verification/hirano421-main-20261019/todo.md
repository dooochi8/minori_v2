# 実行チェックリスト

- [x] poteto-modeのPrinciples節と適用元・上位安全境界を読む。
- [x] Phase A: Frame。固定main・専用worktree・限定範囲と成功条件を記録する。
- [x] Phase B: Design the workflow。既存fixtureから独立した有限ケース表と起動停止を決める。
- [x] Phase C: Run the loop。前提を実行し、失敗原本を残して最小変更・再検査する。最終integration-05は39成功/11失敗、製品赤は残す。
- [x] Core 6入口、画像準備、園A/B/reload、Session、logout/401、member、狭幅・文字倍率・キーボードを実測する。範囲と未実施はRESULTS.md。
- [x] 専用headless動画とD1匿名ID・SHAを対応させ、起動した自プロセスを終了する。port閉鎖・Miniflare dispose・cleanupErrors空を確認。
- [x] 同じ固定検査commitをSol 6.1/highの独立explorer2本へ渡し、全員終了後に統合する。初回3種warningを補強し、adc6f99とintegration-05の再レビューは両者指摘0。
- [x] Phase D: Keep the audit trail。判断・失敗・変更・証拠をdecisions.tsvへ記録し、RESULTS/REVIEWと照合する。
- [x] Phase Eのローカル検査。補強後のpnpm verifyは942試験を含めexit0。検査codeは以後不変。
- [ ] Phase Eの外部提出。Draft PR/最終CI/Linearを読み戻し、manifestと未達を提出する。公開後の状態はGit外のevidence/rawへ記録し、最終返答に示す。提出前に完了扱いにしない。

throughput checkpoint: 既存fixtureの構造を再利用し、製品変更なしの単一検証PRへまとめる。実行が依存するため親が検査を担当し、固定版のレビューだけ2本に分ける。
