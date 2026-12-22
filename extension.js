// SPDX-License-Identifier: GPL-2.0-or-later
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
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

function arraysEqual(a, b) {
    return a.length === b.length && a.every((value, index) => value === b[index]);
}

export default class PanelEqualSpacingExtension extends Extension {
    enable() {
        this._settings = this.getSettings(SCHEMA_ID);
        this._savedStyles = new Map();
        this._watchedBoxes = new Map();
        this._watchedNames = new Map();
        this._buttonStyle = '';
        this._innerSpacing = 0;
        this._padding = 0;
        this._reordering = false;
        this._applyingOrder = false;
        this._orderRefreshId = 0;
        this._nullKeyRetries = 0;
        this._press = null;
        this._drag = null;

        const box = Main.panel._rightBox;
        if (box) {
            this._box = box;
            for (const child of box.get_children()) {
                addClass(getButton(child));
                this._styleSubtree(child);
                this._watchIndicatorName(child);
            }
            this._applyAllOrders();

            this._childAddedId = box.connect('child-added', (_box, child) => {
                addClass(getButton(child));
                this._applyButton(getButton(child));
                this._styleSubtree(child);
                this._watchIndicatorName(child);
                if (!this._reordering)
                    this._applyAllOrders();
                // AppIndicator icons may not have their stable id/name yet
                // when they are first added; re-check shortly afterwards.
                this._scheduleOrderRefresh(1200);
            });
        }

        this._applySpacing();
        this._scheduleOrderRefresh(1500);

        this._settingsChangedId = this._settings.connect('changed::spacing', () => {
            this._applySpacing();
        });

        this._orderChangedId = this._settings.connect('changed::indicator-order', () => {
            this._applyAllOrders();
        });

        this._nestedOrderChangedId = this._settings.connect('changed::nested-indicator-order', () => {
            this._applyAllOrders();
        });

        this._stageCapturedId = global.stage.connect('captured-event',
            (_actor, event) => this._onStageEvent(event));
    }

    _findIndicator(container) {
        for (const indicator of Object.values(Main.panel.statusArea ?? {})) {
            if (indicator?.container === container)
                return indicator;
        }
        return null;
    }

    _watchIndicatorName(container) {
        const indicator = this._findIndicator(container);
        if (!indicator || this._watchedNames.has(indicator))
            return;
        try {
            const notifyId = indicator.connect('notify::accessible-name', () => {
                this._scheduleOrderRefresh(60);
            });
            const destroyId = indicator.connect('destroy', () => {
                this._watchedNames?.delete(indicator);
            });
            this._watchedNames.set(indicator, {notifyId, destroyId});
        } catch {
            // indicator already destroyed
        }
    }

    _findRole(container) {
        for (const [role, indicator] of Object.entries(Main.panel.statusArea ?? {})) {
            if (indicator?.container === container)
                return role;
        }
        return null;
    }

    _normalizeId(value) {
        return String(value).trim().toLowerCase().replace(/\s+/g, '-');
    }

    _getAppIndicatorKey(indicator, role) {
        let id = null;
        try {
            id = indicator?._indicator?.id;
        } catch {
            // indicator not ready or already destroyed
        }
        if (id)
            return `appicon:${this._normalizeId(id)}`;

        let accessibleName = null;
        try {
            accessibleName = indicator?.accessible_name ||
                getButton(indicator?.container)?.accessible_name;
        } catch {
            // ignore
        }
        if (accessibleName)
            return `appicon:${this._normalizeId(accessibleName)}`;

        const at = role.indexOf('@');
        const path = at >= 0 ? role.slice(at + 1) : '';
        if (path) {
            const parts = path.split('/').filter(Boolean);
            const last = parts[parts.length - 1];
            if (last && last !== 'StatusNotifierItem')
                return `appicon:${this._normalizeId(last)}`;
        }
        return null;
    }

