// --- STATE VARIABLES ---
let cvReady = false;
let imageLoaded = false;
let sourceCanvas = document.createElement('canvas'); // working image (full resolution)
let lastMode = 'crisp';
let hasResult = false;
let pages = [];
const MAX_SIDE = 4096; // larger photos are reduced to avoid running out of memory
const PIN_LENGTH = 6;
const DISPLAY_MAX = 1600; // longest-side resolution of the framing canvas
let points = [];
let dragState = null;
let scale = 1;

const cvStatus = document.getElementById('cvStatus');
const inputCanvas = document.getElementById('inputCanvas');
const outputCanvas = document.getElementById('outputCanvas');
const loupeCanvas = document.getElementById('loupeCanvas');
const ctx = inputCanvas.getContext('2d');
const loupeCtx = loupeCanvas.getContext('2d');
const contrastSlider = document.getElementById('contrastSlider');
const contrastVal = document.getElementById('contrastVal');
const $ = (id) => document.getElementById(id);
const setStatus = (text) => { $('scanStatusText').innerText = text; };

// --- OPENCV INITIALIZATION ---
function markCvReady() {
    if (cvReady) return;
    cvReady = true;
    cvStatus.innerText = "Engine Ready";
    cvStatus.classList.add('ready');
    checkEnableButtons();
    if (imageLoaded) autoDetectCorners();
}

var Module = { onRuntimeInitialized: markCvReady };
const checkCvInterval = setInterval(() => {
    if (typeof cv !== 'undefined' && cv.Mat) {
        markCvReady();
        clearInterval(checkCvInterval);
    }
}, 300);

function checkEnableButtons() {
    ['rotateBtn', 'resetBtn'].forEach(id => $(id).disabled = !imageLoaded);
    ['autoDetectBtn', 'crispScanBtn', 'colorScanBtn', 'bwScanBtn'].forEach(id => $(id).disabled = !(cvReady && imageLoaded));
}

// --- TAB / VIEW SWITCHING ---
const views = {
    desktop: { view: $('desktopView'), tab: $('tabDesktop'), display: 'block' },
    mobile: { view: $('mobileView'), tab: $('tabMobile'), display: 'flex' },
    help: { view: $('helpView'), tab: $('tabHelp'), display: 'block' }
};

function switchMode(mode) {
    Object.entries(views).forEach(([name, v]) => {
        v.view.style.display = name === mode ? v.display : 'none';
        v.tab.classList.toggle('active', name === mode);
    });
    if (mode === 'mobile') startMobileCamera();
    else stopMobileCamera();
}

Object.keys(views).forEach(name => views[name].tab.addEventListener('click', () => switchMode(name)));

// --- PEERJS WI-FI CAMERA LINK (PC SIDE) ---
let pcPeer = null;
let pcConn = null;
let generatedPin = '';

function setPcStatus(text, ok) {
    const el = $('pcConnStatus');
    el.innerText = text;
    el.classList.toggle('ok', !!ok);
}

$('openPhoneLinkBtn').addEventListener('click', async () => {
    $('connectModal').style.display = 'flex';
    await lanReady;
    if (lanInfo) showLanLink();
    else if (!pcPeer) initPcPeer();
});

// --- SAME WI-FI / LAN LINK (when the page is opened through server.py) ---
let lanInfo = null;
const lanHeaders = { 'X-ProScan': '1' };

async function detectLanServer() {
    if (!['localhost', '127.0.0.1'].includes(location.hostname)) return;
    try {
        const res = await fetch('/api/info', { headers: lanHeaders });
        if (!res.ok) return;
        lanInfo = await res.json();
        pollLanPhotos();
    } catch (err) { /* ordinary web server: use the internet link instead */ }
}
const lanReady = detectLanServer();

function showLanLink(index = 0) {
    const { urls, code } = lanInfo;
    $('qrcode').innerHTML = '';
    $('lanAddresses').innerHTML = '';
    $('pcPinDisplay').innerText = code;
    if (!urls.length) return setPcStatus("No network found. Connect this PC to Wi-Fi and reopen.");

    $('modalHint').innerText = "ഫോണും PC-യും ഒരേ Wi-Fi-ൽ ആക്കി ഈ QR കോഡ് സ്കാൻ ചെയ്യുക:";
    if (typeof QRCode !== 'undefined') {
        new QRCode($('qrcode'), { text: `${urls[index]}?k=${code}`, width: 180, height: 180 });
    }
    urls.forEach((url, i) => { // PCs with several adapters have several addresses
        const b = document.createElement('button');
        b.className = 'btn' + (i === index ? ' primary' : '');
        b.innerText = url;
        b.addEventListener('click', () => showLanLink(i));
        $('lanAddresses').appendChild(b);
    });
    setPcStatus("Waiting for photo from phone...");
}

async function pollLanPhotos() {
    try {
        const res = await fetch('/api/next', { headers: lanHeaders });
        if (res.status === 200) {
            const reader = new FileReader();
            reader.onload = () => {
                loadPhotoIntoCanvas(reader.result);
                $('connectModal').style.display = 'none';
                switchMode('desktop');
            };
            reader.readAsDataURL(await res.blob());
        }
    } catch (err) {
        setPcStatus("server.py stopped. Start it again and reload this page.");
    }
    setTimeout(pollLanPhotos, 1500);
}

$('closeModalBtn').addEventListener('click', () => {
    $('connectModal').style.display = 'none';
});

function randomPin() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const values = crypto.getRandomValues(new Uint32Array(PIN_LENGTH));
    return Array.from(values, v => chars[v % chars.length]).join('');
}

