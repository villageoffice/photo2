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
    if (imageLoaded) autoProcess();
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
    if (mode === 'mobile') startPhoneLink();
}

Object.keys(views).forEach(name => views[name].tab.addEventListener('click', () => switchMode(name)));
$('tabDesktop').addEventListener('click', () => { if (!pcLink) startPcLink(); });

// --- AUTOMATIC PHONE LINK ---
// One QR scan pairs the phone with this PC and both remember it.
// Photos go directly (WebRTC) when the network allows it, otherwise through the
// ntfy.sh internet relay, encrypted with a key that only these two devices hold.
const RELAY = 'https://ntfy.sh';
const RELAY_LIMIT = 1900000; // ntfy.sh free attachment limit is 2 MB
const isPhone = window.matchMedia('(pointer: coarse)').matches;

const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private window */ } }
};

const toB64 = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64 = (text) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const randomId = () => toB64(crypto.getRandomValues(new Uint8Array(16)));
const validKey = (k) => /^[A-Za-z0-9_-]{22}$/.test(k || '');

async function makeLink(key) {
    const raw = fromB64(key);
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', raw));
    const topic = 'ps' + Array.from(hash.slice(0, 16), b => b.toString(16).padStart(2, '0')).join('');
    const aes = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
    return { key, topic, aes };
}

async function seal(link, blob) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, link.aes, await blob.arrayBuffer());
    return new Blob([iv, data]);
}

async function unseal(link, buffer) {
    const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buffer.slice(0, 12) }, link.aes, buffer.slice(12));
    return new Blob([data], { type: 'image/jpeg' });
}

// --- PC SIDE ---
let pcLink = null;
let pcPeer = null;
let relaySource = null;
let seenIds = [];
try { seenIds = JSON.parse(store.get('proscan-seen')) || []; } catch (e) { seenIds = []; }

function setPcStatus(text, ok) {
    const el = $('pcConnStatus');
    el.innerText = text;
    el.classList.toggle('ok', !!ok);
    $('linkState').innerText = ok ? '● Phone link ready' : '';
}

function firstTime(id) {
    if (seenIds.includes(id)) return false;
    seenIds = [...seenIds, id].slice(-60);
    store.set('proscan-seen', JSON.stringify(seenIds));
    return true;
}

function photoArrived(blob) {
    $('connectModal').style.display = 'none';
    receivePhoto(blob);
    setPcStatus("Photo received.", true);
}

async function startPcLink(newCode) {
    if (!window.isSecureContext || location.protocol === 'file:') {
        return setPcStatus("Open this app from its https website link to connect a phone.");
    }
    let key = newCode ? null : store.get('proscan-pc-key');
    if (!validKey(key)) key = randomId();
    store.set('proscan-pc-key', key);
    pcLink = await makeLink(key);

    const url = `${location.origin}${location.pathname}#link=${key}`;
    $('qrcode').innerHTML = '';
    if (typeof QRCode !== 'undefined') new QRCode($('qrcode'), { text: url, width: 200, height: 200, correctLevel: QRCode.CorrectLevel.M });
    else setPcStatus("QR library did not load. Check internet and reload.");

    listenRelay();
    listenDirect();
}

function listenRelay() {
    if (relaySource) relaySource.close();
    const link = pcLink;
    setPcStatus("Connecting...");
    relaySource = new EventSource(`${RELAY}/${link.topic}/sse?since=10m`);
    relaySource.onopen = () => setPcStatus("Ready. Scan the QR code with your phone.", true);
    relaySource.onerror = () => setPcStatus("Reconnecting... check the internet connection.");
    relaySource.onmessage = async (event) => {
        try {
            const msg = JSON.parse(event.data);
            const url = msg.attachment && msg.attachment.url;
            if (!url || !url.startsWith(RELAY + '/file/') || !firstTime(msg.id)) return;
            const res = await fetch(url);
            if (!res.ok) throw new Error(res.status);
            const photo = await unseal(link, await res.arrayBuffer());
            if (link !== pcLink) return;
            photoArrived(photo);
            fetch(`${RELAY}/${link.topic}ack`, { method: 'POST', body: msg.id }).catch(() => {});
        } catch (err) {
            console.error(err);
            setPcStatus("A photo could not be received. Send it again.");
        }
    };
}

