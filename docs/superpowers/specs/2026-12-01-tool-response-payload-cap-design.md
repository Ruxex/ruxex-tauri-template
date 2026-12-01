# ツール応答のUI転送量上限

## 目的

巨大なツール応答がTauriからReactへ渡り、イベント状態・TanStack Queryキャッシュ・Markdown描画で重くなる問題を抑える。App Serverや保存履歴の元データは変更せず、UI向けの投影だけを上限化する。

## 範囲

- 対象はツール実行結果の本文。通常のユーザーメッセージ、アシスタント本文、ツール引数やコマンドそのものは対象外。
- 結果本文は最大300 Unicode文字とする。300文字を超える場合は先頭150文字、省略記号1文字、末尾149文字を残す。
- 切り詰め済みであることは本文中の省略記号で示す。投影用メタデータも保持する場合は、その文字列を本文へ重複して埋め込まない。
- 元データはApp Server側に残す。UIから元データを再取得する機能は今回の範囲に含めない。

## 現状と影響範囲

- ライブ通知は `src-tauri/src/app_server/connection.rs` でJSON化され、そのままTauriイベントでReactへ送られる。
- Reactの `event-store` はイベント履歴とライブアイテムを保持し、deltaを連結する。ここにフル応答が入ると、表示側だけの切り詰めではメモリを減らせない。
- 履歴は `app_server_request` の応答としてReactへ返る。対象は `thread/items/list`、`thread/turns/list`、`thread/timeline/list` に加え、turn/itemを内包しうる `thread/read`、`thread/resume`、`thread/fork` の応答。これらはQueryキャッシュまたは画面状態へ保存される。

## 設計

1. Rust側に、App ServerデータからUI用のツール結果投影を作る処理を置く。App Serverの保存形式・プロトコル型は変更しない。
2. ThreadItemを含む全てのinvoke応答で、Tauri commandがReactへ返す直前に既知のツール出力をUI用の `toolOutputPreview` へ投影する。対象は `commandExecution.aggregatedOutput`、MCP結果、dynamic toolのテキスト出力、Function Callの出力、file changeのdiff、web search結果、image generation結果。ThreadItemを含む既知のプロトコルコンテナだけを走査し、`arguments`やユーザー本文などの任意JSONへは降りない。投影後は元の大きな出力値をReact向けペイロードから除く一方、状態・名前・引数などのメタデータは保つ。
3. ライブ通知も対象にする。`item/started` / `item/completed` などアイテム本体を含む通知に加え、`item/commandExecution/outputDelta`、`item/fileChange/outputDelta`、`item/fileChange/patchUpdated`、`item/mcpToolCall/progress`の出力と、累積diffを運ぶ`turn/diff/updated`を扱う。Tauriブリッジ内でアイテム単位の小さな状態を持つ。通常のdeltaは300 Unicode文字以下をdeltaイベントとして送り、React側で上限付きの先頭・末尾状態へ累積する。1回のdeltaが300文字を超える場合や全体置換イベントでは、Tauriから上限付きのhead/tailスナップショットを送る。これによりdeltaごとに全プレビューを再送せず、Reactにはフルdeltaを渡さない。完了通知は同じ制限を適用して投影状態を確定し、アイテム終了・スレッド終了・切断時には一時状態を破棄する。
4. Reactのevent history、live item、Query cacheには、上限後の値だけを保存する。会話アイテムの正規化は `toolOutputPreview` を表示に使い、元の大きな結果フィールドには依存しない。Markdown描画側にもツール結果に限る二次防御を置く。
5. ログとApp Serverへ送るデータは従来どおりとし、UI向け変換とは分ける。

## 検討した方法

- **Reactの描画直前だけで切る:** 実装は小さいが、IPC転送・event history・Query cacheのフル文字列は残るため、今回のメモリ懸念を解決しない。
- **TauriからReactへ渡す境界で切る（採用案）:** 履歴応答をReactへ返す前に切り、ライブdeltaはTauri内で上限付きプレビューへ変換する。元データを保ちながら、IPC量とReact側保持量を減らせる。
- **App Server側で元データ自体を切る:** 全体のメモリを最も減らせるが、履歴・他の利用者にも影響し、元データを残す要望に合わない。

## 成功条件と非目標

- 大きなツール応答の全量がTauriイベントやinvoke応答でReactへ渡らず、React状態・Query cacheに保存されない。
- ライブ中も完了後も、各ツール応答の表示本文は最大約300文字に収まり、省略状態が分かる。
- App Server側の応答や保存履歴は変更しない。
- Reactへ渡すデスクトップUI投影には上限前のツール結果文字列や構造化出力を含めない。
- App Serverプロセス内やTauriが受信した瞬間の一時メモリを削減することは、この設計の保証対象外。

## 実装時に決めること

- MCP / dynamic tool / Function Callの構造化出力から、どのテキストフィールドを表示本文として切るかを既存UIの描画経路に合わせて対応付ける。
- deltaの到着後にReactへ送るイベント形を、通常のApp Serverプロトコル通知と区別した内部UIイベントとして定義する。
- 文字数はUTF-8バイト数ではなくUnicode文字単位で数える。切り詰め位置でUTF-8やサロゲートペアを壊さない。
