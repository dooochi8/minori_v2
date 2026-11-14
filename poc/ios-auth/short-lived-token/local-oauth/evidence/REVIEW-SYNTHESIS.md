# 独立レビューの統合と監査

初回入力は `5d0baf4c5b727dcb43bca07a6a0e945840e34435`、修正後入力は `58b5aa5fed609649eb4327d8529332f01bb34e1b`、共通baseは `17e8a17a021d08a527d5086ec4854253194e68f7`。同じ2名のexplorerだけを使い、双方の完了後に統合した。他者の回答は相互に渡していない。同一モデルなのでprovider多様性はない。

`REVIEW-REQUEST.md` と `REVIEW-FOLLOWUP.md` を共通依頼として、それぞれ同じ固定版と受入条件を渡した。初回全文は `review-round1-{a,b}.md`、修正後全文は `review-round2-{a,b}.md`。要約を全文として保存したものではなく、各rolloutの最終assistant responseを抽出している。

初回は両者が同じwarningを報告した。authorize負例が500や無関係なerrorでも合格できる点を採用し、応答形・status・期待error・転送先・state・issuer・code不在を照合する共通判定に修正した。計測器の故障注入3件は実OAuth成功23件とは別に扱う。保存済みの旧観測に誤ったOAuth errorがあったという指摘ではない。修正後は両者とも指摘なし。新たなcritical／warning／nitなし。未検証範囲は各原文のまま保全する。

両reviewの初回と再レビューの全tool callを主担当が読み、read-onlyのexec、Git閲覧、ファイル閲覧、hash照合だけであることを確認した。書込み・実行器再実行・子や別モデル起動はない。役指示と実行ログの監査であり、OS強制read-onlyの証明ではない。

dispatchの保存済みmessage欄は個別に暗号化されているため、暗号文比較を平文の同一性確認には使わない。共通依頼ファイルと固定Git入力を両者が読んだ実行ログを根拠にしており、保存dispatchの平文byte一致を観測したとはしない。

`runtime-dispatch.json` と `review-round2-{a,b}-runtime.json` は実rolloutのturn_contextからの投影である。両者の初回／再レビューとも要求どおり `gpt-6.1-sol`、`effort: high` が記録されている。原行の番号とSHA-256も再レビューruntime資料に保存した。内部で実際に使われた推論深度は観測していない。turn_contextのcwdは元chat、各コマンドのworkdirは専用worktreeであり区別する。

レビュー後の専用実行 `2026-10-18T18-37-31-101Z-pRPYm3.json` は23/23、HTTP53応答、source6ファイルのhashが固定review版と一致し、server停止・DB close・一時directory削除・5997/5998両port閉鎖を記録する。主担当はsource8ファイル（guardとverifyを含む）が同じ固定版に一致することも確認した。レビュー担当が全体verifyやCI、PR、Linearを実行・確認したとはしない。
