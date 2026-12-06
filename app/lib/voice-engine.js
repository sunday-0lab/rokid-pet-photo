import { extractPetNameFromSpeech, findPetInRoster } from './pet-store.js';

const PREFERRED_MIMES = ['audio/ogg;codecs=opus', 'audio/wav'];
const PREFERRED_VAD_SILENCE_MS = 850;
const FRAME_MS = 250;
const MAX_PENDING_BYTES = 128000;
const MAX_AUTO_RESTART_ERRORS = 4;

let speechGuardTimer = null;
let speechGuardResolve = null;

function cancelActiveSpeechGuard() {
  if (speechGuardTimer) {
    clearTimeout(speechGuardTimer);
    speechGuardTimer = null;
  }
  if (speechGuardResolve) {
    const done = speechGuardResolve;
    speechGuardResolve = null;
    done();
  }
}

export function interruptTtsGuard() {
  cancelActiveSpeechGuard();
}

/**
 * Play a concise TTS prompt without hanging and with an immediately cancelable guard.
 * Note: caller keeps the hardware mic locked via voiceEngine.muteFor() instead of stopping MediaRecorder,
 * so Rokid OS ("乐奇") never reclaims the microphone between prompts.
 */
export function speakAndWait(text) {
  cancelActiveSpeechGuard();
  const clean = String(text || '').trim();
  if (!clean) return Promise.resolve();

  const hasSpeechApi = typeof speechSynthesis !== 'undefined'
    && typeof SpeechSynthesisUtterance === 'function'
    && typeof speechSynthesis.speak === 'function';

  if (!hasSpeechApi) {
    return Promise.resolve();
  }

  try {
    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.lang = 'zh-CN';
    speechSynthesis.speak(utterance, 'immediate');
  } catch (error) {
    console.warn('[pet-photo] speechSynthesis.speak unavailable:', error?.message || error);
    return Promise.resolve();
  }

  const guardMs = Math.min(2200, Math.max(650, clean.length * 125));
  return new Promise((resolve) => {
    speechGuardResolve = resolve;
    speechGuardTimer = setTimeout(() => {
      speechGuardTimer = null;
      speechGuardResolve = null;
      resolve();
    }, guardMs);
  });
}

function isOggOpusHeader(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 36) return false;
  const packetOffset = 27 + bytes[26];
  if (bytes.length < packetOffset + 8) return false;
  const matches = (offset, label) => Array.from(label).every(
    (char, index) => bytes[offset + index] === char.charCodeAt(0),
  );
  return matches(0, 'OggS') && matches(packetOffset, 'OpusHead');
}

function pickSupportedAudioMime(capabilities) {
  const formats = Array.isArray(capabilities?.audioFormats) ? capabilities.audioFormats : [];
  const normalized = formats.map((f) => String(f?.mimeType || '').toLowerCase().replace(/\s/g, ''));
  const Recorder = typeof MediaRecorder === 'undefined' ? null : MediaRecorder;
  if (!Recorder) return '';

  for (const candidate of PREFERRED_MIMES) {
    const hostSupports = normalized.includes(candidate);
    const recorderSupports = typeof Recorder.isTypeSupported !== 'function' || Recorder.isTypeSupported(candidate);
    if (hostSupports && recorderSupports) return candidate;
  }
  return '';
}

function negotiateVadSegmentation(capabilities) {
  const modes = Array.isArray(capabilities?.segmentationModes) ? capabilities.segmentationModes : [];
  if (!modes.includes('vad')) return undefined;
  const timing = capabilities?.vadSilenceDuration;
  if (timing && timing.supported && typeof timing.minMs === 'number' && typeof timing.maxMs === 'number') {
    return {
      mode: 'vad',
      silenceDurationMs: Math.min(timing.maxMs, Math.max(timing.minMs, PREFERRED_VAD_SILENCE_MS)),
    };
  }
  return 'vad';
}

function readResultSegment(event) {
  const results = event?.results;
  if (!results || typeof results.length !== 'number' || results.length === 0) {
    return { index: -1, text: '', isFinal: false };
  }
  const index = typeof event.resultIndex === 'number' ? event.resultIndex : results.length - 1;
  const result = results[index] || results[results.length - 1];
  const alt = result && result[0];
  return {
    index,
    text: alt && alt.transcript ? String(alt.transcript).trim() : '',
    isFinal: Boolean(result && result.isFinal),
  };
}

/**
 * Audio constraint chain aligned with Rokid official `realtime-voice-intelligence/lib/asr.js`:
 * explicitly prefers `microphoneMode: 'wearer'` and `echoCancellation: false` to hold the mic reliably.
 */
