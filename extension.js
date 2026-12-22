// SPDX-License-Identifier: GPL-2.0-or-later
import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

const STYLE_CLASS = 'pes-equalized';
const ICON_SIZE = 16;
const SCHEMA_ID = 'org.gnome.shell.extensions.panel-equal-spacing';
const DRAG_THRESHOLD = 10;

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

export default class PanelEqualSpacingExtension extends Extension {
    enable() {
        this._settings = this.getSettings(SCHEMA_ID);
        this._savedStyles = new Map();
        this._watchedBoxes = new Map();
        this._buttonStyle = '';
        this._innerSpacing = 0;
        this._padding = 0;
        this._press = null;
        this._drag = null;
        this._reordering = false;

        const box = Main.panel._rightBox;
        if (box) {
            this._box = box;
            for (const child of box.get_children()) {
                addClass(getButton(child));
                this._styleSubtree(child);
            }
            this._applySavedOrder();
            this._childAddedId = box.connect('child-added', (_box, child) => {
                addClass(getButton(child));
                this._applyButton(getButton(child));
                this._styleSubtree(child);
                if (!this._reordering && !this._drag)
                    this._applySavedOrder();
            });
        }

        this._applySpacing();

        this._settingsChangedId = this._settings.connect('changed::spacing', () => {
            this._applySpacing();
        });

        this._stageCapturedId = global.stage.connect('captured-event',
            (_actor, event) => this._onStageEvent(event));
    }

    _findRole(container) {
        for (const [role, indicator] of Object.entries(Main.panel.statusArea ?? {})) {
            if (indicator?.container === container)
                return role;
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

    _findChildForSource(source) {
        while (source && source !== this._box) {
            if (source.get_parent?.() === this._box)
                return source;
            source = source.get_parent?.();
        }
        return null;
    }

    _isRtl() {
        const direction = this._box.get_text_direction?.() ??
            Clutter.get_default_text_direction();
        return direction === Clutter.TextDirection.RTL;
    }

    _applySavedOrder() {
        const saved = this._settings.get_strv('indicator-order');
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

    _saveOrder() {
        if (!this._box)
            return;
        const order = this._box.get_children()
            .map(child => this._getKey(child))
            .filter(key => key !== null);
        this._settings.set_strv('indicator-order', order);
    }

    _onStageEvent(event) {
        const type = event.type();

        if (type === Clutter.EventType.BUTTON_PRESS) {
            if (event.get_button() !== Clutter.BUTTON_PRIMARY || this._drag)
                return Clutter.EVENT_PROPAGATE;

            const [x, y] = event.get_coords();
            let child = this._findChildForSource(event.get_source?.());
            if (!child) {
                const actor = global.stage.get_actor_at_pos(
                    Clutter.PickMode.REACTIVE, x, y);
                child = this._findChildForSource(actor);
            }
            if (!child)
                return Clutter.EVENT_PROPAGATE;

            this._press = {
                child,
                startX: x,
                startY: y,
                originalIndex: this._box.get_children().indexOf(child),
            };
            return Clutter.EVENT_PROPAGATE;
        }

        if (type === Clutter.EventType.MOTION) {
            if (this._drag) {
                this._updateDrag(event);
                return Clutter.EVENT_STOP;
            }

            if (!this._press)
                return Clutter.EVENT_PROPAGATE;

            const [x, y] = event.get_coords();
            if (Math.hypot(x - this._press.startX, y - this._press.startY) >= DRAG_THRESHOLD) {
                this._startDrag(this._press);
                this._updateDrag(event);
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        }

        if (type === Clutter.EventType.BUTTON_RELEASE) {
            if (this._drag) {
                this._endDrag(event, true);
                return Clutter.EVENT_STOP;
            }
            this._press = null;
            return Clutter.EVENT_PROPAGATE;
        }

        if (type === Clutter.EventType.KEY_PRESS && this._drag &&
            event.get_key_symbol() === Clutter.KEY_Escape) {
            this._endDrag(event, false);
            return Clutter.EVENT_STOP;
        }

        return Clutter.EVENT_PROPAGATE;
    }

    _startDrag(press) {
        const { child, originalIndex, startX, startY } = press;
        if (!child || child.get_parent?.() !== this._box) {
            this._press = null;
            return;
        }

        const menu = Main.panel.menuManager?.activeMenu;
        if (menu)
            menu.close({ animate: false });

        const [childX, childY] = child.get_transformed_position();
        const clone = new Clutter.Clone({ source: child });
        clone.reactive = false;
        Main.uiGroup.add_child(clone);
        Main.uiGroup.set_child_above_sibling(clone, null);
        clone.set_position(childX, childY);

        this._drag = {
            child,
            originalIndex,
            offsetX: startX - childX,
            offsetY: startY - childY,
            baseY: childY,
            savedOpacity: child.opacity,
            clone,
        };
        child.opacity = 140;
        this._press = null;
    }

    _updateDrag(event) {
        const drag = this._drag;
        if (!drag)
            return;

        const [x] = event.get_coords();
        drag.clone.set_position(x - drag.offsetX, drag.baseY);

        const target = this._targetIndex(x, drag.child);
        const current = this._box.get_children().indexOf(drag.child);
        if (target !== current) {
            this._reordering = true;
            try {
                this._box.set_child_at_index(drag.child, target);
            } finally {
                this._reordering = false;
            }
        }
    }

    _targetIndex(pointerX, source) {
        const others = this._box.get_children().filter(child => child !== source);
        const rtl = this._isRtl();

        for (let i = 0; i < others.length; i++) {
            const child = others[i];
            if (!child.visible)
                continue;
            const [x] = child.get_transformed_position();
            const center = x + child.width / 2;
            const before = rtl ? center <= pointerX : center > pointerX;
            if (before)
                return i;
        }
        return others.length;
    }

    _endDrag(event, accept) {
        const drag = this._drag;
        if (!drag)
            return;

        let keep = accept;
        if (keep) {
            const [x, y] = event.get_coords();
            const [panelX, panelY] = Main.panel.get_transformed_position();
            keep = x >= panelX && x <= panelX + Main.panel.width &&
                y >= panelY - 40 && y <= panelY + Main.panel.height + 40;
        }

        if (drag.child.get_parent?.() !== this._box) {
            drag.child = null;
        }

        if (!keep && drag.child) {
            this._reordering = true;
            try {
                this._box.set_child_at_index(drag.child, drag.originalIndex);
            } catch {
                // child already destroyed
            } finally {
                this._reordering = false;
            }
        }

        drag.clone?.destroy();
        if (drag.child) {
            try {
                drag.child.opacity = drag.savedOpacity;
            } catch {
                // child already destroyed
            }
        }

        this._drag = null;
        if (keep)
            this._saveOrder();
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
        if (this._stageCapturedId) {
            global.stage.disconnect(this._stageCapturedId);
            this._stageCapturedId = 0;
        }

        if (this._drag)
            this._endDrag({ get_coords: () => [0, 0] }, false);
        this._press = null;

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
