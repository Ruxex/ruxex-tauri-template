.DEFAULT_GOAL := help

# Optional local configuration. .env.local overrides .env when both exist.
-include .env .env.local
export CLOUDFLARE_ACCOUNT_ID CLOUDFLARE_MODEL

CARGO_LLVM_COV_VERSION := 0.9.1
UI_FIXTURES_GH_DIR ?= scripts/ui-fixtures/gh-mock-bin
UV_PYTHON := uv run --managed-python --python 3.12 python

ifneq ($(strip $(UI_FIXTURES_GH_DIR)),)
ui-fixtures ui-fixtures-standard ui-fixtures-load: export PATH := $(abspath $(UI_FIXTURES_GH_DIR)):$(PATH)
endif

.PHONY: help install install-coverage-tools dev catalog mock-app-server test test-simple test-full test-coverage ts-coverage rust-coverage coverage typecheck lint check check-tests frontend-test package-test artifact-runtime-test rust-test rust-test-no-runtime rust-test-docx-render-integration rust-test-artifacts-cli rust-check-artifact-common rust-check-artifact-engine rust-check-artifact-docx rust-check-artifact-xlsx rust-check-artifact-pptx rust-build-artifact-engine rust-build-artifact-cli rust-build-artifact-runtime rust-test-artifact-common rust-test-artifact-engine rust-test-artifact-docx rust-test-artifact-xlsx rust-test-artifact-pptx mcp-fixture-build mcp-fixture-test mcp-python-fixture mcp-python-fixture-config build release fmt-check format-check verify run tauri-dev local-cloudflare e2e-build e2e-plugin-build e2e e2e-headless e2e-diagnostics e2e-diagnostics-headless ui-fixtures ui-fixtures-standard ui-fixtures-load ui-fixtures-i18n prepare-dummy-home dummy-home-events dummy-home-pages prepare-marketplace-home

help:
	@printf '%s\n' '利用可能なターゲット:'
	@printf '%s\n' '  make install            依存関係と対象環境用成果物ランタイムを準備'
	@printf '%s\n' '  make dev                Vite開発サーバーを起動'
	@printf '%s\n' '  make catalog            コンポーネントカタログを起動'
	@printf '%s\n' '  make mock-app-server    モックApp Server付きでViteを起動'
	@printf '%s\n' '  make test               make test-simpleの互換エイリアス'
	@printf '%s\n' '  make test-simple        フロントエンド検査とruxexなしRust単体テスト'
	@printf '%s\n' '  make test-full          パッケージ検証とRust全テスト'
	@printf '%s\n' '  make typecheck          TypeScriptの型チェック'
	@printf '%s\n' '  make lint               BiomeとESLintを実行'
	@printf '%s\n' '  make check              型チェックとLintを実行'
	@printf '%s\n' '  make check-tests        型チェック、Lint、フロントエンドテストを実行'
	@printf '%s\n' '  make coverage           RustとTypeScriptのカバレッジを測定'
	@printf '%s\n' '  make ts-coverage        TypeScriptのカバレッジを測定'
	@printf '%s\n' '  make rust-coverage      Rust workspaceのカバレッジを測定'
	@printf '%s\n' '  make install-coverage-tools cargo-llvm-covをインストール'
	@printf '%s\n' '  make package-test       ランタイムパッケージのテストを実行'
	@printf '%s\n' '  make artifact-runtime-test ローカル成果物ランタイムのパッケージとSkill契約をテスト'
	@printf '%s\n' '  make rust-test          Rust/Tauriのフルテストを実行'
	@printf '%s\n' '  make rust-test-no-runtime ruxexなしのRustライブラリテストを実行'
	@printf '%s\n' '  make rust-check-artifact-engine 成果物エンジンだけを型チェック'
	@printf '%s\n' '  make rust-check-artifact-common 共通成果物クレートだけを型チェック'
	@printf '%s\n' '  make rust-check-artifact-docx DOCX 成果物クレートだけを型チェック'
	@printf '%s\n' '  make rust-check-artifact-xlsx XLSX 成果物クレートだけを型チェック'
	@printf '%s\n' '  make rust-check-artifact-pptx PPTX 成果物クレートだけを型チェック'
	@printf '%s\n' '  make mcp-fixture-build  テスト用MCPサーバーをビルド'
	@printf '%s\n' '  make mcp-fixture-test   テスト用MCPサーバーの疎通を確認'
	@printf '%s\n' '  make mcp-python-fixture Python製HTTP MCPサーバーを起動'
	@printf '%s\n' '  make mcp-python-fixture-config 認証パターン別のMCP設定例を表示'
	@printf '%s\n' '  make build              フロントエンドをビルド'
	@printf '%s\n' '  make release            ランタイムをステージして配布用アプリをビルド'
	@printf '%s\n' '  make verify             全検証とビルドを実行'
	@printf '%s\n' '  make format-check       フォーマット検査'
	@printf '%s\n' '  make run                Tauri開発アプリを起動'
	@printf '%s\n' '  make e2e-build         E2E用debugバイナリを生成'
	@printf '%s\n' '  make e2e               Wayland/XWayland上でTauri E2Eを実行'
	@printf '%s\n' '  make e2e-headless      Xvfb上でTauri E2Eを実行'
	@printf '%s\n' '  make e2e-diagnostics   E2Eプラグイン付き診断を実行'
	@printf '%s\n' '  make e2e-diagnostics-headless Xvfb上でE2E診断を実行'
	@printf '%s\n' '  make ui-fixtures        ui-fixtures-standardの互換エイリアス（通常量）'
	@printf '%s\n' '  make ui-fixtures-standard 通常量データのUIスクリーンショットを撮影'
	@printf '%s\n' '  make ui-fixtures-load   大量データを追加した負荷画面を撮影'
	@printf '%s\n' '                          ghは既定でfixture mock（UI_FIXTURES_GH_DIRで差し替え）'
	@printf '%s\n' '  make ui-fixtures-i18n   通常データの日本語UIスクリーンショットを撮影'
	@printf '%s\n' '  make prepare-dummy-home  UI操作でDummyProviderのホームを生成'
	@printf '%s\n' '  make dummy-home-events   準備済みホームで揮発イベントのUIを表示'
	@printf '%s\n' '  make dummy-home-pages    準備済みホームの未撮影ページをキャプチャ'
	@printf '%s\n' '  make prepare-marketplace-home  実物Marketplaceのホームを生成'
	@printf '%s\n' '  make local-cloudflare     ローカルCloudflareプロバイダをデーモンモードで起動'

