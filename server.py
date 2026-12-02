#!/usr/bin/env python3
"""ProScan Studio - same Wi-Fi / LAN phone link. Needs only Python 3.
Run:  python server.py   (keep index.html, script.js, style.css in the same folder)
Photos travel directly from the phone to this computer over the local network."""
import json, os, secrets, socket, threading, webbrowser
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit, parse_qs

HERE = os.path.dirname(os.path.abspath(__file__))
FILES = {'/': ('index.html', 'text/html'), '/index.html': ('index.html', 'text/html'),
         '/script.js': ('script.js', 'text/javascript'), '/style.css': ('style.css', 'text/css')}
CODE = f'{secrets.randbelow(10**6):06d}'
MAX_BYTES = 40 * 1024 * 1024
photos = deque(maxlen=10)   # kept in memory only
failures = {}
lock = threading.Lock()

PHONE_PAGE = """<!DOCTYPE html><html lang="ml"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>ProScan Phone</title>
<style>
body{font-family:sans-serif;background:#0f172a;color:#f8fafc;margin:0;padding:24px 16px;text-align:center}
label{display:block;background:#3b82f6;border-radius:12px;padding:22px;margin:16px 0;font-size:18px;font-weight:700}
label.alt{background:#1e293b;border:1px solid #334155;font-size:15px;padding:14px}
input[type=file]{display:none}
#code{font-size:24px;text-align:center;letter-spacing:5px;width:100%;box-sizing:border-box;padding:12px;border-radius:8px;border:1px solid #334155;background:#1e293b;color:#fff}
#status{min-height:24px;color:#fbbf24;line-height:1.6}
img{max-width:100%;max-height:45vh;border-radius:8px}
</style></head><body>
<h2>ProScan Phone Camera</h2>
<p style="background:#1d4ed8;padding:10px;border-radius:10px">📶 Same Wi-Fi / LAN / USB Tethering</p>
<input id="code" inputmode="numeric" maxlength="6" placeholder="PC-യിലെ കോഡ്">
<p>വീതി കൂടുതൽ കിട്ടാൻ ഫോൺ തിരശ്ചീനമായി (↔ Landscape) പിടിക്കുക. ക്യാമറയിൽ 4:3 അനുപാതവും 1x സൂമും ഉപയോഗിക്കുക.</p><p style="font-size:14px;color:#cbd5e1">USB cable ഉപയോഗിക്കുകയാണെങ്കിൽ Android-ൽ <b>USB Tethering</b> ON ചെയ്യുക. അപ്പോൾ USB cable തന്നെ local network ആയി പ്രവർത്തിക്കും; ഈ page-ലെ IP address ഉപയോഗിക്കാം.</p>
<label>📷 ഫോട്ടോ എടുക്കുക<input type="file" accept="image/*" capture="environment"></label>
<label class="alt">ഗാലറിയിൽ നിന്ന് തിരഞ്ഞെടുക്കുക<input type="file" accept="image/*"></label>
<p id="status"></p><img id="preview" alt="">
<script>
const code = document.getElementById('code'), status = document.getElementById('status');
code.value = new URLSearchParams(location.search).get('k') || '';
document.querySelectorAll('input[type=file]').forEach(input => input.addEventListener('change', async () => {
  const file = input.files[0];
  input.value = '';
  if (!file) return;
  if (code.value.length !== 6) { status.textContent = 'ആദ്യം 6 അക്ക കോഡ് നൽകുക.'; return; }
  document.getElementById('preview').src = URL.createObjectURL(file);
  status.textContent = 'PC-യിലേക്ക് അയക്കുന്നു...';
  try {
    const res = await fetch('/api/photo?k=' + encodeURIComponent(code.value), { method: 'POST', body: file });
    status.textContent = res.ok ? '✅ അയച്ചു! അടുത്ത ഫോട്ടോ എടുക്കാം.'
      : res.status === 403 ? 'കോഡ് തെറ്റാണ്.'
      : res.status === 429 ? 'പല തവണ തെറ്റി. PC-യിൽ server വീണ്ടും തുടങ്ങുക.'
      : res.status === 415 ? 'JPG അല്ലെങ്കിൽ PNG ഫോട്ടോ മാത്രം.'
      : res.status === 413 ? 'ഫോട്ടോ വളരെ വലുതാണ്.' : 'അയക്കാനായില്ല.';
  } catch (e) { status.textContent = 'PC-യുമായി ബന്ധമില്ല. ഒരേ Wi-Fi ആണോ എന്ന് നോക്കുക.'; }
}));
</script></body></html>"""


