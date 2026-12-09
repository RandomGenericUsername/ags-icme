.PHONY: help platform-dev deps types test conformance drift ci bundle typecheck gates clean-tags live-window

# The program tuple this app builds/tests against (AD-31/AD-34). Platform
# v1.9.2 is the Generations v3 Appearance consumer (one composed palette + skin
# + mode sheet read from `current/manifest.json` + `current/appearance/<app>.css`,
# with an `appearance-refresh <genHash>` handler), the runtime consumer-manifest
# loader (`runtimeConsumerManifestPath` / `loadRuntimeConsumerManifest`, the
# one read-first source for a bench-written projection, REQ-155/REQ-021), the
# `surface.window` role,
# the descriptor TYPES (`DesktopPanelDefinition`, `DesktopPanelElement`) the
# live bar state reads from the emitted JSON, and the consumer-manifest
# contract (`readConsumerManifest` / `readConsumerRegistry` /
# `lintConsumerManifest` / `lintConsumerNames`) the library/usage tree reads
# (doc 118, REQ-019). v1.9.2 adds the optional slot `spot` (the visual place
# shared by runtime modes, REQ-025). The retired `ports/icon-consumers`
# declaration contract is gone; contracts v0.14.0 is the generation/appearance
# token/manifest vocabulary plus the host-defaults, format-aware-consumer and
# window-role vocabulary. Both are LOCAL-ONLY in this run: local gates symlink
# them from .dev/ (gitignored), CI checks out the tags explicitly once
# published.
AGS_PLATFORM_VERSION := v1.11.5
CONTRACTS_VERSION := v0.14.0
AGS_PLATFORM_REPO := https://github.com/RandomGenericUsername/ags-platform.git
AGS_PLATFORM_DEV ?=
PLATFORM_FETCH_DIR := $(CURDIR)/.dev/ags-platform/$(AGS_PLATFORM_VERSION)
PLATFORM_SRC := $(if $(AGS_PLATFORM_DEV),$(AGS_PLATFORM_DEV),$(PLATFORM_FETCH_DIR))
CONTRACTS_ROOT ?= $(CURDIR)/../contracts
BUNDLE_FILE := build/ags-icme.js

# The editor's pure library suites (the v0.5.0 app tests, copied verbatim).
# `tests/event-contract-drift.mjs` is the separate `make drift` gate.
TEST_SUITES := contract svg model diff templates icme-saved-smoke palette targets target-store substitution workbench consumers apply workbench-fixtures workbench-save show-cache requests token-roles

help:
	@echo "make test         pure unit tests (Node only; stock runner)"
	@echo "make conformance  manifest + handler + template conformance"
	@echo "make drift        shared event client <-> contracts drift gate"
	@echo "make typecheck    desktop-stack tsc gate (LOCAL; needs ags + GIR)"
	@echo "make bundle       ags bundle smoke build (LOCAL; needs ags)"
	@echo "make live-window  live window/request regression check (LOCAL; needs ags + a Wayland desktop)"
	@echo "make ci           stock-runner gate: test + conformance + drift"
	@echo "make gates        all local gates: test + conformance + drift + bundle + typecheck"
	@echo ""
	@echo "Local-only tuple: put a checkout/symlink at"
	@echo "  .dev/ags-platform/v1.9.2  (or AGS_PLATFORM_DEV=/path/to/ags-platform)"
	@echo "and a contracts checkout at ../contracts (or set CONTRACTS_ROOT)."

