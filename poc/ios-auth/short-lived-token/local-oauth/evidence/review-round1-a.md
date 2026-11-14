固定入力 `5d0baf4c5b727dcb43bca07a6a0e945840e34435`、base `17e8a17a021d08a527d5086ec4854253194e68f7` を独立レビューしました。warning 1件。critical／nitの指摘はありません。

### 1. warning — authorize負例が内部エラーでも合格する

- 箇所: `poc/ios-auth/short-lived-token/local-oauth/run.mjs:118–121`、呼出元 `190–197`
- 問題: 負例6件が「HTTP statusが400以上、またはredirectにerrorキーがある」だけで合格します。500、404、無関係なOAuthエラーも受け入れ、codeがないだけで意図した検証成功として記録します。
- 実行経路: 例えばchallenge欠落時に公式handlerが例外を投げると、`fixture.mjs:135–137` が空の500応答を返します。`http()` は `data=null`／`location=null` を返し、119行の `500 >= 400` と120行のcode欠落条件が両方成立します。`check()` はそのケースをpassにします。
- 根拠: 公式Provider実装の `authorize-riRRCSbC.mjs:5555–5596` は、対象ごとに `invalid_redirect`／`invalid_scope`／`invalid_target`／`invalid_request` を返す経路を持ちます。今回保存された `evidence/2026-10-18T18-29-19-286Z-SXacoz.json:450–697` では期待した各エラーが実際に記録されており、今回の観測が500だったという指摘ではありません。問題は再実行時の偽陽性です。
- 修正案: ケース表に期待するOAuth errorを持たせ、statusとerrorを照合してください。5xxは常に失敗とし、callbackへのエラーredirectでは送信先・state・issuerも確認すると、無関係な拒否と区別できます。

確認結果:

- 変更23ファイルは許可された2つのパス内です。
- 保存証拠 `dolReJ.json` と `SXacoz.json` は、固定入力の実行ソース5ファイルすべてのSHA-256と一致します。双方に23ケース／53 HTTP応答、server停止・DB close・一時directory削除・両port閉鎖が記録されています。
- 公式resource clientからcoreの `jwtVerify()` へ至る呼出経路を確認しました。独自JWT成功mockへの置換は認めませんでした。
- native loopbackのport例外、単一process SQLiteの並行観測、revoke後JWT200、製品・実機受入の未達は、文書で区別されています。

未確認範囲: 実行器・全体verifyは再実行していません。固定入力に存在しない将来のverify／CI／PR／Linear結果は評価していません。依頼されたモデル・要求推論量は変更していませんが、actual `turn_context` の照合は本レビュー内では未取得です。読み取り専用は役指示の境界であり、OS強制の保証ではありません。
