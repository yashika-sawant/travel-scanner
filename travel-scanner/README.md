# Travel Scanner

Scan boarding passes and tickets, and keep every journey for the whole family in one place. Works offline on Android and iPhone.

## Put it online (GitHub Pages, free)
1. Create a new public repo on GitHub, for example `travel-scanner`.
2. **Add file → Upload files**. Drag in **everything inside this folder**, keeping the `data`, `vendor` and `icons` folders, then **Commit**.
3. **Settings → Pages**: Source = *Deploy from a branch*, Branch = `main` / `(root)`, then **Save**.
4. After about a minute the app is live at `https://<your-username>.github.io/travel-scanner/`.

## Install on a phone
- **Android (Chrome):** menu ⋮ → **Install app** or **Add to Home screen**
- **iPhone (Safari):** Share ⬆️ → **Add to Home Screen**

## Updating
Upload the changed files again. Phones get the new version the second time the app is opened.

## Files
| File | What it is |
|---|---|
| `index.html`, `style.css`, `app.js` | The app |
| `sw.js`, `manifest.webmanifest` | Offline support and the home-screen install |
| `data/airports.json`, `data/airlines.json` | About 7,900 airports and 1,100 airlines |
| `vendor/zxing-*` | Barcode reader (PDF417, Aztec, QR) |

All data stays on the phone. Use **Settings → Export backup** to move data to another device.
