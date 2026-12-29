# ADR-053：Cloudflare仮ドメイン・TestFlight・本番申請前の完了

状態：ユーザー指定採用／配布未実施。関連：Q63。07が詳細な完了条件の正本。

## 決定

独自ドメイン購入は今回の必須作業にしない。Webは固定のCloudflare割当ホスト。iOSはXcodeでビルド・実機確認し、App Store ConnectへアップロードしてTestFlightから利用可能にする。本番App Store審査への提出・一般公開は実行しない。

Cloudflareはworkers.devを独自ドメイン登録なしで使えると説明し、業務上重要なproductionには独自ドメイン等を推奨している。[S01] 本版は検証・ベータの仮URLとして使い、将来の公開時に再評価する。

## 別々の工程

Xcodeでのローカル／実機検証、App Store Connectへのアプリ登録とアップロード、TestFlight内部配布、TestFlight外部ベータ審査、本番App Store審査は別である。[S02–S04]

TestFlightが必要になった時点でApple Developer Program登録が必要。無償Apple AccountでのXcode実機テストだけではTestFlight完了にならない。[S02] 登録手続き・費用・本人確認はユーザーの権限が必要で、完了済みとは記録しない。

## スコープ制御

Phase 0は最初のリリースの完成ではなく技術の可否確認。Phase 1で最初のリリースの15機能（01のREQ-APP-02）を完成し、TestFlightによる更新・インストール・認証・生成・共有・削除を確認する。園の職員は通常のアプリ利用者であり、ベータ配布のためにApp Store Connect管理権限を与えない。

『申請前まで』は外部規約を無視してよいという意味ではない。Q67の削除方針、説明文、問い合わせ、削除導線等が未解決なら本番申請準備完了とはしない。本番申請の実行は別の明示指示を必要とする。
