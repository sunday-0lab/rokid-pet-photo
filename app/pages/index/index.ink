<script type="application/json" def>
{
  "navigationBarTitleText": "宠物拍照",
  "description": "云端建档+眼镜纯调用的宠物拍照与成长明信片光学 HUD：报宠名（如小杜/小度、年糕、豆包、可乐）或镜腿按键即刻调取云端档案，拍照后随口说一句话由云端自动提炼关键词包装成明信片，头显先预览再选保留/补充/重拍；录像采用方案A语音开始+右侧镜腿按键停止。",
  "schema": {
    "data": {
      "type": "object",
      "properties": {
        "petName": { "type": "string" }
      }
    }
  }
}
</script>

<script setup>
import wx from 'wx';
import {
  cacheCloudPets,
  extractPostcardKeywords,
  findPetInRoster,
  loadCachedPets,
} from '../../lib/pet-store.js';
import { acquireLocationStamp, formatDateTime } from '../../lib/geo-service.js';
import { capturePetPhoto, createPetVideoRecorder } from '../../lib/media-capture.js';
import {
  createVadVoiceEngine,
  interruptTtsGuard,
  parseCaptureReadyCommand,
  parseCloudLookupUtterance,
  parsePausedVideoCommand,
  parsePostcardDecision,
  speakAndWait,
} from '../../lib/voice-engine.js';
import { renderPetHudCanvas } from '../../lib/hud-canvas.js';
import {
  commitCloudPostcard,
  discardCloudPostcardDraft,
  fetchCloudPets,
  formatShortHost,
  loadLocalPetSummary,
  lookupCloudPetByName,
  pushHudTelemetry,
  requestCloudPostcardPreview,
  scanCloudPairingQr,
  uploadPetVideoAndGenerateClip,
} from '../../lib/sync-client.js';

const VISIBLE_PET_ROWS = 4;

function pad2(num) {
  return String(num).padStart(2, '0');
}

function formatDuration(totalSec) {
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return `${pad2(hrs)}:${pad2(mins)}:${pad2(secs)}`;
}

