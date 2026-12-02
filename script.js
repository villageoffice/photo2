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
    if (mode === 'mobile') {
        startPhoneLink();
        // try to start camera after a short delay so UI is visible
        setTimeout(startPhoneCamera, 300);
    } else {
        stopPhoneCamera();
    }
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
    co
... 