function initPcPeer() {
    if (typeof Peer === 'undefined' || typeof QRCode === 'undefined') {
        return setPcStatus("Could not load connection library. Check internet and reload.");
    }
    generatedPin = randomPin();
    $('pcPinDisplay').innerText = generatedPin;

    $('qrcode').innerHTML = '';
    if (location.protocol === 'file:') {
        setPcStatus("Open this site from an https link to use the phone camera.");
    } else {
        const joinUrl = `${location.origin}${location.pathname}?pin=${generatedPin}`;
        new QRCode($('qrcode'), { text: joinUrl, width: 150, height: 150 });
        setPcStatus("Preparing connection...");
    }

    const peer = new Peer('proscan-' + generatedPin);
    pcPeer = peer;
    peer.on('open', () => {
        if (!pcConn) setPcStatus("Ready! Scan QR or enter PIN on phone.");
    });
    peer.on('error', (err) => {
        if (err.type === 'unavailable-id') { // PIN already in use: make a new one
            peer.destroy();
            initPcPeer();
            return;
        }
        setPcStatus(`Connection error (${err.type}). Close and open this window again.`);
        if (peer.destroyed || !pcConn) { peer.destroy(); pcPeer = null; }
    });
    peer.on('disconnected', () => {
        if (!peer.destroyed) peer.reconnect();
    });
    peer.on('connection', (conn) => {
        if (pcConn && pcConn.open) { // only one phone at a time
            conn.on('open', () => conn.close());
            return;
        }
        pcConn = conn;
        conn.on('open', () => {
            setPcStatus("Phone Connected! Live feed active.", true);
            $('liveFeedBox').style.display = 'block';
        });
        let incomingPhoto = null;
        conn.on('data', async (data) => {
            if (!data) return;

            // Small live preview messages
            if (data.type === 'preview' && typeof data.image === 'string') {
                $('remotePreviewImg').src = data.image;
                return;
            }

            // Chunked full-resolution photo transfer
            if (data.type === 'photo_start') {
                incomingPhoto = {
                    mime: data.mime || 'image/jpeg',
                    total: Number(data.total) || 0,
                    received: 0,
                    chunks: [],
                    width: Number(data.width) || 0,
                    height: Number(data.height) || 0
                };
                setPcStatus(`Receiving photo… 0%`, true);
                return;
            }

            if (data.type === 'photo_chunk' && incomingPhoto) {
                const chunk = data.chunk instanceof ArrayBuffer
                    ? data.chunk
                    : data.chunk?.buffer instanceof ArrayBuffer ? data.chunk.buffer : null;
                if (!chunk) return;
                incomingPhoto.chunks.push(chunk);
                incomingPhoto.received += chunk.byteLength;
                const pct = incomingPhoto.total ? Math.min(100, Math.round(incomingPhoto.received / incomingPhoto.total * 100)) : 0;
                setPcStatus(`Receiving photo… ${pct}%`, true);

                if (incomingPhoto.received >= incomingPhoto.total) {
                    const blob = new Blob(incomingPhoto.chunks, { type: incomingPhoto.mime });
                    const url = URL.createObjectURL(blob);
                    incomingPhoto = null;
                    conn.send({ type: 'received' });
                    setPcStatus("Phone Connected! Photo received.", true);
                    switchMode('desktop');
                    $('connectModal').style.display = 'none';
                    loadPhotoIntoCanvas(url);
                }
            }
        });
        conn.on('close', () => {
            if (pcConn !== conn) return;
            pcConn = null;
            $('liveFeedBox').style.display = 'none';
            setPcStatus("Phone disconnected. Scan QR or enter PIN again.");
        });
    });
}

$('remoteCaptureBtn').addEventListener('click', () => {
    if (pcConn && pcConn.open) {
        setPcStatus("Capturing full-resolution photo...", true);
        pcConn.send({ type: 'trigger_capture' });
    }
});

// --- PEERJS WI-FI CAMERA LINK (MOBILE SIDE) ---
let mobilePeer = null;
let mobileConn = null;
let currentStream = null;
let useFrontCam = false;
let previewTimer = null;
let sendingUntil = 0;
let cameraRequest = 0;
let wakeLock = null;

function setMobileStatus(text, ok) {
    const el = $('mobileConnStatus');
    el.innerText = text;
    el.classList.toggle('ok', !!ok);
}

function stopMobileCamera() {
    cameraRequest++;
    if (currentStream) currentStream.getTracks().forEach(t => t.stop());
    currentStream = null;
    $('mobileVideo').srcObject = null;
    if (wakeLock) wakeLock.release().catch(() => {});
    wakeLock = null;
}

async function startMobileCamera() {
    stopMobileCamera();
    const request = cameraRequest;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        return setMobileStatus("Camera not available. Use an HTTPS link in Chrome / Safari.");
    }
    try {
        const stream = await navigator.mediaDevices.getUserMedia({
            video: {
                facingMode: useFrontCam ? 'user' : 'environment',
                width: { ideal: 4032, min: 1280 },
                height: { ideal: 3024, min: 720 },
                aspectRatio: { ideal: 4 / 3 } // 4:3 uses more of the sensor than 16:9
            },
            audio: false
        });
        if (request !== cameraRequest) return stream.getTracks().forEach(t => t.stop());
        currentStream = stream;
        $('mobileVideo').srcObject = stream;
        // If the camera supports zoom, start fully zoomed out
        const track = stream.getVideoTracks()[0];
        const zoom = track.getCapabilities ? track.getCapabilities().zoom : null;
        if (zoom) track.applyConstraints({ advanced: [{ zoom: Math.max(zoom.min, Math.min(1, zoom.max)) }] }).catch(() => {});
        if (navigator.wakeLock) wakeLock = await navigator.wakeLock.request('screen').catch(() => null);
    } catch (err) {
        setMobileStatus("Camera access denied. Allow camera permission and use HTTPS.");
    }
}

$('switchCamBtn').addEventListener('click', () => {
    useFrontCam = !useFrontCam;
    startMobileCamera();
});

