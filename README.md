# ProScan Smart Scanner

Free browser-based document scanner. This repository is prepared for **GitHub Pages**.

## GitHub Pages deployment

1. Create a new GitHub repository (or open your existing repository).
2. Extract this ZIP on your computer.
3. Upload the **contents** of this folder to the repository root. `index.html` must be in the root, not inside another nested folder.
4. Open **Settings → Pages**.
5. Under **Build and deployment**, choose **Deploy from a branch**.
6. Select branch `main` and folder `/(root)`, then Save.
7. Wait for the Pages deployment and open the HTTPS URL shown by GitHub.

## Features

- PC/laptop webcam capture (browser camera permission required)
- Mobile phone camera mode and PIN/QR pairing
- Phone-to-PC photo transfer using PeerJS/WebRTC
- Image upload, drag/drop and paste
- Automatic document-corner detection (OpenCV.js)
- Manual corner adjustment, rotate and perspective correction
- Smart Crisp, Colour Map and high-contrast B&W processing
- PNG export and multi-page PDF export
- Malayalam help/user guide inside the application

## Phone camera connection on GitHub Pages

1. Open the deployed HTTPS GitHub Pages URL on the PC.
2. Click **Connect Phone** and wait for the PIN/QR code.
3. On the phone, scan the QR code or open the same GitHub Pages URL.
4. Select **Mobile Camera Mode**, enter the PIN if requested, and allow camera access.
5. Capture/send the photo. It will arrive in the PC browser for scanning.

Both devices need internet access for the PeerJS signaling service. WebRTC attempts a direct peer-to-peer connection; depending on the networks/NAT/firewall, a relay may be used. GitHub Pages itself is a static host and does not run a local server.

## Same Wi-Fi / LAN and USB tethering (optional local mode)

GitHub Pages cannot receive files directly on your PC's private LAN address. For local-network transfer without using the GitHub-hosted page as a relay, run the optional local receiver on the PC:

- Windows: double-click `start-proscan.bat`.
- Allow the Windows Firewall prompt on **Private networks** if shown.
- Keep phone and PC on the same Wi-Fi/LAN, then open the PC LAN address displayed by the server on the phone.
- For USB: connect Android by cable, enable **USB tethering**, then use the PC address displayed by the receiver.

`server.py`, `start-proscan.bat`, and `allow-firewall.bat` are optional local-network helper files. They are not required for GitHub Pages deployment. Do not expose the local receiver to the public internet or configure router port forwarding.

## Important browser limitations

- Camera access requires a secure context: GitHub Pages HTTPS or localhost. A plain `file://` page cannot reliably access camera devices or host a phone-to-PC network receiver.
- The GitHub Pages app loads PeerJS, QRCode, jsPDF and OpenCV.js from public CDNs. Internet access is required for those libraries and for PeerJS signaling. The scanner's image processing and exports run in the browser; photos are not uploaded to a ProScan cloud storage account.
- A standalone HTML file can be saved and opened for basic local file/image workflows, but the GitHub Pages phone connection and local LAN receiver are not available from a double-clicked `file://` page.

## Privacy and security

- Use only a trusted network for the optional LAN receiver.
- Do not share your pairing PIN.
- WebRTC data channels are encrypted in transit. Network configuration may require a relay for connectivity.
- Save exported PDF/PNG files to your own device. The application does not provide cloud document storage.

## Project files

- `index.html` — application interface and in-app help
- `script.js` — scanner, camera pairing, image processing and export logic
- `style.css` — interface styling
- `server.py` — optional local LAN receiver
- `start-proscan.bat` — Windows launcher for local mode
- `allow-firewall.bat` — optional Windows firewall helper
- `.nojekyll` — disables Jekyll processing on GitHub Pages
