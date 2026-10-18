# HIRANO-392 ローカル互換実験の証拠案内

基点: `17e8a17a021d08a527d5086ec4854253194e68f7`。branch: `codex/HIRANO-392-local-oauth-compat`。

計測器は`fixture.mjs`と`run.mjs`、検査の全文取得は`verify.mjs`。依存は独立package／workspace／lockに閉じる。rootと製品のauth、DB、native、ADRは変更しない。

`evidence/*.json`は各観測の実行時刻、実行sourceのSHA-256、HTTP request/responseの項目と型、status、秘密値でないissuer／aud／scope、相関hash、終了を記録する。値を伏せた再構成HTTP dumpであり、raw wire packetや秘密値入りresponse原本ではない。DB相関assertionの入力値もプロセスメモリ内だけで扱う。失敗した観測は削除も成功への書換えもしない。`startup-01.txt`だけはmodule import段階で計測器が走らなかったため、tool出力からの失敗要約である。

`2026-10-18T18-27-50-496Z-R5qkp6.json`は初回23/23、53応答。ただし後で終了証拠と予期しないverifier障害の区別を強化したため最終sourceの証拠にはしない。`2026-10-18T18-29-06-562Z-dolReJ.json`は強化後の23/23、53応答。

2独立レビューが初版`5d0baf4`のauthorize負例について、500や無関係なerrorもpassにできる偽陽性を同じく指摘した。保存観測は期待errorだったが、再実行時の判定を修正した。`observations.mjs`は応答形・status・期待OAuth error・転送先・state・issuerを照合する。`observations.test.mjs`の3件は500／404、誤error／転送先／state／issuer、未登録callbackへのerror転送を拒否する計測器自身の故障注入試験であり、OAuth protocol成功件数に足さない。

修正後`2026-10-18T18-35-40-084Z-Jp1-Xq.json`は実HTTP23/23／53応答。codeとRefresh Tokenの公式保存hashもDB値と直接assertする。旧観測の判定精度の不足をなかったことにせず、修正後sourceへ旧成功証拠を読み替えない。

`verify-*`は専用試験／合成policy／全体verifyの全文と終了codeである。結果0はそのコマンドの成功であり、CI／本番／実機や認証方式採用を意味しない。最終レビュー入力、レビュー全文、ランタイム照合、manifest、公開PR／CI／Linear読戻しは後続の監査資料に記録する。

OS強制read-onlyや内部の実推論深度は観測できない。主担当のactual turn_contextで要求モデルgpt-6.1-sol／effort highを照合する。現在の作業cwdと専用実行workdirは区別する。