function connectToPC() {
    const pin = $('mobilePinInput').value.trim().toUpperCase();
    if (pin.length !== PIN_LENGTH) return alert(`Enter ${PIN_LENGTH}-character PIN`);
    if (typeof Peer === 'undefined') return setMobileStatus("Could not load connection library. Check internet.");

    if (mobilePeer) mobilePeer.destroy();
    clearInterval(previewTimer);
    setMobileStatus("Connecting to PC...");

    const peer = new Peer();
    mobilePeer = peer;
    setTimeout(() => {
        if (peer === mobilePeer && !(mobileConn && mobileConn.open)) {
            setMobileStatus("Could not connect. The network may be blocking it. See Help: Same Wi-Fi method.");
        }
    }, 20000);
    peer.on('error', (err) => {
        if (peer !== mobilePeer) return;
        setMobileStatus(err.type === 'peer-unavailable'
            ? "PIN not found. Check the PIN on the PC."
            : `Connection error (${err.type}). Tap Connect again.`);
    });
    peer.on('open', () => {
        if (peer !== mobilePeer || mobileConn?.peer === 'proscan-' + pin && mobileConn.open) return;
        const conn = peer.connect('proscan-' + pin, { reliable: true });
        mobileConn = conn;
        conn.on('open', () => {
            setMobileStatus("Connected to PC!", true);
            sendingUntil = 0;
            startStreamingPreview();
        });
        conn.on('data', (data) => {
            if (data.type === 'trigger_capture') {
                captureAndSendFullPhoto();
            } else if (data.type === 'received') {
                sendingUntil = 0;
                setMobileStatus("Sent! Ready for next scan.", true);
            }
        });
        conn.on('close', () => {
            if (conn !== mobileConn) return;
            clearInterval(previewTimer);
            setMobileStatus("Disconnected from PC. Tap Connect again.");
        });
    });
}

$('mobileConnectBtn').addEventListener('click', connectToPC);

function startStreamingPreview() {
    clearInterval(previewTimer);
    const video = $('mobileVideo');
    const pCanvas = document.createElement('canvas');
    const pCtx = pCanvas.getContext('2d');

    previewTimer = setInterval(() => {
        // Pause preview while a full photo is on its way
        if (!mobileConn || !mobileConn.open || video.videoWidth === 0 || Date.now() < sendingUntil) return;
        pCanvas.width = 360;
        pCanvas.height = Math.round((video.videoHeight / video.videoWidth) * 360);
        pCtx.drawImage(video, 0, 0, pCanvas.width, pCanvas.height);
        mobileConn.send({ type: 'preview', image: pCanvas.toDataURL('image/jpeg', 0.5) });
    }, 350);
}

async function captureAndSendFullPhoto() {
    const video = $('mobileVideo');
    if (!mobileConn || !mobileConn.open) return setMobileStatus("Not connected. Enter the PIN and tap Connect.");
    if (video.videoWidth === 0) return setMobileStatus("Camera is not ready.");
    if (Date.now() < sendingUntil) return;

    // Keep the original camera aspect ratio, but cap transfer size for reliable WebRTC delivery.
    const maxSide = 3200;
    const k = Math.min(1, maxSide / Math.max(video.videoWidth, video.videoHeight));
    const fullCanvas = document.createElement('canvas');
    fullCanvas.width = Math.max(1, Math.round(video.videoWidth * k));
    fullCanvas.height = Math.max(1, Math.round(video.videoHeight * k));
    fullCanvas.getContext('2d').drawImage(video, 0, 0, fullCanvas.width, fullCanvas.height);

    const blob = await new Promise(resolve => fullCanvas.toBlob(resolve, 'image/jpeg', 0.90));
    if (!blob) return setMobileStatus("Could not create photo.");
    const buffer = await blob.arrayBuffer();

    sendingUntil = Date.now() + 30000;
    setMobileStatus("Sending photo to PC… 0%", true);

    // DataChannel messages are kept small to avoid browser/WebRTC message-size failures.
    const CHUNK = 64 * 1024;
    mobileConn.send({
        type: 'photo_start',
        mime: blob.type,
        total: buffer.byteLength,
        width: fullCanvas.width,
        height: fullCanvas.height
    });

    for (let offset = 0; offset < buffer.byteLength; offset += CHUNK) {
        if (!mobileConn || !mobileConn.open) {
            setMobileStatus("Connection lost while sending.");
            return;
        }
        const end = Math.min(offset + CHUNK, buffer.byteLength);
        mobileConn.send({ type: 'photo_chunk', chunk: buffer.slice(offset, end) });
        const pct = Math.round(end / buffer.byteLength * 100);
        if (pct % 10 === 0 || end === buffer.byteLength) setMobileStatus(`Sending photo… ${pct}%`, true);
        // Yield so the browser can flush the data channel.
        await new Promise(r => setTimeout(r, 0));
    }
}

$('mobileShutterBtn').addEventListener('click', captureAndSendFullPhoto);

// Auto-detect URL ?pin=XXXXXX for instant QR launch
const urlParams = new URLSearchParams(window.location.search);
if (urlParams.has('pin')) {
    switchMode('mobile');
    $('mobilePinInput').value = urlParams.get('pin').toUpperCase();
    setTimeout(connectToPC, 600);
}


// --- PC / LAPTOP WEBCAM ---
let webcamStream = null;
let webcamDevices = [];

function setWebcamStatus(text, ok = false) {
    const el = $('webcamStatus');
    if (!el) return;
    el.textContent = text;
    el.style.color = ok ? '#34d399' : '#38bdf8';
}

async function listWebcams() {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        webcamDevices = devices.filter(d => d.kind === 'videoinput');
        const select = $('webcamSelect');
        if (!select) return;
        const current = select.value;
        select.innerHTML = '';
        webcamDevices.forEach((d, i) => {
            const option = document.createElement('option');
            option.value = d.deviceId;
            option.textContent = d.label || `Camera ${i + 1}`;
            select.appendChild(option);
        });
        if (current && webcamDevices.some(d => d.deviceId === current)) select.value = current;
    } catch (e) {
        console.warn('Could not enumerate cameras', e);
    }
}

