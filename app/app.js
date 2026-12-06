const DEFAULT_BACKEND_URL = 'http://127.0.0.1:8788';

export default {
  globalData: {
    appId: 'pet-photo',
    appName: '宠物拍照',
    backendUrl: DEFAULT_BACKEND_URL,
    activePetId: 'xiaodu',
    recordCount: 0,
  },

  onLaunch() {
    try {
      const savedUrl = localStorage.getItem('pet_photo_backend_url');
      if (savedUrl && /^https?:\/\//i.test(savedUrl)) {
        this.globalData.backendUrl = savedUrl;
      }
      const savedCount = Number(localStorage.getItem('pet_photo_count') || '0');
      if (Number.isFinite(savedCount) && savedCount >= 0) {
        this.globalData.recordCount = savedCount;
      }
    } catch (error) {
      console.warn('[pet-photo] init storage fallback:', error);
    }
  },

  onShow() {
    // Foreground HUD active.
  },

  onHide() {
    // Page lifecycle stops media/ASR resources.
  },

  onError(error) {
    console.error('[pet-photo] runtime error:', error);
  },
};
