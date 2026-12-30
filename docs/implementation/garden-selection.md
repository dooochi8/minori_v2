# 園選択のタブ内保持

HIRANO-378 / REQ-ORG-02・REQ-APP-01・REQ-APP-03 / T-TENANT-01・T-UI-01。

## 契約と設計

同じタブの最後の明示選択だけをversion/userId/gardenIdの一件でsessionStorageへ保存する。サーバーuser_preferences、端末間同期、タブ終了後保持は対象外で、v0.7のサーバー最終選択園は未達のまま残す。保存値は未信頼候補であり、現在Sessionと実organizations応答の本人一致、現在有効Membershipの照合後だけ表示に使う。園名・Role・本文・認証情報・Run等は保存しない。

呼出し側は既存useGardensを変更せず使う。新adapterは`read(userId)`、`write(userId,gardenId)`、`activate(userId)`、`clear(userId)`と認証世代を提供する。Storageの取得からparse・書込・削除まで例外を閉じ込め、書込結果をstored/memory_onlyに分ける。メモリも一件だけで、保存失敗時の通常操作を維持する。

hookは表示recordを本人・認証世代へ結び付け、描画時から不一致readyを隠す。requestの試行世代と認証世代、chooseの表示recordを照合する。refreshのloading/failedを挟んでも同scopeで確認した選択をメモリに保ち、成功した現在一覧へ再照合する。既存toGardenState/selectGardenを再利用し、fallbackを保存しない。URL優先は各consumerの既存実装を維持し、URL閲覧ではwriteを呼ばない。

確定Session終了はoffline-lifecycleの既存成功経路からadapterへ接続する。初期captureTicketは削除しない。同本人activateは保持し、本人変更は旧候補を除去する。clearForLogoutは、後から別の操作が呼ばれていても飛ばさず、呼ばれた順に実行する（HIRANO-919）。markerの変更が確定するか、対象の本人がもうmarkerにいないと分かった操作が、その場で本人scopeの園候補を削除する。markerに利用者がいなければ、園候補は誰のものでも削除し、端末の「ログイン済み」の印も消す。markerの利用者を消した後片付けのあとでは、その前のticketによるactivateをstaleとして断る（markerに利用者がいなければticketは進まない）。利用者を指定しない後片付けは、先に呼ばれたactivateがticketを進めると断られ、その利用者を残す。ログイン前に送った要求の遅い応答で、新しいログインを消さないためである。残った利用者は、次の本人確認の401で後片付けする。IndexedDBとlocalStorageは一緒に確定できないため、markerを読み書きしてから印と園候補を変えるまでの間に別タブが利用者を変えると、印と、このタブの園候補がずれることがある。印は起動演出の選択にだけ、園候補は本人の照合後にだけ使い、認証には使わない。候補削除失敗でIndexedDB cleanup結果を変えない。

候補なしとStorage読取不能を区別する。adapter未activateの初回401でも、確定cleanupの本人をdocument内の失効対象として残す。未知の別本人候補は無条件に物理削除せず、読取が回復した同本人activateで削除を再試行する。物理削除が引き続き拒否されたまま別documentへ移る条件の永続削除は保証しない。成功した一覧照合で候補不在が確定した時は、Storage候補だけでなく同hookの確認済みmemoryも破棄する。通信失敗のmemory保持とは区別する。

document内の本人失効記録は別本人のcleanupで上書きしない。失効対象の集合と全本人失効をメモリだけに保持し、物理removeまたは新しい明示選択のsetが成功した時だけリセットする。set拒否時のmemory_only選択は古い物理候補を置換していないため、旧本人の失効記録を解除しない。永続値は引き続きboundedな一件だけで、失効集合はStorageへ保存しない。

物理候補の清掃と現在のmemory選択失効は別の責務とする。`removeStored`は失効判定前の物理候補の本人scopeを確認して削除だけを再試行し、memoryを変更しない。`forget`は現在一覧の不在や確定logoutに対応し、その本人のmemoryも失効する。同本人activateは前者だけを使い、削除不能だった古い候補が新しいmemory_only選択を消さない。

