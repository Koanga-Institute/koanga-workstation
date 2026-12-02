// SPDX-FileCopyrightText: 2026 ursa.nz <code@ursa.nz>
// SPDX-License-Identifier: GPL-3.0-or-later

// Words where the print client stands for Quick Settings. Exports the words, the dots and describeShown.

/** The words the extension shows itself. The client words every other line. */
export const WORDS = {
    name: 'Kōanga print client',
    tile: 'Printers',
    pair: 'Pair…',
    openPage: 'Open Printers page',
    notRunning: 'Not running',
};

/** Each dot, named for the icon class Shell colours it with. None draws no dot. */
export const DOTS = {none: 'none', success: 'success', warning: 'warning', error: 'error'};

// Operational value: the client's unit restarts it 30 seconds after it stops.
// A shorter wait turns the dot red during a restart. A longer one hides a client that stays down.
/** Seconds without the client before the dot turns red and a notification says so. */
export const NOT_RUNNING_WAIT_SECONDS = 60;

/** The client's colours, as the bus sends them, by dot. */
const DOT_BY_COLOUR = {green: DOTS.success, amber: DOTS.warning, red: DOTS.error};

/**
 * Where the client stands, as the top bar, the tile and the notifications show it.
 *
 * @param {object} client the client's properties, isRunning and isLongDown.
 * @returns {object} the dot, the tile's state and subtitle, the lines, the alerts, Pair… and the page.
 */
export function describeShown({isRunning, isLongDown, colour, lines, alerts, canPair, page}) {
    if (!isRunning) {
        return {
            dot: isLongDown ? DOTS.error : DOTS.none,
            isChecked: false,
            subtitle: WORDS.notRunning,
            lines: [WORDS.notRunning],
            alerts: isLongDown ? [WORDS.notRunning] : [],
            canPair: false,
            page,
        };
    }
    const dot = DOT_BY_COLOUR[colour] ?? DOTS.none;
    return {dot, isChecked: dot === DOTS.success, subtitle: lines[0] ?? '', lines, alerts, canPair, page};
}
