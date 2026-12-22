// SPDX-License-Identifier: GPL-2.0-or-later
import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import { ExtensionPreferences, gettext as _ } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const SCHEMA_ID = 'org.gnome.shell.extensions.panel-equal-spacing';

export default class PanelEqualSpacingPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings(SCHEMA_ID);

        const page = new Adw.PreferencesPage({
            title: _('Panel Equal Spacing'),
            iconName: 'preferences-system-symbolic',
        });

        const group = new Adw.PreferencesGroup({
            title: _('Top Bar Spacing'),
            description: _('Distance between the centers of the indicator icons on the right side of the top bar.'),
        });
        page.add(group);

        const spacingRow = new Adw.SpinRow({
            title: _('Icon Spacing'),
            subtitle: _('Center-to-center distance in pixels (16–160)'),
            adjustment: new Gtk.Adjustment({
                lower: 16,
                upper: 160,
                stepIncrement: 1,
                pageIncrement: 4,
                value: settings.get_int('spacing'),
            }),
            digits: 0,
        });
        group.add(spacingRow);

        // GSettings keys are ints while Adw.SpinRow exposes a double "value",
        // so the two are synced manually instead of using settings.bind().
        const syncRowFromSettings = () => {
            const value = settings.get_int('spacing');
            if (Math.round(spacingRow.value) !== value)
                spacingRow.value = value;
        };
        const spacingChangedId = settings.connect('changed::spacing', syncRowFromSettings);
        const rowChangedId = spacingRow.connect('notify::value', () => {
            const value = Math.round(spacingRow.value);
            if (settings.get_int('spacing') !== value)
                settings.set_int('spacing', value);
        });

        const orderGroup = new Adw.PreferencesGroup({
            title: _('Indicator Order'),
            description: _('Change the order of the indicators on the right side of the top bar using the arrow buttons.'),
        });
        page.add(orderGroup);

        const parseEntries = () => {
            try {
                const parsed = JSON.parse(settings.get_string('indicator-list'));
                if (!Array.isArray(parsed))
                    return [];
                return parsed.filter(entry =>
                    entry && typeof entry.key === 'string');
            } catch {
                return [];
            }
        };

        let orderEntries = [];
        let orderRows = [];

        const moveEntry = (index, delta) => {
            const target = index + delta;
            if (target < 0 || target >= orderEntries.length)
                return;

            const next = [...orderEntries];
            [next[index], next[target]] = [next[target], next[index]];
            orderEntries = next;
            renderOrder();
            settings.set_strv('indicator-order',
                orderEntries.map(entry => entry.key));
        };

        const renderOrder = () => {
            for (const row of orderRows)
                orderGroup.remove(row);
            orderRows = [];

            if (orderEntries.length === 0) {
                const emptyRow = new Adw.ActionRow({
                    title: _('No indicators available'),
                    subtitle: _('Enable Panel Equal Spacing and reopen this window to load the indicator list.'),
                });
                orderGroup.add(emptyRow);
                orderRows.push(emptyRow);
                return;
            }

            orderEntries.forEach((entry, index) => {
                const row = new Adw.ActionRow({
                    title: entry.label || entry.key,
                });

                const upButton = new Gtk.Button({
                    iconName: 'go-up-symbolic',
                    tooltipText: _('Move Up'),
                    valign: Gtk.Align.CENTER,
                });
                upButton.add_css_class('flat');
                upButton.set_sensitive(index > 0);
                upButton.connect('clicked', () => moveEntry(index, -1));

                const downButton = new Gtk.Button({
                    iconName: 'go-down-symbolic',
                    tooltipText: _('Move Down'),
                    valign: Gtk.Align.CENTER,
                });
                downButton.add_css_class('flat');
                downButton.set_sensitive(index < orderEntries.length - 1);
                downButton.connect('clicked', () => moveEntry(index, 1));

                row.add_suffix(upButton);
                row.add_suffix(downButton);
                orderGroup.add(row);
                orderRows.push(row);
            });
        };

        orderEntries = parseEntries();
        renderOrder();

        const listChangedId = settings.connect('changed::indicator-list', () => {
            const parsed = parseEntries();
            if (JSON.stringify(parsed) === JSON.stringify(orderEntries))
                return;
            orderEntries = parsed;
            renderOrder();
        });

        window.connect('close-request', () => {
            settings.disconnect(spacingChangedId);
            settings.disconnect(listChangedId);
            spacingRow.disconnect(rowChangedId);
        });

        window.add(page);
        return Promise.resolve();
    }
}
