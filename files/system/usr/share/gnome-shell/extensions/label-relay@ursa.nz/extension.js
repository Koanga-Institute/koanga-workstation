// SPDX-FileCopyrightText: 2026 ursa.nz <code@ursa.nz>
// SPDX-License-Identifier: GPL-3.0-or-later

// Shows the Kōanga print client in the top bar and Quick Settings, with a notification for each line a person must act on.
// Exports the extension's class.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {QuickMenuToggle, SystemIndicator} from 'resource:///org/gnome/shell/ui/quickSettings.js';

import {describeShown, DOTS, NOT_RUNNING_WAIT_SECONDS, WORDS} from './status.js';

/** The file that marks the packing computer. Without it the extension shows nothing. */
const ENV_FILE = '/etc/label-relay/env';

const BUS_NAME = 'nz.ursa.LabelRelay';
const BUS_PATH = '/nz/ursa/LabelRelay';

/** The client's status interface, as tools/label-relay/dbus_linux.go in tukutuku serves it. */
const STATUS_INTERFACE = `<node>
    <interface name="nz.ursa.LabelRelay1">
        <property name="Colour" type="s" access="read"/>
        <property name="Lines" type="as" access="read"/>
        <property name="Alerts" type="as" access="read"/>
        <property name="CanPair" type="b" access="read"/>
        <property name="PrintersPage" type="s" access="read"/>
        <method name="Pair"/>
    </interface>
</node>`;

const StatusProxy = Gio.DBusProxy.makeProxyWrapper(STATUS_INTERFACE);

/** The style class that gives each icon the dots' colours. */
const STYLE_CLASS = 'label-relay';

/** The icons' opacity with no dot, half of full. */
const NO_DOT_OPACITY = 128;

/**
 * Loads the printer icon for each dot from the extension's folder.
 *
 * @param {Gio.File} folder the extension's folder
 * @returns {Object<string, Gio.Icon>} the icons by dot
 */
function loadIcons(folder) {
    const icons = {};
    for (const dot of Object.values(DOTS)) {
        const name = dot === DOTS.none ? 'printer-symbolic.svg' : `printer-${dot}-symbolic.svg`;
        icons[dot] = new Gio.FileIcon({file: folder.get_child('icons').get_child(name)});
    }
    return icons;
}

