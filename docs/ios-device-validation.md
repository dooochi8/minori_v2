# iOS実機・Simulator検証

## 目的と範囲

CapacitorアプリをiPhone・iPad Simulatorへbuild、install、launchし、実機実行に必要な接続・署名条件を安全に確認する。
この手順はApp Store Connectへのupload、TestFlight配布、本番deploy、Apple Developer Programへの有料加入を行わない。

対象projectは `apps/ios/ios/App/App.xcworkspace`、schemeは `App`、bundle identifierは `jp.minori.app` である。
Capacitor 8はiOS 15以上とXcode 26.0以上を要件としており、このprojectのdeployment targetもiOS 15.0である。

## 読み取り専用preflight

このMacではglobalの `xcode-select` を変更せず、コマンド単位でXcode 26.2を指定する。

```bash
export PATH=/Users/norihitohirano/.nvm/versions/node/v24.11.0/bin:$PATH
export DEVELOPER_DIR=/Users/norihitohirano/Downloads/Xcode.app/Contents/Developer
python3 scripts/ios-preflight.py
```

preflightは端末名、UDID、serial number、Team ID、証明書名を出力しない。
`device_run_ready` が `false` の場合は `blockers` を確認する。

| blocker | 意味 | 次の行動 |
| --- | --- | --- |
| `development_team_not_configured` | App targetに署名用Teamが設定されていない | 本人がXcodeのSigning & CapabilitiesでTeamを選ぶ |
| `codesigning_identity_unavailable` | login Keychainで有効なcode signing identityを確認できない | 本人がXcodeのAccountsを確認する。秘密鍵や2FAコードは共有しない |
| `physical_device_not_ready` | paired、接続、Developer Mode、developer servicesのいずれかが未完了 | 端末接続・ロック解除・Trust・Developer Modeを本人が確認する |

## Simulator検証

Web bundleとnative projectを同期した後、iPhoneとiPadの各Simulatorでbuild、install、launchをすべて確認する。
build成功だけでは起動成功と数えない。

```bash
export PATH=/Users/norihitohirano/.nvm/versions/node/v24.11.0/bin:$PATH
export DEVELOPER_DIR=/Users/norihitohirano/Downloads/Xcode.app/Contents/Developer
pnpm build
pnpm ios:sync

xcodebuild \
  -workspace apps/ios/ios/App/App.xcworkspace \
  -scheme App \
  -configuration Debug \
  -sdk iphonesimulator \
  -destination 'platform=iOS Simulator,name=iPhone 17 Pro,OS=26.2' \
  -derivedDataPath /tmp/minori-hirano389-derived-data \
  build CODE_SIGNING_ALLOWED=NO
```

buildした `App.app` は、各Simulatorをbootしてから `xcrun simctl install booted`、`xcrun simctl launch booted jp.minori.app` でinstall・launchする。
同時に複数のSimulatorをbootせず、対象を明示して順番に確認する。
fresh worktreeではworkspace packageの成果物が未生成のため、`pnpm ios:sync` より先に `pnpm build` が必要である。
launch直後はWebViewが白く見えることがあるため、15秒待ってから画面を確認した。

## 実機検証

Appleの手順どおり、本人が次を行う。

1. iPhoneをMacへ接続し、ロックを解除する。
2. 端末に「このコンピュータを信頼」が出た場合は本人が確認する。
3. Xcode > Settings > AccountsでApple Accountへ本人がsign inする。
4. App target > Signing & CapabilitiesでAutomatically manage signingを有効にし、本人が利用可能なTeamを選ぶ。
5. 端末でDeveloper Modeが必要と表示された場合は、設定 > プライバシーとセキュリティ > Developer Modeを有効にし、再起動後に本人が確認する。
6. preflightを再実行し、`device_run_ready: true` を確認する。

有料Apple Developer Program加入はローカル実機試験の一律の前提ではない。
個人のApple AccountによるPersonal Teamでも本人所有端末で試験できるが、App ID、端末数、provisioningの有効期間などに制限がある。
TestFlightやApp Store配布が必要になった段階で、別途membership要件を判断する。

準備完了後、実機名や端末IDをログへ転記せず、Xcodeで接続端末をrun destinationに選び、Runする。
CLIで行う場合もTeamを値でログへ出さず、Xcodeが管理するautomatic signingを使用する。
結果には次のみを記録する。

- Xcode versionとbuild version
- iOS/iPadOS version
- 端末区分（iPhoneまたはiPad。端末名・UDID・serial numberは記録しない）
- build、install、launchの個別成否
- 失敗した場合は秘密情報を除いたエラー分類

## 2026-09-22 JSTの確認結果

| 対象 | Build | Install | Launch | 備考 |
| --- | --- | --- | --- | --- |
| iPhone 17 Pro Simulator / iOS 26.2 | 成功 | 成功 | 成功 | UI表示を画像で確認 |
| iPad Pro 13-inch (M5) Simulator / iOS 26.2 | 成功 | 成功 | 成功 | UI表示を画像で確認 |
| iPhone実機 / iOS 26.2.1 | 成功（署名なしgeneric device target） | 未実施 | 未実施 | signed buildではない。paired履歴とDeveloper Mode有効を確認したが、現在は接続トンネル利用不可 |

環境はXcode 26.2（build 17C52）、CocoaPods 1.16.2、Capacitor 8.5.2。
iOS 17.5と26.2のSimulator runtimeを確認した。
globalの `xcode-select` は `/Applications/Xcode.app/Contents/Developer`（Xcode 15.4、build 15F31d）のままで、変更していない。
projectはautomatic signingだがTeam未設定。有効なcode signing identityは1件確認した。
fresh worktreeで最初の `pnpm ios:sync` は `@minori/contracts` の未生成成果物を解決できず失敗し、既存の `pnpm build` 実行後の再試行は成功した。
`generic/platform=iOS` の署名なしdevice target buildも成功した。実機向けのsigned build、install、launchは端末再接続とTeam選択後に行うため、未実施のままである。

- [iPhone Simulator起動画面](./assets/HIRANO-389-iphone-simulator.png)
- [iPad Simulator起動画面](./assets/HIRANO-389-ipad-simulator.png)

## 公式資料

- [Capacitor iOS Documentation](https://capacitorjs.com/docs/ios)
- [Running your app on simulated or physical devices](https://developer.apple.com/documentation/xcode/running-your-app-on-simulated-or-physical-devices)
- [Enabling Developer Mode on a device](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device)
- [Choosing a Membership](https://developer.apple.com/support/compare-memberships/)
