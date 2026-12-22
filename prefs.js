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
        const settingsChangedId = settings.connect('changed::spacing', syncRowFromSettings);
        const rowChangedId = spacingRow.connect('notify::value', () => {
            const value = Math.round(spacingRow.value);
            if (settings.get_int('spacing') !== value)
                settings.set_int('spacing', value);
        });

        window.connect('close-request', () => {
            settings.disconnect(settingsChangedId);
            spacingRow.disconnect(rowChangedId);
        });

        window.add(page);
        return Promise.resolve();
    }
}
