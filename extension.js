// SPDX-License-Identifier: GPL-2.0-or-later
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

const STYLE_CLASS = 'pes-equalized';
const ICON_SIZE = 16;
const SCHEMA_ID = 'org.gnome.shell.extensions.panel-equal-spacing';

const ROLE_LABELS = {
    quickSettings: 'Quick Settings',
    dateMenu: 'Date & Time',
    a11y: 'Accessibility',
    keyboard: 'Input Source',
    dwellClick: 'Dwell Click',
    screenRecording: 'Screen Recording',
    screenSharing: 'Screen Sharing',
};

function hasClass(actor, className) {
    if (!actor)
        return false;
    const cls = actor.style_class;
    if (!cls)
        return false;
    return String(cls).split(/\s+/).includes(className);
}

function findPanelButton(actor, depth = 0) {
    if (!actor || depth > 4)
        return null;
    if (hasClass(actor, 'panel-button'))
        return actor;
    for (const child of actor.get_children?.() ?? []) {
        const found = findPanelButton(child, depth + 1);
        if (found)
            return found;
    }
    return null;
}

function getButton(rightBoxChild) {
    // Panel.addToStatusArea() inserts the PanelMenu.Button's St.Bin
    // container into the panel box; the actual .panel-button is inside it.
    return findPanelButton(rightBoxChild) ?? rightBoxChild;
}

function addClass(actor) {
    if (actor && typeof actor.add_style_class_name === 'function')
        actor.add_style_class_name(STYLE_CLASS);
}

function removeClass(actor) {
    if (actor && typeof actor.remove_style_class_name === 'function')
        actor.remove_style_class_name(STYLE_CLASS);
}

