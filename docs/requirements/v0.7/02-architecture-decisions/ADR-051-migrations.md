# ADR-051：DrizzleをSchema／Migrationの唯一の正本にする

状態：方針承認／D1実行方式の検証待ち。関連：Q64、Q65、Q73。

## 決定

Better AuthとOrganization pluginが必要とするSchemaをDrizzle Schemaへ統合する。Better Authの生成結果を取り込む場合もレビューしてGit管理する。SQL Migrationの系列は一つにし、Dashboard手動変更、起動時自動Schema変更、別系統Migrationの並走を禁止する。

Better Auth公式にはDrizzle AdapterとSchema生成手順がある。[S07] 採用バージョンの生成結果・Plugin設定で再現する。生成コードを予想して独自の認証テーブルを手書きしない。

Drizzleで作るSQLをどのCLIでD1へ適用するかは実行の問題であり、Migration正本を二つにしてよいという意味ではない。採用する適用コマンドと適用履歴テーブルをPoCで固定する。

## D1原子性

D1の`batch()`はSQL文列をトランザクションとして実行し、途中のSQLエラーで全体を取り消す。[S09] ただし「条件付きUPDATEが0件」は必ずしもSQLエラーではない。Quota更新・予約・Run・Outboxをただbatchへ並べるだけでは正しさを証明できない。

原子的条件付き更新、UNIQUE／CHECK／外部キー制約、RETURNINGまたは更新件数確認、冪等性を組み合わせる。予約成功時だけ後続INSERTが可能になるSQL構造を実証し、必要なら専用の原子更新手段を選定する。

Better Authの組織操作にも同じ最後のowner保護・招待二重受諾防止を適用する。Hooksで別DB更新を行うだけで原子的と断定しない。失敗を注入し、ロール変更と所属イベントの不整合を再実行で修復できることを試験する。

Better Auth Organization pluginの組織書込みルートは公開せず、所属・招待の状態変更はアプリserviceがD1 batch内でmembership_events・監査・guardと同時に確定する。plugin hookだけで不変条件を守る方式は採用しない。

## 合格条件

空DBから全Migrationを適用できる。アップグレードしたSchemaでも認証・園参加が動く。旧Schemaとの差分が追跡できる。Migration途中失敗と復旧を演習する。重要な制約がSQLite側でも有効であり、アプリだけのチェックに依存しない。