export default {
  data: {
    // Active View: LOOKUP | CAPTURE
    activeView: 'LOOKUP',

    // Lookup list (Cloud-managed archive, Glasses purely invokes by name or temple keys)
    lookupFocusIndex: 0,
    petRows: [],
    petTotalCount: 0,
    lookupRangeLabel: '1-4 / 4',
    btnPairCls: 'hud-btn',
    btnRefreshCls: 'hud-btn',
    cloudHostLabel: '127.0.0.1:8788',
    cloudSyncTag: 'CACHE MODE',

    // Active linked cloud pet profile
    petId: 'xiaodu',
    petName: '小杜',
    petBreed: '边境牧羊犬',
    petAge: '1岁8个月',
    petWeight: '16.5kg',
    petDays: 602,
    petScene: '日常遛狗',
    petMood: '开心撒欢',
    petTraitsLine: '黑白花纹 / 琥珀双眸 / 接飞盘达人',
    petTag: '小杜 // 边境牧羊犬',

    // Header & Telemetry
    clockText: '--:--:--',
    wgs84Text: '30.25961°N, 120.13026°E',
    addressText: '杭州市西湖区植物园木栈道草坪',
    recordCount: 0,
    statusBadge: 'CLOUD // READY',
    voiceStateLabel: '说宠名（如“小杜/年糕/豆包”）或上下键+确认键进入',
    voiceActive: false,
    asrEngineTag: 'READY',
    errorBanner: '',

    // Capture Stage State Machine:
    // READY | CAPTURING | ONE_LINE_VOICE | RENDERING_POSTCARD | POSTCARD_PREVIEW | COMMITTING | VIDEO_REC | VIDEO_PAUSED | VIDEO_UPLOADING
    captureStage: 'READY',
    readyFocus: 0, // 0 = 01 进行拍照, 1 = 02 开始录像, 2 = 换宠物
    btnPhotoCls: 'hud-btn hud-btn-active',
    btnVideoCls: 'hud-btn',
    btnSwitchCls: 'hud-btn',

    oneLineFocus: 0, // 0 = 生成明信片, 1 = 重新拾音
    btnGenCardCls: 'hud-btn hud-btn-active',
    btnRelistenCls: 'hud-btn',

    previewFocus: 0, // 0 = 保留明信片, 1 = 补充一句话, 2 = 重拍
    btnKeepCls: 'hud-btn hud-btn-active',
    btnSuppCls: 'hud-btn',
    btnRetakeCls: 'hud-btn',

    videoFocus: 0, // 0 = 暂停/继续, 1 = 停止录像
    btnVidPrimaryCls: 'hud-btn hud-btn-active',
    btnVidStopCls: 'hud-btn',

    dialogPrompt: '请报宠物姓名，或按确认键打开高亮宠物',
    liveTranscript: '',
    extractedSummary: '',
    syncResultText: '',

    // Video Plan A state
    videoTimecode: '00:00:00',
    videoSegments: 0,
  },

  onLoad(query) {
    this.unloaded = false;
    this.shownAt = Date.now();
    this.lastActionAt = 0;
    this.speakSeq = 0;
    this.canvasPhase = 0;
    this.hudTimer = null;
    this.clockTimer = null;
    this.videoTimer = null;
    this.videoSeconds = 0;
    this.capturedPhoto = null;
    this.capturedGeo = null;
    this.previewBitmap = null;
    this.currentDraft = null;
    this.lastSpokenLine = '';
    this.supplementing = false;
    this.isRetakeReuse = false;
    this.activePetObj = null;

    this.pets = loadCachedPets();
    const localSummary = loadLocalPetSummary();
    const now = formatDateTime(new Date());

    this.voiceEngine = createVadVoiceEngine();
    this.videoRecorder = createPetVideoRecorder();
    this.updateHotwords();

    this.setData({
      clockText: now.timeText,
      recordCount: localSummary.count,
      cloudHostLabel: formatShortHost(),
      ...this.buildLookupRowsPatch(0),
    });

    this.refreshCloudRoster(false);
    this.refreshLocationSilent();

    const queryPet = query && (query.petName || query.name || query.pet);
    if (queryPet) {
      const matched = findPetInRoster(this.pets, String(queryPet));
      if (matched) this.lockPetAndEnterCapture(matched, 'ready', false);
    }
  },

  onShow() {
    this.shownAt = Date.now();
    this.startClockTimer();
    if (this.data.activeView === 'CAPTURE') {
      this.startCanvasLoop();
    }
  },

  onReady() {
    if (this.data.activeView === 'LOOKUP') {
      this.speakThenListen(
        '欢迎使用宠物拍照，请报宠物姓名。',
        '请报宠物姓名，或按确认键打开高亮宠物',
        '说宠名（小杜/年糕/豆包/可乐）或按 ↑↓+确认键',
      );
    } else {
      this.drawHudFrame();
      this.startListening();
    }
  },

  onHide() {
    this.stopTimers();
    this.speakSeq += 1;
    interruptTtsGuard();
    this.voiceEngine?.stop();
  },

  onUnload() {
    this.unloaded = true;
    this.speakSeq += 1;
    interruptTtsGuard();
    this.stopTimers();
    this.voiceEngine?.stop();
    this.videoRecorder?.abort();
    this.releasePreviewBitmap();
  },

  canTriggerAction() {
    const now = Date.now();
    if (now - (this.lastActionAt || 0) < 240) return false;
    this.lastActionAt = now;
    return true;
  },

  releasePreviewBitmap() {
    if (this.previewBitmap) {
      try {
        this.previewBitmap.close();
      } catch (_) {
        // Ignore already-closed bitmap.
      }
      this.previewBitmap = null;
    }
  },

  updateHotwords() {
    const names = [];
    for (const pet of this.pets || []) {
      if (pet.name) names.push(pet.name);
      if (Array.isArray(pet.aliases)) {
        for (const a of pet.aliases) {
          if (a) names.push(a);
        }
      }
    }
    this.voiceEngine?.setHotwords(names);
  },

  /**
   * Build self-managed focus list for LOOKUP view:
   * indices 0..pets.length-1 = pet rows (with sliding 4-row window when > 4 pets)
   * index pets.length = 扫码绑定云端
   * index pets.length + 1 = 刷新云端档案
   */
  buildLookupRowsPatch(focusIndex) {
    const allPets = Array.isArray(this.pets) && this.pets.length ? this.pets : [];
    const totalSelectable = allPets.length + 2;
    const safeFocus = ((focusIndex % totalSelectable) + totalSelectable) % totalSelectable;

    const petFocus = safeFocus < allPets.length ? safeFocus : Math.max(0, allPets.length - 1);
    const maxStart = Math.max(0, allPets.length - VISIBLE_PET_ROWS);
    const windowStart = Math.min(maxStart, Math.max(0, petFocus - VISIBLE_PET_ROWS + 1));
    const slice = allPets.slice(windowStart, windowStart + VISIBLE_PET_ROWS);

    const petRows = slice.map((pet, offset) => {
      const realIdx = windowStart + offset;
      const isActive = safeFocus === realIdx;
      return {
        id: pet.id,
        name: pet.name,
        breed: pet.breed || '萌宠',
        age: pet.age || '',
        days: pet.companionDays || 365,
        idxText: pad2(realIdx + 1),
        rowCls: isActive ? 'entry-row entry-row-active' : 'entry-row',
      };
    });

    const endNum = windowStart + slice.length;
    return {
      lookupFocusIndex: safeFocus,
      petRows,
      petTotalCount: allPets.length,
      lookupRangeLabel: allPets.length > 0 ? `${windowStart + 1}-${endNum}/${allPets.length}` : '0/0',
      btnPairCls: safeFocus === allPets.length ? 'hud-btn hud-btn-active' : 'hud-btn',
      btnRefreshCls: safeFocus === allPets.length + 1 ? 'hud-btn hud-btn-active' : 'hud-btn',
    };
  },

  async refreshCloudRoster(announce = false) {
    const isManual = announce === true || (announce && typeof announce === 'object');
    const remote = await fetchCloudPets();
    if (this.unloaded) return;
    if (remote && remote.length > 0) {
      this.pets = remote;
      cacheCloudPets(remote);
      this.updateHotwords();
      this.setData({
        cloudSyncTag: `CLOUD OK (${remote.length})`,
        cloudHostLabel: formatShortHost(),
        errorBanner: '',
        ...this.buildLookupRowsPatch(this.data.lookupFocusIndex),
      });
      if (isManual) {
        this.speakThenListen(`已同步云端 ${remote.length} 份宠物档案，请报宠物姓名。`);
      }
    } else {
      this.setData({
        cloudSyncTag: 'LOCAL CACHE',
        ...(isManual ? { dialogPrompt: '未连上电脑服务，已使用本地缓存档案（可先扫码绑定）' } : {}),
      });
    }
  },

  async triggerQrCloudPairing() {
    if (!this.canTriggerAction()) return;
    this.speakSeq += 1;
    interruptTtsGuard();
    this.voiceEngine?.stop();
    this.setData({
      statusBadge: 'PAIR // SCAN QR',
      voiceActive: false,
      errorBanner: '',
      dialogPrompt: '请正视电脑网页上的「眼镜配对二维码」...',
    });
    try {
      const cfg = await scanCloudPairingQr();
      if (this.unloaded) return;
      if (cfg && cfg.mode === 'offline-roster' && Array.isArray(cfg.pets) && cfg.pets.length > 0) {
        this.pets = cfg.pets;
        cacheCloudPets(cfg.pets);
        this.updateHotwords();
        this.setData({
          cloudSyncTag: `QR SYNC (${cfg.pets.length})`,
          statusBadge: 'IMPORT // OK',
          errorBanner: '',
          dialogPrompt: `已离线扫码导入 ${cfg.pets.length} 份宠物档案！`,
          ...this.buildLookupRowsPatch(0),
        });
        this.speakThenListen(`已扫码导入 ${cfg.pets.length} 份电脑端宠物档案，请报宠物姓名。`);
        return;
      }
      this.setData({
        cloudHostLabel: formatShortHost(),
        statusBadge: 'PAIRED // OK',
        dialogPrompt: `已绑定云端：${cfg.url}`,
      });
      await this.refreshCloudRoster(true);
    } catch (error) {
      if (this.unloaded) return;
      this.setData({
        statusBadge: 'PAIR // RETRY',
        errorBanner: `未识别配对二维码 (${error?.message || '请对准电脑二维码'})`,
      });
      this.speakThenListen('未扫到电脑二维码，请对准屏幕再试，或直接选宠物拍照。');
    }
  },

  startClockTimer() {
    if (this.clockTimer) clearInterval(this.clockTimer);
    this.clockTimer = setInterval(() => {
      if (this.unloaded) return;
      this.setData({ clockText: formatDateTime(new Date()).timeText });
    }, 1000);
  },

  startCanvasLoop() {
    if (this.hudTimer) clearInterval(this.hudTimer);
    this.drawHudFrame();
    this.hudTimer = setInterval(() => {
      if (this.unloaded || this.data.activeView !== 'CAPTURE') return;
      this.canvasPhase += 1;
      this.drawHudFrame();
    }, 180);
  },

  stopTimers() {
    if (this.hudTimer) {
      clearInterval(this.hudTimer);
      this.hudTimer = null;
    }
    if (this.clockTimer) {
      clearInterval(this.clockTimer);
      this.clockTimer = null;
    }
    if (this.videoTimer) {
      clearInterval(this.videoTimer);
      this.videoTimer = null;
    }
  },

  drawHudFrame() {
    if (this.unloaded || this.data.activeView !== 'CAPTURE') return;
    const st = this.data.captureStage;
    const isPostcard = st === 'POSTCARD_PREVIEW' || st === 'COMMITTING';
    const isVideo = st === 'VIDEO_REC' || st === 'VIDEO_PAUSED' || st === 'VIDEO_UPLOADING';

    renderPetHudCanvas('hudCanvas', {
      width: 448,
      height: 156,
      mode: isPostcard ? 'postcard' : (isVideo ? 'video' : 'viewfinder'),
      phase: this.canvasPhase,
      voiceActive: this.data.voiceActive,
      paused: st === 'VIDEO_PAUSED',
      timecode: this.data.videoTimecode,
      petTag: this.data.petTag,
      postcard: this.currentDraft,
      previewBitmap: this.previewBitmap,
    });
  },

  async refreshLocationSilent() {
    const geo = await acquireLocationStamp({ timeout: 5000 });
    if (this.unloaded) return;
    this.capturedGeo = geo;
    this.setData({
      wgs84Text: geo.wgs84Text,
      addressText: geo.address,
    });
  },

  shouldKeepListening() {
    if (this.unloaded) return false;
    if (this.data.activeView === 'LOOKUP') return true;
    const st = this.data.captureStage;
    return st === 'READY' || st === 'ONE_LINE_VOICE' || st === 'POSTCARD_PREVIEW' || st === 'VIDEO_PAUSED';
  },

  buildVoiceHandlers() {
    return {
      autoRestart: true,
      onStart: (engineType) => {
        if (this.unloaded) return;
        this.setData({
          voiceActive: true,
          errorBanner: '',
          asrEngineTag: engineType === 'vad-wav' ? 'MIC LOCK·WAV' : 'MIC LOCK',
        });
      },
      onInterim: (text) => {
        if (!this.unloaded && text) this.setData({ liveTranscript: text });
      },
      onFinal: (text) => {
        if (this.unloaded || !text) return;
        this.setData({ liveTranscript: text });
        this.routeVoiceUtterance(text);
      },
      onError: (errKey) => {
        if (this.unloaded) return;
        if (errKey === 'WEB_PREVIEW_NO_ASR' || errKey === 'VOICE_API_UNAVAILABLE') {
          this.setData({
            voiceActive: false,
            asrEngineTag: 'KEY/TAP',
            errorBanner: '',
          });
          return;
        }
        if (errKey === 'NEED_USER_GESTURE') {
          this.setData({
            voiceActive: false,
            asrEngineTag: '按确认键锁麦',
            voiceStateLabel: '轻触镜腿任一键即可独占锁定麦克风，防止乐奇弹出',
            errorBanner: '',
          });
          return;
        }
        this.setData({
          voiceActive: false,
          asrEngineTag: 'MIC RETRY',
          errorBanner: `拾音重连中: ${errKey}`,
        });
      },
      onEnd: () => {
        if (!this.unloaded) this.setData({ voiceActive: false });
      },
    };
  },

  /**
   * Hold continuous exclusive microphone ownership via SpeechRecognitionSession + MediaRecorder.
   * Keeping the stream alive across prompts prevents Rokid OS ("乐奇") from reclaiming the mic and searching.
   */
  ensureExclusiveMicLock(fromUserGesture = false) {
    if (this.unloaded || !this.voiceEngine || !this.shouldKeepListening()) return;
    if (fromUserGesture) {
      this.voiceEngine.resetErrors();
    }
    this.voiceEngine.ensureStarted(this.buildVoiceHandlers());
  },

  // --- Echo-Safe Speak While KEEPING Exclusive Hardware Mic Locked (Never Hand Back to 乐奇!) ---
  async speakThenListen(ttsText, promptText, voiceLabel) {
    const seq = ++this.speakSeq;
    const clean = String(ttsText || '').trim();
    const muteMs = Math.min(2400, Math.max(700, clean.length * 130));
    this.voiceEngine?.muteFor(muteMs);
    this.setData({
      ...(promptText ? { dialogPrompt: promptText } : {}),
      ...(voiceLabel ? { voiceStateLabel: voiceLabel } : {}),
    });

    // Lock the hardware mic immediately so 乐奇 cannot steal it during or after TTS.
    if (this.shouldKeepListening()) {
      this.ensureExclusiveMicLock(false);
    }

    await speakAndWait(clean);
    if (this.unloaded || seq !== this.speakSeq) return;
    this.voiceEngine?.unmuteNow();
    if (this.shouldKeepListening()) {
      this.ensureExclusiveMicLock(false);
    }
  },

  startListening() {
    if (this.unloaded || !this.voiceEngine || !this.shouldKeepListening()) return;
    this.voiceEngine.unmuteNow();
    this.voiceEngine.resetErrors();
    this.voiceEngine.start(this.buildVoiceHandlers());
  },

  // --- Voice Wakeup ("乐奇" / Temple Long-Press): Intercept & Stop Propagation So OS Never Jumps Away ---
  onVoiceWakeup(event) {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
    interruptTtsGuard();
    this.voiceEngine?.unmuteNow();
    this.setData({ errorBanner: '' });
    if (this.data.activeView === 'CAPTURE' && this.data.captureStage === 'VIDEO_REC') {
      this.pauseVideoRecording();
      return;
    }
    this.setData({
      voiceStateLabel: '已独占锁定麦克风 · 请直接说宠名或心情，乐奇不会跳出',
      asrEngineTag: 'MIC LOCK',
    });
    this.ensureExclusiveMicLock(true);
  },

  // --- Temple Physical Keys (Self-Managed Cursor, NO GlobalHook Double-Fire, 1s onShow Enter Guard) ---
  onKeyUp(event) {
    const code = event?.code;
    if (!code) return;

    // Any real user key interaction is a valid gesture to lock exclusive mic ownership if not yet locked.
    if (this.shouldKeepListening() && !this.voiceEngine?.isActive()) {
      this.ensureExclusiveMicLock(true);
    }

    if (code === 'ArrowUp' || code === 'ArrowDown') {
      if (typeof event.preventDefault === 'function') event.preventDefault();
      this.moveFocus(code === 'ArrowDown' ? 1 : -1);
      return;
    }

    if (code === 'Enter') {
      if (typeof event.preventDefault === 'function') event.preventDefault();
      // Filter the Enter keyup tail of the key that launched this Page (device-verified 1000ms guard)
      if (Date.now() - (this.shownAt || 0) < 1000) return;
      this.handlePrimaryKeyAction();
      return;
    }

    if (code === 'Backspace') {
      if (this.data.activeView === 'CAPTURE') {
        if (typeof event.preventDefault === 'function') event.preventDefault();
        const st = this.data.captureStage;
        if (st === 'VIDEO_REC' || st === 'VIDEO_PAUSED') {
          this.finishVideoRecording();
        } else if (st === 'VIDEO_STARTING' || st === 'ONE_LINE_VOICE') {
          this.cancelOneLineToReady();
        } else if (st === 'POSTCARD_PREVIEW') {
          this.cancelPreviewToReady();
        } else if (st === 'READY') {
          this.returnToLookup();
        }
      }
      // In LOOKUP, do NOT preventDefault so Backspace cleanly exits the agent to glasses home.
    }
  },

  moveFocus(delta) {
    if (this.data.activeView === 'LOOKUP') {
      this.setData(this.buildLookupRowsPatch(this.data.lookupFocusIndex + delta));
      return;
    }

    const st = this.data.captureStage;
    if (st === 'READY') {
      const next = (this.data.readyFocus + delta + 3) % 3;
      this.setData({
        readyFocus: next,
        btnPhotoCls: next === 0 ? 'hud-btn hud-btn-active' : 'hud-btn',
        btnVideoCls: next === 1 ? 'hud-btn hud-btn-active' : 'hud-btn',
        btnSwitchCls: next === 2 ? 'hud-btn hud-btn-active' : 'hud-btn',
      });
    } else if (st === 'ONE_LINE_VOICE') {
      const next = (this.data.oneLineFocus + delta + 2) % 2;
      this.setData({
        oneLineFocus: next,
        btnGenCardCls: next === 0 ? 'hud-btn hud-btn-active' : 'hud-btn',
        btnRelistenCls: next === 1 ? 'hud-btn hud-btn-active' : 'hud-btn',
      });
    } else if (st === 'POSTCARD_PREVIEW') {
      const next = (this.data.previewFocus + delta + 3) % 3;
      this.setData({
        previewFocus: next,
        btnKeepCls: next === 0 ? 'hud-btn hud-btn-active' : 'hud-btn',
        btnSuppCls: next === 1 ? 'hud-btn hud-btn-active' : 'hud-btn',
        btnRetakeCls: next === 2 ? 'hud-btn hud-btn-active' : 'hud-btn',
      });
    } else if (st === 'VIDEO_REC' || st === 'VIDEO_PAUSED') {
      const next = (this.data.videoFocus + delta + 2) % 2;
      this.setData({
        videoFocus: next,
        btnVidPrimaryCls: next === 0 ? 'hud-btn hud-btn-active' : 'hud-btn',
        btnVidStopCls: next === 1 ? 'hud-btn hud-btn-active' : 'hud-btn',
      });
    }
  },

  handlePrimaryKeyAction() {
    if (!this.canTriggerAction()) return;
    interruptTtsGuard();

    if (this.data.activeView === 'LOOKUP') {
      const idx = this.data.lookupFocusIndex;
      if (idx < this.pets.length) {
        const selected = this.pets[idx];
        if (selected) this.lockPetAndEnterCapture(selected, 'ready', true);
      } else if (idx === this.pets.length) {
        this.lastActionAt = 0;
        this.triggerQrCloudPairing();
      } else {
        this.refreshCloudRoster(true);
      }
      return;
    }

    const st = this.data.captureStage;
    if (st === 'READY') {
      if (this.data.readyFocus === 0) this.triggerPhotoCapture(false);
      else if (this.data.readyFocus === 1) this.startVideoRecording();
      else this.returnToLookup();
    } else if (st === 'ONE_LINE_VOICE') {
      if (this.data.oneLineFocus === 0) {
        this.processOneLineSpeech(this.data.liveTranscript || '跳过');
      } else {
        this.startListening();
      }
    } else if (st === 'POSTCARD_PREVIEW') {
      if (this.data.previewFocus === 0) this.keepAndCommitPostcard();
      else if (this.data.previewFocus === 1) this.supplementPostcardSpeech();
      else this.retakeFromPostcardPreview();
    } else if (st === 'VIDEO_REC') {
      if (this.data.videoFocus === 1) this.finishVideoRecording();
      else this.pauseVideoRecording();
    } else if (st === 'VIDEO_PAUSED') {
      if (this.data.videoFocus === 1) this.finishVideoRecording();
      else this.resumeVideoRecording();
    }
  },

  onTapSelectPet(event) {
    if (!this.canTriggerAction()) return;
    interruptTtsGuard();
    this.ensureExclusiveMicLock(true);
    const id = event?.currentTarget?.dataset?.id || event?.target?.dataset?.id;
    const found = (this.pets || []).find((p) => p.id === id);
    if (found) this.lockPetAndEnterCapture(found, 'ready', true);
  },

  onTapPhoto() {
    if (!this.canTriggerAction()) return;
    interruptTtsGuard();
    this.triggerPhotoCapture(false);
  },

  onTapVideo() {
    if (!this.canTriggerAction()) return;
    interruptTtsGuard();
    this.startVideoRecording();
  },

  onTapSwitchPet() {
    if (!this.canTriggerAction()) return;
    interruptTtsGuard();
    this.returnToLookup();
  },

  onTapGenerateCard() {
    if (!this.canTriggerAction()) return;
    interruptTtsGuard();
    this.processOneLineSpeech(this.data.liveTranscript || '跳过');
  },

  onTapKeepCard() {
    if (!this.canTriggerAction()) return;
    interruptTtsGuard();
    this.keepAndCommitPostcard();
  },

  onTapSupplementCard() {
    if (!this.canTriggerAction()) return;
    interruptTtsGuard();
    this.supplementPostcardSpeech();
  },

  onTapRetakeCard() {
    if (!this.canTriggerAction()) return;
    interruptTtsGuard();
    this.retakeFromPostcardPreview();
  },

  onTapPauseVideo() {
    if (!this.canTriggerAction()) return;
    this.pauseVideoRecording();
  },

  onTapResumeVideo() {
    if (!this.canTriggerAction()) return;
    this.resumeVideoRecording();
  },

  onTapFinishVideo() {
    if (!this.canTriggerAction()) return;
    this.finishVideoRecording();
  },

  // --- Cloud Profile Lock & Capture Entry ---
  async resolveAndLockByName(candidateName, autoAction = 'ready') {
    const localAgain = findPetInRoster(this.pets, candidateName);
    if (localAgain) {
      this.lockPetAndEnterCapture(localAgain, autoAction, true);
      return;
    }
    const remoteRes = await lookupCloudPetByName(candidateName);
    if (this.unloaded) return;
    if (remoteRes.found && remoteRes.pet) {
      const existingIdx = this.pets.findIndex((p) => p.id === remoteRes.pet.id);
      if (existingIdx >= 0) this.pets[existingIdx] = remoteRes.pet;
      else this.pets = [remoteRes.pet, ...this.pets];
      cacheCloudPets(this.pets);
      this.updateHotwords();
      this.lockPetAndEnterCapture(remoteRes.pet, autoAction, true);
      return;
    }
    this.speakThenListen(
      `档案里还没有叫${candidateName}的宠物，请先在电脑端建档，或重报已有宠物名字。`,
      `暂无“${candidateName}”，请先在电脑端建档或重报名字`,
      '已有档案：小杜 / 年糕 / 豆包 / 可乐（也可按键选择）',
    );
  },

  lockPetAndEnterCapture(pet, autoAction = 'ready', speakFeedback = true) {
    this.activePetObj = pet;
    this.lastSpokenLine = '';
    this.supplementing = false;
    this.isRetakeReuse = false;
    this.currentDraft = null;
    this.releasePreviewBitmap();

    this.setData(
      {
        activeView: 'CAPTURE',
        captureStage: 'READY',
        statusBadge: 'LINKED // READY',
        petId: pet.id,
        petName: pet.name,
        petBreed: pet.breed || '萌宠伙伴',
        petAge: pet.age || '1岁',
        petWeight: pet.weight || '',
        petDays: pet.companionDays || 365,
        petScene: pet.defaultScene || '日常遛狗',
        petMood: pet.defaultMood || '开心撒欢',
        petTraitsLine: Array.isArray(pet.traits) ? pet.traits.join(' / ') : '活力满满',
        petTag: `${pet.name} // ${pet.breed || 'PET'}`,
        readyFocus: 0,
        btnPhotoCls: 'hud-btn hud-btn-active',
        btnVideoCls: 'hud-btn',
        btnSwitchCls: 'hud-btn',
        liveTranscript: '',
        extractedSummary: '',
        syncResultText: '',
        errorBanner: '',
      },
      () => {
        this.startCanvasLoop();
        pushHudTelemetry({ view: 'CAPTURE', stage: 'READY', petId: pet.id, petName: pet.name });
        if (autoAction === 'photo') {
          this.triggerPhotoCapture(true);
          return;
        }
        if (autoAction === 'video') {
          this.startVideoRecording();
          return;
        }
        if (speakFeedback) {
          this.speakThenListen(
            `已调取${pet.name}的资料，${pet.breed}。请说拍照或开始录像。`,
            `已调取 ${pet.name} · 说“拍照”或“开始录像”`,
            '确认键执行高亮项 · 返回键换宠物 · 支持全语音',
          );
        }
      },
    );
  },

  cancelOneLineToReady() {
    this.speakSeq += 1;
    interruptTtsGuard();
    this.supplementing = false;
    this.setData({
      captureStage: 'READY',
      statusBadge: 'LINKED // READY',
      readyFocus: 0,
      btnPhotoCls: 'hud-btn hud-btn-active',
      btnVideoCls: 'hud-btn',
      btnSwitchCls: 'hud-btn',
      liveTranscript: '',
      dialogPrompt: `已返回 ${this.data.petName} 拍摄界面 · 说“拍照”或“开始录像”`,
      voiceStateLabel: '确认键执行高亮项 · 返回键换宠物',
    });
    this.drawHudFrame();
    this.voiceEngine?.unmuteNow();
    this.ensureExclusiveMicLock(false);
  },

  cancelPreviewToReady() {
    if (this.currentDraft?.draftId) {
      discardCloudPostcardDraft(this.currentDraft.draftId);
    }
    this.currentDraft = null;
    this.releasePreviewBitmap();
    this.cancelOneLineToReady();
  },

  returnToLookup() {
    this.speakSeq += 1;
    interruptTtsGuard();
    this.voiceEngine?.muteFor(1500);
    if (this.data.captureStage === 'VIDEO_REC' || this.data.captureStage === 'VIDEO_PAUSED') {
      this.videoRecorder?.abort();
    }
    this.releasePreviewBitmap();
    if (this.hudTimer) {
      clearInterval(this.hudTimer);
      this.hudTimer = null;
    }
    if (this.videoTimer) {
      clearInterval(this.videoTimer);
      this.videoTimer = null;
    }
    this.setData({
      activeView: 'LOOKUP',
      statusBadge: 'CLOUD // READY',
      liveTranscript: '',
      errorBanner: '',
      ...this.buildLookupRowsPatch(this.data.lookupFocusIndex),
    });
    this.speakThenListen(
      '请报宠物姓名。',
      '请报宠物姓名，或按确认键打开高亮宠物',
      '说宠名（小杜/年糕/豆包/可乐）或按 ↑↓+确认键',
    );
  },

  // --- Photo -> One-Line Speech -> Cloud Postcard -> Glasses Monochrome Preview ---
  async triggerPhotoCapture(announceLinked = false) {
    if (this.data.captureStage === 'CAPTURING' || this.data.captureStage === 'RENDERING_POSTCARD') return;
    this.speakSeq += 1;
    interruptTtsGuard();
    // Keep mic locked (just mute transcript routing briefly during shutter) so 乐奇 never reclaims the mic!
    this.voiceEngine?.muteFor(2500);
    this.releasePreviewBitmap();

    this.setData({
      captureStage: 'CAPTURING',
      statusBadge: 'SHUTTER // TAKE',
      errorBanner: '',
      syncResultText: '',
      dialogPrompt: `正在为 ${this.data.petName} 静默拍摄并采集时间与 WGS-84 坐标...`,
    });

    const [photoResult, geoResult] = await Promise.all([
      capturePetPhoto({ mode: 'default', quality: 'high' }).catch((error) => ({
        ok: false,
        error: error?.message || 'CAMERA_FALLBACK',
        mimeType: 'image/jpeg',
        sizeBytes: 0,
        width: 3024,
        height: 4032,
        dataUrl: '',
        blob: null,
        capturedAt: new Date().toISOString(),
      })),
      acquireLocationStamp({ timeout: 5000 }),
    ]);

    if (this.unloaded) return;
    this.capturedPhoto = photoResult;
    this.capturedGeo = geoResult;

    // Decode compact thumbnail ImageBitmap for monochrome postcard HUD preview
    if (photoResult.blob && typeof createImageBitmap === 'function') {
      try {
        this.previewBitmap = await createImageBitmap(photoResult.blob, {
          resizeWidth: 160,
          resizeHeight: 120,
          resizeQuality: 'medium',
        });
      } catch (_) {
        this.previewBitmap = null;
      }
    }

    this.setData({
      wgs84Text: geoResult.wgs84Text,
      addressText: geoResult.address,
    });

    // If user is retaking after rejecting previous photo, reuse their already-extracted speech directly!
    if (this.isRetakeReuse && this.lastSpokenLine) {
      this.isRetakeReuse = false;
      this.buildAndPreviewPostcard(this.lastSpokenLine);
      return;
    }

    this.setData({
      captureStage: 'ONE_LINE_VOICE',
      statusBadge: 'VOICE // 1 LINE',
      oneLineFocus: 0,
      btnGenCardCls: 'hud-btn hud-btn-active',
      btnRelistenCls: 'hud-btn',
      liveTranscript: '',
    });

    const prefix = announceLinked ? `已调取${this.data.petName}并拍好照片。` : '拍好了！';
    this.speakThenListen(
      `${prefix}请简单说一句此刻${this.data.petName}的状态，或按确认键直接生成明信片。`,
      `请简单说一句 ${this.data.petName} 此刻状态（自动提取关键词）`,
      '随口说一句即可；或按确认键跳过直接生成明信片',
    );
  },

  async processOneLineSpeech(speechText) {
    const clean = String(speechText || '').trim();
    const mergedLine = this.lastSpokenLine && this.data.captureStage === 'ONE_LINE_VOICE' && this.supplementing
      ? `${this.lastSpokenLine}；${clean}`
      : clean;
    this.supplementing = false;
    this.lastSpokenLine = /(跳过|不用)/.test(mergedLine) ? '' : mergedLine;
    await this.buildAndPreviewPostcard(this.lastSpokenLine);
  },

  async buildAndPreviewPostcard(rawSpeech) {
    this.speakSeq += 1;
    interruptTtsGuard();
    this.voiceEngine?.muteFor(2500);

    const pet = this.activePetObj || {
      id: this.data.petId,
      name: this.data.petName,
      breed: this.data.petBreed,
      age: this.data.petAge,
      weight: this.data.petWeight,
      companionDays: this.data.petDays,
      defaultScene: this.data.petScene,
      defaultMood: this.data.petMood,
    };
    const extracted = extractPostcardKeywords(rawSpeech, pet);
    const geo = this.capturedGeo || (await acquireLocationStamp({ timeout: 3500 }));
    const photo = this.capturedPhoto || {};

    this.setData({
      captureStage: 'RENDERING_POSTCARD',
      statusBadge: 'CLOUD // PACKING',
      voiceActive: false,
      petScene: extracted.activity,
      petMood: extracted.mood,
      extractedSummary: `${extracted.activity} · ${extracted.mood} · ${extracted.keywords.join(' / ')}`,
      dialogPrompt: '云端正在自动提取关键词并包装成长明信片...',
    });

    const previewRes = await requestCloudPostcardPreview({
      petId: pet.id,
      petName: pet.name,
      breed: pet.breed,
      age: pet.age,
      weight: pet.weight || '',
      companionDays: pet.companionDays || 365,
      activity: extracted.activity,
      mood: extracted.mood,
      keywords: extracted.keywords,
      rawSpeech: extracted.rawSpeech,
      capturedAt: geo.timestamp.display,
      isoTime: geo.timestamp.iso,
      latitude: geo.latitude,
      longitude: geo.longitude,
      wgs84Text: geo.wgs84Text,
      address: geo.address,
      photoDataUrl: photo.dataUrl || '',
      recordCount: this.data.recordCount,
      source: 'rokid-glasses',
    });

    if (this.unloaded) return;

    this.currentDraft = previewRes.draft;
    this.setData(
      {
        captureStage: 'POSTCARD_PREVIEW',
        statusBadge: previewRes.online ? 'PREVIEW // CLOUD' : 'PREVIEW // LOCAL',
        previewFocus: 0,
        btnKeepCls: 'hud-btn hud-btn-active',
        btnSuppCls: 'hud-btn',
        btnRetakeCls: 'hud-btn',
        extractedSummary: `${this.currentDraft.activity} · ${this.currentDraft.mood} · ${(this.currentDraft.keywords || []).join(' / ')}`,
      },
      () => this.drawHudFrame(),
    );

    pushHudTelemetry({
      view: 'CAPTURE',
      stage: 'POSTCARD_PREVIEW',
      petName: pet.name,
      issueNo: this.currentDraft.issueNo,
    });

    this.speakThenListen(
      `已生成${pet.name}的明信片，请在眼前预览。满意说保留，想改说补充，不满意说重拍。`,
      '明信片预览：说“保留”归档 · “补充”改词 · “重拍”',
      '确认键执行高亮项 · 返回键取消 · 也可纯语音',
    );
  },

  supplementPostcardSpeech() {
    this.supplementing = true;
    this.setData({
      captureStage: 'ONE_LINE_VOICE',
      statusBadge: 'VOICE // ADD',
      oneLineFocus: 0,
      btnGenCardCls: 'hud-btn hud-btn-active',
      btnRelistenCls: 'hud-btn',
      liveTranscript: '',
    });
    this.speakThenListen(
      '好的，请再补充一句话，我为您重新提炼关键词。',
      '请补充一句话（自动重新提取明信片关键词）',
      '补充模式 · 说完自动刷新明信片预览',
    );
  },

  async keepAndCommitPostcard() {
    if (!this.currentDraft || this.data.captureStage === 'COMMITTING') return;
    this.speakSeq += 1;
    interruptTtsGuard();
    this.voiceEngine?.muteFor(2500);
    this.setData({
      captureStage: 'COMMITTING',
      statusBadge: 'SYNC // ARCHIVE',
      dialogPrompt: '正在正式保留明信片并同步至电脑时光画册...',
    });

    const result = await commitCloudPostcard(this.currentDraft);
    if (this.unloaded) return;

    this.currentDraft = null;
    this.lastSpokenLine = '';
    this.releasePreviewBitmap();

    const okMsg = result.synced
      ? `明信片已归档至电脑画册 (#${result.localCount})`
      : `明信片已本地保留，联网后补传 (#${result.localCount})`;

    this.setData({
      captureStage: 'READY',
      statusBadge: result.synced ? 'KEPT // SYNCED' : 'KEPT // LOCAL',
      readyFocus: 0,
      btnPhotoCls: 'hud-btn hud-btn-active',
      btnVideoCls: 'hud-btn',
      btnSwitchCls: 'hud-btn',
      recordCount: result.localCount,
      syncResultText: okMsg,
    });
    this.drawHudFrame();

    this.speakThenListen(
      `已保留${this.data.petName}的成长明信片。继续说拍照、开始录像，或说换宠物。`,
      '已保留 · 说“拍照 / 开始录像 / 换宠物”',
      '确认键拍照 · ↑↓切按钮 · 返回键换宠物',
    );
  },

  async retakeFromPostcardPreview() {
    if (this.currentDraft?.draftId) {
      discardCloudPostcardDraft(this.currentDraft.draftId);
    }
    this.currentDraft = null;
    this.isRetakeReuse = Boolean(this.lastSpokenLine);
    await this.triggerPhotoCapture(false);
  },

  // --- Video Plan A: Voice "开始录像" -> Pure Audio+Video Recording + Prominent Right-Temple-Key Guide ---
  async startVideoRecording() {
    if (this.data.captureStage === 'VIDEO_REC' || this.data.captureStage === 'VIDEO_STARTING') return;
    const seq = ++this.speakSeq;
    interruptTtsGuard();
    this.voiceEngine?.stop();

    this.setData({
      captureStage: 'VIDEO_STARTING',
      errorBanner: '',
      statusBadge: 'REC // START',
      voiceActive: false,
      dialogPrompt: '正在启动原声录像（方案A）...',
    });

    await speakAndWait('开始录像，请按右侧按键暂停或停止。');
    if (this.unloaded || seq !== this.speakSeq || this.data.activeView !== 'CAPTURE') return;

    try {
      await this.videoRecorder.start();
      if (this.unloaded || seq !== this.speakSeq || this.data.activeView !== 'CAPTURE') {
        this.videoRecorder.abort();
        return;
      }
      this.videoSeconds = 0;
      this.startVideoClock();

      this.setData(
        {
          captureStage: 'VIDEO_REC',
          statusBadge: 'REC // KEY STOP',
          videoTimecode: '00:00:00',
          videoSegments: 1,
          videoFocus: 0,
          btnVidPrimaryCls: 'hud-btn hud-btn-active',
          btnVidStopCls: 'hud-btn',
          dialogPrompt: '录像中（保留原声）· 请按右侧按键暂停或停止',
          voiceStateLabel: '方案A：右侧确认键暂停 · 返回键直接停止生成短片',
        },
        () => this.drawHudFrame(),
      );

      pushHudTelemetry({ view: 'CAPTURE', stage: 'VIDEO_REC', petName: this.data.petName, mode: 'plan-a' });
    } catch (error) {
      if (this.unloaded || this.data.activeView !== 'CAPTURE') return;
      this.setData({
        captureStage: 'READY',
        statusBadge: 'ERROR // CAM',
        readyFocus: 0,
        btnPhotoCls: 'hud-btn hud-btn-active',
        btnVideoCls: 'hud-btn',
        btnSwitchCls: 'hud-btn',
        errorBanner: `录像启动受限: ${error?.message || '请检查相机/麦克风权限'}`,
      });
      this.startListening();
    }
  },

  pauseVideoRecording() {
    if (this.data.captureStage !== 'VIDEO_REC') return;
    this.videoRecorder.pause();
    if (this.videoTimer) {
      clearInterval(this.videoTimer);
      this.videoTimer = null;
    }
    this.setData(
      {
        captureStage: 'VIDEO_PAUSED',
        statusBadge: 'REC // PAUSED',
        videoFocus: 0,
        btnVidPrimaryCls: 'hud-btn hud-btn-active',
        btnVidStopCls: 'hud-btn',
      },
      () => this.drawHudFrame(),
    );
    pushHudTelemetry({ view: 'CAPTURE', stage: 'VIDEO_PAUSED', durationSec: this.videoSeconds });
    this.speakThenListen(
      '录像已暂停。按确认键或说继续恢复，按返回键或说完成停止。',
      '录像已暂停 · 确认键/说“继续” · 返回键/说“完成”',
      '暂停态支持按键与语音双控',
    );
  },

  resumeVideoRecording() {
    if (this.data.captureStage !== 'VIDEO_PAUSED') return;
    this.speakSeq += 1;
    interruptTtsGuard();
    this.voiceEngine?.stop();
    this.videoRecorder.resume();
    this.startVideoClock();
    this.setData(
      {
        captureStage: 'VIDEO_REC',
        statusBadge: 'REC // KEY STOP',
        videoSegments: this.data.videoSegments + 1,
        videoFocus: 0,
        btnVidPrimaryCls: 'hud-btn hud-btn-active',
        btnVidStopCls: 'hud-btn',
        dialogPrompt: '继续录像（保留原声）· 请按右侧按键暂停或停止',
        voiceStateLabel: '方案A：右侧确认键暂停 · 返回键直接停止',
      },
      () => this.drawHudFrame(),
    );
  },

  async finishVideoRecording() {
    if (this.data.captureStage !== 'VIDEO_REC' && this.data.captureStage !== 'VIDEO_PAUSED') return;
    this.speakSeq += 1;
    interruptTtsGuard();
    this.voiceEngine?.stop();
    if (this.videoTimer) {
      clearInterval(this.videoTimer);
      this.videoTimer = null;
    }

    this.setData({
      captureStage: 'VIDEO_UPLOADING',
      statusBadge: 'AI // EDITING 12S',
      voiceActive: false,
      dialogPrompt: `录像已停止，云端正在生成 ${this.data.petName} 12s 成长主题片...`,
    });

    const [mediaResult, geo] = await Promise.all([
      this.videoRecorder.finish(),
      acquireLocationStamp({ timeout: 4000 }),
    ]);

    const uploadResult = await uploadPetVideoAndGenerateClip({
      petId: this.data.petId,
      petName: this.data.petName,
      breed: this.data.petBreed,
      age: this.data.petAge,
      scene: this.data.petScene,
      mood: this.data.petMood,
      durationSec: Math.max(3, this.videoSeconds),
      segments: Math.max(1, this.data.videoSegments),
      mimeType: mediaResult.mimeType,
      sizeBytes: mediaResult.sizeBytes,
      capturedAt: geo.timestamp.display,
      wgs84Text: geo.wgs84Text,
      address: geo.address,
    });

    if (this.unloaded) return;

    const clipTitle = uploadResult.clip?.title || `${this.data.petName} 12s 成长主题片`;
    this.setData({
      captureStage: 'READY',
      statusBadge: uploadResult.synced ? 'CLIP // READY' : 'CLIP // LOCAL',
      readyFocus: 0,
      btnPhotoCls: 'hud-btn hud-btn-active',
      btnVideoCls: 'hud-btn',
      btnSwitchCls: 'hud-btn',
      syncResultText: `[CLIP] ${clipTitle}`,
    });
    this.drawHudFrame();

    this.speakThenListen(
      `录像已完成，已生成${this.data.petName}的十二秒成长短片。继续说拍照、开始录像，或说换宠物。`,
      '12s 主题片已同步至电脑 · 说“拍照 / 开始录像 / 换宠物”',
      '确认键拍照 · ↑↓切按钮 · 返回键换宠物',
    );
  },

  startVideoClock() {
    if (this.videoTimer) clearInterval(this.videoTimer);
    this.videoTimer = setInterval(() => {
      if (this.unloaded || this.data.captureStage !== 'VIDEO_REC') return;
      this.videoSeconds += 1;
      this.setData({ videoTimecode: formatDuration(this.videoSeconds) });
      this.drawHudFrame();
    }, 1000);
  },

  // --- Central Voice Router ---
  routeVoiceUtterance(rawText) {
    const clean = String(rawText || '').trim();
    if (!clean) return;

    if (this.data.activeView === 'LOOKUP') {
      const intent = parseCloudLookupUtterance(clean, this.pets);
      if (intent.type === 'exit') {
        wx.exitMiniProgram({});
        return;
      }
      if (intent.type === 'pair_qr') {
        this.lastActionAt = 0;
        this.triggerQrCloudPairing();
        return;
      }
      if (intent.type === 'refresh') {
        this.refreshCloudRoster(true);
        return;
      }
      if (intent.type === 'pet_found') {
        this.lockPetAndEnterCapture(intent.pet, intent.autoAction, true);
        return;
      }
      if (intent.type === 'lookup_cloud_name') {
        this.resolveAndLockByName(intent.name, intent.autoAction);
        return;
      }
      this.speakThenListen('没听清名字，请再报一次宠物姓名，如小杜、年糕、豆包或可乐。');
      return;
    }

    const st = this.data.captureStage;
    if (st === 'READY') {
      const cmd = parseCaptureReadyCommand(clean, this.pets, this.data.petId);
      if (cmd.type === 'pair_qr') {
        this.lastActionAt = 0;
        this.triggerQrCloudPairing();
      } else if (cmd.type === 'photo') {
        if (cmd.switchedPet) this.lockPetAndEnterCapture(cmd.switchedPet, 'photo', false);
        else this.triggerPhotoCapture(false);
      } else if (cmd.type === 'video') {
        if (cmd.switchedPet) this.lockPetAndEnterCapture(cmd.switchedPet, 'video', false);
        else this.startVideoRecording();
      } else if (cmd.type === 'switch_pet') {
        this.returnToLookup();
      } else if (cmd.type === 'hot_switch') {
        this.lockPetAndEnterCapture(cmd.pet, 'ready', true);
      }
      return;
    }

    if (st === 'ONE_LINE_VOICE') {
      this.processOneLineSpeech(clean);
      return;
    }

    if (st === 'POSTCARD_PREVIEW') {
      const decision = parsePostcardDecision(clean);
      if (decision === 'keep') this.keepAndCommitPostcard();
      else if (decision === 'supplement') this.supplementPostcardSpeech();
      else if (decision === 'retake') this.retakeFromPostcardPreview();
      else this.speakThenListen('请说保留、补充，或重拍。');
      return;
    }

    if (st === 'VIDEO_PAUSED') {
      const vCmd = parsePausedVideoCommand(clean);
      if (vCmd === 'resume') this.resumeVideoRecording();
      else if (vCmd === 'finish') this.finishVideoRecording();
    }
  },
};
</script>