async function stopWebcam() {
    if (webcamStream) webcamStream.getTracks().forEach(t => t.stop());
    webcamStream = null;
    const video = $('webcamVideo');
    if (video) video.srcObject = null;
    $('captureWebcamBtn').disabled = true;
    $('stopWebcamBtn').disabled = true;
    $('startWebcamBtn').disabled = false;
    setWebcamStatus('Camera off');
}

async function startWebcam() {
    await stopWebcam();
    if (!navigator.mediaDevices?.getUserMedia) {
        return setWebcamStatus('Camera API unavailable. Open the GitHub Pages HTTPS URL in Chrome/Edge.');
    }
    try {
        const deviceId = $('webcamSelect').value;
        const constraints = {
            audio: false,
            video: deviceId ? {
                deviceId: { exact: deviceId },
                width: { ideal: 3840 },
                height: { ideal: 2160 }
            } : {
                width: { ideal: 3840 },
                height: { ideal: 2160 },
                facingMode: 'environment'
            }
        };
        webcamStream = await navigator.mediaDevices.getUserMedia(constraints);
        $('webcamVideo').srcObject = webcamStream;
        await $('webcamVideo').play().catch(() => {});
        $('captureWebcamBtn').disabled = false;
        $('stopWebcamBtn').disabled = false;
        $('startWebcamBtn').disabled = true;
        await listWebcams();
        setWebcamStatus('Camera ready', true);
    } catch (err) {
        console.error(err);
        setWebcamStatus(err.name === 'NotAllowedError'
            ? 'Camera permission denied. Allow camera access and try again.'
            : 'Could not open this camera.');
    }
}

function captureFromWebcam() {
    const video = $('webcamVideo');
    if (!webcamStream || !video.videoWidth) return setWebcamStatus('Start the camera first.');
    const c = document.createElement('canvas');
    c.width = video.videoWidth;
    c.height = video.videoHeight;
    c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
    loadPhotoIntoCanvas(c.toDataURL('image/jpeg', 0.95));
    setWebcamStatus(`Captured ${c.width} × ${c.height}`, true);
}

$('webcamBtn').addEventListener('click', async () => {
    const panel = $('webcamPanel');
    panel.hidden = !panel.hidden;
    if (!panel.hidden) {
        await listWebcams();
        await startWebcam();
        panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } else {
        await stopWebcam();
    }
});
$('startWebcamBtn').addEventListener('click', startWebcam);
$('captureWebcamBtn').addEventListener('click', captureFromWebcam);
$('stopWebcamBtn').addEventListener('click', stopWebcam);
$('webcamSelect').addEventListener('change', startWebcam);

// --- IMAGE LOADING & INTERACTIVE FRAMING ---
function loadPhotoIntoCanvas(dataUrl) {
    const img = new Image();
    img.onload = () => {
        const k = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
        sourceCanvas.width = Math.round(img.width * k);
        sourceCanvas.height = Math.round(img.height * k);
        const sctx = sourceCanvas.getContext('2d');
        sctx.fillStyle = '#fff'; // transparent PNGs become white, not black
        sctx.fillRect(0, 0, sourceCanvas.width, sourceCanvas.height);
        sctx.drawImage(img, 0, 0, sourceCanvas.width, sourceCanvas.height);
        imageLoaded = true;
        clearResult();
        setupCanvas();
        checkEnableButtons();
        if (cvReady) autoDetectCorners();
    };
    img.onerror = () => alert("This image format could not be opened. Please use JPG or PNG.");
    img.src = dataUrl;
}

$('imageInput').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => loadPhotoIntoCanvas(ev.target.result);
    reader.readAsDataURL(file);
    e.target.value = ''; // allow selecting the same file again
});

function clearResult() {
    hasResult = false;
    outputCanvas.removeAttribute('style');
    outputCanvas.getContext('2d').clearRect(0, 0, outputCanvas.width, outputCanvas.height);
    $('downloadPngBtn').disabled = true;
    $('addPageBtn').disabled = true;
    updatePageButtons();
    setStatus("Ready");
}

function setupCanvas(newPoints) {
    scale = Math.min(1, DISPLAY_MAX / Math.max(sourceCanvas.width, sourceCanvas.height));
    inputCanvas.width = Math.round(sourceCanvas.width * scale);
    inputCanvas.height = Math.round(sourceCanvas.height * scale);
    $('imgDimText').innerText = `${sourceCanvas.width} × ${sourceCanvas.height} px`;
    points = newPoints || insetCorners(Math.min(inputCanvas.width, inputCanvas.height) * 0.06);
    fitCanvas(inputCanvas);
    drawOverlay();
}

function insetCorners(pad) {
    const w = inputCanvas.width;
    const h = inputCanvas.height;
    return [
        { x: pad, y: pad },
        { x: w - pad, y: pad },
        { x: w - pad, y: h - pad },
        { x: pad, y: h - pad }
    ];
}

// Order as top-left, top-right, bottom-right, bottom-left
function orderCorners(pts) {
    const cx = pts.reduce((a, p) => a + p.x, 0) / 4;
    const cy = pts.reduce((a, p) => a + p.y, 0) / 4;
    const sorted = [...pts].sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
    let first = 0;
    sorted.forEach((p, i) => { if (p.x + p.y < sorted[first].x + sorted[first].y) first = i; });
    return sorted.map((_, i) => sorted[(first + i) % 4]);
}

function isConvexQuad(p) {
    const turns = p.map((a, i) => {
        const b = p[(i + 1) % 4], c = p[(i + 2) % 4];
        return Math.sign((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x));
    });
    return turns.every(t => t !== 0 && t === turns[0]);
}

