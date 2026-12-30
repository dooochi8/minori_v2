# ADR-052：AI Run・Attempt・Quota・SSE

状態：業務ルール承認／実行transportはPoC。関連：Q71〜Q73、Q76、Q78、Q79。

## 実行単位

チャットの1送信はTurnとRunを一度だけ作成する。フォーム実行も同じRun管理へ入る。内部修復・モデル昇格は同一Run内のAttempt。ユーザーが再生成した場合は新Runを作りparent_run_idを保存する。

SSE購読は状態の観測だけであり、再接続GETがProvider再実行を発火してはいけない。利用者の二重タップ・POST再送は同じIdempotency Keyを利用し、同じRunを返す。同じKeyに異なるpayloadは409として拒否する。

## 応答と永続実行の責務

APIの202は「永続的に受理した」という契約とする。Run・枠予約・dispatch_outboxを原子的に記録した後だけ返す。OutboxをQueue等へ渡す最小実行方式はPoCで選定し、再配信時も同じRunとAttemptを照合する。

`waitUntil()`だけで長時間Jobが必ず完了するとは保証しない。WorkersのHTTPでは応答終了・切断後のwaitUntil延長に上限がある。[S10] 非永続の試作ではリクエスト内streamingを使ってよいが、それを202＋耐久Jobの合格版と混同しない。接続切断後の完了取得要件を満たせなければ、必要最小限のQueue等を導入して再試験する。

チャット（unlimited）は、RunごとのDurable Objectで実行する（2026-12-29 本人決定、HIRANO-871）。受付は上と同じで、202を返してから始める合図を送る。合図が届かなければ、画面が続きを取りに来た回か、毎時の定時処理が送り直す。チャットのRunを実行するのはDurable Objectだけにし、ほかの機能の取り出しから外す。実際のCloudflareでの確認は残っていて（[手順](../../../verification/hirano872-chat-run-trial.md)）、動かなければQueuesに替える。選んだ理由と比べた案は[設計書](../../../implementation/unlimited-chat.md)に置く。

## SSEとキャンセル

イベントはRun ID・単調増加seq・種別を持つ。accepted、status、delta、artifact、completed、failed、cancelledを扱う。refused・emptyはfailedイベントで終端し、結果種別はイベントへ載せず、認可済みGET（Run.outcome）で取得する（D-4-1 仮決定A、2026-10-09）。SSE payloadはRun ID・seq・種別・statusだけとし、本文・拒否理由の原文を載せない。業務状態がsucceededになった時点で完了イベントを通知する。精算がreconciliation_pendingでも、succeededなら結果を返す（D-4-3 仮決定B、2026-10-09）。受付結果不明のまま業務状態をsucceededにしない。

切断と明示キャンセルは別。切断だけで即時キャンセル扱いにはしない。再接続はcursor以降のイベント、または最終結果を認可済みGETで復元する。すべてのtoken断片をD1へ1文字ずつ書き込まず、最終結果を保存する。まとまりごとのCheckpointを保存する案は採らない（HIRANO-871）。断片完全再現と最終結果取得は異なる試験にする。

SSEはWeb CookieとiOSで採用した安全なtransportを使用する。iOSのtransportはADR-050で暫定採用（Keychain＋Native HTTP Bridge、実機未検証）の段階で、本採用までSSEのiOS transportを確定しない。URLへ長期Tokenを載せない。別のStream Ticketを採用する場合は短命・Run限定・ユーザー限定・失効可能とし、仕様をADR-050へ追記する。発行が必要とはまだ決めない。

### チャットの途中の文章

- 途中の文章はDurable Objectのメモリだけに置き、D1・Durable Objectの保存領域・ログに書かない。
- 画面へは、SSEでなく`GET /ai-runs/{runId}/partial`で渡す。画面が約1秒ごとに続きを取る。SSEに本文を載せない決まり（D-4-1）は変えない。取るたびに本人・所属・会話の状態を確かめ、AIは呼び直さない。
- 失敗・取り消し・結果不明になったら、途中の文章を消す。書き終えたら、保存した返事を正本にする。
- 明示キャンセルでは、Claudeとの通信も切り、そこまでの使用量で精算する。
- 途中で落ちたら、再送せずに結果不明で閉じる。

## 正確な原価

内部のProvider原価と利用者のクレジットは別の台帳種別で管理する。障害時やベータキャンセルで利用者枠を返しても、既に発生したProvider原価は消さない。Usage不明のAttemptはreconciliation_pendingとして保守的な原価予約を残し、請求照合で精算する。

Provider側が冪等性を保証しない場合、タイムアウト後に同じidempotency keyを送るだけで外部二重課金がなくなるわけではない。実行成否不明時の無条件自動再送をしない。照会APIがあれば照合し、なければ不明原価を管理する。アプリが保証するのは自アプリ内の二重Run・二重クレジット消費の防止である。

## 制御

最大出力Token、検索回数、画像枚数、timeout、Attempt数を実行前に制限する。既定は認定済みの低原価モデル、機械的エラー時だけ最大1回昇格する。拒否・危険入力を他モデルで突破しない。

同時実行を含むQuotaは現在値を読んでから別々に書く設計にしない。実原価＋未精算予約を見て原子的に取得する。月跨ぎでは予約時の課金期間を固定し、後続精算が翌月の無関係な枠を変更しない。