<page>
  <view class="hud-canvas">
    <!-- Top Instrument Bar -->
    <view class="top-bar">
      <view class="top-left">
        <view class="beacon-dot"></view>
        <text class="app-title">宠物拍照</text>
        <text class="sep">|</text>
        <text class="mono-meta" ink:if="{{activeView === 'LOOKUP'}}">{{cloudSyncTag}} · {{cloudHostLabel}}</text>
        <text class="mono-meta" ink:else>{{petName}} · {{petBreed}} · DAY {{petDays}}</text>
      </view>
      <view class="top-right">
        <text class="status-chip">{{statusBadge}}</text>
        <text class="mono-clock">{{clockText}}</text>
      </view>
    </view>

    <view class="hairline"></view>

    <!-- VIEW 1: CLOUD ARCHIVE LOOKUP (No complex creation on Glasses) -->
    <view class="entry-body" ink:if="{{activeView === 'LOOKUP'}}">
      <view class="voice-prompt-box">
        <view class="prompt-head">
          <text class="prompt-title">{{dialogPrompt}}</text>
          <text class="mono-tag">{{asrEngineTag}} · {{lookupRangeLabel}}</text>
        </view>
        <text class="transcript-line" ink:if="{{liveTranscript}}">ASR: {{liveTranscript}}</text>
        <text class="error-line" ink:if="{{errorBanner}}">[!] {{errorBanner}}</text>
      </view>

      <view class="entry-list">
        <view
          class="{{item.rowCls}}"
          ink:for="{{petRows}}"
          ink:key="id"
          data-id="{{item.id}}"
          bindtap="onTapSelectPet"
        >
          <view class="row-left">
            <text class="row-index">{{item.idxText}}</text>
            <text class="row-name">{{item.name}}</text>
            <text class="row-breed">{{item.breed}}</text>
          </view>
          <text class="row-meta">{{item.age}} · DAY {{item.days}}</text>
        </view>
      </view>

      <view class="lookup-tools">
        <view class="{{btnPairCls}}" bindtap="triggerQrCloudPairing">
          <text class="hud-btn-label">扫码绑定云端</text>
        </view>
        <view class="{{btnRefreshCls}}" bindtap="refreshCloudRoster">
          <text class="hud-btn-label">刷新云端档案</text>
        </view>
      </view>

      <view class="footer-bar">
        <text class="footer-hint">{{voiceStateLabel}}</text>
        <text class="footer-keys">建档请在电脑端</text>
      </view>
    </view>

    <!-- VIEW 2: CAPTURE + CLOUD POSTCARD PREVIEW + PLAN A VIDEO -->
    <view class="work-body" ink:if="{{activeView === 'CAPTURE'}}">
      <view class="reticle-wrap">
        <canvas id="hudCanvas" class="optical-canvas" width="448" height="156"></canvas>
      </view>

      <view class="dialog-panel">
        <view class="dialog-row">
          <text class="dialog-prompt">{{dialogPrompt}}</text>
          <text class="mono-tag">{{petName}} · {{petAge}}</text>
        </view>

        <text class="transcript-line" ink:if="{{liveTranscript && captureStage === 'ONE_LINE_VOICE'}}">ASR: {{liveTranscript}}</text>
        <text class="note-preview" ink:if="{{extractedSummary && captureStage !== 'VIDEO_REC'}}">{{extractedSummary}}</text>
        <text class="sync-ok" ink:if="{{syncResultText}}">[OK] {{syncResultText}}</text>
        <text class="error-line" ink:if="{{errorBanner}}">[!] {{errorBanner}}</text>

        <view class="action-strip" ink:if="{{captureStage === 'READY'}}">
          <view class="{{btnPhotoCls}}" bindtap="onTapPhoto">
            <text class="hud-btn-label">01 进行拍照</text>
          </view>
          <view class="{{btnVideoCls}}" bindtap="onTapVideo">
            <text class="hud-btn-label">02 开始录像</text>
          </view>
          <view class="{{btnSwitchCls}}" bindtap="onTapSwitchPet">
            <text class="hud-btn-label">换宠物</text>
          </view>
        </view>

        <view class="action-strip" ink:if="{{captureStage === 'ONE_LINE_VOICE'}}">
          <view class="{{btnGenCardCls}}" bindtap="onTapGenerateCard">
            <text class="hud-btn-label">提取关键词生成明信片</text>
          </view>
          <view class="{{btnRelistenCls}}" bindtap="startListening">
            <text class="hud-btn-label">重新拾音</text>
          </view>
        </view>

        <view class="action-strip" ink:if="{{captureStage === 'POSTCARD_PREVIEW'}}">
          <view class="{{btnKeepCls}}" bindtap="onTapKeepCard">
            <text class="hud-btn-label">保留明信片</text>
          </view>
          <view class="{{btnSuppCls}}" bindtap="onTapSupplementCard">
            <text class="hud-btn-label">补充一句话</text>
          </view>
          <view class="{{btnRetakeCls}}" bindtap="onTapRetakeCard">
            <text class="hud-btn-label">重拍</text>
          </view>
        </view>

        <view class="action-strip" ink:if="{{captureStage === 'VIDEO_REC' || captureStage === 'VIDEO_PAUSED'}}">
          <view class="{{btnVidPrimaryCls}}" ink:if="{{captureStage === 'VIDEO_REC'}}" bindtap="onTapPauseVideo">
            <text class="hud-btn-label">右侧确认键 · 暂停</text>
          </view>
          <view class="{{btnVidPrimaryCls}}" ink:if="{{captureStage === 'VIDEO_PAUSED'}}" bindtap="onTapResumeVideo">
            <text class="hud-btn-label">确认键 · 继续</text>
          </view>
          <view class="{{btnVidStopCls}}" bindtap="onTapFinishVideo">
            <text class="hud-btn-label">返回键 · 停止录像</text>
          </view>
        </view>
      </view>

      <view class="footer-bar">
        <text class="footer-hint">{{voiceStateLabel}}</text>
        <text class="footer-keys">{{wgs84Text}}</text>
      </view>
    </view>
  </view>