function autoDetectCorners() {
    if (!cvReady || !imageLoaded) return false;
    const k = Math.min(1, 800 / Math.max(sourceCanvas.width, sourceCanvas.height));
    const small = document.createElement('canvas');
    small.width = Math.round(sourceCanvas.width * k);
    small.height = Math.round(sourceCanvas.height * k);
    small.getContext('2d').drawImage(sourceCanvas, 0, 0, small.width, small.height);

    const mats = [];
    const keep = (m) => { mats.push(m); return m; };
    let best = null;
    try {
        const src = keep(cv.imread(small));
        const gray = keep(new cv.Mat());
        cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
        cv.GaussianBlur(gray, gray, new cv.Size(5, 5), 0);
        const edges = keep(new cv.Mat());
        const kernel = keep(cv.Mat.ones(3, 3, cv.CV_8U));
        const imageArea = small.width * small.height;
        let bestArea = imageArea * 0.2;

        // Two attempts: edge based, then brightness based
        for (const method of ['edges', 'threshold']) {
            if (method === 'edges') {
                cv.Canny(gray, edges, 50, 150);
                cv.dilate(edges, edges, kernel);
            } else {
                cv.threshold(gray, edges, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU);
            }
            const contours = keep(new cv.MatVector());
            const hierarchy = keep(new cv.Mat());
            cv.findContours(edges, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
            for (let i = 0; i < contours.size(); i++) {
                const c = contours.get(i);
                const approx = new cv.Mat();
                cv.approxPolyDP(c, approx, 0.02 * cv.arcLength(c, true), true);
                const area = Math.abs(cv.contourArea(approx));
                if (approx.rows === 4 && area > bestArea && area < imageArea * 0.98 && cv.isContourConvex(approx)) {
                    bestArea = area;
                    best = [0, 1, 2, 3].map(j => ({
                        x: approx.data32S[j * 2] / k * scale,
                        y: approx.data32S[j * 2 + 1] / k * scale
                    }));
                }
                approx.delete(); c.delete();
            }
            if (best) break;
        }
    } catch (err) {
        console.error(err);
    } finally {
        mats.forEach(m => m.delete());
    }

    if (best) {
        points = orderCorners(best);
        drawOverlay();
        setStatus("Corners detected. Check and scan.");
    } else {
        setStatus("Corners not found. Adjust manually.");
    }
    return !!best;
}

$('autoDetectBtn').addEventListener('click', autoDetectCorners);

$('resetBtn').addEventListener('click', () => {
    points = insetCorners(0);
    drawOverlay();
});

$('rotateBtn').addEventListener('click', () => {
    const rotated = document.createElement('canvas');
    rotated.width = sourceCanvas.height;
    rotated.height = sourceCanvas.width;
    const rctx = rotated.getContext('2d');
    rctx.translate(rotated.width, 0);
    rctx.rotate(Math.PI / 2);
    rctx.drawImage(sourceCanvas, 0, 0);

    const oldScale = scale;
    const imagePoints = points.map(p => ({ x: sourceCanvas.height - p.y / oldScale, y: p.x / oldScale }));
    sourceCanvas = rotated;
    clearResult();
    const newScale = Math.min(1, DISPLAY_MAX / Math.max(sourceCanvas.width, sourceCanvas.height));
    setupCanvas(orderCorners(imagePoints.map(p => ({ x: p.x * newScale, y: p.y * newScale }))));
});

function getEdgeMidpoints() {
    return [
        { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 },
        { x: (points[1].x + points[2].x) / 2, y: (points[1].y + points[2].y) / 2 },
        { x: (points[2].x + points[3].x) / 2, y: (points[2].y + points[3].y) / 2 },
        { x: (points[3].x + points[0].x) / 2, y: (points[3].y + points[0].y) / 2 }
    ];
}

// --- SCREEN FITTING ---
let fillWidth = false;

// Enlarge or shrink a canvas to use all the space of its pane, keeping its shape
function fitCanvas(canvas) {
    const box = canvas.parentElement;
    if (!box.clientWidth) return; // pane hidden
    let k = box.clientWidth / canvas.width;
    if (!fillWidth) k = Math.min(k, box.clientHeight / canvas.height);
    canvas.style.width = `${Math.floor(canvas.width * k)}px`;
    canvas.style.height = `${Math.floor(canvas.height * k)}px`;
}

function refitAll() {
    if (imageLoaded) {
        fitCanvas(inputCanvas);
        drawOverlay();
    }
    if (hasResult) fitCanvas(outputCanvas);
}

function applyView() {
    const mode = $('viewSelect').value;
    const workspace = document.querySelector('.workspace');
    fillWidth = $('fillWidthCheck').checked;
    workspace.dataset.view = mode;
    workspace.classList.toggle('fill-width', fillWidth);
    refitAll();
}

$('viewSelect').addEventListener('change', applyView);
$('fillWidthCheck').addEventListener('change', applyView);

// Canvas pixels per on-screen pixel, so handles stay finger-sized on small screens
function displayRatio() {
    const w = inputCanvas.getBoundingClientRect().width;
    return w ? inputCanvas.width / w : 1;
}

function drawOverlay() {
    const r = displayRatio();
    ctx.clearRect(0, 0, inputCanvas.width, inputCanvas.height);
    ctx.drawImage(sourceCanvas, 0, 0, inputCanvas.width, inputCanvas.height);

    // Dim area outside polygon
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.beginPath();
    ctx.rect(0, 0, inputCanvas.width, inputCanvas.height);
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 3; i >= 0; i--) ctx.lineTo(points[i].x, points[i].y);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Green boundary lines
    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 2.5 * r;
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < 4; i++) ctx.lineTo(points[i].x, points[i].y);
    ctx.closePath();
    ctx.stroke();

    // Blue Edge Midpoint Handles (single-axis shift)
    getEdgeMidpoints().forEach(m => {
        ctx.fillStyle = '#3b82f6';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2 * r;
        ctx.beginPath();
        ctx.arc(m.x, m.y, 7 * r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
    });

    // Red Corner Handles
    points.forEach(p => {
        ctx.fillStyle = '#ef4444';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2 * r;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 9 * r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
    });
}