install:
	pnpm install --frozen-lockfile
	uv sync --project plugins/ruxex-artifacts/tests --locked
	cargo fetch --locked --manifest-path src-tauri/Cargo.toml
	cargo build --locked --manifest-path crates/artifact-engine/Cargo.toml --bin ruxex-artifacts-engine
	cargo build --locked --manifest-path crates/artifact-cli/Cargo.toml --bin office-files
	$(UV_PYTHON) scripts/prepare_artifact_runtime.py \
		--output target/development-artifact-runtime/ruxex-resources
	./scripts/run-with-rusty-v8.sh --download-only
	$(UV_PYTHON) scripts/stage-ruxex-package.py --download-browser-tools --output target/dependencies/browser-tools

dev:
	pnpm dev

catalog:
	pnpm catalog

mock-app-server:
	VITE_MOCK_APP_SERVER=1 pnpm dev

test: test-simple

test-simple: check-tests rust-test-no-runtime

test-full: check-tests package-test rust-test build

frontend-test:
	pnpm test

test-coverage:
	pnpm test:coverage

ts-coverage: test-coverage

rust-coverage:
	cargo llvm-cov --workspace --locked --html
	cargo llvm-cov report --summary-only

coverage: ts-coverage rust-coverage

install-coverage-tools:
	cargo install cargo-llvm-cov --version $(CARGO_LLVM_COV_VERSION) --locked

typecheck:
	pnpm typecheck

lint:
	pnpm lint

check: typecheck lint

check-tests: check frontend-test

package-test:
	$(UV_PYTHON) -m unittest discover -s scripts -p 'test_*.py' -v
	$(MAKE) artifact-runtime-test

artifact-runtime-test: rust-build-artifact-cli
	$(UV_PYTHON) -m unittest scripts.test_build_artifact_runtime scripts.test_prepare_artifact_runtime scripts.test_stage_ruxex_package -v
	node --test artifact-tool/tests/loader.test.mjs
	uv run --project plugins/ruxex-artifacts/tests --locked python -m unittest discover -s plugins/ruxex-artifacts/tests -p '*_test.py' -v

rust-test: rust-test-artifact-common rust-test-artifact-engine rust-test-artifact-docx rust-test-artifact-xlsx rust-test-artifact-pptx rust-test-artifacts-cli
	cargo test --locked --manifest-path src-tauri/Cargo.toml

rust-test-no-runtime:
	cargo test --locked --manifest-path src-tauri/Cargo.toml --lib --no-default-features

rust-test-docx-render-integration:
	cargo test --locked --release --manifest-path crates/artifact-cli/Cargo.toml \
		--test docx_render_integration -- --nocapture

rust-test-artifacts-cli:
	cargo test --locked --manifest-path crates/artifact-cli/Cargo.toml

rust-check-artifact-engine:
	cargo check --locked --manifest-path crates/artifact-engine/Cargo.toml