function listenDirect() {
    if (pcPeer) pcPeer.destroy();
    pcPeer = null;
    if (typeof Peer === 'undefined') return; // the relay still works
    const peer = new Peer(pcLink.topic);
    pcPeer = peer;
    peer.on('error', (err) => console.warn('Direct link:', err.type));
    peer.on('disconnected', () => setTimeout(() => { if (!peer.destroyed) peer.reconnect(); }, 5000));
    peer.on('connection', (conn) => {
        conn.on('data', async (data) => {
            if (!data || data.type !== 'photo' || typeof data.image !== 'string' || !data.image.startsWith('data:image/')) return;
            conn.send({ type: 'received', id: data.id });
            if (firstTime(data.id)) photoArrived(await (await fetch(data.image)).blob());
        });
    });
}

$('openPhoneLinkBtn').addEventListener('click', () => { $('connectModal').style.display = 'flex'; });
$('closeModalBtn').addEventListener('click', () => { $('connectModal').style.display = 'none'; });
$('newCodeBtn').addEventListener('click', () => {
    if (confirm("Create a new code? Previously connected phones must scan again.")) startPcLink(true);
});

// --- PHONE SIDE ---
let phoneLink = null;
let scannedKey = null; // used when the browser cannot store the key
let phonePeer = null;
let phoneConn = null;
const ackWaiters = new Map();
let sendChain = Promise.resolve();

function setMobileStatus(text, ok) {
    const el = $('mobileConnStatus');
    el.innerText = text;
    el.classList.toggle('ok', !!ok);
}

function connectDirect() {
    if (!phoneLink || typeof Peer === 'undefined') return;
    if (phonePeer) phonePeer.destroy();
    const peer = new Peer();
    phonePeer = peer;
    peer.on('error', (err) => console.warn('Direct link:', err.type));
    peer.on('open', () => {
        const conn = peer.connect(phoneLink.topic, { reliable: true });
        phoneConn = conn;
        conn.on('data', (data) => {
            if (data && data.type === 'received' && ackWaiters.has(data.id)) ackWaiters.get(data.id)();
        });
    });
}

async function startPhoneLink() {
    const key = scannedKey || store.get('proscan-phone-key');
    const ready = validKey(key) && window.isSecureContext;
    $('phoneActions').hidden = !ready;
    if (!ready) return setMobileStatus("PC-യിൽ ഈ സൈറ്റ് തുറന്ന്, അവിടെ കാണുന്ന QR കോഡ് ഫോൺ ക്യാമറകൊണ്ട് സ്കാൻ ചെയ്യുക.");
    if (!phoneLink || phoneLink.key !== key) {
        phoneLink = await makeLink(key);
        connectDirect();
    }
    setMobileStatus("PC-യുമായി ജോടിയായി. ഫോട്ടോ എടുക്കാം.", true);
}

// Resize a photo to JPEG; step down until it fits within maxBytes
async function shrinkPhoto(file, maxBytes) {
    const url = URL.createObjectURL(file);
    try {
        const img = new Image();
        img.src = url;
        await img.decode();
        const canvas = document.createElement('canvas');
        for (const [side, quality] of [[4096, 0.92], [3200, 0.85], [2800, 0.8], [2400, 0.78], [2000, 0.75], [1600, 0.7], [1200, 0.65]]) {
            const k = Math.min(1, side / Math.max(img.width, img.height));
            canvas.width = Math.round(img.width * k);
            canvas.height = Math.round(img.height * k);
            canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
            const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
            if (blob.size <= maxBytes) return blob;
        }
        throw new Error('too large');
    } finally {
        URL.revokeObjectURL(url);
    }
}

const asDataUrl = (blob) => new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.readAsDataURL(blob);
});

function waitForAck(id, ms) {
    return new Promise((resolve) => {
        const done = (ok) => { clearTimeout(timer); ackWaiters.delete(id); resolve(ok); };
        const timer = setTimeout(() => done(false), ms);
        ackWaiters.set(id, () => done(true));
    });
}

async function sendViaRelay(blob) {
    const res = await fetch(`${RELAY}/${phoneLink.topic}?filename=photo.bin`, { method: 'PUT', body: await seal(phoneLink, blob) });
    if (res.status === 429 || res.status === 413) throw new Error('limit');
    if (!res.ok) throw new Error('relay ' + res.status);
    const id = (await res.json()).id;
    // wait for the PC to confirm
    for (let i = 0; i < 8; i++) {
        await new Promise(r => setTimeout(r, i < 3 ? 2000 : 5000));
        const poll = await fetch(`${RELAY}/${phoneLink.topic}ack/json?poll=1&since=10m`);
        if (poll.ok && (await poll.text()).includes(`"message":"${id}"`)) return true;
    }
    return false;
}