    _getKey(container) {
        const role = this._findRole(container);
        const indicator = this._findIndicator(container);
        if (role) {
            if (role.startsWith('appindicator-'))
                return this._getAppIndicatorKey(indicator, role);
            return `role:${role}`;
        }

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

    _hasIconActor(actor, depth = 0) {
        if (!actor || depth > 6)
            return false;
        if (actor.icon_name || actor.gicon)
            return true;
        for (const child of actor.get_children?.() ?? []) {
            if (child.visible && this._hasIconActor(child, depth + 1))
                return true;
        }
        return false;
    }

    _findIconName(actor, depth = 0) {
        if (!actor || depth > 6)
            return null;
        if (actor.icon_name)
            return String(actor.icon_name);
        for (const child of actor.get_children?.() ?? []) {
            if (!child.visible)
                continue;
            const found = this._findIconName(child, depth + 1);
            if (found)
                return found;
        }
        return null;
    }

    _iconFamily(iconName) {
        const name = String(iconName);
        if (name.startsWith('network-'))
            return 'network';
        if (name.startsWith('audio-volume-'))
            return 'audio-volume';
        if (name.startsWith('audio-input-'))
            return 'audio-input';
        if (name.startsWith('night-light'))
            return 'night-light';
        if (name.startsWith('display-brightness'))
            return 'display-brightness';
        if (name.startsWith('system-'))
            return 'system';
        if (name.startsWith('power-profile'))
            return 'power-profile';
        if (name.startsWith('dark-mode'))
            return 'dark-mode';
        if (name.startsWith('do-not-disturb'))
            return 'do-not-disturb';
        if (name.startsWith('camera'))
            return 'camera';
        if (name.startsWith('location'))
            return 'location';
        if (name.startsWith('thunderbolt'))
            return 'thunderbolt';
        if (name.startsWith('rfkill'))
            return 'rfkill';
        if (name.startsWith('touchpad'))
            return 'auto-rotate';
        return name.split('-').slice(0, 2).join('-');
    }

    _getNestedKey(child) {
        const styleClasses = String(child.style_class ?? '')
            .split(/\s+/)
            .filter(className => className && className !== STYLE_CLASS &&
                className !== 'panel-status-indicators-box' &&
                className !== 'system-status-icon');
        if (styleClasses.length > 0)
            return `nested-class:${styleClasses.sort().join(' ')}`;

        const iconName = this._findIconName(child);
        if (iconName)
            return `nested-icon:${this._iconFamily(iconName)}`;

        const name = String(child.name ?? '').trim();
        if (name)
            return `nested-name:${name}`;

        return null;
    }

    _findNestedBox(button) {
        if (!button)
            return null;
        for (const child of button.get_children?.() ?? []) {
            if (!hasClass(child, 'panel-status-indicators-box'))
                continue;
            const units = (child.get_children?.() ?? [])
                .filter(unit => unit.visible && this._hasIconActor(unit));
            if (units.length >= 2)
                return child;
        }
        return null;
    }

    _readNestedOrderMap() {
        try {
            const parsed = JSON.parse(this._settings.get_string('nested-indicator-order'));
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                const result = {};
                for (const [key, value] of Object.entries(parsed)) {
                    if (Array.isArray(value))
                        result[key] = value.filter(item => typeof item === 'string');
                }
                return result;
            }
        } catch {
            // invalid value, start fresh
        }
        return {};
    }

    _isRtl(box) {
        const direction = box.get_text_direction?.() ??
            Clutter.get_default_text_direction();
        return direction === Clutter.TextDirection.RTL;
    }

    _computeOrder(entries, saved) {
        const rank = new Map(saved.map((key, index) => [key, index]));
        const unknown = entries
            .filter(entry => !entry.key || !rank.has(entry.key))
            .sort((a, b) => a.index - b.index);
        const known = entries
            .filter(entry => entry.key && rank.has(entry.key))
            .sort((a, b) => rank.get(a.key) - rank.get(b.key) || a.index - b.index);

        const newKeys = unknown
            .map(entry => entry.key)
            .filter(key => key !== null);
        const order = [...new Set([...newKeys, ...saved])];
        return {sorted: [...unknown, ...known], order};
    }

