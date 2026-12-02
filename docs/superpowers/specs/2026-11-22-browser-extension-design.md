# BrowserUse Chrome拡張 設計

> Superseded and removed by [Browser Skills design](2026-12-02-browser-skills-design.md). This file remains as a record of the retired implementation.

## 目的

普段使いのChromeタブをRuxexのBrowserUseツールから操作できるようにする。Chrome拡張、Native Messaging Host、TauriのBrowserControllerをつなぎ、App Serverの既存dynamic tool要求に結果を返す。

## ゴール

- Chrome Manifest V3拡張をテンプレート内の `browser-extension/` に置く。
- Chromeの標準Native Messagingを使い、ローカルTauriアプリと通信する。
- 新規スレッドにBrowserUseツールを登録し、現在選択中のChromeタブでページ観察と基本操作を行う。
- Native HostをTauriアプリ自身の別プロセスモードで動かし、初回起動時にユーザー単位でChromeへ登録する。
- 権限は初期状態で限定し、拡張画面からユーザーが明示した場合だけHTTP(S)サイト権限を追加する。
- ブラウザを起動・操作して検証しない。静的解析とビルド確認でレビュー可能にする。

## 非ゴール

- Chrome Web Storeへの公開、署名済み配布物の発行。
- BrowserUse以外のComputer Use、Firefox、CDP、管理Chromium。
- 全ブラウザタブの常時監視、Cookie／パスワード／ネットワーク本文の取得。
- Webサイト上の送信・購入・削除などを安全に承認する専用UI。初期ツールは明示的な基本操作に絞る。

## 制約

- 既存App Serverがスレッド開始時dynamicToolsと `item/tool/call` を権威プロトコルとして提供する。
- Chrome Service Workerは停止・再起動されるため、Native Messaging接続は再接続可能にする。
- Native Messaging Host manifestはHost名と実行ファイルをOSへ登録し、拡張IDを `allowed_origins` に固定する。
- Tauriの通常Capabilityは `default` のままとする。
- 開発用拡張IDは固定鍵で安定させ、Host manifestと一元管理する。
- 検証時にChrome、WebDriver、Playwrightのブラウザを起動しない。

## 検討した方式

1. **Native Messaging（採用）**: ChromeがHostを起動し、HostがTauriのloopback IPCへ接続する。Chrome側が接続許可拡張IDを照合でき、Tauri側のWebSocket公開を避けられる。
2. **Tauriのlocalhost WebSocketへ拡張が直結**: Host登録を省けるが、公開ポート、Origin検証、認証とローカルWebページからのアクセス防止を別途実装する必要がある。

Native Messagingを採用する。HostはTauri実行ファイルのNative Hostモードで起動する。Tauriアプリはユーザー設定ディレクトリにランダムポートとトークンを含むIPC記述子を保護して保存し、loopback TCPサーバーだけを待ち受ける。Hostは拡張IDとトークンを検証して接続し、JSONメッセージを転送する。

## 構成と責務

- `browser-extension/manifest.json`: MV3、Native Messaging、最低限のAPI権限、optional HTTP(S) host permission。
- 拡張Service Worker: Native Messagingの再接続、ユーザー許可、タブAPIと注入処理の実行。
- 拡張popup: 接続状態、対象タブ、サイト権限の許可・解除。
- Tauri Rust BrowserController: Host登録、loopback IPC、要求IDの相関、接続状態、dynamic tool payload検証。
- Tauriフロントエンド: BrowserUse tool schemaの登録、App Server `item/tool/call` の転送と結果解決。
- DOM操作: 可視テキストと操作可能要素だけをスナップショット化し、文書内参照を使ってclick/fill/press/scrollを実行する。任意JavaScript評価APIは公開しない。

## 初期ツール

- `browser_get_state`: 接続タブのURL、タイトル、ready状態。
- `browser_snapshot`: 可視本文と参照ID付き操作要素を返す。
- `browser_navigate`: HTTP(S) URLへ遷移する。
- `browser_click`, `browser_fill`, `browser_press`, `browser_scroll`: 参照IDを対象に操作する。
- `browser_screenshot`: 対象タブがアクティブな場合に画像を返す。

必要な操作対象と対象originを毎回検証する。chrome://、拡張管理画面、Chrome Web StoreなどChrome制限ページは対象外。任意JS実行とファイルアップロードは提供しない。

## 残る実装判断

- OS別のNative Host manifest配置とWindowsユーザーレジストリ登録。
- 初回起動時登録の再実行、更新、登録解除スクリプト。
- popupは短い状態表示と明示的な「HTTP(S)サイトを許可」操作にする。
- Hostが停止・切断中の場合はツール要求を失敗応答にし、App Server要求を未解決のまま残さない。