方式は親05:26JST briefで固定、Session接続は05:45JSTに限定追加された。新規設計runnerは許可されず、architectの型・責務・代替案確認を主担当の単一passへ置換する。品質保証は固定版の独立2レビューと実Session/D1/画面検証で維持する。代替の各routeへのSession状態追加は13consumerの専有境界を広げるため不採用。独自Session取得・DOM監視・fetch横取りによるlogout検出は正本を重複させるため不採用。server preferencesはAPI/schema所有と要件判断を広げるため今回不採用。search-firstで既存model/lifecycle/依存を確認し、新依存は追加しない。

## 表示園に束縛した選択要求（G1）

URLのRun表示園と内部fallback園は一致するとは限らない。`choose(to)`は従来の非override利用向けに残し、内部同園の非保存を維持する。表示園を持つconsumerは次の公開契約を使う。

```ts
interface GardenChoice {
  readonly fromGardenId: string;
  readonly toGardenId: string;
  isCurrent(): boolean;
  commit(): boolean;
}
type PrepareGardenChoice = (toGardenId: string) => GardenChoice | null;
// useGardensの戻り値に追加。作成とisCurrentは副作用なし。
prepareChoice(fromGardenId: string, toGardenId: string): GardenChoice | null;
// 同じgarden-hooks.tsからexport。React RouterやSessionを独自に読まない。
useDisplayedGardenChoice(gardens, displayedState, committedLocation): PrepareGardenChoice;
// committedLocationはreadonly {key, pathname, search, hash}。
```

`prepareChoice`は実GETで照合済みのready record・現在本人・世代・mountと両園Membershipを毎回検査する。from≠toだけを許可し、内部AでもfromB/toAは明示変更として受理する。commitは同期で、write前に要求を消費する。publishでrecordが変わるため、並行して作った他の要求も失効する。commit trueは既存storeがmemoryへ受理した意味で、物理保存完了やサーバー認可の証明ではない。set拒否ならmemory_onlyのまま続行し、耐久性はStorage再取得で別判定する。

接続hookは表示園・recordに束縛したprepare関数・locationの全4要素をtoken化し、layout effectでだけ最新のcommitted scopeを公開する。effect setupごとの別leaseにより、同じURLへのPOPや再mountでも旧要求は復活しない。中断renderのtokenは公開しない。要求を保持している間に表示・location・本人・一覧が変われば拒否する。

useGardens自身の現在optionsとmountの公開もlayout effectへ移す。render中のref書換えでは、破棄される本人変更renderが現在の要求を誤って失効させることを実hookのredで観測した。commitされた本人変更・unmountはlayout段階で拒否し、破棄renderでは現在Session/recordを維持する。Sessionの別正本や保存層の変更は追加しない。

consumerの利用例（このstageでconsumerへ実装していない）:

```ts
const prepareGardenChoice = useDisplayedGardenChoice(gardens, displayedState, location);
const pending = prepareGardenChoice(nextGardenId); // selector操作時に一度だけ作る
// dirty dialog中はpendingそのものを保持する。最新callbackで作り直さない。
if (pending?.isCurrent() && canLeave()) {
  // 必要な既存discard処理もこの検査後、awaitなしで行う。
  if (pending.commit()) navigate(nextLocation); // routeが現在path/query/hashを保持して作る
}
```

この契約はG1共通hookだけ。各consumerのguard/dialog/URLへの接続、hash保持は後続ownerの責任であり、G1のprobe成功を通常5画面の完了と呼ばない。署名は472の診断案を採用し、新依存・独自navigation層・別storeは追加していない。

## 従来範囲の検証計画

- adapter境界: malformed/未知版/過大/ID/別本人/SSR/Storage getter・get・set・remove拒否。
- lifecycle: 初期capture/同本人復元/本人切替/確定logout/初期401/stale logout/ABA/sameUser回復/Storage拒否。既存offline testを維持する。
- 通常built画面: G378-01〜15。createApp/同D1/R2/実Session、7画面のreload、履歴とdialog、旧実200/401競合、現在所属とRole再検証、HTTP認可、Run等の不変を観測する。
- 固定版独立2review、security-review、pnpm verify、最終head自然CI。動画はGitへ追加せず親へ絶対path/hashを渡す。

初期状態は全項目未実施。結果は専用verification配下と実行出力で追記する。以前の静的診断や4件CSS失敗を今回の合格へ変換しない。固定URL・実機・TestFlight・Provider品質/費用・本番公開は未検証のまま維持する。