    _reorderBox(box, sortedEntries) {
        this._reordering = true;
        try {
            sortedEntries.forEach(({child}, index) => {
                if (box.get_children()[index] !== child)
                    box.set_child_at_index(child, index);
            });
        } finally {
            this._reordering = false;
        }
    }

    _applyTopOrder() {
        const saved = this._settings.get_strv('indicator-order');
        const entries = this._box.get_children().map((child, index) => ({
            child,
            index,
            key: this._getKey(child),
        }));

        // An AppIndicator may be added before its stable id/name is available.
        // Wait briefly for it so a returning icon does not jump to the left
        // and then back to its saved position.
        if (entries.some(entry => entry.key === null) && this._nullKeyRetries < 20) {
            this._nullKeyRetries++;
            this._scheduleOrderRefresh(200);
            return;
        }
        if (!entries.some(entry => entry.key === null))
            this._nullKeyRetries = 0;

        const result = this._computeOrder(entries, saved);
        this._reorderBox(this._box, result.sorted);
        if (!arraysEqual(result.order, saved))
            this._settings.set_strv('indicator-order', result.order);
    }

    _applyNestedOrders() {
        const mapping = this._readNestedOrderMap();
        let changed = false;

        for (const topChild of this._box.get_children()) {
            const topKey = this._getKey(topChild);
            if (!topKey)
                continue;
            const nestedBox = this._findNestedBox(getButton(topChild));
            if (!nestedBox)
                continue;

            const saved = mapping[topKey] ?? [];
            const entries = nestedBox.get_children().map((child, index) => ({
                child,
                index,
                key: this._getNestedKey(child),
            }));
            const result = this._computeOrder(entries, saved);
            this._reorderBox(nestedBox, result.sorted);
            if (!arraysEqual(result.order, saved)) {
                mapping[topKey] = result.order;
                changed = true;
            }
        }

        if (changed)
            this._settings.set_string('nested-indicator-order', JSON.stringify(mapping));
    }

    _applyAllOrders() {
        if (!this._box || !this._settings || this._applyingOrder)
            return;
        this._applyingOrder = true;
        try {
            this._applyTopOrder();
            this._applyNestedOrders();
        } finally {
            this._applyingOrder = false;
        }
    }

