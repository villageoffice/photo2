

## Mobile phone as a local scanner camera

### Same Wi-Fi / LAN
1. Start `start-proscan.bat` on the PC.
2. Open ProScan and click **Connect Mobile Camera**.
3. Connect the phone and PC to the same Wi-Fi/LAN.
4. Scan the QR code or open the displayed `http://PC-IP:PORT/phone` address on the phone.
5. Take photos. They are uploaded directly to the PC's local ProScan server.

### USB cable (recommended when Wi-Fi is unavailable)
Use **USB Tethering**, not a special camera driver: connect the Android phone by USB → enable **USB Tethering** → restart ProScan server → open the displayed PC IP address on the phone. The USB tethering connection acts as a small private LAN, so the same `/phone` camera page works.

### Internet/GitHub Pages
The GitHub Pages build can still use the WebRTC/PeerJS phone-camera mode. For a fully local and private connection, use the `server.py` + Wi-Fi/LAN/USB-Tethering mode.