async function sendPhoto(file, label) {
    setMobileStatus(`${label} അയക്കുന്നു...`);
    try {
        if (phoneConn && phoneConn.open) {
            const id = randomId();
            const ack = waitForAck(id, 15000);
            phoneConn.send({ type: 'photo', id, image: await asDataUrl(await shrinkPhoto(file, 8e6)) });
            if (await ack) return setMobileStatus(`✅ ${label} PC-യിൽ എത്തി.`, true);
        }
        const confirmed = await sendViaRelay(await shrinkPhoto(file, RELAY_LIMIT));
        setMobileStatus(confirmed ? `✅ ${label} PC-യിൽ എത്തി.` : `${label} അയച്ചു, പക്ഷേ PC സ്ഥിരീകരിച്ചില്ല. PC-യിൽ സൈറ്റ് തുറന്നിട്ടുണ്ടോ എന്ന് നോക്കുക.`, confirmed);
    } catch (err) {
        console.error(err);
        setMobileStatus(err.message === 'limit'
            ? "ഇന്റർനെറ്റ് റിലേയുടെ സൗജന്യ പരിധി തീർന്നു. കുറച്ച് മണിക്കൂർ കഴിഞ്ഞ് ശ്രമിക്കുക."
            : "അയക്കാനായില്ല. ഇന്റർനെറ്റ് പരിശോധിച്ച് വീണ്ടും ശ്രമിക്കുക.");
    }
}

['phoneCamera', 'phoneGallery'].forEach(id => $(id).addEventListener('change', (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    files.forEach((file, i) => {
        sendChain = sendChain.then(() => sendPhoto(file, files.length > 1 ? `ഫോട്ടോ ${i + 1}/${files.length}` : 'ഫോട്ടോ'));
    });
}));

document.addEventListener('visibilitychange', () => {
    if (!document.hidden && phoneLink && !(phoneConn && phoneConn.open)) connectDirect();
});

// --- START ---
function startApp() {
    const match = location.hash.match(/^#link=([A-Za-z0-9_-]{22})$/);
    if (match) {
        scannedKey = match[1];
        store.set('proscan-phone-key', match[1]);
        store.set('proscan-role', 'phone');
        history.replaceState(null, '', location.pathname);
        switchMode('mobile');
    } else if (isPhone && store.get('proscan-role') === 'phone') {
        switchMode('mobile');
    } else if (!isPhone) {
        $('connectModal').style.display = 'flex';
        startPcLink();
    }
}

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
        if (cvReady) autoProcess();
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

function autoProcess() {
    if (!autoDetectCorners()) {
        points = insetCorners(0); // no paper edge found: use the whole photo
        drawOverlay();
    }
    if ($('autoScanCheck').checked) processDocument(lastMode);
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

// --- INCOMING PHOTOS: phone, drag and drop, paste ---
let inboxQueue = [];
let currentDone = true; // false while a received photo is still waiting to be saved or added

function openPhotoFile(file) {
    currentDone = false;
    switchMode('desktop');
    loadPhotoIntoCanvas(URL.createObjectURL(file));
}

function updateInbox() {
    const n = inboxQueue.length;
    $('nextPhotoBtn').hidden = n === 0;
    $('nextPhotoBtn').innerText = `Add Page & Next (${n})`;
}

function receivePhoto(file) {
    if (currentDone && !inboxQueue.length) openPhotoFile(file);
    else inboxQueue.push(file);
    updateInbox();
}

$('nextPhotoBtn').addEventListener('click', () => {
    if (!inboxQueue.length) return;
    if (!currentDone && hasResult) $('addPageBtn').click();
    openPhotoFile(inboxQueue.shift());
    updateInbox();
});

window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
    e.preventDefault();
    [...e.dataTransfer.files].filter(f => f.type.startsWith('image/')).forEach(receivePhoto);
});
window.addEventListener('paste', (e) => {
    const file = [...e.clipboardData.files].find(f => f.type.startsWith('image/'));
    if (file) receivePhoto(file);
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

startApp();
