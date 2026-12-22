# Panel Equal Spacing

A GNOME Shell extension that equalizes the horizontal spacing between the indicators on the right side of the top bar and lets you reorder them with the mouse.

## Features

- **Equal spacing:** gives every indicator in the right side of the GNOME Shell panel a configurable center-to-center spacing, including indicators added later and indicators nested inside status indicator boxes.
- **Drag to reorder:** press and hold the left mouse button on an indicator in the top bar and drag it horizontally to move it to another position.
- **Click still works:** a plain click without dragging opens the indicator menu as usual.
- **Cancel with Escape:** press `Escape` while dragging to return the indicator to its original position.
- **Persistent order:** the position of every indicator is stored with a stable key and restored after logging out, restarting GNOME Shell, or closing and reopening the application that owns the indicator.
- **New indicators at the left end:** an indicator that is seen for the first time is added at the left end of the row and remembered from then on. New indicators do not get treated as new again on later sessions.
- **Quick Settings icons:** the order of the status icons inside the Quick Settings area (night light, network, volume, power, and similar indicators) can also be reordered and is saved.
- **Live spacing:** the spacing can be changed live from the extension preferences.

### Defaults and compatibility

- Default spacing: **48 px** (center-to-center)
- Configurable range: **16–160 px**
- Supported GNOME Shell version: **51**

## Using the extension

### Reordering indicators with the mouse

1. Press and hold the left mouse button on an indicator on the right side of the top bar.
2. Move the mouse left or right while holding the button. A translucent copy of the indicator follows the pointer and the indicator moves in the row.
3. Release the mouse button to drop it into its new position. The new order is saved immediately.
4. To cancel a drag, press `Escape` before releasing the mouse button.

A normal click without moving opens the indicator menu or activates the indicator normally.

### Changing the spacing

Open the extension preferences:

```bash
gnome-extensions prefs panel-equal-spacing@sadybe.github.io
```

Change **Icon Spacing** in the **Top Bar Spacing** section. The new spacing is applied immediately.

### Saved order

The extension stores two settings in GSettings:

- `indicator-order` — the order of the top-level indicators on the right side of the top bar.
- `nested-indicator-order` — the order of the status icons inside grouped boxes such as the Quick Settings status area.

Each indicator has a stable identifier (for example the panel role, style class, or AppIndicator application id) so its position follows the icon across sessions even when temporary identifiers such as D-Bus names change. Positions of icons that are temporarily closed are preserved and restored when the icon comes back.

## Installation

### From extensions.gnome.org

The extension is submitted to [extensions.gnome.org](https://extensions.gnome.org/extension/12480/panel-equal-spacing/). Once it has passed review, it can be installed with one click from its page.

### Manual installation

1. Download the extension bundle (`panel-equal-spacing@sadybe.github.io.shell-extension.zip`) from the [releases page](https://github.com/sadybe/panel-equal-spacing/releases) or build it (see below).
2. Install it:

   ```bash
   gnome-extensions install --force panel-equal-spacing@sadybe.github.io.shell-extension.zip
   ```

3. Log out and back in (required on Wayland) and enable the extension:

   ```bash
   gnome-extensions enable panel-equal-spacing@sadybe.github.io
   ```

4. Configure spacing if needed:

   ```bash
   gnome-extensions prefs panel-equal-spacing@sadybe.github.io
   ```

## Building the bundle

```bash
gnome-extensions pack \
  --schema=schemas/org.gnome.shell.extensions.panel-equal-spacing.gschema.xml \
  --out-dir=dist \
  --force .
```

The bundle is written to `dist/panel-equal-spacing@sadybe.github.io.shell-extension.zip`.

## Development

To test a local change without building a bundle, copy the files to the extensions directory and compile the schema:

```bash
EXT=~/.local/share/gnome-shell/extensions/panel-equal-spacing@sadybe.github.io
mkdir -p "$EXT/schemas"
cp metadata.json extension.js prefs.js stylesheet.css "$EXT/"
cp schemas/org.gnome.shell.extensions.panel-equal-spacing.gschema.xml "$EXT/schemas/"
glib-compile-schemas "$EXT/schemas"
```

Then log out and back in (or restart GNOME Shell on X11) and enable the extension with `gnome-extensions enable panel-equal-spacing@sadybe.github.io`.

## License

This project is licensed under the GNU General Public License v2.0 or later. See [LICENSE](LICENSE) for details.