function updateLoupe(canvasX, canvasY) {
    loupeCanvas.style.display = 'block';
    // Keep the loupe on the opposite side of the corner being dragged
    const onRight = canvasX > inputCanvas.width / 2;
    loupeCanvas.style.left = onRight ? '12px' : 'auto';
    loupeCanvas.style.right = onRight ? 'auto' : '12px';
    const origX = canvasX / scale;
    const origY = canvasY / scale;
    const zoomSize = 80;

    loupeCtx.clearRect(0, 0, 120, 120);
    loupeCtx.drawImage(
        sourceCanvas,
        origX - zoomSize / 2, origY - zoomSize / 2, zoomSize, zoomSize,
        0, 0, 120, 120
    );
    loupeCtx.strokeStyle = '#ef4444';
    loupeCtx.lineWidth = 1.5;
    loupeCtx.beginPath();
    loupeCtx.moveTo(60, 0); loupeCtx.lineTo(60, 120);
    loupeCtx.moveTo(0, 60); loupeCtx.lineTo(120, 60);
    loupeCtx.stroke();
}

function getPointerPos(e) {
    const rect = inputCanvas.getBoundingClientRect();
    const scaleX = inputCanvas.width / rect.width;
    const scaleY = inputCanvas.height / rect.height;
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;
    return { x: (clientX - rect.left) * scaleX, y: (clientY - rect.top) * scaleY };
}

function handleStart(e) {
    if (!imageLoaded) return;
    const pos = getPointerPos(e);
    const reach = 22 * displayRatio();
    const nearest = (list) => {
        let index = -1, best = reach;
        list.forEach((p, i) => {
            const d = Math.hypot(p.x - pos.x, p.y - pos.y);
            if (d < best) { best = d; index = i; }
        });
        return index;
    };
    let i = nearest(points);
    if (i >= 0) {
        dragState = { type: 'corner', index: i, lastPos: pos };
        updateLoupe(points[i].x, points[i].y);
        return;
    }
    i = nearest(getEdgeMidpoints());
    if (i >= 0) dragState = { type: 'edge', index: i, lastPos: pos };
}

function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
}

function handleMove(e) {
    if (!dragState) return;
    e.preventDefault();
    const pos = getPointerPos(e);

    if (dragState.type === 'corner') {
        points[dragState.index] = {
            x: clamp(pos.x, 0, inputCanvas.width),
            y: clamp(pos.y, 0, inputCanvas.height)
        };
        updateLoupe(points[dragState.index].x, points[dragState.index].y);
    } else if (dragState.type === 'edge') {
        const idx1 = dragState.index;
        const idx2 = (dragState.index + 1) % 4;
        let dx = pos.x - dragState.lastPos.x;
        let dy = pos.y - dragState.lastPos.y;

        const minX = Math.min(points[idx1].x, points[idx2].x);
        const maxX = Math.max(points[idx1].x, points[idx2].x);
        const minY = Math.min(points[idx1].y, points[idx2].y);
        const maxY = Math.max(points[idx1].y, points[idx2].y);

        // Top/bottom edge handles (0, 2) move only along Y; right/left (1, 3) only along X
        const isHorizontalEdge = dragState.index % 2 === 0;
        dx = isHorizontalEdge ? 0 : clamp(dx, -minX, inputCanvas.width - maxX);
        dy = isHorizontalEdge ? clamp(dy, -minY, inputCanvas.height - maxY) : 0;

        points[idx1].x += dx; points[idx1].y += dy;
        points[idx2].x += dx; points[idx2].y += dy;
        dragState.lastPos = pos;
    }
    drawOverlay();
}

function handleEnd() {
    if (dragState) {
        points = orderCorners(points);
        drawOverlay();
    }
    dragState = null;
    loupeCanvas.style.display = 'none';
}

inputCanvas.addEventListener('mousedown', handleStart);
inputCanvas.addEventListener('mousemove', handleMove);
window.addEventListener('mouseup', handleEnd);
inputCanvas.addEventListener('touchstart', handleStart, { passive: false });
inputCanvas.addEventListener('touchmove', handleMove, { passive: false });
window.addEventListener('touchend', handleEnd);
window.addEventListener('touchcancel', handleEnd);
window.addEventListener('resize', refitAll);
$('tabDesktop').addEventListener('click', refitAll);

// --- RECEIVE FOLDER ("send to PC"): load photos that any transfer app saves into a folder ---
let inboxDir = null;
let inboxTimer = null;
let inboxSeen = new Set();
let inboxSizes = new Map();
let inboxQueue = [];
let currentDone = true; // false while a received photo is still waiting to be saved

function openPhotoFile(file) {
    const url = URL.createObjectURL(file);
    currentDone = false;
    switchMode('desktop');
    loadPhotoIntoCanvas(url);
}

function updateInbox() {
    const n = inboxQueue.length;
    $('nextPhotoBtn').hidden = n === 0;
    $('nextPhotoBtn').innerText = `Next Photo (${n})`;
}

function receivePhoto(file) {
    if (currentDone && !inboxQueue.length) openPhotoFile(file);
    else inboxQueue.push(file);
    updateInbox();
}

$('nextPhotoBtn').addEventListener('click', () => {
    if (inboxQueue.length) openPhotoFile(inboxQueue.shift());
    updateInbox();
});

async function listImages(dir) {
    const files = [];
    for await (const entry of dir.values()) {
        if (entry.kind === 'file' && /\.(jpe?g|png|webp|bmp)$/i.test(entry.name)) {
            try { files.push(await entry.getFile()); } catch (err) { /* still being written */ }
        }
    }
    return files.sort((a, b) => a.lastModified - b.lastModified);
}

const fileKey = (f) => `${f.name}|${f.size}|${f.lastModified}`;

