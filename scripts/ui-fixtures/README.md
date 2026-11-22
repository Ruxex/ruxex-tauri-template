# UI fixture操作ルール

UI fixtureは、ユーザーがデスクトップアプリを使うときと同じ経路で操作します。

## GitHub CLI fixture

`make ui-fixtures` は既定で `scripts/ui-fixtures/gh-mock-bin/gh` を `PATH` の先頭に置きます。GitHub CLIが必要な画面を、認証やネットワーク接続なしで同じサンプルIssue／Pull Requestを使って撮影できます。モックが対応していないコマンドは終了コード2で失敗し、呼び出し内容を標準エラーに出します。

別の `gh` 実装に差し替える場合は、実行ファイル名を `gh` にしたディレクトリを指定します。

```sh
make ui-fixtures UI_FIXTURES_GH_DIR=/path/to/gh-bin
```

`UI_FIXTURES_GH_DIR=` を指定するとPATHは変更されず、通常の `gh` が使われます。モックのサンプル応答や対応コマンドは `scripts/ui-fixtures/gh-mock-bin/gh` で管理します。

## 操作方法

- アプリ内の状態を変える操作は、画面上のクリック・キー入力・フォーム入力で行います。WDIOの通常の要素操作を使ってください。
- ネイティブダイアログなど、WDIOから直接操作できない画面では、AT-SPIなどのアクセシビリティ操作を使えます。
- AppServerプロトコルをfixtureから直接送ること、Tauriの内部コマンドや`invoke`をfixtureから呼ぶことは禁止です。DOMイベントを直接発火して画面操作を迂回する方法も使いません。
- テスト用ファイルやGitリポジトリなど、アプリ起動前の環境準備はスクリプトで行えます。アプリ内データの作成や変更はGUIまたはアクセシビリティ経由で行ってください。

## 撮影範囲

`make ui-fixtures` は `make ui-fixtures-standard` の互換エイリアスです。通常量のデータで、ページ一覧、各ページの追加状態、揮発イベント、Marketplace、Git diff review、GitHub Issue／Pull Requestの一覧・詳細・検索を撮影します。部品カタログ単体の撮影は行いません。

`make ui-fixtures-load` は通常量のホームを作り直したあと、大量データを追加して混雑時の画面を撮影します。標準シナリオとは別に実行でき、通常量シナリオの撮影は繰り返しません。

`make ui-fixtures-i18n` は通常量のデータを準備し、Settingsで言語を日本語に切り替えた画面を撮影します。ホーム、プロジェクト一覧・詳細、チャット、一般設定、外観設定を対象にし、大量データや追加の一覧状態は作成しません。

- **標準**: active chat 17件（未所属14件、プロジェクト所属3件）、Chats一覧は両タブ・タブ別検索・サイドバー検索からの全件表示、サイドバー検索の8件上限、archived chat 2件、project 3件（並び替え表示あり）、`Product planning` の chat 2件（タイトル検索・並び替え表示あり）、schedule 1件、MCP server 1件。
- **負荷**: active chat 77件（未所属16件、プロジェクト所属61件）、Chats一覧は両タブの上端と下端、archived chat 60件、project 120件、`Product planning` の chat 60件、schedule 12件、MCP server 12件。
- Exampleプロバイダの新しい `plan`、`reasoning`、`markdown`、`subagent`、`parallel-subagents` シナリオも作成し、個別チャット画面を撮影します。Markdownレスポンスは見出しごとにスクロールして、インライン表現、リスト／引用、表、コードブロック、Mermaidを一通り撮ります。
- 負荷シナリオではArchived chatsの1ページ50件の前後を撮影します。Projectsとプロジェクト内チャットはAPIカーソルを複数ページ使う件数を作り、一覧の上端・下端とソート状態を撮影します。AutomationとMCP settingsもリストの上端と下端を撮ります。
- Approval center と Activity の Needs action は、pending approval がある画面を撮影します。
- GitHub画面は一時Git repositoryとローカルremoteを使い、既定の`gh`モックからサンプルIssueとPull Requestを取得します。Issue一覧・詳細・検索とPull Request一覧を撮影します。

データは各画面のフォームと通常の操作で作成します。生成した `.d/` と画像はコミットしません。

## 問題が起きたとき

失敗した場合は、操作をまとめて再試行したり、待ち時間を闇雲に増やしたりせず、インタラクティブ実行で落ち着いて切り分けます。

1. アプリを起動し、その実行中のセッションにWDIOを接続します。
2. GUIまたはアクセシビリティ経由で、一度にひとつの操作を実行します。
3. 操作後の画面、アクセシビリティ状態、WDIOログを確認して、どの段階で期待と違ったか記録します。
4. アプリの挙動、fixtureの入力方法、待機条件、要素の特定方法を分けて原因を絞ります。
5. 再現できる最小のケースで修正し、同じ操作をインタラクティブに再確認してからfixture全体を実行します。

確認には画面とアクセシビリティツリー、WDIOログ、fixtureのスクリーンショットを使います。fixtureがアプリ内部の通信や状態を直接操作して、失敗を回避してはいけません。
