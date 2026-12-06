<script type="application/json" def>
{
  "widget": {
    "family": "1x2"
  }
}
</script>

<script setup>
import { loadCachedPets } from '../../lib/pet-store.js';
import { loadLocalPetSummary } from '../../lib/sync-client.js';

export default {
  data: {
    petCount: 4,
    latest: '小杜 · 日常遛狗 · 开心撒欢',
    recordCount: 0,
    status: 'CLOUD SYNC',
  },

  onCreate(options) {
    if (options && options.latest) {
      this.setData({ latest: String(options.latest) });
    }
    this.refreshSummary();
  },

  onAttach() {
    this.refreshSummary();
  },

  onDetach() {
    // No timers held.
  },

  onDestroy() {
    // Cleanup complete.
  },

  refreshSummary() {
    const pets = loadCachedPets();
    const summary = loadLocalPetSummary();
    this.setData({
      petCount: pets.length,
      latest: summary.latest,
      recordCount: summary.count,
      status: summary.count > 0 ? 'ACTIVE' : 'READY',
    });
  },
};
</script>

<widget>
  <view class="widget-root" bindtap="refreshSummary">
    <view class="w-head">
      <text class="w-title">宠物拍照</text>
      <text class="w-chip">{{status}}</text>
    </view>
    <view class="w-divider"></view>
    <view class="w-body">
      <text class="w-latest">{{latest}}</text>
      <view class="w-meta-row">
        <text class="w-mono">PETS {{petCount}}</text>
        <text class="w-mono">CARDS {{recordCount}}</text>
      </view>
    </view>
  </view>
</widget>

<style>
.widget-root {
  width: 100%;
  height: 100%;
  padding: 10px 14px;
  box-sizing: border-box;
  background-color: #000000;
  border: 1px solid rgba(64, 255, 94, 0.24);
  border-radius: 6px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  font-family: sans-serif;
}

.w-head {
  display: flex;
  flex-direction: row;
  justify-content: space-between;
  align-items: center;
}

.w-title {
  font-size: 14px;
  font-weight: 500;
  color: #40ff5e;
}

.w-chip {
  font-family: monospace;
  font-size: 10px;
  color: rgba(64, 255, 94, 0.72);
  border: 1px solid rgba(64, 255, 94, 0.48);
  border-radius: 4px;
  padding: 2px 6px;
}

.w-divider {
  width: 100%;
  height: 1px;
  background-color: rgba(64, 255, 94, 0.24);
}

.w-body {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.w-latest {
  font-size: 13px;
  color: rgba(64, 255, 94, 0.72);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.w-meta-row {
  display: flex;
  flex-direction: row;
  justify-content: space-between;
  align-items: center;
}

.w-mono {
  font-family: monospace;
  font-size: 10px;
  color: rgba(64, 255, 94, 0.48);
}
</style>
