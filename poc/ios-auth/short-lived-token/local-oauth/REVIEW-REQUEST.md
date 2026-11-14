# 固定入力の独立レビュー依頼

対象workdir: `/Users/norihitohirano/.codex/worktrees/hirano392-oauth-compat/minori_v2`
base: `17e8a17a021d08a527d5086ec4854253194e68f7`
review input: `5d0baf4c5b727dcb43bca07a6a0e945840e34435`

あなたは独立したadversarial reviewerです。実装、ファイル書込み、Git操作による状態変更、外部書込み、他agentの起動、別モデル起動は禁止。読み取り専用explorerとして上記workdirの`git show`／`git diff base..input`で固定入力を確認してください。実行器の再実行も証拠を書き込むため禁止。既存のevidenceとlibrary実装を読んでください。他レビューの内容や親の暫定判断は参照しないこと。OS強制read-onlyではなく役指示による境界です。自分の依頼されたモデル／推論量を変更しないこと。

## Intent

HIRANO-392の方式比較を進めるため、製品と同版の公式Better Auth1.7.5／OAuth Provider／JWT pluginを隔離package＋専用SQLite＋loopback5997/5998で実際に起動し、合成userでHTTP signup／verify／login／native public client登録／同意／S256 PKCE code交換／公式resource verifierを観測する。独自JWT／CSRF成功mockで代用しない。秘密値は保存せずshapeとhashおよび同一DB相関、失敗、停止／削除／port解放を残す。製品auth／DB／native／root依存／ADRは変えない。製品方式採用やKeychain、iOS、membership等の元受入を満たしたとはしない。

## Review rubric and code quality lens

固定inputにある`.agents/skills/interrogate/references/reviewer-prompt.md`、`rubric.md`、`code-quality-review.md`をすべて読み、関連するlensを適用する。実際のbug、安全境界違反、偽陽性／偽陰性、証拠と主張の乖離、不要な複雑さを根拠付きで検出する。PoCに無関係な将来の製品受入を実装要件へ追加しない。要件と関係しない行数などの代理指標だけで不合格にしない。

## Acceptance

- 変更は`poc/ios-auth/short-lived-token/**`と`docs/poc/ios-auth-short-lived-token.md`のみ。
- real official library／HTTP／SQLite／native public client／no secret／S256 PKCEが実証され、challenge／verifier／code reuse／redirect path／aud／scope／expiry／refresh／revoke負例と同一DB相関が再現可能。
- native loopback port exceptionをURI完全一致成功と偽装しない。単一process SQLiteの並行観測をD1分散原子性としない。
- raw password／session cookie／code／PKCE／refresh／JWT／private keyをGitやlogへ入れない。失敗は保全し、型だけの静的設定を動作成功にしない。
- 全体verifyは主担当が同時実行中。input中にない将来logの成功は推定しない。合成policy28件と実HTTPを区別する。
- cleanupとport閉鎖、元受入未達、revoke後JWT200の限界が正しく表現される。

## Output

日本語で、critical／warning／nit、具体的なfile:line、実行経路と根拠、修正案を構造化して返す。問題がなければ「指摘なし」。未検証や取得不能は明記する。修正はせず最終回答を全文返す。親が個別の原文として保存し、双方の終了後だけ統合する。
