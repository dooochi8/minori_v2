---
name: typescript-best-practices
description: TypeScriptの型・境界・状態表現・非同期処理を確認する。ts・tsxの実装やレビューに使う。
paths: ["**/*.ts", "**/*.tsx"]
---

# typescript-best-practices

[実行対応](../poteto-mode/references/runtime.md) を先に読む。このセッションで読んでいれば再読不要。
続いて [上流の手順](UPSTREAM-SKILL.md) を読み、依頼に該当する参照だけを開いて実行する。上流のツール・モデル・専用agent・保存先は実行対応へ読み替える。成果と検証の証拠を日本語で報告する。

## minori_v2 で繰り返したミス

週次の振り返りで、2回以上出たミスから選んだ。機械の検査に置き換わったら、その行を消す。

- **複数の画面（tsx）で使う処理を共通にするときは、部品や hook だけでなく、`ref`・`id`・`aria-*`・ボタンの配線まで1か所に持つ。** 画面に残すのは、画面ごとに違う値だけにする。根拠 #487・#498: 確認カードの見出し・ボタン・`aria-describedby` と、見出しの `ref` 2つ・「入力に戻る」の手順を、それぞれ6画面に写した。
- **渡し忘れると表示や案内が抜ける引数は、省略可能にしない。** 必須にし、不要な呼び出し元には `null` を書かせる。根拠 #498・#500: `titleRef` と `onConsentRequired` が省略でき、渡し忘れを型が止めなかった。

[上流記録](UPSTREAM.md)
