import wx from 'wx';

const STORAGE_KEY_RECORDS = 'pet_photo_postcards_v3';
const STORAGE_KEY_BACKEND = 'pet_photo_backend_url';
const STORAGE_KEY_TOKEN = 'pet_photo_backend_token';
const DEFAULT_BACKEND_URL = 'http://127.0.0.1:8788';

export function getBackendConfig() {
  let url = DEFAULT_BACKEND_URL;
  let token = '';
  try {
    const savedUrl = localStorage.getItem(STORAGE_KEY_BACKEND);
    if (savedUrl && /^https?:\/\//i.test(savedUrl)) url = savedUrl.replace(/\/+$/, '');
    token = localStorage.getItem(STORAGE_KEY_TOKEN) || '';
  } catch (_) {
    // Ignore storage unavailability.
  }
  return { url, token };
}

export function saveBackendConfig(url, token = '') {
  const cleanUrl = String(url || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(cleanUrl)) return false;
  try {
    localStorage.setItem(STORAGE_KEY_BACKEND, cleanUrl);
    localStorage.setItem(STORAGE_KEY_TOKEN, String(token || '').trim());
    return true;
  } catch (_) {
    return false;
  }
}

function buildHeaders() {
  const { token } = getBackendConfig();
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['X-Pair-Token'] = token;
  return headers;
}

/**
 * Scan pairing QR code shown on computer/cloud workbench via ImageCapture(wide) + BarcodeDetector.
 * Accepts JSON {"url":"https://...","token":"..."} or raw HTTP(S) URL.
 */
export async function scanCloudPairingQr() {
  const devices = typeof navigator !== 'undefined' ? navigator.mediaDevices : null;
  if (!devices?.getUserMedia || typeof ImageCapture !== 'function' || typeof BarcodeDetector !== 'function') {
    throw new Error('QR_SCANNER_UNAVAILABLE');
  }
  let stream = null;
  try {
    stream = await devices.getUserMedia({ video: true });
    const [track] = stream.getVideoTracks();
    if (!track) throw new Error('NO_CAMERA_TRACK');
    const capture = new ImageCapture(track);
    const blob = await capture.takePhoto({ mode: 'wide', quality: 'high', enableSystemPreview: false });
    const detector = new BarcodeDetector({ formats: ['qr_code'] });
    const hits = await detector.detect(blob);
    if (!hits || hits.length === 0) {
      throw new Error('NO_QR_DETECTED');
    }
    const raw = String(hits[0].rawValue || '').trim();
    let parsedUrl = '';
    let parsedToken = '';
    if (raw.startsWith('{')) {
      const obj = JSON.parse(raw);
      parsedUrl = obj.url || obj.serverUrl || '';
      parsedToken = obj.token || '';
    } else if (/^https?:\/\//i.test(raw)) {
      parsedUrl = raw;
    }
    if (!saveBackendConfig(parsedUrl, parsedToken)) {
      throw new Error('INVALID_PAIR_QR_CONTENT');
    }
    return { url: parsedUrl, token: parsedToken };
  } finally {
    if (stream && typeof stream.getTracks === 'function') {
      stream.getTracks().forEach((t) => {
        try { t.stop(); } catch (_) {}
      });
    }
  }
}

export function saveLocalPostcard(postcard) {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_RECORDS);
    const list = raw ? JSON.parse(raw) : [];
    const next = [postcard, ...(Array.isArray(list) ? list : [])].slice(0, 40);
    localStorage.setItem(STORAGE_KEY_RECORDS, JSON.stringify(next));
    localStorage.setItem('pet_photo_count', String(next.length));
    localStorage.setItem(
      'pet_photo_latest_summary',
      `${postcard.petName} · ${postcard.activity || postcard.scene} · ${postcard.mood}`,
    );
    return next.length;
  } catch (error) {
    console.warn('[pet-photo] localStorage postcard save skipped:', error);
    return 1;
  }
}

export function loadLocalPetSummary() {
  try {
    const count = Number(localStorage.getItem('pet_photo_count') || '0');
    const latest = localStorage.getItem('pet_photo_latest_summary') || '小杜 · 日常遛狗 · 开心撒欢';
    return {
      count: Number.isFinite(count) ? count : 0,
      latest,
    };
  } catch (_) {
    return { count: 0, latest: '小杜 · 日常遛狗 · 开心撒欢' };
  }
}

