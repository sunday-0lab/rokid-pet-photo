import wx from 'wx';
import { BarcodeDetector as ModuleBarcodeDetector } from 'barcode';

const STORAGE_KEY_RECORDS = 'pet_photo_postcards_v4';
const STORAGE_KEY_BACKEND = 'pet_photo_backend_url';
const STORAGE_KEY_TOKEN = 'pet_photo_backend_token';
const DEFAULT_BACKEND_URL = 'http://127.0.0.1:8788';

function getBarcodeDetectorCtor() {
  if (typeof ModuleBarcodeDetector === 'function') return ModuleBarcodeDetector;
  if (typeof BarcodeDetector === 'function') return BarcodeDetector;
  return null;
}

function readStorageText(key) {
  try {
    if (typeof wx?.getStorageSync === 'function') {
      const val = wx.getStorageSync(key);
      if (val !== undefined && val !== null && val !== '') return String(val);
    }
  } catch (_) {
    // Fall back to localStorage.
  }
  try {
    if (typeof localStorage !== 'undefined') {
      const val = localStorage.getItem(key);
      if (val !== null && val !== '') return String(val);
    }
  } catch (_) {
    // Ignore storage unavailability.
  }
  return '';
}

function writeStorageText(key, value) {
  const text = String(value ?? '');
  try {
    if (typeof wx?.setStorageSync === 'function') {
      wx.setStorageSync(key, text);
    }
  } catch (_) {
    // Ignore wx storage errors.
  }
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, text);
    }
  } catch (_) {
    // Ignore localStorage quota issues.
  }
}

export function getBackendConfig() {
  let url = DEFAULT_BACKEND_URL;
  let token = '';
  const savedUrl = readStorageText(STORAGE_KEY_BACKEND);
  if (savedUrl && /^https?:\/\//i.test(savedUrl)) url = savedUrl.replace(/\/+$/, '');
  token = readStorageText(STORAGE_KEY_TOKEN);
  return { url, token };
}

export function saveBackendConfig(url, token = '') {
  const cleanUrl = String(url || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(cleanUrl)) return false;
  writeStorageText(STORAGE_KEY_BACKEND, cleanUrl);
  writeStorageText(STORAGE_KEY_TOKEN, String(token || '').trim());
  return true;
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
  const Detector = getBarcodeDetectorCtor();
  const devices = typeof navigator !== 'undefined' ? navigator.mediaDevices : null;
  if (!devices?.getUserMedia || typeof ImageCapture !== 'function' || !Detector) {
    throw new Error('QR_SCANNER_UNAVAILABLE');
  }
  let stream = null;
  try {
    stream = await devices.getUserMedia({ video: true });
    const [track] = stream.getVideoTracks();
    if (!track) throw new Error('NO_CAMERA_TRACK');
    const capture = new ImageCapture(track);
    const blob = await capture.takePhoto({ mode: 'wide', quality: 'high', enableSystemPreview: false });
    const detector = new Detector();
    const hits = await detector.detect(blob);
    if (!hits || hits.length === 0) {
      throw new Error('NO_QR_DETECTED');
    }
    const raw = String(hits[0].rawValue || '').trim();
    let parsedUrl = '';
    let parsedToken = '';
    if (raw.startsWith('{')) {
      const obj = JSON.parse(raw);
      if (obj.type === 'pet-roster' && Array.isArray(obj.pets) && obj.pets.length > 0) {
        const importedPets = obj.pets
          .filter((item) => item && (item.n || item.name))
          .map((item, idx) => {
            const name = String(item.n || item.name).trim();
            const aliases = Array.isArray(item.a || item.aliases)
              ? (item.a || item.aliases).map((x) => String(x).trim()).filter(Boolean)
              : [];
            return {
              id: String(item.id || `qr-pet-${idx + 1}`),
              name,
              aliases: Array.from(new Set([name, ...aliases])),
              breed: String(item.b || item.breed || '萌宠伙伴'),
              gender: String(item.g || item.gender || '弟弟'),
              birthday: String(item.bd || item.birthday || '2025-05-01'),
              age: String(item.ag || item.age || '1岁'),
              companionDays: Number(item.d || item.companionDays) || 365,
              weight: String(item.w || item.weight || ''),
              coatColor: String(item.c || item.coatColor || '自然毛色'),
              ownerName: String(item.o || item.ownerName || '主人'),
              traits: Array.isArray(item.t || item.traits) ? (item.t || item.traits) : ['活力满满'],
              defaultScene: String(item.s || item.defaultScene || '日常遛狗'),
              defaultMood: String(item.m || item.defaultMood || '开心撒欢'),
              postcardTheme: '森系胶片明信片',
              photoUrl: '/assets/pet-xiaodu.jpg',
            };
          });
        if (importedPets.length > 0) {
          return { mode: 'offline-roster', pets: importedPets };
        }
      }
      parsedUrl = obj.url || obj.serverUrl || '';
      parsedToken = obj.token || '';
    } else if (/^https?:\/\//i.test(raw)) {
      parsedUrl = raw;
    }
    if (!saveBackendConfig(parsedUrl, parsedToken)) {
      throw new Error('INVALID_PAIR_QR_CONTENT');
    }
    return { mode: 'cloud', url: parsedUrl, token: parsedToken };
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
    const raw = readStorageText(STORAGE_KEY_RECORDS);
    const list = raw ? JSON.parse(raw) : [];
    const next = [postcard, ...(Array.isArray(list) ? list : [])].slice(0, 40);
    writeStorageText(STORAGE_KEY_RECORDS, JSON.stringify(next));
    writeStorageText('pet_photo_count', String(next.length));
    writeStorageText(
      'pet_photo_latest_summary',
      `${postcard.petName} · ${postcard.activity || postcard.scene} · ${postcard.mood}`,
    );
    return next.length;
  } catch (error) {
    console.warn('[pet-photo] postcard save skipped:', error);
    return 1;
  }
}

export function loadLocalPetSummary() {
  const count = Number(readStorageText('pet_photo_count') || '0');
  const latest = readStorageText('pet_photo_latest_summary') || '小杜 · 日常遛狗 · 开心撒欢';
  return {
    count: Number.isFinite(count) ? count : 0,
    latest,
  };
}

export async function fetchCloudPets() {
  const { url } = getBackendConfig();
  try {
    const res = await fetch(`${url}/api/pets`, { method: 'GET', headers: buildHeaders(), timeout: 2500 });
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
      { method: 'GET', headers: buildHeaders(), timeout: 2500 },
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
      timeout: 6000,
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
      timeout: 6000,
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
      timeout: 3000,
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
      timeout: 10000,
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
      timeout: 2500,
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
  return Boolean(getBarcodeDetectorCtor()) && typeof wx !== 'undefined';
}