# The platform shortcut. It MUST point outside node_modules: Node refuses to
# type-strip `.ts` under a real node_modules directory, but realpaths a symlink
# whose target sits outside. AGS's esbuild resolves the same bare specifier.
platform-dev:
	@mkdir -p "$(dir $(PLATFORM_FETCH_DIR))" node_modules
	@src=""; \
	if [ -n "$(AGS_PLATFORM_DEV)" ]; then \
		src="$(AGS_PLATFORM_DEV)"; \
	elif [ -f "$(PLATFORM_FETCH_DIR)/index.ts" ]; then \
		src="$(PLATFORM_FETCH_DIR)"; \
	elif [ -f "$(CURDIR)/../ags-platform/index.ts" ]; then \
		echo "==> platform-dev: linking local ags-platform checkout at $(PLATFORM_FETCH_DIR)"; \
		ln -sfn ../../../ags-platform "$(PLATFORM_FETCH_DIR)"; \
		src="$(PLATFORM_FETCH_DIR)"; \
	else \
		echo "==> platform-dev: fetching ags-platform $(AGS_PLATFORM_VERSION) (shallow)"; \
		rm -rf "$(PLATFORM_FETCH_DIR)"; \
		git clone --depth 1 --branch $(AGS_PLATFORM_VERSION) $(AGS_PLATFORM_REPO) "$(PLATFORM_FETCH_DIR)" || exit 1; \
		rm -rf "$(PLATFORM_FETCH_DIR)/.git"; \
		src="$(PLATFORM_FETCH_DIR)"; \
	fi; \
	[ -f "$$src/index.ts" ] || { echo "FAIL: platform-dev: $$src/index.ts is missing" >&2; exit 1; }; \
	ln -sfn "$$src" node_modules/ags-platform; \
	echo "==> platform-dev: node_modules/ags-platform -> $$src"

# TypeScript for the local typecheck and stock test-typecheck. Installed
# --no-save so no lockfile or node_modules is committed.
deps:
	@if [ ! -x node_modules/.bin/tsc ]; then \
		echo "==> deps: installing typescript@5.9 (npm install --no-save, gitignored)"; \
		npm install --no-save --no-package-lock typescript@5.9 >/dev/null || exit 1; \
	fi

# Machine-specific GIR declarations, generated for THIS host. `ags types`
# writes @girs/, env.d.ts and its own tsconfig.json (all gitignored); the
# committed typecheck config is tsconfig.app.json precisely to survive that.
types:
	@command -v ags >/dev/null || { echo "FAIL: types: ags is not on PATH (desktop stack)" >&2; exit 1; }
	@if [ -d "@girs" ]; then \
		echo "==> types: @girs/ already generated, skipping (rm -rf @girs to force)"; \
	else \
		echo "==> types: generating this host's GIR declarations"; \
		ags types -d "$(CURDIR)" -u || exit 1; \
	fi

# Pure unit tests: the editor's v0.5.0 library suites (substitution contract,
# SVG parsing/painting, selection model, YAML diff, template edits) plus the
# `icme.saved` publisher smoke. Node only; nothing reachable imports `gi://*`
# or `ags/*` (the publisher core imports the generated binding and the pure
# platform event client).
test: platform-dev
	@command -v node >/dev/null || { echo "FAIL: test: node is not on PATH" >&2; exit 1; }
	@for suite in $(TEST_SUITES); do \
		echo "==> test: node tests/$$suite.mjs"; \
		node tests/$$suite.mjs || exit 1; \
	done

# Manifest/handler/template conformance. The platform's own checkAppRepo gate
# plus the app-specific identity, pending-preserving refresh and namespace
# assertions.
conformance: platform-dev
	@command -v node >/dev/null || { echo "FAIL: conformance: node is not on PATH" >&2; exit 1; }
	@[ -f "$(CONTRACTS_ROOT)/schemas/ags-app-manifest.schema.json" ] || { \
		echo "FAIL: conformance: no contracts schema at $(CONTRACTS_ROOT) (set CONTRACTS_ROOT)" >&2; exit 1; }
	@echo "==> conformance: node --test tests/app-contract.test.mjs"
	CONTRACTS_ROOT="$(CONTRACTS_ROOT)" node --test tests/app-contract.test.mjs

# Contract drift: the shared event client, the vendored generated binding and
# the app's `icme.saved` publisher against the canonical contracts v0.14.0
# checkout. Stock runner.
drift: platform-dev
	@command -v node >/dev/null || { echo "FAIL: drift: node is not on PATH" >&2; exit 1; }
	@[ -f "$(CONTRACTS_ROOT)/event-contract.json" ] || { \
		echo "FAIL: drift: no event-contract.json at $(CONTRACTS_ROOT) (set CONTRACTS_ROOT)" >&2; exit 1; }
	@echo "==> drift: node tests/event-contract-drift.mjs"
	CONTRACTS_REPO="$(CONTRACTS_ROOT)" node tests/event-contract-drift.mjs

