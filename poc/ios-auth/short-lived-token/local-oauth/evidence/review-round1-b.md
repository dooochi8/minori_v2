固定入力 `5d0baf4c5b727dcb43bca07a6a0e945840e34435` を独立レビューしました。指摘は warning 1件です。critical／nitの指摘はありません。

### 1. warning：authorize負例が想定外の障害でも成功する

**箇所**：`poc/ios-auth/short-lived-token/local-oauth/run.mjs:118–121`、呼出元 `190–197`

**問題**：6種類のauthorize負例は、HTTP statusが400以上、またはredirect先に何らかの`error`があれば成功します。期待するOAuth errorやredirect先を照合していません。

**実行経路と根拠**：`missing-challenge`等から`authorize(..., true)`へ進み、例えば認証handlerが空本文の500を返しても、119行の`status >= 400`が成立し、120行もcodeが存在しないため通過します。その結果、`check()`は拒否試験を`pass`として記録します。別の認証エラーでも同じ偽陽性が生じます。redirect不一致試験では、未登録のURIへerrorを転送する退行も検出できません。

今回保存された成功証拠自体は、`invalid_request`／`invalid_redirect`／`invalid_target`／`invalid_scope`と想定に沿った結果です。問題は既存観測の否定ではなく、計測器の再実行時の判定精度です。

**修正案**：負例の表へ期待errorとredirect先を持たせ、応答形、errorの完全一致、code不在を検査してください。redirect不一致は認証サーバーのerror path、それ以外は登録callbackを照合し、5xxは失敗にします。

### 確認できた範囲

- base `17e8a17a021d08a527d5086ec4854253194e68f7`との差分23ファイルは、許可された2つのパス内でした。
- `18-29-06…dolReJ.json`と`18-29-19…SXacoz.json`は各23ケース／53応答です。両方のソース5ファイルのSHA-256が固定入力と一致しました。
- インストール済み公式1.7.5の実装を追い、resource verifierから`jose.jwtVerify`へ検証オプションが渡ること、scope検証、code再使用時の関連Token削除、refresh rotation／再使用時の失効経路を確認しました。
- 公式の保存ハッシュ方式に従って公開hashを再計算し、両成功証拠のcode／Refresh TokenとDB行の相関も一致しました。秘密値の復元は行っていません。
- loopbackのport例外、SQLite並行観測の限界、revoke後JWT200、製品／iOS受入未達は文書と整合しています。

実行器・全体verifyは再実行していません。固定入力外の将来ログ、CI、PR、Linearは未確認です。ファイル／Git／外部への書込み、子や別モデルの起動は行っていません。実起動のモデルと要求推論量の`turn_context`照合、およびOS強制read-onlyの保証は、こちらでは確認していません。