async function scanInbox(dir) {
    if (dir !== inboxDir) return;
    try {
        for (const file of await listImages(dir)) {
            const key = fileKey(file);
            if (dir !== inboxDir || inboxSeen.has(key) || !file.size) continue;
            if (inboxSizes.get(file.name) !== key) { // wait until the file stops changing
                inboxSizes.set(file.name, key);
                continue;
            }
            inboxSeen.add(key);
            receivePhoto(file);
        }
        $('inboxStatus').innerText = `Watching: ${dir.name}`;
    } catch (err) {
        $('inboxStatus').innerText = "Cannot read folder. Choose it again.";
    }
    if (dir === inboxDir) inboxTimer = setTimeout(() => scanInbox(dir), 1500);
}

$('inboxBtn').addEventListener('click', async () => {
    if (!window.showDirectoryPicker) return alert("Receive Folder works in Chrome or Edge on a computer. You can also drag a photo onto this page.");
    try {
        const dir = await window.showDirectoryPicker({ id: 'proscan-inbox' });
        const existing = await listImages(dir); // photos already there are ignored
        clearTimeout(inboxTimer);
        inboxDir = dir;
        inboxSeen = new Set(existing.map(fileKey));
        inboxSizes = new Map();
        inboxQueue = [];
        updateInbox();
        scanInbox(dir);
    } catch (err) {
        if (err.name !== 'AbortError') alert("Could not open that folder. Create a new folder such as ProScan-Inbox and choose it.");
    }
});

// Drag and drop, or paste (Ctrl+V)
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
    e.preventDefault();
    const files = [...e.dataTransfer.files].filter(f => f.type.startsWith('image/'));
    if (!files.length) return;
    openPhotoFile(files.shift());
    inboxQueue.push(...files);
    updateInbox();
});
window.addEventListener('paste', (e) => {
    const file = [...e.clipboardData.files].find(f => f.type.startsWith('image/'));
    if (file) openPhotoFile(file);
});

// --- IMAGE PROCESSING ENGINE ---
let sliderTimer = null;
contrastSlider.addEventListener('input', () => {
    contrastVal.innerText = contrastSlider.value;
    clearTimeout(sliderTimer);
    if (hasResult && lastMode !== 'bw') sliderTimer = setTimeout(() => processDocument(lastMode), 200);
});

function processDocument(mode) {
    if (!cvReady || !imageLoaded) return;
    if (!isConvexQuad(points)) return setStatus("Invalid frame: corners must form a four-sided shape.");
    lastMode = mode;
    setStatus("Processing...");
    const imagePoints = points.map(p => ({ x: p.x / scale, y: p.y / scale }));
    const source = sourceCanvas;

    setTimeout(() => {
        const mats = [];
        const keep = (m) => { mats.push(m); return m; };
        try {
            const [tl, tr, br, bl] = imagePoints;
            const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
            const outW = Math.max(1, Math.round(Math.max(dist(tl, tr), dist(bl, br))));
            const outH = Math.max(1, Math.round(Math.max(dist(tl, bl), dist(tr, br))));

            const src = keep(cv.imread(source));
            const srcCoords = keep(cv.matFromArray(4, 1, cv.CV_32FC2, imagePoints.flatMap(p => [p.x, p.y])));
            const dstCoords = keep(cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, outW, 0, outW, outH, 0, outH]));
            const M = keep(cv.getPerspectiveTransform(srcCoords, dstCoords));
            const warped = keep(new cv.Mat());
            cv.warpPerspective(src, warped, M, new cv.Size(outW, outH), cv.INTER_CUBIC, cv.BORDER_REPLICATE, new cv.Scalar());

            const gray = keep(new cv.Mat());
            cv.cvtColor(warped, gray, cv.COLOR_RGBA2GRAY);

            // Estimate paper lighting on a reduced copy (much faster on large photos)
            const k = Math.min(1, 1000 / Math.max(outW, outH));
            const small = keep(new cv.Mat());
            cv.resize(gray, small, new cv.Size(Math.max(1, Math.round(outW * k)), Math.max(1, Math.round(outH * k))), 0, 0, cv.INTER_AREA);
            const kSize = Math.max(31, Math.floor(Math.min(small.cols, small.rows) / 15)) | 1;
            cv.GaussianBlur(small, small, new cv.Size(kSize, kSize), 0);
            const bg = keep(new cv.Mat());
            cv.resize(small, bg, new cv.Size(outW, outH), 0, 0, cv.INTER_LINEAR);

            const finalOutput = keep(new cv.Mat());
            const alpha = parseFloat(contrastSlider.value);

            if (mode === 'color') {
                // Divide R, G, B by the same lighting estimate so hues are preserved
                const rgb = keep(new cv.Mat());
                cv.cvtColor(warped, rgb, cv.COLOR_RGBA2RGB);
                const bg3 = keep(new cv.Mat());
                cv.cvtColor(bg, bg3, cv.COLOR_GRAY2RGB);
                const flat = keep(new cv.Mat());
                cv.divide(rgb, bg3, flat, 235.0);
                const a = 1 + (alpha - 1) * 0.4;
                flat.convertTo(finalOutput, -1, a, 255 * (1 - a) + 8);
            } else {
                const normalized = keep(new cv.Mat());
                cv.divide(gray, bg, normalized, 255.0);
                if (mode === 'crisp') {
                    const blurred = keep(new cv.Mat());
                    const sharpened = keep(new cv.Mat());
                    cv.GaussianBlur(normalized, blurred, new cv.Size(0, 0), 1.5);
                    cv.addWeighted(normalized, 1.6, blurred, -0.6, 0, sharpened);
                    sharpened.convertTo(finalOutput, -1, alpha, 255 * (1 - alpha) + 15);
                } else {
                    cv.threshold(normalized, finalOutput, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU);
                }
            }

            cv.imshow('outputCanvas', finalOutput);
            hasResult = true;
            fitCanvas(outputCanvas);
            $('downloadPngBtn').disabled = false;
            $('addPageBtn').disabled = false;
            updatePageButtons();
            setStatus(`Done (${outW}×${outH})`);
        } catch (err) {
            console.error(err);
            setStatus("Processing failed. Try a smaller image or adjust corners.");
        } finally {
            mats.forEach(m => m.delete());
        }
    }, 30);
}