# Stock-runner gate: exactly what CI runs. No AGS, no GTK, no generated GIR.
ci: test conformance drift

# AGS bundle smoke build. This catches an esbuild resolution/import error that
# the pure tests cannot see; it is a LOCAL gate because it needs the ags CLI.
bundle: platform-dev
	@command -v ags >/dev/null || { echo "FAIL: bundle: ags is not on PATH" >&2; exit 1; }
	@mkdir -p build
	@echo "==> bundle: ags bundle app.tsx $(BUNDLE_FILE)"
	ags bundle app.tsx "$(BUNDLE_FILE)"
	@[ -s "$(BUNDLE_FILE)" ] || { echo "FAIL: bundle: $(BUNDLE_FILE) is empty/missing" >&2; exit 1; }
	@echo "    OK: $(BUNDLE_FILE) ($$(wc -c < "$(BUNDLE_FILE)") bytes)"

# Desktop-stack typecheck: zero errors allowed in this repo's tree. Tolerate
# and count the AGS runtime's own /usr/share/ags/js errors (machine/GIR
# dependent) and the external platform unit's (AD-17: its own repo gates it).
typecheck: deps types
	@$(MAKE) --no-print-directory platform-dev >/dev/null
	@[ -d "@girs" ] || { echo "FAIL: typecheck: @girs missing after types" >&2; exit 1; }
	@[ -x node_modules/.bin/tsc ] || { echo "FAIL: typecheck: typescript missing after deps" >&2; exit 1; }
	@[ -f node_modules/ags-platform/index.ts ] || { echo "FAIL: typecheck: platform link missing" >&2; exit 1; }
	@[ -e node_modules/ags ] || ln -sfn /usr/share/ags/js node_modules/ags
	@[ -e node_modules/gnim ] || ln -sfn /usr/share/ags/js/node_modules/gnim node_modules/gnim
	@echo "==> typecheck: tsc --noEmit -p tsconfig.app.json"
	@log=$$(mktemp); \
	npx tsc --noEmit -p tsconfig.app.json > "$$log" 2>&1; \
	ours=$$(grep 'error TS' "$$log" | grep -E '^(app\.tsx|lib/|ui/|env\.d\.ts)' || true); \
	thirdparty=$$(grep 'error TS' "$$log" | grep -F '/usr/share/ags/js/' || true); \
	platform=$$(grep 'error TS' "$$log" | grep -F 'ags-platform/' || true); \
	other=$$(grep 'error TS' "$$log" | grep -vE '^(app\.tsx|lib/|ui/|env\.d\.ts)' | grep -vF '/usr/share/ags/js/' | grep -vF 'ags-platform/' || true); \
	echo "    tolerated third-party errors (/usr/share/ags/js): $$(printf '%s\n' "$$thirdparty" | grep -c . || true)"; \
	echo "    tolerated ags-platform errors (external unit): $$(printf '%s\n' "$$platform" | grep -c . || true)"; \
	if [ -n "$$other" ]; then \
		echo "FAIL: errors in neither this repo nor the known ags runtime:"; \
		printf '%s\n' "$$other"; rm -f "$$log"; exit 1; \
	fi; \
	if [ -n "$$ours" ]; then \
		echo "FAIL: type errors in the ags-icme tree:"; \
		printf '%s\n' "$$ours"; rm -f "$$log"; exit 1; \
	fi; \
	echo "    OK: 0 errors in the ags-icme tree"; \
	rm -f "$$log"

gates: test conformance drift bundle typecheck live-corpus

# The mandatory live-corpus gate (REQ-150 2.2): the pinned snapshot must match
# its recorded source and carry the current corpus shape. It runs on every
# gate, so the suite can no longer be green against a retired fixture alone.
live-corpus:
	@node tests/live-corpus.mjs

# Live-path regression (LOCAL): the fixture gate cannot see a layer-shell
# window that never registers, a window that grows past the screen, or a
# request surface that never answers. Reuses a warm instance or starts one.
live-window:
	@bash scripts/live-window-check.sh

clean-tags:
	@rm -rf build