</page>

<style>
.hud-canvas {
  width: 480px;
  height: 352px;
  background-color: #000000;
  padding: 12px 16px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  color: rgba(64, 255, 94, 0.72);
  font-family: sans-serif;
  overflow: hidden;
}

.top-bar {
  flex: 0 0 auto;
  display: flex;
  flex-direction: row;
  justify-content: space-between;
  align-items: center;
  height: 22px;
}

.top-left,
.top-right {
  flex: 0 0 auto;
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 8px;
}

.beacon-dot {
  flex: 0 0 auto;
  width: 6px;
  height: 6px;
  border-radius: 9999px;
  background-color: #40ff5e;
}

.app-title {
  flex: 0 0 auto;
  font-size: 14px;
  font-weight: 500;
  color: #40ff5e;
}

.sep {
  flex: 0 0 auto;
  font-size: 11px;
  color: rgba(64, 255, 94, 0.24);
}

.mono-meta {
  flex: 0 0 auto;
  font-family: monospace;
  font-size: 10px;
  color: rgba(64, 255, 94, 0.72);
}

.status-chip {
  flex: 0 0 auto;
  font-family: monospace;
  font-size: 10px;
  color: #40ff5e;
  border: 1px solid rgba(64, 255, 94, 0.48);
  border-radius: 4px;
  padding: 1px 6px;
}

