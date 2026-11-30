#!/usr/bin/env bash
# Live-path regression check for the one ICME window (BUG-004).
#
# The fixture suite proves the engine; it cannot see a layer-shell window that
# never registers, a window that grows past the screen, or a request surface
# that never answers. This check runs the REAL AGS app on the current desktop:
#
#   1. wait for the `icon-color-mapping-editor` instance (or start it);
#   2. `ags toggle <window>` succeeds => the name is registered with the app;
#   3. `ags request show` returns `ok` in under 1s => the request surface
#      answers and the window is presented;
#   4. the app log has no "no window registered", unhandled rejection or
#      GLib-CRITICAL from the run.
#
# It is a LOCAL gate (needs ags + a live Wayland session); `make gates` and CI
# stay headless. Usage:
#
#   scripts/live-window-check.sh [--restart] [--dir <app-dir>] [--log <file>]
#
# --restart stops an existing instance first (otherwise a warm instance is
# reused). The script never moves a release tag and never writes app state.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
INSTANCE="icon-color-mapping-editor"
WINDOW="${INSTANCE}-window"
DIR="$ROOT"
LOG="${TMPDIR:-/tmp}/opencode/icme-live-window.log"
RESTART=0

while [ $# -gt 0 ]; do
  case "$1" in
    --restart) RESTART=1; shift;;
    --dir)
      [ $# -lt 2 ] && { echo "missing value for --dir" >&2; exit 2; }
      DIR="$2"; shift 2;;
    --log)
      [ $# -lt 2 ] && { echo "missing value for --log" >&2; exit 2; }
      LOG="$2"; shift 2;;
    -h|--help)
      sed -n '2,30p' "$0" | sed 's/^# \{0,1\}//'
      exit 0;;
    *) echo "unknown argument: $1" >&2; exit 2;;
  esac
done

command -v ags >/dev/null || { echo "FAIL: ags is not on PATH" >&2; exit 1; }
command -v node >/dev/null || { echo "FAIL: node is not on PATH" >&2; exit 1; }

mkdir -p "$(dirname "$LOG")"
: > "$LOG"

if [ "$RESTART" -eq 1 ] && ags list 2>/dev/null | grep -qx "$INSTANCE"; then
  ags quit -i "$INSTANCE" >/dev/null 2>&1 || true
  for _ in $(seq 1 40); do
    ags list 2>/dev/null | grep -qx "$INSTANCE" || break
    sleep 0.1
  done
fi

if ! ags list 2>/dev/null | grep -qx "$INSTANCE"; then
  echo "==> live-window: starting $INSTANCE from $DIR"
  # The shared AGS source is bundled per run; the launcher uses the same
  # ags-run-locked wrapper. For a local check a plain background run is fine
  # because no other AGS instance is starting at the same time.
  nohup ags run -d "$DIR" --log-file "$LOG" >/dev/null 2>&1 &
  STARTED=1
else
  echo "==> live-window: reusing the running $INSTANCE instance"
  STARTED=0
fi

cleanup() {
  if [ "${STARTED:-0}" -eq 1 ] && [ "${KEEP:-0}" -eq 0 ]; then
    ags quit -i "$INSTANCE" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

# The D-Bus name is claimed before main(), so a first toggle can race the
# registration. Retry the toggle (the window ends visible) until the deadline.
registered=0
for _ in $(seq 1 60); do
  if ags toggle "$WINDOW" -i "$INSTANCE" >/dev/null 2>&1; then
    registered=1
    break
  fi
  sleep 0.1
done
if [ "$registered" -ne 1 ]; then
  echo "FAIL: live-window: window '$WINDOW' was never registered" >&2
  echo "--- log ---" >&2
  tail -n 40 "$LOG" >&2
  exit 1
fi
echo "ok   live-window: $WINDOW is registered (ags toggle succeeds)"

# The request surface must answer ok and present the window.
start_ms=$(date +%s%N)
reply="$(timeout 2 ags request show -i "$INSTANCE" 2>/dev/null)"
rc=$?
end_ms=$(date +%s%N)
elapsed=$(( (end_ms - start_ms) / 1000000 ))
if [ "$rc" -ne 0 ] || [ "$reply" != "ok" ] || [ "$elapsed" -ge 1000 ]; then
  echo "FAIL: live-window: request show rc=$rc out='$reply' in ${elapsed}ms" >&2
  exit 1
fi
echo "ok   live-window: request show -> ok in ${elapsed}ms"

reply="$(timeout 2 ags request toggle -i "$INSTANCE" 2>/dev/null)"
if [ "$reply" != "ok" ]; then
  echo "FAIL: live-window: request toggle -> '$reply'" >&2
  exit 1
fi
echo "ok   live-window: request toggle -> ok"

# The live log must be free of the failure signatures. The Gdk frame-timings
# warning is a known compositor/GTK warning, not an editor failure.
forbidden='no window registered|Unhandled promise rejection|GLib-CRITICAL|Gjs-WARNING'
if grep -Eq "$forbidden" "$LOG"; then
  echo "FAIL: live-window: forbidden log signature:" >&2
  grep -En "$forbidden" "$LOG" >&2
  exit 1
fi
echo "ok   live-window: log has no window/rejection/source failures"

echo "PASS: live window registered, presented and answering"