def lan_addresses():
    found = []
    try:  # the address used for the default network route (no data is sent)
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(('10.255.255.255', 1))
            found.append(s.getsockname()[0])
    except OSError:
        pass
    try:
        found += socket.gethostbyname_ex(socket.gethostname())[2]
    except OSError:
        pass
    return [ip for ip in dict.fromkeys(found) if not ip.startswith(('127.', '0.'))]


class Handler(BaseHTTPRequestHandler):
    timeout = 60

    def log_message(self, *args):
        pass

    def reply(self, status, body=b'', kind='text/plain'):
        self.send_response(status)
        self.send_header('Content-Type', kind + ('; charset=utf-8' if kind.startswith('text') else ''))
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def from_this_pc(self):
        host = self.headers.get('Host', '').split(':')[0]
        return self.client_address[0] == '127.0.0.1' and host in ('localhost', '127.0.0.1')

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == '/phone':
            return self.reply(200, PHONE_PAGE.encode(), 'text/html')
        if not self.from_this_pc():   # the studio itself opens only on this computer
            return self.reply(403, b'Open /phone on the mobile.')
        if path in FILES:
            name, kind = FILES[path]
            try:
                with open(os.path.join(HERE, name), 'rb') as f:
                    return self.reply(200, f.read(), kind)
            except OSError:
                return self.reply(404, b'File missing')
        if path in ('/api/info', '/api/next') and self.headers.get('X-ProScan') != '1':
            return self.reply(403)
        if path == '/api/info':
            port = self.server.server_address[1]
            urls = [f'http://{ip}:{port}/phone' for ip in lan_addresses()]
            return self.reply(200, json.dumps({'code': CODE, 'urls': urls}).encode(), 'application/json')
        if path == '/api/next':
            with lock:
                photo = photos.popleft() if photos else None
            if photo is None:
                return self.reply(204)
            return self.reply(200, photo[1], photo[0])
        self.reply(404)

    def do_POST(self):
        url = urlsplit(self.path)
        if url.path != '/api/photo':
            return self.reply(404)
        try:
            length = int(self.headers.get('Content-Length', 0))
        except ValueError:
            length = 0
        if not 0 < length <= MAX_BYTES:
            self.close_connection = True
            return self.reply(413)
        data = self.rfile.read(length)
        ip = self.client_address[0]
        if failures.get(ip, 0) >= 10:
            return self.reply(429)
        if parse_qs(url.query).get('k', [''])[0] != CODE:
            failures[ip] = failures.get(ip, 0) + 1
            return self.reply(403)
        if data.startswith(b'\xff\xd8\xff'):
            kind = 'image/jpeg'
        elif data.startswith(b'\x89PNG'):
            kind = 'image/png'
        else:
            return self.reply(415)
        with lock:
            photos.append((kind, data))
        print(f'Photo received from {ip} ({length // 1024} KB)')
        self.reply(200, b'ok')


class Server(ThreadingHTTPServer):
    allow_reuse_address = os.name != 'nt'
    daemon_threads = True


def main():
    for port in range(8000, 8020):
        try:
            server = Server(('0.0.0.0', port), Handler)
            break
        except OSError:
            continue
    else:
        raise SystemExit('No free port between 8000 and 8019.')
    studio = f'http://localhost:{port}/'
    print('\nProScan Studio is running. Keep this window open.')
    print(f'  On this PC : {studio}')
    for ip in lan_addresses():
        print(f'  On phone   : http://{ip}:{port}/phone')
    print(f'  Phone code : {CODE}\n\nPress Ctrl+C to stop.')
    if not os.environ.get('PROSCAN_NO_BROWSER'):
        threading.Timer(0.8, webbrowser.open, [studio]).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
