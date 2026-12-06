import wx from 'wx';

const DEFAULT_BACKEND_URL = 'http://127.0.0.1:8788';

function readStoredString(key) {
  try {
    if (typeof wx?.getStorageSync === 'function') {
      const val = wx.getStorageSync(key);
      if (val !== undefined && val !== null && val !== '') return String(val);
    }
  } catch (_) {
    // Fall through to localStorage.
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

export default {
  globalData: {
    appId: 'pet-photo',
    appName: '宠物拍照',
    backendUrl: DEFAULT_BACKEND_URL,
    activePetId: 'xiaodu',
    recordCount: 0,
  },

  onLaunch() {
    const savedUrl = readStoredString('pet_photo_backend_url');
    if (savedUrl && /^https?:\/\//i.test(savedUrl)) {
      this.globalData.backendUrl = savedUrl;
    }
    const savedCount = Number(readStoredString('pet_photo_count') || '0');
    if (Number.isFinite(savedCount) && savedCount >= 0) {
      this.globalData.recordCount = savedCount;
    }
  },

  onShow() {
    // Foreground HUD active.
  },

  onHide() {
    // Page lifecycle stops media/ASR resources.
  },

  // App-level shield: intercept any unhandled voice/touch wakeup so Rokid OS ("乐奇") never pops out to search.
  onVoiceWakeup(event) {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
  },

  onError(error) {
    console.error('[pet-photo] runtime error:', error);
  },
};