async function openWearerMicStream() {
  const devices = typeof navigator !== 'undefined' ? navigator.mediaDevices : null;
  if (!devices || typeof devices.getUserMedia !== 'function') {
    throw new Error('MIC_API_UNAVAILABLE');
  }
  const chain = [
    { captureSource: 'microphone', microphoneMode: 'wearer', echoCancellation: false },
    { captureSource: 'microphone', microphoneMode: 'wearer' },
    { captureSource: 'microphone' },
    true,
  ];
  let lastError = null;
  for (const audio of chain) {
    try {
      return await devices.getUserMedia({
        audio: { ...(audio === true ? {} : audio), sampleRate: 16000, channelCount: 1 },
      });
    } catch (error) {
      lastError = error;
      if (!error || error.name !== 'OverconstrainedError') throw error;
    }
  }
  throw lastError || new Error('MIC_UNAVAILABLE');
}

function createRecognitionSessionSafe(options) {
  try {
    return new SpeechRecognitionSession(options);
  } catch (error) {
    if (options && options.phrases) {
      const fallbackOptions = { ...options };
      delete fallbackOptions.phrases;
      return new SpeechRecognitionSession(fallbackOptions);
    }
    throw error;
  }
}

/**
 * Continuous Exclusive-Mic VAD Voice Engine:
 * Holds `getUserMedia` + `MediaRecorder` + `SpeechRecognitionSession` continuously so Rokid OS ("乐奇")
 * does not reclaim the microphone and pop out to web-search pet names or mood sentences.
 * During brief TTS playback, use `muteFor(ms)` instead of `stop()` so the hardware mic lock stays intact.
 */