rust-check-artifact-common:
	cargo check --locked --manifest-path crates/artifact-common/Cargo.toml

rust-check-artifact-docx:
	cargo check --locked --manifest-path crates/artifact-docx/Cargo.toml

rust-check-artifact-xlsx:
	cargo check --locked --manifest-path crates/artifact-xlsx/Cargo.toml

rust-check-artifact-pptx:
	cargo check --locked --manifest-path crates/artifact-pptx/Cargo.toml

rust-build-artifact-engine:
	cargo build --locked --manifest-path crates/artifact-engine/Cargo.toml --bin ruxex-artifacts-engine

rust-build-artifact-cli:
	cargo build --locked --manifest-path crates/artifact-cli/Cargo.toml --bin office-files

rust-build-artifact-runtime:
	cargo build --locked --release --manifest-path crates/artifact-engine/Cargo.toml --bin ruxex-artifacts-engine
	cargo build --locked --release --manifest-path crates/artifact-cli/Cargo.toml --bin office-files

rust-test-artifact-engine:
	cargo test --locked --manifest-path crates/artifact-engine/Cargo.toml

rust-test-artifact-common:
	cargo test --locked --manifest-path crates/artifact-common/Cargo.toml

rust-test-artifact-docx:
	cargo test --locked --manifest-path crates/artifact-docx/Cargo.toml

rust-test-artifact-xlsx:
	cargo test --locked --manifest-path crates/artifact-xlsx/Cargo.toml

rust-test-artifact-pptx:
	cargo test --locked --manifest-path crates/artifact-pptx/Cargo.toml

mcp-fixture-build:
	cargo build --locked --manifest-path src-tauri/Cargo.toml \
		--bin ruxex-mcp-fixture --bin ruxex-mcp-http-fixture

mcp-fixture-test: mcp-fixture-build
	MCP_FIXTURE_BIN=target/debug/ruxex-mcp-fixture \
		$(UV_PYTHON) -m unittest scripts/test_mcp_fixture.py -v

mcp-python-fixture:
	$(UV_PYTHON) scripts/mcp_http_fixture.py

mcp-python-fixture-config:
	$(UV_PYTHON) scripts/mcp_http_fixture.py --print-configs

build:
	pnpm build

release:
	pnpm install --frozen-lockfile
	$(UV_PYTHON) scripts/build_code_mode_host.py --output target/dependencies/ruxex-code-mode-host
	cargo build --locked --release --manifest-path crates/artifact-engine/Cargo.toml --bin ruxex-artifacts-engine
	cargo build --locked --release --manifest-path crates/artifact-cli/Cargo.toml --bin office-files
	$(UV_PYTHON) scripts/prepare_artifact_runtime.py --output target/artifact-runtime
	$(UV_PYTHON) scripts/stage-ruxex-package.py \
		--output src-tauri/resources/ruxex-package \
		--desktop-host \
		--code-mode-host target/dependencies/ruxex-code-mode-host \
		--artifact-runtime target/artifact-runtime \
		--artifact-tools target/release/office-files \
		--artifact-engine target/release/ruxex-artifacts-engine
	RUXEX_RUNTIME_ROOT="$(CURDIR)/src-tauri/resources/ruxex-package/ruxex-resources" \
		$(MAKE) rust-test-docx-render-integration
	pnpm tauri build

format-check:
	pnpm format:check

fmt-check:
	$(UV_PYTHON) scripts/check_changed_format.py

verify: test-full

run:
	pnpm tauri dev

tauri-dev: run

local-cloudflare:
	RUXEX_PROVIDER=cloudflare pnpm tauri dev

e2e-build:
	VITE_E2E=1 pnpm tauri build --debug --no-bundle --features e2e --config src-tauri/tauri.e2e.conf.json
	test -x target/debug/ruxex-desktop

e2e-plugin-build:
	VITE_E2E=1 VITE_E2E_PLUGIN=1 pnpm tauri build --debug --no-bundle --features e2e --config src-tauri/tauri.e2e.conf.json
	test -x target/debug/ruxex-desktop
	cp target/debug/ruxex-desktop target/debug/ruxex-desktop-e2e-plugin

e2e: e2e-build
	GDK_BACKEND=x11 RUXEX_E2E_PLUGIN=0 $(UV_PYTHON) scripts/tauri_e2e_runner.py --spec e2e/desktop-smoke.spec.ts

e2e-headless: e2e-build
	GDK_BACKEND=x11 RUXEX_E2E_PLUGIN=0 $(UV_PYTHON) scripts/tauri_e2e_runner.py --headless --spec e2e/desktop-smoke.spec.ts

e2e-diagnostics: e2e-plugin-build
	GDK_BACKEND=x11 RUXEX_E2E_PLUGIN=1 $(UV_PYTHON) scripts/tauri_e2e_runner.py --binary target/debug/ruxex-desktop-e2e-plugin --spec e2e/diagnostics.spec.ts

