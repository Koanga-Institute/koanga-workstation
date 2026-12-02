#!/usr/bin/env bash
# Checks the label relay extension in a headless GNOME Shell inside the image, against a fake client. Run as [PODMAN="sudo podman"] tests/check-extension.sh [image].
# SPDX-FileCopyrightText: 2026 ursa.nz <code@ursa.nz>
# SPDX-License-Identifier: GPL-3.0-or-later

set -euo pipefail

# --- settings (set once) ---
REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PODMAN="${PODMAN:-podman}"
IMAGE="${1:-localhost/koanga-workstation}"
EXTENSION_DIR="${REPO_DIR}/files/system/usr/share/gnome-shell/extensions/label-relay@ursa.nz"

# --- check (on this machine, with no network in the container) ---

main() {
    ENV_FILE="$(mktemp)"
    trap 'rm -f "${ENV_FILE}"' EXIT
    echo "SITE_URL=https://example.org" > "${ENV_FILE}"
    chmod 644 "${ENV_FILE}"
    echo "Checking the label relay extension in ${IMAGE}"
    # shellcheck disable=SC2086
    ${PODMAN} run --rm --network=none --user 1000:1000 \
        -v "${EXTENSION_DIR}:/usr/share/gnome-shell/extensions/label-relay@ursa.nz:ro,Z" \
        -v "${REPO_DIR}/tests:/tests:ro,Z" \
        -v "${ENV_FILE}:/etc/label-relay/env:ro,Z" \
        "${IMAGE}" /tests/run-shell.sh
}

main "$@"
