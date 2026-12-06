import { extractPetNameFromSpeech, findPetInRoster } from './pet-store.js';

const OPUS_MIME = 'audio/ogg;codecs=opus';
const PREFERRED_VAD_SILENCE_MS = 800;
const FRAME_MS = 250;
const MAX_PENDING_BYTES = 128000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Echo-safe TTS: synthesizes and waits for playback completion before opening the mic.
 */
export async function speakAndWait(text) {
  const clean = String(text || '').trim();
  if (!clean) return;
  const estimatedMs = Math.min(6500, Math.max(1000, clean.length * 205 + 320));

  try {
    if (
      typeof speechSynthesis !== 'undefined' &&
      typeof SpeechSynthesisUtterance === 'function' &&
      typeof speechSynthesis.synthesize === 'function' &&
      typeof SpeechAudioPlayer === 'function'
    ) {
      const utterance = new SpeechSynthesisUtterance(clean);
      utterance.lang = 'zh-CN';
      const task = await speechSynthesis.synthesize(utterance, { subtitles: 'none' });
      const player = new SpeechAudioPlayer(task);
      try {
        player.play();
        const meta = await Promise.race([
          task.finished,
          sleep(estimatedMs + 1200).then(() => ({ duration: estimatedMs / 1000 })),
        ]);
        const waitMs = meta && Number.isFinite(meta.duration) && meta.duration > 0
          ? Math.min(7200, Math.round(meta.duration * 1000) + 200)
          : estimatedMs;
        await sleep(waitMs);
      } finally {
        try {
          player.stop();
          player.destroy();
        } catch (_) {
          // Ignore teardown errors.
        }
      }
      return;
    }

    if (typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance === 'function') {
      const utterance = new SpeechSynthesisUtterance(clean);
      utterance.lang = 'zh-CN';
      speechSynthesis.speak(utterance, 'immediate');
      await sleep(estimatedMs);
    }
  } catch (error) {
    console.warn('[pet-photo] speakAndWait fallback:', error);
    await sleep(500);
  }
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

async function openWearerMicStream() {
  const devices = typeof navigator !== 'undefined' ? navigator.mediaDevices : null;
  if (!devices || typeof devices.getUserMedia !== 'function') {
    throw new Error('MIC_API_UNAVAILABLE');
  }
  const chain = [
    { captureSource: 'microphone', microphoneMode: 'wearer', echoCancellation: true },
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

export function createVadVoiceEngine() {
  let runToken = 0;
  let activeRun = null;
  let hotwords = ['小杜', '年糕', '豆包', '可乐', '拍照', '进行拍照', '开始录像', '保留', '补充', '重拍', '跳过', '扫码配对', '换宠物'];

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

  function stop() {
    runToken += 1;
    const run = activeRun;
    activeRun = null;
    if (!run) return;

    if (run.recognition) {
      run.recognition.onresult = null;
      run.recognition.onerror = null;
      run.recognition.onend = null;
      try {
        run.recognition.abort();
      } catch (_) {
        // Ignore abort errors.
      }
    }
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

  async function startVadStreaming(token, handlers) {
    const caps = await SpeechRecognitionSession.getCapabilities();
    if (token !== runToken) return;
    const formats = Array.isArray(caps?.audioFormats) ? caps.audioFormats : [];
    const supportsOpus = formats.some(
      (f) => String(f?.mimeType || '').toLowerCase().replace(/\s/g, '') === OPUS_MIME,
    );
    if (!supportsOpus || typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported(OPUS_MIME)) {
      throw new Error('OPUS_UNSUPPORTED');
    }

    const segmentation = negotiateVadSegmentation(caps);
    const stream = await openWearerMicStream();
    if (token !== runToken) {
      stopTracks(stream);
      return;
    }

    const run = {
      stream,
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

    const session = new SpeechRecognitionSession({
      lang: 'zh-CN',
      interimResults: Boolean(caps.interimResults),
      audio: { mimeType: OPUS_MIME },
      ...(segmentation ? { segmentation } : {}),
      ...(phrases ? { phrases } : {}),
    });
    run.writer = session.audio.getWriter();

    session.onresult = (event) => {
      if (token !== runToken) return;
      const { index, text, isFinal } = readResultSegment(event);
      if (!text) return;
      if (isFinal) {
        if (index <= run.lastFinalIndex) return;
        run.lastFinalIndex = index;
        handlers.onFinal?.(text);
      } else {
        handlers.onInterim?.(text);
      }
    };
    session.onerror = (event) => {
      if (token !== runToken) return;
      stop();
      handlers.onError?.(event?.error || 'ASR_SESSION_ERROR');
    };
    session.onend = () => {
      if (token !== runToken) return;
      stop();
      handlers.onEnd?.();
    };

    const recorder = new MediaRecorder(stream, { mimeType: OPUS_MIME });
    run.recorder = recorder;
    recorder.onstart = () => {
      if (token === runToken) handlers.onStart?.('vad-stream');
    };
    recorder.ondataavailable = (event) => {
      if (token !== runToken || !event?.data?.size) return;
      const blob = event.data;
      run.pendingBytes += blob.size;
      if (run.pendingBytes > MAX_PENDING_BYTES) {
        stop();
        handlers.onError?.('ASR_BACKPRESSURE');
        return;
      }
      run.queue = run.queue.then(async () => {
        if (token !== runToken) return;
        const buf = await blob.arrayBuffer();
        if (token !== runToken) return;
        if (!run.headerSent) {
          if (!isOggOpusHeader(buf)) throw new Error('INVALID_OPUS_HEADER');
          run.headerSent = true;
        }
        await run.writer.write(buf);
        run.pendingBytes -= blob.size;
      }).catch((err) => {
        if (token === runToken) {
          stop();
          handlers.onError?.(err?.message || 'ASR_WRITE_ERROR');
        }
      });
    };
    recorder.onerror = (event) => {
      if (token !== runToken) return;
      stop();
      handlers.onError?.(event?.error?.message || 'RECORDER_ERROR');
    };
    recorder.start(FRAME_MS);
  }

  function startLegacyRecognition(token, handlers) {
    if (typeof SpeechRecognition !== 'function') {
      handlers.onError?.('VOICE_API_UNAVAILABLE');
      return;
    }
    try {
      const rec = new SpeechRecognition();
      rec.lang = 'zh-CN';
      rec.interimResults = true;
      rec.continuous = false;
      rec.maxAlternatives = 1;
      activeRun = { recognition: rec };

      rec.onstart = () => {
        if (token === runToken) handlers.onStart?.('speech-recognition');
      };
      rec.onresult = (event) => {
        if (token !== runToken) return;
        const { text, isFinal } = readResultSegment(event);
        if (!text) return;
        if (isFinal) handlers.onFinal?.(text);
        else handlers.onInterim?.(text);
      };
      rec.onerror = (event) => {
        if (token !== runToken) return;
        activeRun = null;
        handlers.onError?.(event?.error || 'RECOGNITION_ERROR');
      };
      rec.onend = () => {
        if (token !== runToken) return;
        activeRun = null;
        handlers.onEnd?.();
      };
      rec.start();
    } catch (error) {
      activeRun = null;
      handlers.onError?.(error?.message || 'RECOGNITION_START_FAILED');
    }
  }

  async function start(handlers = {}) {
    stop();
    const token = ++runToken;
    if (typeof SpeechRecognitionSession === 'function' && typeof SpeechRecognitionSession.getCapabilities === 'function') {
      try {
        await startVadStreaming(token, handlers);
        return;
      } catch (error) {
        console.warn('[pet-photo] VAD fallback:', error?.message || error);
        if (token !== runToken) return;
      }
    }
    startLegacyRecognition(token, handlers);
  }

  function setHotwords(petNames = []) {
    const base = [
      '拍照', '进行拍照', '开始录像', '录像', '摄影',
      '保留', '补充', '修改', '重拍', '跳过', '换宠物', '扫码配对', '绑定云端', '刷新档案',
    ];
    hotwords = Array.from(new Set([...petNames.filter(Boolean), ...base]));
  }

  return {
    start,
    stop,
    setHotwords,
    isActive: () => Boolean(activeRun),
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