.mono-clock {
  flex: 0 0 auto;
  font-family: monospace;
  font-size: 11px;
  color: rgba(64, 255, 94, 0.72);
}

.hairline {
  flex: 0 0 auto;
  width: 100%;
  height: 1px;
  background-color: rgba(64, 255, 94, 0.24);
  margin: 4px 0;
}

/* Three-value flex required on Rokid Glasses device (flex:1 shorthand is not parsed on device). */
.entry-body {
  flex: 1 1 0;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 6px;
}

.voice-prompt-box {
  flex: 0 0 auto;
  border: 1px solid rgba(64, 255, 94, 0.48);
  border-radius: 6px;
  background-color: rgba(64, 255, 94, 0.06);
  padding: 7px 10px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.prompt-head {
  display: flex;
  flex-direction: row;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}

.prompt-title {
  flex: 1 1 0;
  font-size: 13px;
  font-weight: 500;
  color: #40ff5e;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.entry-list {
  flex: 1 1 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.entry-row {
  flex: 0 0 auto;
  height: 36px;
  padding: 0 10px;
  box-sizing: border-box;
  border: 1px solid rgba(64, 255, 94, 0.24);
  border-radius: 4px;
  background-color: transparent;
  display: flex;
  flex-direction: row;
  justify-content: space-between;
  align-items: center;
}

.entry-row:hover {
  border-color: rgba(64, 255, 94, 0.48);
  background-color: rgba(64, 255, 94, 0.06);
}

.entry-row-active {
  background-color: rgba(64, 255, 94, 0.14);
  border: 2px solid #40ff5e;
}

.entry-row-active:hover {
  background-color: rgba(64, 255, 94, 0.14);
  border-color: #40ff5e;
}

.row-left {
  flex: 0 0 auto;
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 8px;
}

.row-index {
  flex: 0 0 auto;
  font-family: monospace;
  font-size: 11px;
  color: rgba(64, 255, 94, 0.48);
}

.row-name {
  flex: 0 0 auto;
  font-size: 14px;
  font-weight: 500;
  color: #40ff5e;
}

.row-breed {
  flex: 0 0 auto;
  font-size: 11px;
  color: rgba(64, 255, 94, 0.72);
}

.row-meta {
  flex: 0 0 auto;
  font-family: monospace;
  font-size: 10px;
  color: rgba(64, 255, 94, 0.48);
}

.lookup-tools {
  flex: 0 0 auto;
  display: flex;
  flex-direction: row;
  gap: 8px;
}

.work-body {
  flex: 1 1 0;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 6px;
}

.reticle-wrap {
  flex: 0 0 auto;
  width: 448px;
  height: 156px;
  border: 1px solid rgba(64, 255, 94, 0.24);
  border-radius: 2px;
  background-color: #000000;
  overflow: hidden;
}

.optical-canvas {
  width: 448px;
  height: 156px;
}

.dialog-panel {
  flex: 1 1 0;
  border: 1px solid rgba(64, 255, 94, 0.24);
  border-radius: 6px;
  background-color: rgba(64, 255, 94, 0.06);
  padding: 7px 10px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 3px;
}

.dialog-row {
  flex: 0 0 auto;
  display: flex;
  flex-direction: row;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}

.dialog-prompt {
  flex: 1 1 0;
  font-size: 12px;
  font-weight: 500;
  color: #40ff5e;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.mono-tag {
  flex: 0 0 auto;
  font-family: monospace;
  font-size: 10px;
  color: rgba(64, 255, 94, 0.72);
  border: 1px solid rgba(64, 255, 94, 0.24);
  border-radius: 4px;
  padding: 1px 6px;
}

.transcript-line {
  flex: 0 0 auto;
  font-size: 11px;
  color: #40ff5e;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.note-preview {
  flex: 0 0 auto;
  font-size: 11px;
  color: rgba(64, 255, 94, 0.72);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.sync-ok {
  flex: 0 0 auto;
  font-family: monospace;
  font-size: 10px;
  color: #40ff5e;
}

.error-line {
  flex: 0 0 auto;
  font-size: 10px;
  color: #40ff5e;
  border: 1px dashed rgba(64, 255, 94, 0.72);
  border-radius: 4px;
  padding: 2px 6px;
}

.action-strip {
  flex: 0 0 auto;
  display: flex;
  flex-direction: row;
  gap: 8px;
  margin-top: 2px;
}

/* Rendered as <view> instead of native <button> so host hover never repaints black or hijacks cursor. */
.hud-btn {
  flex: 0 0 auto;
  height: 28px;
  padding: 0 11px;
  box-sizing: border-box;
  border-radius: 4px;
  border: 1px solid rgba(64, 255, 94, 0.48);
  background-color: transparent;
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: center;
}

.hud-btn:hover {
  border-color: rgba(64, 255, 94, 0.72);
  background-color: rgba(64, 255, 94, 0.08);
}

.hud-btn-active {
  background-color: rgba(64, 255, 94, 0.14);
  border: 2px solid #40ff5e;
}

.hud-btn-active:hover {
  background-color: rgba(64, 255, 94, 0.14);
  border-color: #40ff5e;
}

.hud-btn-label {
  font-size: 11px;
  font-weight: 500;
  color: #40ff5e;
  white-space: nowrap;
}

.footer-bar {
  flex: 0 0 auto;
  display: flex;
  flex-direction: row;
  justify-content: space-between;
  align-items: center;
  height: 18px;
}

.footer-hint {
  flex: 1 1 0;
  font-size: 10px;
  color: rgba(64, 255, 94, 0.72);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.footer-keys {
  flex: 0 0 auto;
  font-family: monospace;
  font-size: 10px;
  color: rgba(64, 255, 94, 0.48);
}
</style>
