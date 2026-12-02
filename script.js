// --- STATE VARIABLES ---
let cvReady = false;
let imageLoaded = false;
let imgElement = new Image();
let lastMode = 'crisp';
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

// --- OPENCV INITIALIZATION ---
function markCvReady() {
    if (cvReady) return;
    cvReady = true;
    cvStatus.innerText = "Engine Ready";
    cvStatus.classList.add('ready');
    checkEnableButtons();
}

var Module = { onRuntimeInitialized: markCvReady };
const checkCvInterval = setInterval(() => {
    if (typeof cv !== 'undefined' && cv.Mat) {
        markCvReady();
        clearInterval(checkCvInterval);
    }
}, 300);

function checkEnableButtons() {
    if (cvReady && imageLoaded) {
        document.getElementById('crispScanBtn').disabled = false;
        document.getElementById('bwScanBtn').disabled = false;
    }
}

// --- TAB / VIEW SWITCHING ---
const desktopView = document.getElementById('desktopView');
const mobileView = document.getElementById('mobileView');
const tabDesktop = document.getElementById('tabDesktop');
const tabMobile = document.getElementById('tabMobile');

function switchMode(mode) {
    if (mode === 'mobile') {
        desktopView.style.display = 'none';
        mobileView.style.display = 'flex';
        tabMobile.classList.add('active');
        tabDesktop.classList.remove('active');
        startMobileCamera();
    } else {
        mobileView.style.display = 'none';
        desktopView.style.display = 'block';
        tabDesktop.classList.add('active');
        tabMobile.classList.remove('active');
    }
}

tabDesktop.addEventListener('click', () => switchMode('desktop'));
tabMobile.addEventListener('click', () => switchMode('mobile'));

// Auto-detect URL ?pin=XXXX for instant QR launch
const urlParams = new URLSearchParams(window.location.search);
if (urlParams.has('pin')) {
    switchMode('mobile');
    document.getElementById('mobilePinInput').value = urlParams.get('pin').toUpperCase();
    setTimeout(() => connectToPC(), 600);
}

// --- PEERJS WI-FI CAMERA LINK (PC SIDE) ---
let pcPeer = null;
let pcConn = null;
let generatedPin = '';

document.getElementById('openPhoneLinkBtn').addEventListener('click', () => {
    document.getElementById('connectModal').style.display = 'flex';
    if (!pcPeer) initPcPeer();
});

document.getElementById('closeModalBtn').addEventListener('click', () => {
    document.getElementById('connectModal').style.display = 'none';
});

function initPcPeer() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    generatedPin = Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
    document.getElementById('pcPinDisplay').innerText = generatedPin;

    const joinUrl = `${window.location.origin}${window.location.pathname}?pin=${generatedPin}`;
    document.getElementById('qrcode').innerHTML = '';
    new QRCode(document.getElementById('qrcode'), { text: joinUrl, width: 150, height: 150 });

    pcPeer = new Peer('proscan-' + generatedPin);
    pcPeer.on('open', () => {
        document.getElementById('pcConnStatus').innerText = "Ready! Scan QR or enter PIN on phone.";
    });
    pcPeer.on('connection', (conn) => {
        pcConn = conn;
        const statusEl = document.getElementById('pcConnStatus');
        statusEl.innerText = "Phone Connected! Live feed active.";
        statusEl.style.setProperty('color', '#34d399', 'important');
        document.getElementById('liveFeedBox').style.display = 'block';

        conn.on('data', (data) => {
            if (data.type === 'preview') {
                document.getElementById('remotePreviewImg').src = data.image;
            } else if (data.type === 'full_photo') {
                loadPhotoIntoCanvas(data.image);
                document.getElementById('connectModal').style.display = 'none';
            }
        });
    });
}

document.getElementById('remoteCaptureBtn').addEventListener('click', () => {
    if (pcConn) {
        document.getElementById('pcConnStatus').innerText = "Capturing full-resolution photo...";
        pcConn.send({ type: 'trigger_capture' });
    }
});

