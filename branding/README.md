# birdesk — bisped remote desktop

The product wordmark pairs the **unchanged bisped symbol** supplied in `BISPED_Brand_Kit_v1` with outlined lowercase Inter lettering. It does not replace or redraw the bisped corporate logo.

- `birdesk-wordmark.svg`, `birdesk-wordmark-dark.svg`: editable vector masters (light & dark); lettering converted to paths for deterministic rendering.
- `birdesk-wordmark.png`: transparent 3× raster export.
- `birdesk-loader.png`: transparent 160×48 px export for the native portable loader.
- `birdesk-icon.svg` and `smartassist-icon.svg` are the application masters. Both use the original Bisped path and red. The blue monitor and pointer identify Birdesk Lite and Technician. The amber clipboard identifies the SmartAssist workshop.
- `birdesk-icon-{16,24,32,48,64,128,192,256,512}.png`: deterministic exports from the SVG master.
- `birdesk.ico` and `smartassist.ico` contain 16, 20, 24, 28, 32, 40, 48, 64, 96, 128, 192 and 256 px PNGs. The SmartAssist desktop executable, shortcuts and installer share its icon. The Technician bundled with it keeps the Birdesk icon.
- `bisped-original.svg`, `bisped-symbol.svg`: unmodified assets from the supplied corporate kit.
- `manifest.json`: provenance, color mapping and hashes of SVG assets.
- `bisped-design-tokens.json`: original supplied design tokens.

Use the historical red `#FE000D` for the supplied logo and `#C9000A` for buttons and readable interface accents. The wordmark uses `#202124`, secondary text `#62656A`, with white and `#F5F5F3` surfaces. Inter webfonts and their OFL 1.1 license are bundled in `smartassist/portal/public/fonts`.

Keep the corporate bisped logo at least 200 CSS px wide, preserve its aspect ratio, and provide clear space of at least one quarter of its height. Do not recolor the symbol to the darker UI red.

## Rebuild application icons

The normal build uses the checked-in assets. After changing either SVG master, run these maintenance commands from the repository root with Node 24. The renderer and its cache stay under `runtime/`.

```sh
npm install --cache runtime/cache/npm --prefix runtime/toolchains/birdesk-icons --ignore-scripts --no-audit --no-fund --save-exact @resvg/resvg-js@2.6.2
node branding/export-icons.cjs
node branding/export-icons.cjs --check
```

The export updates the manifest, Flutter assets, tray, portable launcher, web icons and the two Windows resources. The check compares a fresh render to every shipped copy without writing files.