export function createVadVoiceEngine() {
  let runToken = 0;
  let activeRun = null;
  let restartTimer = null;
  let consecutiveErrors = 0;
  let muteUntilTs = 0;
  let currentHandlers = null;
  let webHostUnsupported = false;
  let hotwords = [
    '小杜', '小度', '年糕', '豆包', '可乐',
    '拍照', '进行拍照', '开始录像', '保留', '补充', '重拍', '跳过', '扫码配对', '换宠物',
  ];

  function clearRestartTimer() {
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }
  }

  function stopTracks(stream) {
    if (!stream || typeof stream.getTracks !== 'function') return;
    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch (_) {
        // Ignore stopped tracks.
      }
    }
  }

  function disposeActiveRun() {
    const run = activeRun;
    activeRun = null;
    if (!run) return;

    if (run.writer) {
      try {
        Promise.resolve(run.writer.abort()).catch(() => {});
      } catch (_) {
        // Ignore abort errors.
      }
    }
    if (run.recorder && run.recorder.state !== 'inactive') {
      try {
        run.recorder.stop();
      } catch (_) {
        // Ignore stop errors.
      }
    }
    stopTracks(run.stream);
  }

  function stop() {
    runToken += 1;
    muteUntilTs = 0;
    clearRestartTimer();
    disposeActiveRun();
  }

  function muteFor(ms) {
    const duration = Number(ms) || 0;
    if (duration <= 0) {
      muteUntilTs = 0;
      return;
    }
    muteUntilTs = Math.max(muteUntilTs, Date.now() + duration);
  }

  function unmuteNow() {
    muteUntilTs = 0;
  }

  function isMuted() {
    return Date.now() < muteUntilTs;
  }

  function scheduleAutoRestart(token, handlers) {
    if (!handlers?.autoRestart || token !== runToken || webHostUnsupported) return;
    if (consecutiveErrors >= MAX_AUTO_RESTART_ERRORS) return;
    clearRestartTimer();
    const delayMs = 350 + consecutiveErrors * 300;
    restartTimer = setTimeout(() => {
      restartTimer = null;
      if (token !== runToken) return;
      start(handlers);
    }, delayMs);
  }

  async function startVadStreaming(token, handlers) {
    const caps = await SpeechRecognitionSession.getCapabilities();
    if (token !== runToken) return;

    const mimeType = pickSupportedAudioMime(caps);
    if (!mimeType) {
      throw new Error('AUDIO_FORMAT_UNSUPPORTED');
    }

    const segmentation = negotiateVadSegmentation(caps);
    const stream = await openWearerMicStream();
    if (token !== runToken) {
      stopTracks(stream);
      return;
    }

    const run = {
      stream,
      mimeType,
      recorder: null,
      writer: null,
      queue: Promise.resolve(),
      pendingBytes: 0,
      headerSent: false,
      lastFinalIndex: -1,
    };
    activeRun = run;

    const phrases = caps.phrases
      ? hotwords.slice(0, 24).map((phrase) => ({ phrase, boost: 5 }))
      : undefined;

    const session = createRecognitionSessionSafe({
      lang: 'zh-CN',
      interimResults: Boolean(caps.interimResults),
      audio: { mimeType },
      ...(segmentation ? { segmentation } : {}),
      ...(phrases ? { phrases } : {}),
    });

    if (caps.contextUpdates && typeof session.updateContext === 'function') {
      const petHint = hotwords.slice(0, 8).join('、');
      Promise.resolve(session.updateContext([
        { role: 'user', text: `我正在宠物拍照应用里报宠物姓名（${petHint}）或描述宠物此刻状态和心情` },
        { role: 'assistant', text: '收到，我会准确识别宠物名字、拍照录像指令和心情描述' },
      ])).catch(() => {});
    }

    run.writer = session.audio.getWriter();

    session.onresult = (event) => {
      if (token !== runToken) return;
      consecutiveErrors = 0;
      if (isMuted()) return;
      const { index, text, isFinal } = readResultSegment(event);
      if (!text) return;
      if (isFinal) {
        if (index <= run.lastFinalIndex) return;
        run.lastFinalIndex = index;
        currentHandlers?.onFinal?.(text);
      } else {
        currentHandlers?.onInterim?.(text);
      }
    };
    session.onerror = (event) => {
      if (token !== runToken) return;
      consecutiveErrors += 1;
      disposeActiveRun();
      const errCode = event?.error || 'ASR_SESSION_ERROR';
      currentHandlers?.onError?.(errCode);
      scheduleAutoRestart(token, currentHandlers);
    };
    session.onend = () => {
      if (token !== runToken) return;
      disposeActiveRun();
      currentHandlers?.onEnd?.();
      scheduleAutoRestart(token, currentHandlers);
    };

    const recorder = new MediaRecorder(stream, { mimeType });
    run.recorder = recorder;
    recorder.onstart = () => {
      if (token === runToken) {
        consecutiveErrors = 0;
        currentHandlers?.onStart?.(mimeType.includes('opus') ? 'vad-opus' : 'vad-wav');
      }
    };
    recorder.ondataavailable = (event) => {
      if (token !== runToken || !event?.data?.size) return;
      const blob = event.data;
      run.pendingBytes += blob.size;
      if (run.pendingBytes > MAX_PENDING_BYTES) {
        consecutiveErrors += 1;
        disposeActiveRun();
        currentHandlers?.onError?.('ASR_BACKPRESSURE');
        scheduleAutoRestart(token, currentHandlers);
        return;
      }
      run.queue = run.queue.then(async () => {
        if (token !== runToken) return;
        const buf = await blob.arrayBuffer();
        if (token !== runToken) return;
        if (!run.headerSent) {
          if (mimeType === 'audio/ogg;codecs=opus' && !isOggOpusHeader(buf)) {
            throw new Error('INVALID_OPUS_HEADER');
          }
          run.headerSent = true;
        }
        await run.writer.write(buf);
        run.pendingBytes -= blob.size;
      }).catch((err) => {
        if (token === runToken) {
          consecutiveErrors += 1;
          disposeActiveRun();
          currentHandlers?.onError?.(err?.message || 'ASR_WRITE_ERROR');
          scheduleAutoRestart(token, currentHandlers);
        }
      });
    };
    recorder.onerror = (event) => {
      if (token !== runToken) return;
      consecutiveErrors += 1;
      disposeActiveRun();
      currentHandlers?.onError?.(event?.error?.message || 'RECORDER_ERROR');
      scheduleAutoRestart(token, currentHandlers);
    };
    recorder.start(FRAME_MS);
  }

  /**
   * Ensure the exclusive hardware mic + SpeechRecognitionSession is running.
   * If already running, simply updates handlers and keeps the mic stream uninterrupted (zero gap for 乐奇!).
   */
  async function ensureStarted(handlers = {}) {
    currentHandlers = handlers;
    if (activeRun && activeRun.recorder && activeRun.recorder.state === 'recording') {
      return true;
    }
    return start(handlers);
  }

  async function start(handlers = {}) {
    currentHandlers = handlers;
    clearRestartTimer();
    disposeActiveRun();
    const token = ++runToken;

    if (typeof SpeechRecognitionSession === 'function' && typeof SpeechRecognitionSession.getCapabilities === 'function') {
      try {
        await startVadStreaming(token, handlers);
        return true;
      } catch (error) {
        const msg = String(error?.message || error || '');
        if (/not configured on Web host/i.test(msg)) {
          webHostUnsupported = true;
          handlers.onError?.('WEB_PREVIEW_NO_ASR');
          return false;
        }
        console.warn('[pet-photo] exclusive VAD mic error:', msg);
        if (token !== runToken) return false;
        if (/NotAllowedError|InvalidStateError|interaction/i.test(msg)) {
          handlers.onError?.('NEED_USER_GESTURE');
        } else {
          handlers.onError?.(msg || 'MIC_LOCK_RETRY');
          scheduleAutoRestart(token, handlers);
        }
        return false;
      }
    }

    webHostUnsupported = true;
    handlers.onError?.('WEB_PREVIEW_NO_ASR');
    return false;
  }

  function setHotwords(petNames = []) {
    const base = [
      '小杜', '小度', '年糕', '豆包', '可乐',
      '拍照', '进行拍照', '开始录像', '录像', '摄影',
      '保留', '补充', '修改', '重拍', '跳过', '换宠物', '扫码配对', '绑定云端', '刷新档案',
    ];
    hotwords = Array.from(new Set([...petNames.filter(Boolean), ...base]));
  }

  return {
    start,
    ensureStarted,
    stop,
    muteFor,
    unmuteNow,
    setHotwords,
    resetErrors: () => {
      consecutiveErrors = 0;
      webHostUnsupported = false;
    },
    isActive: () => Boolean(activeRun && activeRun.recorder && activeRun.recorder.state === 'recording'),
  };
}