e2e-diagnostics-headless: e2e-plugin-build
	GDK_BACKEND=x11 RUXEX_E2E_PLUGIN=1 $(UV_PYTHON) scripts/tauri_e2e_runner.py --headless --binary target/debug/ruxex-desktop-e2e-plugin --spec e2e/diagnostics.spec.ts

ui-fixtures: ui-fixtures-standard

ui-fixtures-standard: e2e-build
	GDK_BACKEND=x11 RUXEX_E2E_PLUGIN=0 $(UV_PYTHON) scripts/tauri_e2e_runner.py --dummy-home --spec fixtures/dummy-home/persistent.spec.ts
	GDK_BACKEND=x11 RUXEX_E2E_PLUGIN=0 $(UV_PYTHON) scripts/tauri_e2e_runner.py --dummy-events --spec fixtures/dummy-home/pages.spec.ts
	GDK_BACKEND=x11 RUXEX_E2E_PLUGIN=0 $(UV_PYTHON) scripts/tauri_e2e_runner.py --dummy-events --spec fixtures/dummy-home/japanese-ui.spec.ts
	MCP_STREAMABLE_HTTP_BIND_ADDR=127.0.0.1:3920 $(UV_PYTHON) scripts/mcp_http_fixture.py >/dev/null 2>&1 & \
		set -e; \
		mcp_fixture_pid=$$!; \
		trap 'kill $$mcp_fixture_pid 2>/dev/null || true' EXIT; \
		sleep 1; \
		GDK_BACKEND=x11 RUXEX_E2E_PLUGIN=0 RUXEX_E2E_AUTO_OAUTH=1 $(UV_PYTHON) scripts/tauri_e2e_runner.py --dummy-events --spec fixtures/dummy-home/unshot.spec.ts
	GDK_BACKEND=x11 RUXEX_E2E_PLUGIN=0 $(UV_PYTHON) scripts/tauri_e2e_runner.py --dummy-events --spec fixtures/dummy-home/volatile.spec.ts
	GDK_BACKEND=x11 RUXEX_E2E_PLUGIN=0 $(UV_PYTHON) scripts/tauri_e2e_runner.py --marketplace-home --spec fixtures/marketplace-home/persistent.spec.ts
	GDK_BACKEND=x11 RUXEX_E2E_PLUGIN=0 $(UV_PYTHON) scripts/run_git_diff_ui_fixture.py
	GDK_BACKEND=x11 RUXEX_E2E_PLUGIN=0 $(UV_PYTHON) scripts/run_github_ui_fixture.py

ui-fixtures-load: e2e-build
	GDK_BACKEND=x11 RUXEX_E2E_PLUGIN=0 $(UV_PYTHON) scripts/tauri_e2e_runner.py --dummy-home --spec fixtures/dummy-home/persistent.spec.ts
	GDK_BACKEND=x11 RUXEX_E2E_PLUGIN=0 $(UV_PYTHON) scripts/tauri_e2e_runner.py --dummy-events --spec fixtures/dummy-home/large-data.spec.ts

ui-fixtures-i18n: e2e-build
	GDK_BACKEND=x11 RUXEX_E2E_PLUGIN=0 $(UV_PYTHON) scripts/tauri_e2e_runner.py --dummy-home --spec fixtures/dummy-home/persistent.spec.ts
	GDK_BACKEND=x11 RUXEX_E2E_PLUGIN=0 $(UV_PYTHON) scripts/tauri_e2e_runner.py --dummy-events --spec fixtures/dummy-home/japanese-ui.spec.ts

prepare-dummy-home: e2e-build
	GDK_BACKEND=x11 RUXEX_E2E_PLUGIN=0 $(UV_PYTHON) scripts/tauri_e2e_runner.py --dummy-home --spec fixtures/dummy-home/persistent.spec.ts

dummy-home-events: e2e-build
	GDK_BACKEND=x11 RUXEX_E2E_PLUGIN=0 $(UV_PYTHON) scripts/tauri_e2e_runner.py --dummy-events --spec fixtures/dummy-home/volatile.spec.ts

dummy-home-pages: e2e-build
	GDK_BACKEND=x11 RUXEX_E2E_PLUGIN=0 $(UV_PYTHON) scripts/tauri_e2e_runner.py --dummy-events --spec fixtures/dummy-home/pages.spec.ts

prepare-marketplace-home: e2e-build
	GDK_BACKEND=x11 RUXEX_E2E_PLUGIN=0 $(UV_PYTHON) scripts/tauri_e2e_runner.py --marketplace-home --spec fixtures/marketplace-home/persistent.spec.ts