// --- PEERJS WI-FI CAMERA LINK (MOBILE SIDE) ---
let mobilePeer = null;
let mobileConn = null;
let currentStream = null;
let useFrontCam = false;
let previewTimer = null;

async function startMobileCamera() {
    if (currentStream) {
        currentStream.getTracks().forEach(t => t.stop());
    }
    try {
        currentStream = await navigator.mediaDevices.getUserMedia({
            video: {
                facingMode: useFrontCam ? 'user' : 'environment',
                width: { ideal: 3840 },
                height: { ideal: 2160 }
            },
            audio: false
        });
        document.getElementById('mobileVideo').srcObject = currentStream;
    } catch (err) {
        document.getElementById('mobileConnStatus').innerText = "Camera access denied. Use HTTPS link.";
    }
}

document.getElementById('switchCamBtn').addEventListener('click', () => {
    useFrontCam = !useFrontCam;
    startMobileCamera();
});

function connectToPC() {
    const pin = document.getElementById('mobilePinInput').value.trim().toUpperCase();
    if (pin.length !== 4) return alert("Enter 4-character PIN");

    document.getElementById('mobileConnStatus').innerText = "Connecting to PC...";
    mobilePeer = new Peer();
    mobilePeer.on('open', () => {
        mobileConn = mobilePeer.connect('proscan-' + pin, { reliable: true });
        mobileConn.on('open', () => {
            const mStatus = document.getElementById('mobileConnStatus');
            mStatus.innerText = "Connected to PC!";
            mStatus.style.color = "#34d399";
            startStreamingPreview();
        });
        mobileConn.on('data', (data) => {
            if (data.type === 'trigger_capture') {
                captureAndSendFullPhoto();
            }
        });
    });
}

document.getElementById('mobileConnectBtn').addEventListener('click', connectToPC);

function startStreamingPreview() {
    if (previewTimer) clearInterval(previewTimer);
    const video = document.getElementById('mobileVideo');
    const pCanvas = document.createElement('canvas');
    const pCtx = pCanvas.getContext('2d');

    previewTimer = setInterval(() => {
        if (!mobileConn || !mobileConn.open || video.videoWidth === 0) return;
        pCanvas.width = 360;
        pCanvas.height = (video.videoHeight / video.videoWidth) * 360;
        pCtx.drawImage(video, 0, 0, pCanvas.width, pCanvas.height);
        mobileConn.send({ type: 'preview', image: pCanvas.toDataURL('image/jpeg', 0.5) });
    }, 350);
}

function captureAndSendFullPhoto() {
    const video = document.getElementById('mobileVideo');
    if (video.videoWidth === 0) return;
    const fullCanvas = document.createElement('canvas');
    fullCanvas.width = video.videoWidth;
    fullCanvas.height = video.videoHeight;
    fullCanvas.getContext('2d').drawImage(video, 0, 0);

    const highResData = fullCanvas.toDataURL('image/jpeg', 0.95);
    if (mobileConn && mobileConn.open) {
        document.getElementById('mobileConnStatus').innerText = "Sending full-res photo to PC...";
        mobileConn.send({ type: 'full_photo', image: highResData });
        setTimeout(() => {
            document.getElementById('mobileConnStatus').innerText = "Sent! Ready for next scan.";
        }, 1000);
    }
}

document.getElementById('mobileShutterBtn').addEventListener('click', captureAndSendFullPhoto);

// --- IMAGE LOADING & INTERACTIVE FRAMING ---
function loadPhotoIntoCanvas(dataUrl) {
    imgElement.onload = () => {
        imageLoaded = true;
        document.getElementById('imgDimText').innerText = `${imgElement.width} × ${imgElement.height} px`;
        setupCanvas();
        checkEnableButtons();
    };
    imgElement.src = dataUrl;
}

document.getElementById('imageInput').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => loadPhotoIntoCanvas(ev.target.result);
    reader.readAsDataURL(file);
});

