# Installation troubleshooting

Back to the [README](../README.md).

The app is not code-signed or notarized, so your operating system may show a security warning on first launch. This is normal for open-source apps distributed outside official app stores.

### macOS — "Apple could not verify…" / "…is damaged"

> "Apple could not verify 'MapPulse' is free of malware that may harm your Mac or compromise your privacy."
> Or: "MapPulse is damaged and can't be opened. You should move it to the Trash."

Both messages mean the same thing — Gatekeeper blocked the app because it isn't code-signed. Fix it by removing the quarantine attribute:

1. Open the `.dmg` and drag the app to **Applications**.
2. When the warning appears, click **Cancel** (do *not* move to Trash).
3. Open **System Settings → Privacy & Security**.
4. Scroll down — you'll see *"MapPulse was blocked…"*. Click **Open Anyway**.
5. Click **Open** in the confirmation dialog.

The warning only appears once. Subsequent launches work normally.

**Alternative (Terminal)** — after dragging the app to Applications:

```bash
xattr -cr "/Applications/MapPulse.app"
```

> Still in Downloads: `xattr -cr ~/Downloads/"MapPulse.app"`

### Windows — "Windows protected your PC"

> "Microsoft Defender SmartScreen prevented an unrecognized app from starting."

1. Run the `MapPulse-Setup-<version>.exe` installer.
2. When the SmartScreen dialog appears, click **More info**.
3. Click **Run anyway** at the bottom of the dialog.
4. Proceed with installation as normal.

### Linux — AppImage won't launch

```bash
chmod +x MapPulse-*.AppImage
./MapPulse-*.AppImage
```

If your file manager blocks it, right-click → **Properties** → **Permissions** → check **Allow executing file as program**.