export async function fetchCloudPets() {
  const { url } = getBackendConfig();
  try {
    const res = await fetch(`${url}/api/pets`, { method: 'GET', headers: buildHeaders(), timeout: 4000 });
    if (!res.ok) return null;
    const data = await res.json();
    return Array.isArray(data?.pets) ? data.pets : null;
  } catch (_) {
    return null;
  }
}

export async function lookupCloudPetByName(name) {
  const { url } = getBackendConfig();
  try {
    const res = await fetch(
      `${url}/api/pet/lookup?name=${encodeURIComponent(name)}`,
      { method: 'GET', headers: buildHeaders(), timeout: 4000 },
    );
    if (!res.ok) return { ok: false, found: false, pet: null };
    const data = await res.json();
    return { ok: true, found: Boolean(data?.found && data?.pet), pet: data?.pet || null };
  } catch (_) {
    return { ok: false, found: false, pet: null };
  }
}

export async function requestCloudPostcardPreview(payload) {
  const { url } = getBackendConfig();
  try {
    const res = await fetch(`${url}/api/pet/postcard/preview`, {
      method: 'POST',
      headers: buildHeaders(),
      body: JSON.stringify(payload),
      timeout: 8000,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data?.draft) return { online: true, draft: data.draft };
    throw new Error('EMPTY_DRAFT');
  } catch (error) {
    const draft = {
      draftId: `DRAFT-LOCAL-${Date.now()}`,
      serial: `PC-${Date.now().toString().slice(-5)}`,
      issueNo: `NO.${String((payload.recordCount || 0) + 1).padStart(3, '0')}`,
      ...payload,
      postcardQuote: payload.rawSpeech
        ? payload.rawSpeech.slice(0, 48)
        : `${payload.petName}在${payload.activity}中保持${payload.mood}，定格温暖成长瞬间。`,
      offlineDraft: true,
    };
    return { online: false, draft, error: error?.message || 'OFFLINE_DRAFT' };
  }
}

export async function commitCloudPostcard(draft) {
  const localCount = saveLocalPostcard(draft);
  if (draft.offlineDraft) return { synced: false, localCount, record: draft };
  const { url } = getBackendConfig();
  try {
    const res = await fetch(`${url}/api/pet/postcard/commit`, {
      method: 'POST',
      headers: buildHeaders(),
      body: JSON.stringify({ draftId: draft.draftId }),
      timeout: 8000,
    });
    if (!res.ok) return { synced: false, localCount, error: `HTTP ${res.status}` };
    const data = await res.json();
    return { synced: true, localCount, record: data?.record || draft };
  } catch (error) {
    return { synced: false, localCount, error: error?.message || 'COMMIT_OFFLINE' };
  }
}

export async function discardCloudPostcardDraft(draftId) {
  if (!draftId || String(draftId).startsWith('DRAFT-LOCAL-')) return;
  const { url } = getBackendConfig();
  try {
    await fetch(`${url}/api/pet/postcard/discard`, {
      method: 'POST',
      headers: buildHeaders(),
      body: JSON.stringify({ draftId }),
      timeout: 4000,
    });
  } catch (_) {
    // Ignore discard errors.
  }
}

export async function uploadPetVideoAndGenerateClip(payload) {
  const { url } = getBackendConfig();
  try {
    const res = await fetch(`${url}/api/pet/videos`, {
      method: 'POST',
      headers: buildHeaders(),
      body: JSON.stringify(payload),
      timeout: 12000,
    });
    if (!res.ok) return { synced: false, error: `HTTP ${res.status}` };
    const data = await res.json();
    return { synced: true, clip: data?.clip || null };
  } catch (error) {
    return {
      synced: false,
      error: error?.message || 'OFFLINE_QUEUED',
      clip: {
        id: `pet-clip-local-${Date.now()}`,
        title: `${payload.petName || '萌宠'}成长主题片 (12s)`,
        durationSec: 12,
      },
    };
  }
}

export function pushHudTelemetry(eventPayload) {
  const { url } = getBackendConfig();
  try {
    fetch(`${url}/api/hud/telemetry`, {
      method: 'POST',
      headers: buildHeaders(),
      body: JSON.stringify({
        app: 'pet-photo',
        at: new Date().toISOString(),
        ...eventPayload,
      }),
      timeout: 3000,
    }).catch(() => {});
  } catch (_) {
    // Non-blocking telemetry.
  }
}

export function formatShortHost() {
  const { url } = getBackendConfig();
  return url.replace(/^https?:\/\//i, '').slice(0, 26);
}

export function canScanQr() {
  return typeof BarcodeDetector === 'function' && typeof wx !== 'undefined';
}
