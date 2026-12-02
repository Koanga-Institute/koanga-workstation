#!/usr/bin/env python3
# Checks the label relay extension in a running GNOME Shell against the fake client, state by state. Run by tests/run-shell.sh.
# SPDX-FileCopyrightText: 2026 ursa.nz <code@ursa.nz>
# SPDX-License-Identifier: GPL-3.0-or-later
"""Check what the label relay extension shows for each state of the print client."""

import json
import sys
import time

from fake_label_relay import FakeLabelRelay, pump
from gi.repository import Gio, GLib

UUID = "label-relay@ursa.nz"
SOURCE_TITLE = "Kōanga print client"
# Operational value: the extension's NOT_RUNNING_WAIT_SECONDS, and a few seconds for the shell.
NOT_RUNNING_WAIT = 65
SETTLE_SECONDS = 10

READ_STATE = f"""(() => {{
    const indicator = Main.extensionManager.lookup('{UUID}')?.stateObj?._indicator;
    if (!indicator)
        return null;
    const source = Main.messageTray.getSources().find(each => each.title === '{SOURCE_TITLE}');
    return {{
        icon: indicator._icon.gicon?.get_file().get_basename() ?? '',
        opacity: indicator._icon.opacity,
        name: indicator._icon.accessible_name,
        title: indicator._toggle.title,
        subtitle: indicator._toggle.subtitle,
        checked: indicator._toggle.checked,
        lines: indicator._lines._getMenuItems().map(item => item.label.text),
        pair: indicator._pairItem.visible,
        page: indicator._pageItem.visible,
        notifications: source ? source.notifications.map(each => each.title) : [],
    }};
}})()"""

PRESS_PAIR = f"Main.extensionManager.lookup('{UUID}').stateObj._indicator._pairItem.emit('activate', null)"

FULL = 255
HALF = 128


def expect(icon, subtitle, lines, *, checked=False, pair=False, page=True, notifications=(), opacity=FULL):
    """Give what the extension should show for one state."""
    return {
        "icon": icon,
        "opacity": opacity,
        "name": SOURCE_TITLE,
        "title": "Printers",
        "subtitle": subtitle,
        "checked": checked,
        "lines": list(lines),
        "pair": pair,
        "page": page,
        "notifications": list(notifications),
    }


WARNING = "printer-warning-symbolic.svg"
SUCCESS = "printer-success-symbolic.svg"
ERROR = "printer-error-symbolic.svg"
NO_DOT = "printer-symbolic.svg"

STEPS = [
    ("pairing", expect(WARNING, "Code 7KQ2-M9XD", ["Code 7KQ2-M9XD", "Waiting for the hub"], pair=True, page=False)),
    ("no printers", expect(WARNING, "No printers chosen", ["No printers chosen"])),
    ("normal day", expect(SUCCESS, "Labels on TD4", ["Labels on TD4", "Slips on Laser"], checked=True)),
    ("paper out", expect(WARNING, "Labels on TD4", ["Labels on TD4", "Laser out of paper"], notifications=["Laser out of paper"])),
    ("normal day", expect(SUCCESS, "Labels on TD4", ["Labels on TD4", "Slips on Laser"], checked=True)),
    ("paused", expect(WARNING, "Paused", ["Paused"])),
    ("no site", expect(WARNING, "Can't reach site", ["Can't reach site"])),
    ("pairing ended", expect(WARNING, "Pairing ended", ["Pairing ended"], pair=True, notifications=["Pairing ended"])),
    ("removed", expect(ERROR, "Removed from the hub", ["Removed from the hub"], pair=True, notifications=["Removed from the hub"])),
]

JUST_STOPPED = expect(NO_DOT, "Not running", ["Not running"], opacity=HALF)
LONG_STOPPED = expect(ERROR, "Not running", ["Not running"], notifications=["Not running"])


def evaluate(connection, code):
    """Run JavaScript in the shell and give its JSON result. Needs unsafe mode."""
    answer = connection.call_sync(
        "org.gnome.Shell",
        "/org/gnome/Shell",
        "org.gnome.Shell",
        "Eval",
        GLib.Variant("(s)", (code,)),
        GLib.VariantType("(bs)"),
        Gio.DBusCallFlags.NONE,
        5000,
        None,
    )
    is_done, result = answer.unpack()
    if not is_done:
        raise RuntimeError(f"[check] Eval failed: {result}")
    return json.loads(result) if result else None


def wait_for_shell(connection):
    """Wait until the shell runs in unsafe mode with the extension enabled."""
    deadline = time.monotonic() + 90
    while time.monotonic() < deadline:
        try:
            if evaluate(connection, READ_STATE) is not None:
                return
        except (GLib.Error, RuntimeError):
            pass
        pump(1)
    state = evaluate(connection, f"Main.extensionManager.lookup('{UUID}')?.error ?? 'no error'")
    raise RuntimeError(f"[check] Extension never showed. {state}")


def wait_for(connection, label, wanted):
    """Wait until the extension shows the wanted state, or fail with what it shows."""
    deadline = time.monotonic() + SETTLE_SECONDS
    shown = None
    while time.monotonic() < deadline:
        pump(0.2)
        shown = evaluate(connection, READ_STATE)
        if shown == wanted:
            print(f"[check] {label}: ok", flush=True)
            return
    raise AssertionError(f"[check] {label}\n wanted {wanted}\n shown  {shown}")


def main():
    """Step the fake through each state, then stop it, and check each in the shell."""
    connection = Gio.bus_get_sync(Gio.BusType.SESSION)
    wait_for_shell(connection)
    wait_for(connection, "not running, first minute", {**JUST_STOPPED, "page": False})
    fake = FakeLabelRelay(connection)
    fake.own()
    for row, wanted in STEPS:
        fake.show(row)
        wait_for(connection, row, wanted)
    evaluate(connection, PRESS_PAIR)
    pump(1)
    if fake.pair_calls != 1:
        raise AssertionError(f"[check] Pair… made {fake.pair_calls} calls")
    print("[check] Pair…: ok", flush=True)
    fake.release()
    wait_for(connection, "not running", JUST_STOPPED)
    pump(NOT_RUNNING_WAIT)
    wait_for(connection, "not running, after a minute", LONG_STOPPED)
    fake.own()
    fake.show("normal day")
    wait_for(connection, "running again", expect(SUCCESS, "Labels on TD4", ["Labels on TD4", "Slips on Laser"], checked=True))
    print("[check] Every state matches.", flush=True)


if __name__ == "__main__":
    try:
        main()
    except (AssertionError, RuntimeError) as failure:
        print(failure, file=sys.stderr)
        sys.exit(1)