function setupCanvas() {
    const maxWidth = 650;
    scale = imgElement.width > maxWidth ? maxWidth / imgElement.width : 1;
    inputCanvas.width = imgElement.width * scale;
    inputCanvas.height = imgElement.height * scale;

    const w = inputCanvas.width;
    const h = inputCanvas.height;
    const pad = 35;

    points = [
        { x: pad, y: pad },
        { x: w - pad, y: pad },
        { x: w - pad, y: h - pad },
        { x: pad, y: h - pad }
    ];
    drawOverlay();
}

function getEdgeMidpoints() {
    return [
        { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 },
        { x: (points[1].x + points[2].x) / 2, y: (points[1].y + points[2].y) / 2 },
        { x: (points[2].x + points[3].x) / 2, y: (points[2].y + points[3].y) / 2 },
        { x: (points[3].x + points[0].x) / 2, y: (points[3].y + points[0].y) / 2 }
    ];
}

function drawOverlay() {
    ctx.clearRect(0, 0, inputCanvas.width, inputCanvas.height);
    ctx.drawImage(imgElement, 0, 0, inputCanvas.width, inputCanvas.height);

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
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < 4; i++) ctx.lineTo(points[i].x, points[i].y);
    ctx.closePath();
    ctx.stroke();

    // Blue Edge Midpoint Handles (Parallel Shift)
    getEdgeMidpoints().forEach(m => {
        ctx.fillStyle = '#3b82f6';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(m.x, m.y, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
    });

    // Red Corner Handles
    points.forEach(p => {
        ctx.fillStyle = '#ef4444';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
    });
}

function updateLoupe(canvasX, canvasY) {
    loupeCanvas.style.display = 'block';
    const origX = canvasX / scale;
    const origY = canvasY / scale;
    const zoomSize = 80;

    loupeCtx.clearRect(0, 0, 120, 120);
    loupeCtx.drawImage(
        imgElement,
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
    for (let i = 0; i < 4; i++) {
        if (Math.hypot(points[i].x - pos.x, points[i].y - pos.y) < 20) {
            dragState = { type: 'corner', index: i, lastPos: pos };
            updateLoupe(points[i].x, points[i].y);
            return;
        }
    }
    const midpoints = getEdgeMidpoints();
    for (let i = 0; i < 4; i++) {
        if (Math.hypot(midpoints[i].x - pos.x, midpoints[i].y - pos.y) < 20) {
            dragState = { type: 'edge', index: i, lastPos: pos };
            return;
        }
    }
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

        dx = clamp(dx, -minX, inputCanvas.width - maxX);
        dy = clamp(dy, -minY, inputCanvas.height - maxY);

        points[idx1].x += dx; points[idx1].y += dy;
        points[idx2].x += dx; points[idx2].y += dy;
        dragState.lastPos = pos;
    }
    drawOverlay();
}

function handleEnd() {
    dragState = null;
    loupeCanvas.style.display = 'none';
}

inputCanvas.addEventListener('mousedown', handleStart);
inputCanvas.addEventListener('mousemove', handleMove);
window.addEventListener('mouseup', handleEnd);
inputCanvas.addEventListener('touchstart', handleStart, { passive: false });
inputCanvas.addEventListener('touchmove', handleMove, { passive: false });
window.addEventListener('touchend', handleEnd);

// --- IMAGE PROCESSING ENGINE ---
contrastSlider.addEventListener('input', () => {
    contrastVal.innerText = contrastSlider.value;
    if (!document.getElementById('crispScanBtn').disabled) processDocument(lastMode);
});

