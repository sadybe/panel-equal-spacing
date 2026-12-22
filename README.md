# Panel Equal Spacing

A GNOME Shell extension that equalizes the horizontal spacing between the indicators on the right side of the top bar.

## What it does

It gives every indicator in the right side of the GNOME Shell panel a configurable center-to-center spacing, including indicators added after the extension is enabled and indicators nested inside status indicator boxes. The spacing can be changed live from the extension's preferences.

Indicators on the right side of the top bar can be reordered by dragging them with the left mouse button. A plain click still opens the indicator menu, pressing Escape cancels a drag, and the saved order is restored after logging back in. New indicators are added at the left end of the row. The order of the Quick Settings status icons is saved too. Saved orders are stored in the `indicator-order` and `nested-indicator-order` GSettings keys.

- Default spacing: **48 px** (center-to-center)
- Configurable range: **16–160 px**
- Supported GNOME Shell version: **51**

## Installation

### From extensions.gnome.org

Once the extension is available on [extensions.gnome.org](https://extensions.gnome.org/), you can install it with one click from its page.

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

4. Open the extension preferences to adjust the spacing:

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