// --- Intent Parsers ---

export function parseCloudLookupUtterance(rawText, pets) {
  const clean = String(rawText || '').trim();
  if (!clean) return { type: 'unknown' };
  if (/(退出|关闭软件)/.test(clean)) return { type: 'exit' };
  if (/(扫码|配对|绑定云端|连接电脑|配置云端)/.test(clean)) return { type: 'pair_qr' };
  if (/(刷新|同步档案|更新列表)/.test(clean)) return { type: 'refresh' };

  const wantsPhoto = /(进行拍照|拍照|拍一张|照相|定格)/.test(clean);
  const wantsVideo = /(开始录像|录像|拍视频|录视频|摄影)/.test(clean);
  const autoAction = wantsPhoto ? 'photo' : (wantsVideo ? 'video' : 'ready');

  const localMatch = findPetInRoster(pets, clean);
  if (localMatch) {
    return { type: 'pet_found', pet: localMatch, autoAction };
  }

  const candidateName = extractPetNameFromSpeech(clean);
  if (candidateName) {
    return { type: 'lookup_cloud_name', name: candidateName, autoAction };
  }
  return { type: 'unknown' };
}

export function parseCaptureReadyCommand(rawText, pets, activePetId) {
  const clean = String(rawText || '').trim();
  if (!clean) return { type: 'unknown' };

  if (/(扫码|配对|绑定云端)/.test(clean)) return { type: 'pair_qr' };
  if (/(进行拍照|拍照|拍一张|照相|定格|咔嚓)/.test(clean)) {
    const named = findPetInRoster(pets, clean);
    return { type: 'photo', switchedPet: named && named.id !== activePetId ? named : null };
  }
  if (/(开始录像|录像|拍视频|录视频|摄影)/.test(clean)) {
    const named = findPetInRoster(pets, clean);
    return { type: 'video', switchedPet: named && named.id !== activePetId ? named : null };
  }
  if (/(换宠物|切换宠物|换一只|返回列表|返回首页|重新选)/.test(clean)) {
    return { type: 'switch_pet' };
  }
  const other = findPetInRoster(pets, clean);
  if (other && other.id !== activePetId) {
    return { type: 'hot_switch', pet: other };
  }
  return { type: 'unknown' };
}

export function parsePostcardDecision(rawText) {
  const clean = String(rawText || '').trim();
  if (!clean) return 'unknown';
  if (/(重拍|重新拍|再拍一张|不通过|不满意|不要|重来|放弃)/.test(clean)) return 'retake';
  if (/(补充|修改|改词|改一下|加一句|再加|编辑)/.test(clean)) return 'supplement';
  if (/(保留|确认|通过|满意|保存|好的|可以|就这张|收藏)/.test(clean)) return 'keep';
  return 'unknown';
}

export function parsePausedVideoCommand(rawText) {
  const clean = String(rawText || '').trim();
  if (!clean) return 'unknown';
  if (/(完成|停止|结束|保存|生成短片)/.test(clean)) return 'finish';
  if (/(继续|恢复|接着录)/.test(clean)) return 'resume';
  return 'unknown';
}
