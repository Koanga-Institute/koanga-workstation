// SPDX-FileCopyrightText: 2026 ursa.nz <code@ursa.nz>
// SPDX-License-Identifier: GPL-3.0-or-later

// Puts the shell in unsafe mode, so check_extension.py can read it with Eval. Exports the extension's class.
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

/** Turns unsafe mode on while enabled. */
export default class UnsafeModeExtension extends Extension {
    enable() {
        global.context.unsafe_mode = true;
    }

    disable() {
        global.context.unsafe_mode = false;
    }
}