function processDocument(mode) {
    if (!cvReady) return;
    lastMode = mode;
    document.getElementById('scanStatusText').innerText = "Processing...";

    setTimeout(() => {
        let tempCanvas = document.createElement('canvas');
        tempCanvas.width = imgElement.width;
        tempCanvas.height = imgElement.height;
        tempCanvas.getContext('2d').drawImage(imgElement, 0, 0);
        
        let src = cv.imread(tempCanvas);
        let srcCoords = cv.matFromArray(4, 1, cv.CV_32FC2, [
            points[0].x / scale, points[0].y / scale,
            points[1].x / scale, points[1].y / scale,
            points[2].x / scale, points[2].y / scale,
            points[3].x / scale, points[3].y / scale
        ]);

        const widthTop = Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y) / scale;
        const widthBottom = Math.hypot(points[2].x - points[3].x, points[2].y - points[3].y) / scale;
        const maxWidth = Math.max(widthTop, widthBottom);

        const heightLeft = Math.hypot(points[3].x - points[0].x, points[3].y - points[0].y) / scale;
        const heightRight = Math.hypot(points[2].x - points[1].x, points[2].y - points[1].y) / scale;
        const maxHeight = Math.max(heightLeft, heightRight);

        let dstCoords = cv.matFromArray(4, 1, cv.CV_32FC2, [
            0, 0, maxWidth, 0, maxWidth, maxHeight, 0, maxHeight
        ]);

        let M = cv.getPerspectiveTransform(srcCoords, dstCoords);
        let warped = new cv.Mat();
        cv.warpPerspective(src, warped, M, new cv.Size(maxWidth, maxHeight), cv.INTER_CUBIC);

        let gray = new cv.Mat();
        cv.cvtColor(warped, gray, cv.COLOR_RGBA2GRAY);

        let bg = new cv.Mat();
        let kSize = Math.max(31, Math.floor(Math.min(maxWidth, maxHeight) / 15) | 1);
        cv.GaussianBlur(gray, bg, new cv.Size(kSize, kSize), 0);

        let normalized = new cv.Mat();
        cv.divide(gray, bg, normalized, 255.0);

        let finalOutput = new cv.Mat();

        if (mode === 'crisp') {
            let blurred = new cv.Mat();
            let sharpened = new cv.Mat();
            cv.GaussianBlur(normalized, blurred, new cv.Size(0, 0), 1.5);
            cv.addWeighted(normalized, 1.6, blurred, -0.6, 0, sharpened);

            let alpha = parseFloat(contrastSlider.value);
            let beta = 255 * (1 - alpha) + 15;
            sharpened.convertTo(finalOutput, -1, alpha, beta);

            blurred.delete();
            sharpened.delete();
        } else {
            cv.threshold(normalized, finalOutput, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU);
        }

        cv.imshow('outputCanvas', finalOutput);
        document.getElementById('downloadPngBtn').disabled = false;
        document.getElementById('downloadPdfBtn').disabled = false;
        document.getElementById('scanStatusText').innerText = `Done (${Math.round(maxWidth)}×${Math.round(maxHeight)})`;

        src.delete(); srcCoords.delete(); dstCoords.delete(); M.delete();
        warped.delete(); gray.delete(); bg.delete(); normalized.delete(); finalOutput.delete();
    }, 30);
}

document.getElementById('crispScanBtn').addEventListener('click', () => processDocument('crisp'));
document.getElementById('bwScanBtn').addEventListener('click', () => processDocument('bw'));

// --- DOWNLOAD PNG & PDF ---
document.getElementById('downloadPngBtn').addEventListener('click', () => {
    const link = document.createElement('a');
    link.download = 'ProScan-Document.png';
    link.href = outputCanvas.toDataURL('image/png');
    link.click();
});

document.getElementById('downloadPdfBtn').addEventListener('click', () => {
    const { jsPDF } = window.jspdf;
    const imgData = outputCanvas.toDataURL('image/jpeg', 0.95);
    const orientation = outputCanvas.width > outputCanvas.height ? 'l' : 'p';
    const pdf = new jsPDF({
        orientation: orientation,
        unit: 'px',
        format: [outputCanvas.width, outputCanvas.height]
    });
    pdf.addImage(imgData, 'JPEG', 0, 0, outputCanvas.width, outputCanvas.height);
    pdf.save('ProScan-Document.pdf');
});
