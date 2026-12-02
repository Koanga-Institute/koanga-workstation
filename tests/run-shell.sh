#!/usr/bin/env bash
# Starts a headless GNOME Shell on private buses with the label relay extension, then runs check_extension.py. Run inside the image by tests/check-extension.sh.
# SPDX-FileCopyrightText: 2026 ursa.nz <code@ursa.nz>
# SPDX-License-Identifier: GPL-3.0-or-later

set -euo pipefail

# --- settings (set once) ---
export HOME=/tmp/home
export XDG_RUNTIME_DIR=/tmp/runtime
export GSETTINGS_BACKEND=keyfile
TESTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SHELL_LOG="${XDG_RUNTIME_DIR}/shell.log"
BUS_LOG="${XDG_RUNTIME_DIR}/bus.log"
ENABLED_EXTENSIONS="['label-relay@ursa.nz', 'unsafe-mode@ursa.nz']"

# --- helpers ---

# Runs the shell and the checks on the session bus, and prints the shell's errors where a check fails.
# Takes stderr back from fd 3, so the bus's own lines stay in its log.
run_checks() {
    exec 2>&3 3>&-
    gsettings set org.gnome.shell enabled-extensions "${ENABLED_EXTENSIONS}"
    gnome-shell --headless --wayland --no-x11 --virtual-monitor 1280x800 > "${SHELL_LOG}" 2>&1 &
    local shell_pid=$!
    local status=0
    python3 "${TESTS_DIR}/check_extension.py" || status=$?
    kill "${shell_pid}"
    if [[ "${status}" -ne 0 ]]; then
        grep -E "label-relay|JS ERROR|JS WARNING" "${SHELL_LOG}" >&2 || true
    fi
    return "${status}"
}

# --- checks (inside the image) ---

main() {
    if [[ "${1:-}" == "--session" ]]; then
        run_checks
        return
    fi
    install -d -m 700 "${XDG_RUNTIME_DIR}"
    mkdir -p "${HOME}/.local/share/gnome-shell/extensions"
    cp -r "${TESTS_DIR}/unsafe-mode@ursa.nz" "${HOME}/.local/share/gnome-shell/extensions/"
    DBUS_SYSTEM_BUS_ADDRESS="$(dbus-daemon --session --fork --print-address --address="unix:path=${XDG_RUNTIME_DIR}/system_bus")"
    export DBUS_SYSTEM_BUS_ADDRESS
    dbus-run-session -- "${BASH_SOURCE[0]}" --session 3>&2 2> "${BUS_LOG}"
}

main "$@"