function prettify(text) {
    return String(text)
        .replace(/[_-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/\b\w/g, char => char.toUpperCase());
}

export default class PanelEqualSpacingExtension extends Extension {
    enable() {
        this._settings = this.getSettings(SCHEMA_ID);
        this._savedStyles = new Map();
        this._watchedBoxes = new Map();
        this._buttonStyle = '';
        this._innerSpacing = 0;
        this._padding = 0;
        this._reordering = false;

        const box = Main.panel._rightBox;
        if (box) {
            this._box = box;
            for (const child of box.get_children()) {
                addClass(getButton(child));
                this._styleSubtree(child);
            }
            this._applySavedOrder();
            this._writeIndicatorList();

            this._childAddedId = box.connect('child-added', (_box, child) => {
                addClass(getButton(child));
                this._applyButton(getButton(child));
                this._styleSubtree(child);
                if (!this._reordering) {
                    this._applySavedOrder();
                    this._writeIndicatorList();
                }
            });

            this._childRemovedId = box.connect('child-removed', () => {
                if (!this._reordering)
                    this._writeIndicatorList();
            });
        }

        this._applySpacing();

        this._settingsChangedId = this._settings.connect('changed::spacing', () => {
            this._applySpacing();
        });

        this._orderChangedId = this._settings.connect('changed::indicator-order', () => {
            if (!this._box)
                return;
            this._applySavedOrder();
            this._writeIndicatorList();
        });
    }

    _findRole(container) {
        for (const [role, indicator] of Object.entries(Main.panel.statusArea ?? {})) {
            if (indicator?.container === container)
                return role;
        }
        return null;
    }

    _findIndicator(container) {
        for (const indicator of Object.values(Main.panel.statusArea ?? {})) {
            if (indicator?.container === container)
                return indicator;
        }
        return null;
    }

    _getKey(container) {
        const role = this._findRole(container);
        if (role)
            return `role:${role}`;

        const styleClasses = String(container.style_class ?? '')
            .split(/\s+/)
            .filter(className => className && className !== STYLE_CLASS);
        if (styleClasses.length > 0)
            return `class:${styleClasses.sort().join(' ')}`;

        const name = String(container.name ?? '').trim();
        if (name)
            return `name:${name}`;

        return null;
    }

    _getLabel(container, key) {
        const indicator = this._findIndicator(container);
        const button = getButton(container);
        const accessibleName = indicator?.accessible_name || button?.accessible_name;
        if (accessibleName)
            return String(accessibleName);

        if (key.startsWith('role:')) {
            const role = key.slice('role:'.length);
            return ROLE_LABELS[role] ?? prettify(role);
        }

        if (key.startsWith('class:')) {
            const classes = key.slice('class:'.length).split(' ');
            if (classes.some(className => /weather/i.test(className)))
                return 'Weather';
            const meaningful = classes.filter(className => className !== 'panel-button');
            return prettify(meaningful[0] ?? classes[0] ?? 'Indicator');
        }

        if (key.startsWith('name:'))
            return prettify(key.slice('name:'.length));

        return 'Indicator';
    }

    _writeIndicatorList() {
        if (!this._box || !this._settings)
            return;

        const entries = [];
        for (const child of this._box.get_children()) {
            if (!child.visible)
                continue;
            const key = this._getKey(child);
            if (!key)
                continue;
            entries.push({ key, label: this._getLabel(child, key) });
        }

        const serialized = JSON.stringify(entries);
        if (this._settings.get_string('indicator-list') !== serialized)
            this._settings.set_string('indicator-list', serialized);
    }

    _applySavedOrder() {
        const saved = this._settings?.get_strv('indicator-order') ?? [];
        if (!this._box || saved.length === 0)
            return;

        const rank = new Map(saved.map((key, index) => [key, index]));
        const children = [...this._box.get_children()];
        const sorted = children
            .map((child, index) => ({
                child,
                index,
                rank: rank.get(this._getKey(child)) ?? Number.MAX_SAFE_INTEGER,
            }))
            .sort((a, b) => a.rank - b.rank || a.index - b.index);

        this._reordering = true;
        try {
            sorted.forEach(({ child }, index) => {
                if (this._box.get_children()[index] !== child)
                    this._box.set_child_at_index(child, index);
            });
        } finally {
            this._reordering = false;
        }
    }

    _setStyle(actor, style) {
        if (!actor || typeof actor.set_style !== 'function')
            return;
        if (!this._savedStyles.has(actor))
            this._savedStyles.set(actor, actor.get_style?.() ?? null);
        actor.set_style(style);
    }

    _applyButton(button) {
        if (!button || !this._buttonStyle)
            return;
        this._setStyle(button, this._buttonStyle);
        // ButtonBox caches -natural-hpadding at style-changed, and the cached
        // value can be stale right after an inline style change.
        if ('_natHPadding' in button) {
            button._natHPadding = this._padding;
            button._minHPadding = this._padding;
            button.queue_relayout();
        }
    }

    _styleSubtree(actor, depth = 0) {
        if (!actor || depth > 8)
            return;

        if (hasClass(actor, 'panel-status-indicators-box')) {
            this._setStyle(actor, `spacing: ${this._innerSpacing}px;`);
            if (!this._watchedBoxes.has(actor)) {
                const id = actor.connect('child-added', (_box, child) => {
                    this._styleSubtree(child);
                });
                this._watchedBoxes.set(actor, id);
            }
        }

        for (const child of actor.get_children?.() ?? [])
            this._styleSubtree(child, depth + 1);
    }

    _applySpacing() {
        const spacing = this._settings.get_int('spacing');
        this._padding = Math.max(0, (spacing - ICON_SIZE) / 2);
        this._innerSpacing = Math.max(0, spacing - ICON_SIZE);
        this._buttonStyle =
            `-natural-hpadding: ${this._padding}px; ` +
            `-minimum-hpadding: ${this._padding}px;`;

        if (this._box) {
            for (const child of this._box.get_children()) {
                this._applyButton(getButton(child));
                this._styleSubtree(child);
            }
        }
    }

    disable() {
        if (this._orderChangedId) {
            this._settings.disconnect(this._orderChangedId);
            this._orderChangedId = 0;
        }

        if (this._settingsChangedId) {
            this._settings.disconnect(this._settingsChangedId);
            this._settingsChangedId = 0;
        }

        for (const [actor, id] of this._watchedBoxes ?? []) {
            try {
                actor.disconnect(id);
            } catch {
                // actor already destroyed
            }
        }
        this._watchedBoxes?.clear();

        if (this._box) {
            if (this._childAddedId) {
                this._box.disconnect(this._childAddedId);
                this._childAddedId = 0;
            }
            if (this._childRemovedId) {
                this._box.disconnect(this._childRemovedId);
                this._childRemovedId = 0;
            }
            for (const child of this._box.get_children())
                removeClass(getButton(child));
            this._box = null;
        }

        for (const [actor, style] of this._savedStyles ?? []) {
            try {
                actor.set_style(style);
            } catch {
                // actor already destroyed
            }
        }
        this._savedStyles?.clear();

        this._settings = null;
    }
}
