#!/usr/bin/env python3
# Owns nz.ursa.LabelRelay on the session bus as a fake print client and steps through each state. Run as tests/fake_label_relay.py [--pause SECONDS].
# SPDX-FileCopyrightText: 2026 ursa.nz <code@ursa.nz>
# SPDX-License-Identifier: GPL-3.0-or-later
"""A fake Kōanga print client on the session bus, for checking the GNOME Shell extension."""

import argparse
import time

import gi

gi.require_version("Gio", "2.0")
from gi.repository import Gio, GLib  # noqa: E402

BUS_NAME = "nz.ursa.LabelRelay"
BUS_PATH = "/nz/ursa/LabelRelay"
STATUS_INTERFACE = "nz.ursa.LabelRelay1"
INTERFACE_XML = f"""<node>
  <interface name="{STATUS_INTERFACE}">
    <property name="Colour" type="s" access="read"/>
    <property name="Lines" type="as" access="read"/>
    <property name="Alerts" type="as" access="read"/>
    <property name="CanPair" type="b" access="read"/>
    <property name="PrintersPage" type="s" access="read"/>
    <method name="Pair"/>
  </interface>
</node>"""
SIGNATURES = {"Colour": "s", "Lines": "as", "Alerts": "as", "CanPair": "b", "PrintersPage": "s"}
PAGE = "https://example.org/hub/packing/label-printer"


def build_row(colour, lines, alerts=(), can_pair=False, page=PAGE):
    """Give one state's properties as the client serves them."""
    return {"Colour": colour, "Lines": list(lines), "Alerts": list(alerts), "CanPair": can_pair, "PrintersPage": page}


ROWS = {
    "pairing": build_row("amber", ["Code 7KQ2-M9XD", "Waiting for the hub"], can_pair=True, page=""),
    "no printers": build_row("amber", ["No printers chosen"]),
    "normal day": build_row("green", ["Labels on TD4", "Slips on Laser"]),
    "paper out": build_row("amber", ["Labels on TD4", "Laser out of paper"], ["Laser out of paper"]),
    "paused": build_row("amber", ["Paused"]),
    "no site": build_row("amber", ["Can't reach site"]),
    "pairing ended": build_row("amber", ["Pairing ended"], ["Pairing ended"], can_pair=True),
    "removed": build_row("red", ["Removed from the hub"], ["Removed from the hub"], can_pair=True),
}


class FakeLabelRelay:
    """Serves the status interface with one state's properties, and counts the calls to Pair()."""

    def __init__(self, connection):
        self.connection = connection
        self.values = dict(ROWS["pairing"])
        self.pair_calls = 0
        self._name_id = 0
        info = Gio.DBusNodeInfo.new_for_xml(INTERFACE_XML).interfaces[0]
        connection.register_object(BUS_PATH, info, self._on_method_call, self._on_get_property, None)

    def own(self):
        """Own the client's name. The owner changes once the main loop runs."""
        self._name_id = Gio.bus_own_name_on_connection(
            self.connection, BUS_NAME, Gio.BusNameOwnerFlags.DO_NOT_QUEUE, None, None
        )

    def release(self):
        """Give up the client's name, as a client that stopped."""
        Gio.bus_unown_name(self._name_id)
        self._name_id = 0

    def show(self, row):
        """Serve one state's properties and send them in one PropertiesChanged."""
        self.values = dict(ROWS[row])
        changed = {name: GLib.Variant(SIGNATURES[name], value) for name, value in self.values.items()}
        self.connection.emit_signal(
            None,
            BUS_PATH,
            "org.freedesktop.DBus.Properties",
            "PropertiesChanged",
            GLib.Variant("(sa{sv}as)", (STATUS_INTERFACE, changed, [])),
        )

    def _on_method_call(self, _connection, _sender, _path, _interface, method, _parameters, invocation):
        """Count Pair() and answer it."""
        if method == "Pair":
            self.pair_calls += 1
        invocation.return_value(None)

    def _on_get_property(self, _connection, _sender, _path, _interface, name):
        """Give one property's value."""
        return GLib.Variant(SIGNATURES[name], self.values[name])


def pump(seconds):
    """Run the main loop for the given seconds, answering calls and taking signals."""
    context = GLib.MainContext.default()
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if not context.iteration(False):
            time.sleep(0.01)


def main():
    """Step through each state, pausing on each for a person to look at the top bar."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pause", type=float, default=10, help="seconds on each state")
    pause = parser.parse_args().pause
    fake = FakeLabelRelay(Gio.bus_get_sync(Gio.BusType.SESSION))
    fake.own()
    for row in ROWS:
        fake.show(row)
        print(f"[fake] {row}", flush=True)
        pump(pause)
    fake.release()
    print("[fake] not running", flush=True)
    pump(pause)


if __name__ == "__main__":
    main()