    _scheduleOrderRefresh(delay) {
        if (this._orderRefreshId)
            return;
        this._orderRefreshId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
            this._orderRefreshId = 0;
            this._applyAllOrders();
            return GLib.SOURCE_REMOVE;
        });
    }

    _mergeSavedOrder(newCurrent, oldOrder) {
        const currentSet = new Set(newCurrent);
        const prefix = [];
        const after = new Map();
        let anchor = null;

        for (const key of oldOrder) {
            if (currentSet.has(key)) {
                anchor = key;
                if (!after.has(anchor))
                    after.set(anchor, []);
            } else if (anchor === null) {
                prefix.push(key);
            } else {
                after.get(anchor).push(key);
            }
        }

        const result = [...prefix];
        const seen = new Set(result);
        for (const key of newCurrent) {
            if (seen.has(key))
                continue;
            seen.add(key);
            result.push(key);
            for (const missing of after.get(key) ?? []) {
                if (!seen.has(missing)) {
                    seen.add(missing);
                    result.push(missing);
                }
            }
        }
        for (const key of oldOrder) {
            if (!seen.has(key)) {
                seen.add(key);
                result.push(key);
            }
        }
        return result;
    }

    _saveTopOrder() {
        if (!this._box || !this._settings)
            return;
        const current = this._box.get_children()
            .map(child => this._getKey(child))
            .filter(key => key !== null);
        const old = this._settings.get_strv('indicator-order');
        const order = this._mergeSavedOrder([...new Set(current)], old);
        if (!arraysEqual(order, old))
            this._settings.set_strv('indicator-order', order);
    }

    _saveNestedOrder(topContainer, nestedBox) {
        if (!topContainer || !nestedBox || !this._settings)
            return;
        const topKey = this._getKey(topContainer);
        if (!topKey)
            return;
        const mapping = this._readNestedOrderMap();
        const old = mapping[topKey] ?? [];
        const current = nestedBox.get_children()
            .map(child => this._getNestedKey(child))
            .filter(key => key !== null);
        const order = this._mergeSavedOrder([...new Set(current)], old);
        if (!arraysEqual(order, old)) {
            mapping[topKey] = order;
            this._settings.set_string('nested-indicator-order', JSON.stringify(mapping));
        }
    }

    _findTopChild(source) {
        let actor = source;
        while (actor && actor.get_parent?.() !== this._box)
            actor = actor.get_parent?.();
        return actor && actor.get_parent?.() === this._box ? actor : null;
    }

    _findChildOf(source, box) {
        let actor = source;
        while (actor && actor.get_parent?.() !== box)
            actor = actor.get_parent?.();
        return actor && actor.get_parent?.() === box ? actor : null;
    }

    _findReorderTarget(source) {
        if (!this._box || !source)
            return null;

        const topContainer = this._findTopChild(source);
        if (!topContainer)
            return null;

        const indicator = this._findIndicator(topContainer);
        if (!indicator)
            return null;

        const button = getButton(topContainer);
        const nestedBox = this._findNestedBox(button);
        if (nestedBox && nestedBox.contains(source)) {
            const child = this._findChildOf(source, nestedBox);
            if (child && child.visible && this._hasIconActor(child)) {
                return {
                    box: nestedBox,
                    child,
                    topContainer,
                    indicator,
                    nested: true,
                };
            }
        }

        return {
            box: this._box,
            child: topContainer,
            topContainer,
            indicator,
            nested: false,
        };
    }

    _onStageEvent(event) {
        const type = event.type();

        if (type === Clutter.EventType.BUTTON_PRESS) {
            if (event.get_button() !== Clutter.BUTTON_PRIMARY || this._drag)
                return Clutter.EVENT_PROPAGATE;

            const [x, y] = event.get_coords();
            let source = event.get_source?.();
            if (!source) {
                source = global.stage.get_actor_at_pos(
                    Clutter.PickMode.REACTIVE, x, y);
            }
            const target = this._findReorderTarget(source);
            if (!target)
                return Clutter.EVENT_PROPAGATE;

            this._press = {
                ...target,
                startX: x,
                startY: y,
                originalIndex: target.box.get_children().indexOf(target.child),
            };
            // Stop the press before it reaches the panel button so the
            // indicator menu does not open and grab the pointer mid-drag.
            return Clutter.EVENT_STOP;
        }

        if (type === Clutter.EventType.MOTION) {
            if (this._drag) {
                this._updateDrag(event);
                return Clutter.EVENT_STOP;
            }

            if (!this._press)
                return Clutter.EVENT_PROPAGATE;

            const [x, y] = event.get_coords();
            if (Math.abs(x - this._press.startX) >= DRAG_THRESHOLD ||
                Math.abs(y - this._press.startY) >= DRAG_THRESHOLD) {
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
            if (this._press) {
                const press = this._press;
                this._press = null;
                this._toggleIndicator(press.indicator);
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        }

        if (type === Clutter.EventType.KEY_PRESS && this._drag &&
            event.get_key_symbol() === Clutter.KEY_Escape) {
            this._endDrag(event, false);
            return Clutter.EVENT_STOP;
        }

        return Clutter.EVENT_PROPAGATE;
    }

    _toggleIndicator(indicator) {
        try {
            if (indicator?.mapped && indicator?.reactive && indicator.menu?.toggle)
                indicator.menu.toggle();
        } catch {
            // indicator was destroyed
        }
    }

    _startDrag(press) {
        const {box, child, originalIndex, startX, startY} = press;
        if (!child || child.get_parent?.() !== box) {
            this._press = null;
            return;
        }

        const menu = Main.panel.menuManager?.activeMenu;
        if (menu)
            menu.close({animate: false});

        const [childX, childY] = child.get_transformed_position();
        const clone = new Clutter.Clone({source: child});
        clone.reactive = false;
        Main.uiGroup.add_child(clone);
        Main.uiGroup.set_child_above_sibling(clone, null);
        clone.set_position(childX, childY);

        this._drag = {
            ...press,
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

        const target = this._targetIndex(drag.box, x, drag.child);
        const current = drag.box.get_children().indexOf(drag.child);
        if (target !== current) {
            this._reordering = true;
            try {
                drag.box.set_child_at_index(drag.child, target);
            } finally {
                this._reordering = false;
            }
        }
    }

    _targetIndex(box, pointerX, source) {
        const others = box.get_children().filter(child => child !== source);
        const rtl = this._isRtl(box);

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
        if (keep && event) {
            const [x, y] = event.get_coords();
            const [panelX, panelY] = Main.panel.get_transformed_position();
            keep = x >= panelX && x <= panelX + Main.panel.width &&
                y >= panelY - 40 && y <= panelY + Main.panel.height + 40;
        }

        if (!drag.child || drag.child.get_parent?.() !== drag.box)
            drag.child = null;

        if (!keep && drag.child) {
            this._reordering = true;
            try {
                drag.box.set_child_at_index(drag.child, drag.originalIndex);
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

        if (keep && drag.child) {
            if (drag.nested)
                this._saveNestedOrder(drag.topContainer, drag.box);
            else
                this._saveTopOrder();
        }
    }

    _setStyle(actor, style) {
        if (!actor || typeof actor.set_style !== 'function')
            return;

        let entry = this._savedStyles.get(actor);
        if (!entry) {
            const destroyId = actor.connect('destroy', () => {
                this._savedStyles?.delete(actor);
            });
            entry = {
                style: actor.get_style?.() ?? null,
                destroyId,
            };
            this._savedStyles.set(actor, entry);
        }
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
                const childAddedId = actor.connect('child-added', (_box, child) => {
                    this._styleSubtree(child);
                    if (!this._reordering)
                        this._applyAllOrders();
                });
                const destroyId = actor.connect('destroy', () => {
                    this._watchedBoxes?.delete(actor);
                });
                this._watchedBoxes.set(actor, {childAddedId, destroyId});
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
        if (this._box && this._settings)
            this._applyAllOrders();

        if (this._orderRefreshId) {
            GLib.source_remove(this._orderRefreshId);
            this._orderRefreshId = 0;
        }

        if (this._stageCapturedId) {
            global.stage.disconnect(this._stageCapturedId);
            this._stageCapturedId = 0;
        }

        if (this._drag)
            this._endDrag(null, false);
        this._press = null;

        if (this._nestedOrderChangedId) {
            this._settings.disconnect(this._nestedOrderChangedId);
            this._nestedOrderChangedId = 0;
        }

        if (this._orderChangedId) {
            this._settings.disconnect(this._orderChangedId);
            this._orderChangedId = 0;
        }

        if (this._settingsChangedId) {
            this._settings.disconnect(this._settingsChangedId);
            this._settingsChangedId = 0;
        }

        for (const [actor, entry] of this._watchedNames ?? []) {
            try {
                actor.disconnect(entry.notifyId);
            } catch {
                // actor already destroyed
            }
            try {
                actor.disconnect(entry.destroyId);
            } catch {
                // actor already destroyed
            }
        }
        this._watchedNames?.clear();

        for (const [actor, entry] of this._watchedBoxes ?? []) {
            try {
                actor.disconnect(entry.childAddedId);
            } catch {
                // actor already destroyed
            }
            try {
                actor.disconnect(entry.destroyId);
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

        for (const [actor, entry] of this._savedStyles ?? []) {
            try {
                actor.disconnect(entry.destroyId);
            } catch {
                // actor already destroyed
            }
            try {
                actor.set_style(entry.style);
            } catch {
                // actor already destroyed
            }
        }
        this._savedStyles?.clear();

        this._settings = null;
    }
}
