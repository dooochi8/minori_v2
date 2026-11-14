# 固定版の独立レビュー1回目

入力はbase `17e8a17a021d08a527d5086ec4854253194e68f7` → head `42c761af2ee202032bb25cbdafe8226fba02dbe4`。同一prompt `/private/tmp/hirano378-garden-retention-20261019/review-input.md`、SHA256 `b725fae2f3fe8b35a6fe44b76a4a4d96b076a0df464613670b43da8773deea6e` を別contextへ渡した。両者完了後に統合した。

| 担当 | 実行記録 | 要求とturn_context | 所見 |
|---|---|---|---|
| A | `01a150d2-dfd7-7710-bb02-14c5f754fdce` | gpt-6.1-sol / high 一致 | critical 1、warning 1 |
| B | `01a150d2-f9f5-72e1-b3c5-ba31a35d36ff` | gpt-6.1-sol / high 一致 | critical 1 |

OSによるread-only強制は保証しない。読み取り限定の役指示と実行ログを監査する。モデルは同一なのでprovider/model多様性はない。内部推論深度は観測できない。

## 採用: 一時読取拒否時のlogout失効漏れ（A・B一致）

永続候補だけのreloadではmemoryが空のまま。logout中だけgetter/getItemが拒否されると、clearがactiveUserIdを先に外し、forgetが候補不明・現在本人不明として早期returnする。removeもdocument tombstoneも立たず、読取回復後の同本人loginで園Bが復活する。指摘は物理remove拒否の避けられない制約とは異なる。

`review-red-resurrection.log` に実際の `garden-b !== undefined` を保存した。forgetを現在本人情報のある間に実行し、その後に認証世代を失効する順序へ修正した。getter/get拒否→回復の永続候補のみの試験を追加した。

追試では先行lifecycle試験が残したsingleton tombstoneにより、同一Node documentへ別windowを差す検証fixtureの分離不足も検出した。追加したno-hook logout試験の開始時にsingletonをclearし、明示候補をseedして分離した。純粋な永続候補の初回復元と読取拒否は新しいstore試験で検証し、実画面の新document logoutも追加する。既存の13本のoffline試験は変更していない。

## 残件: URL表示園からhook内部既定園への明示切替（Aのみ）

URLでBを表示中でもhook内部fallbackがAの場合、利用者のB→A確定が内部の同園として無視され、Aが保存されない。URLを閲覧しただけでは保存しない境界と、同園callbackでは保存しない境界を区別するため、実際の表示scopeをconsumerから渡す連携が必要になる。

同園保存を無条件に許す変更は契約5・G378-09を壊す。hookからDOM/locationを読み取る方式は表示層へ逆依存し、許可された共通責務を越える。consumer route・selector・navigation guardは専有path外なので変更しない。通常built画面で再現を追加し、親へ必要pathと残条件を返す。安全を主張して無視した指摘ではなく、受入残件である。

## コメント・品質・セキュリティ

両者はtombstoneの説明コメントを必要と判断し、コメント自体の指摘はない。no-comments専用childの追加は許可されていないため、主担当の単一passとこの2レビューへ品質観点を統合した。認証/認可、旧応答、Storage未信頼候補、既存offline cleanupの境界を確認し、システム全体の安全保証やProvider/本番合格には拡張しない。