$('crispScanBtn').addEventListener('click', () => processDocument('crisp'));
$('colorScanBtn').addEventListener('click', () => processDocument('color'));
$('bwScanBtn').addEventListener('click', () => processDocument('bw'));

// --- DOWNLOAD PNG & PDF ---
function fileStamp() {
    const d = new Date();
    const two = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
}

$('downloadPngBtn').addEventListener('click', () => {
    currentDone = true;
    outputCanvas.toBlob((blob) => {
        const link = document.createElement('a');
        link.download = `ProScan-${fileStamp()}.png`;
        link.href = URL.createObjectURL(blob);
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }, 'image/png');
});

function currentPage() {
    return { data: outputCanvas.toDataURL('image/jpeg', 0.92), w: outputCanvas.width, h: outputCanvas.height };
}

function updatePageButtons() {
    const n = pages.length;
    $('downloadPdfBtn').innerText = n ? `Save PDF (${n} page${n > 1 ? 's' : ''})` : 'Save PDF';
    $('downloadPdfBtn').disabled = !(n || hasResult);
    $('clearPagesBtn').hidden = n === 0;
}

$('addPageBtn').addEventListener('click', () => {
    pages.push(currentPage());
    currentDone = true;
    updatePageButtons();
    setStatus(`Page ${pages.length} added`);
});

$('clearPagesBtn').addEventListener('click', () => {
    if (!confirm(`Remove all ${pages.length} added page(s)?`)) return;
    pages = [];
    updatePageButtons();
});

$('downloadPdfBtn').addEventListener('click', () => {
    if (!window.jspdf) return alert("PDF library not loaded. Check internet and reload.");
    const { jsPDF } = window.jspdf;
    const size = $('pageSizeSelect').value;
    let pdf = null;

    (pages.length ? pages : [currentPage()]).forEach((page) => {
        const orientation = page.w > page.h ? 'l' : 'p';
        const format = size === 'fit' ? [page.w * 0.48, page.h * 0.48] : size; // 0.48 pt/px = 150 dpi
        if (!pdf) pdf = new jsPDF({ orientation, unit: 'pt', format });
        else pdf.addPage(format, orientation);

        const pw = pdf.internal.pageSize.getWidth();
        const ph = pdf.internal.pageSize.getHeight();
        const margin = size === 'fit' ? 0 : 18;
        const k = Math.min((pw - 2 * margin) / page.w, (ph - 2 * margin) / page.h);
        pdf.addImage(page.data, 'JPEG', (pw - page.w * k) / 2, (ph - page.h * k) / 2, page.w * k, page.h * k);
    });
    pdf.save(`ProScan-${fileStamp()}.pdf`);
    currentDone = true;
});

window.addEventListener('beforeunload', (e) => {
    if (pages.length) { e.preventDefault(); e.returnValue = ''; }
});

/* ProScan LAN / USB camera bridge */
(function(){
  const $ = id => document.getElementById(id);
  const status = $("cameraStatus");
  const preview = $("pcCameraPreview");
  let stream = null;
  function setStatus(msg){ if(status) status.textContent = msg; }

  async function connectCamera(){
    try{
      if(stream) stream.getTracks().forEach(t => t.stop());
      stream = await navigator.mediaDevices.getUserMedia({
        video:{facingMode:{ideal:"environment"}, width:{ideal:1920}, height:{ideal:1080}},
        audio:false
      });
      if(preview){ preview.hidden=false; preview.srcObject=stream; }
      setStatus("Camera connected.");
      window.dispatchEvent(new CustomEvent("proscan-camera-ready",{detail:{stream}}));
    }catch(e){ setStatus("Camera access failed: " + (e.message || e)); }
  }

  function openLanCamera(){
    const host = location.hostname || "localhost";
    const port = location.port ? ":" + location.port : "";
    const url = location.protocol + "//" + host + port + "/?camera=1";
    const area = $("lanQrArea");
    if(area){
      area.innerHTML = '<div class="lan-url"><strong>Phone URL:</strong><br><code>' +
        url.replace(/</g,"&lt;") +
        '</code><br><button id="copyLanUrl">Copy URL</button></div>' +
        '<div class="lan-help">For the local PC server, replace <b>localhost</b> with the PC LAN IP, e.g. <code>192.168.1.20:8000</code>.</div>';
      $("copyLanUrl")?.addEventListener("click", async()=>{
        try{ await navigator.clipboard.writeText(url); setStatus("LAN camera URL copied."); }
        catch{ setStatus("Copy failed; open the address manually."); }
      });
    }
    setStatus("Open the phone URL while both devices are on the same LAN.");
  }

  $("usbCameraBtn")?.addEventListener("click", connectCamera);
  $("lanCameraBtn")?.addEventListener("click", openLanCamera);

  if(new URLSearchParams(location.search).get("camera")==="1"){
    document.documentElement.classList.add("phone-camera-mode");
    window.addEventListener("load", async()=>{
      try{
        const s = await navigator.mediaDevices.getUserMedia({
          video:{facingMode:{ideal:"environment"}, width:{ideal:1920}, height:{ideal:1080}},
          audio:false
        });
        let v = document.getElementById("phoneCameraVideo");
        if(!v){
          v = document.createElement("video");
          v.id="phoneCameraVideo"; v.autoplay=true; v.playsInline=true;
          v.style.cssText="width:100%;max-height:70vh;object-fit:contain;background:#000";
          document.body.prepend(v);
        }
        v.srcObject=s;
        setStatus("Phone rear camera ready.");
      }catch(e){ setStatus("Phone camera permission failed: " + (e.message || e)); }
    });
  }
})();
