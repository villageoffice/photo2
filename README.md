# ProScan Smart Scanner

A free, browser-based document and map scanner designed for GitHub Pages.

## Main features

- PC/Laptop webcam capture
- Mobile phone camera → PC transfer using QR/PIN + WebRTC/PeerJS
- Local image upload
- Drag & drop and Ctrl+V image paste
- Automatic document corner detection with OpenCV.js
- Manual 4-corner correction with loupe
- Perspective correction / deskew
- Smart Crisp Scan
- Colour Map Scan (keeps map colours)
- High Contrast B&W
- PNG export
- A4 / A3 / Image-size PDF export
- Multi-page PDF
- Malayalam/English in-app Help
- No paid API key and no backend required for GitHub Pages

## GitHub Pages deployment

1. Create a GitHub repository.
2. Upload `index.html`, `script.js`, and `style.css` to the repository root.
3. Commit/push to the `main` branch.
4. Open **Settings → Pages**.
5. Under Build and deployment choose **Deploy from a branch**.
6. Choose `main` and `/(root)`, then Save.
7. Open the generated HTTPS GitHub Pages URL.

`server.py`, `start-proscan.bat`, and `allow-firewall.bat` are optional files for the same-Wi-Fi local PC method. GitHub Pages does not need them.

## PC webcam

Open the site in Chrome or Edge → **🎥 PC Webcam** → Start Camera → allow permission → Capture & Scan.

The captured frame is then processed locally by OpenCV.js.

## Phone camera

On the PC:
1. Open the site.
2. Click **📱 Connect Phone**.
3. Scan the QR code with the phone, or open the same site on the phone and enter the PIN.
4. Allow camera permission.
5. Capture on the phone or use the PC remote capture button.

The project sends the full photo in small WebRTC chunks instead of one very large data message, which is more reliable for high-resolution phone images.

## Best scan results

- Put the paper/map flat.
- Use even lighting.
- Avoid shadows and glare.
- Keep the camera parallel to the document.
- Fill most of the camera frame.
- For wide maps, use landscape orientation.
- For colour maps use **Colour Map Scan**.
- For normal documents use **Smart Crisp Scan**.
- If automatic corners are wrong, drag the red corner handles manually.

## Privacy

Image processing and PDF generation happen in the browser.

For phone-to-PC mode, PeerJS is used to establish the WebRTC connection. WebRTC is normally peer-to-peer, but network conditions can require a relay. Do not use the phone-link mode for highly confidential documents unless you are comfortable with that network path. For maximum local privacy, use Upload File or the optional local `server.py` method.

## External libraries

The web version loads:
- OpenCV.js
- PeerJS
- QRCode.js
- jsPDF

These are loaded from public CDNs and do not require an API key.

## Optional local LAN mode

Run `start-proscan.bat` on Windows. This starts the included local Python server and provides a QR code for the phone. This mode is useful when you want phone photos to stay on the local Wi-Fi/LAN. Keep the terminal window open while using it.

## Recommended browser

- Desktop: Chrome or Edge
- Phone: Chrome on Android / Safari or Chrome on iPhone
- Camera access requires HTTPS for the online version.