const PrintClientIndicator = GObject.registerClass(
class PrintClientIndicator extends SystemIndicator {
    /**
     * Builds the top-bar icon and the Printers tile, and starts watching the client.
     *
     * @param {Gio.File} folder the extension's folder
     */
    _init(folder) {
        super._init();
        this._icons = loadIcons(folder);
        this._notifications = new Map();
        this._source = null;
        this._proxy = null;
        this._page = '';
        this._isLongDown = false;
        this._downTimerId = 0;
        this._cancellable = new Gio.Cancellable();

        this._icon = this._addIndicator();
        this._icon.add_style_class_name(STYLE_CLASS);
        this._icon.accessible_name = WORDS.name;
        this._buildToggle();

        this._watchDown();
        this._sync();
        this._connectClient().catch(error => console.error(`[label-relay] No proxy for ${BUS_NAME}: ${error.message}`));
    }

    /** Builds the Printers tile, whose press opens its menu of lines, Pair… and Open Printers page. */
    _buildToggle() {
        this._toggle = new QuickMenuToggle({title: WORDS.tile, toggleMode: false});
        this._toggle.add_style_class_name(STYLE_CLASS);
        this._toggle.menu.actor.add_style_class_name(STYLE_CLASS);
        this._toggle.connect('clicked', () => this._toggle.menu.open());
        this._lines = new PopupMenu.PopupMenuSection();
        this._toggle.menu.addMenuItem(this._lines);
        this._toggle.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._pairItem = this._toggle.menu.addAction(WORDS.pair, () => this._pair());
        this._pageItem = this._toggle.menu.addAction(WORDS.openPage, () => this._openPage());
        this.quickSettingsItems.push(this._toggle);
    }

    /** Makes the proxy on the client's name, which starts nothing, and follows its owner and properties. */
    async _connectClient() {
        this._proxy = await StatusProxy.newAsync(Gio.DBus.session, BUS_NAME, BUS_PATH,
            this._cancellable, Gio.DBusProxyFlags.DO_NOT_AUTO_START);
        this._proxy.connectObject(
            'g-properties-changed', () => this._sync(),
            'notify::g-name-owner', () => this._watchDown(),
            this);
        this._watchDown();
    }

    /** Whether the client owns its name. */
    get _isRunning() {
        return Boolean(this._proxy?.g_name_owner);
    }

    /** Starts the not-running wait where the client has gone, or ends it where the client is back. */
    _watchDown() {
        if (this._isRunning) {
            this._stopDownTimer();
            this._isLongDown = false;
        } else if (!this._downTimerId && !this._isLongDown) {
            this._downTimerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, NOT_RUNNING_WAIT_SECONDS, () => {
                this._downTimerId = 0;
                this._isLongDown = true;
                this._sync();
                return GLib.SOURCE_REMOVE;
            });
        }
        this._sync();
    }

    /** Removes the not-running wait. */
    _stopDownTimer() {
        if (this._downTimerId)
            GLib.source_remove(this._downTimerId);
        this._downTimerId = 0;
    }

    /** Shows where the client stands in the top bar, the tile, its menu and the notifications. */
    _sync() {
        const proxy = this._isRunning ? this._proxy : null;
        this._page = proxy?.PrintersPage || this._page;
        const shown = describeShown({
            isRunning: this._isRunning,
            isLongDown: this._isLongDown,
            colour: proxy?.Colour ?? '',
            lines: proxy?.Lines ?? [],
            alerts: proxy?.Alerts ?? [],
            canPair: proxy?.CanPair ?? false,
            page: this._page,
        });
        const icon = this._icons[shown.dot];
        const opacity = shown.dot === DOTS.none ? NO_DOT_OPACITY : 255;
        this._icon.set({gicon: icon, opacity});
        this._toggle.set({gicon: icon, subtitle: shown.subtitle, checked: shown.isChecked});
        this._toggle.menu.setHeader(icon, WORDS.name);
        this._showLines(shown.lines);
        this._pairItem.visible = shown.canPair;
        this._pageItem.visible = shown.page !== '';
        this._syncNotifications(shown.alerts);
    }

    /**
     * Lists the lines at the top of the tile's menu.
     *
     * @param {string[]} lines the lines in order
     */
    _showLines(lines) {
        this._lines.removeAll();
        for (const line of lines)
            this._lines.addMenuItem(new PopupMenu.PopupMenuItem(line, {reactive: false, can_focus: false}));
    }

    /**
     * Posts a notification for each new alert and withdraws each that cleared.
     * An alert someone dismissed stays dismissed until it clears.
     *
     * @param {string[]} alerts the lines a person must act on
     */
    _syncNotifications(alerts) {
        for (const [line, notification] of this._notifications) {
            if (alerts.includes(line))
                continue;
            this._notifications.delete(line);
            notification?.destroy();
        }
        for (const line of alerts) {
            if (!this._notifications.has(line))
                this._notifications.set(line, this._postNotification(line));
        }
    }

    /**
     * Posts one alert as a notification from the client's source.
     *
     * @param {string} line the alert
     * @returns {MessageTray.Notification} the notification
     */
    _postNotification(line) {
        const source = this._ensureSource();
        const notification = new MessageTray.Notification({source, title: line, gicon: this._icons[DOTS.none]});
        notification.connectObject('destroy', () => {
            if (this._notifications.get(line) === notification)
                this._notifications.set(line, null);
        }, this);
        source.addNotification(notification);
        return notification;
    }

    /**
     * Gives the client's notification source, adding it to the message tray where it has gone.
     *
     * @returns {MessageTray.Source} the source
     */
    _ensureSource() {
        if (this._source)
            return this._source;
        this._source = new MessageTray.Source({title: WORDS.name, icon: this._icons[DOTS.none]});
        this._source.connectObject('destroy', () => {
            this._source = null;
        }, this);
        Main.messageTray.add(this._source);
        return this._source;
    }

    /** Asks the client for a new pairing, and closes Quick Settings for the page it opens. */
    _pair() {
        this._proxy?.PairAsync().catch(error => console.error(`[label-relay] Pair failed: ${error.message}`));
        Main.panel.closeQuickSettings();
    }

    /** Opens the Printers page in the default browser and closes Quick Settings. */
    _openPage() {
        try {
            Gio.AppInfo.launch_default_for_uri(this._page, global.create_app_launch_context(0, -1));
        } catch (error) {
            console.error(`[label-relay] Can't open ${this._page}: ${error.message}`);
        }
        Main.panel.closeQuickSettings();
    }

    /** Stops watching the client, withdraws its notifications and removes the tile. */
    destroy() {
        this._cancellable.cancel();
        this._stopDownTimer();
        this._proxy?.disconnectObject(this);
        this._source?.destroy();
        this.quickSettingsItems.forEach(item => item.destroy());
        super.destroy();
    }
});

/** Adds the print client's indicator on the packing computer alone. */
export default class LabelRelayExtension extends Extension {
    enable() {
        if (!GLib.file_test(ENV_FILE, GLib.FileTest.EXISTS))
            return;
        this._indicator = new PrintClientIndicator(this.dir);
        Main.panel.statusArea.quickSettings.addExternalIndicator(this._indicator);
    }

    disable() {
        this._indicator?.destroy();
        this._indicator = null;
    }
}
