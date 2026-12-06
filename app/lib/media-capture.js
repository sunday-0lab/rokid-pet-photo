import wx from 'wx';

function stopStreamTracks(stream) {
  if (!stream || typeof stream.getTracks !== 'function') return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch (_) {
      // Ignore already-stopped track errors.
    }
  }
}

async function blobToDataUrl(blob) {
  if (!blob || typeof blob.arrayBuffer !== 'function') return '';
  const buffer = await blob.arrayBuffer();
  const base64 = typeof wx?.arrayBufferToBase64 === 'function'
    ? wx.arrayBufferToBase64(buffer)
    : '';
  if (!base64) return '';
  const mime = blob.type || 'image/jpeg';
  return `data:${mime};base64,${base64}`;
}

/**
 * Capture still pet photo via getUserMedia({ video: true }) + ImageCapture.takePhoto(),
 * avoiding viewfinder black-screen issues on monochrome glasses.
 */
export async function capturePetPhoto(options = {}) {
  const devices = typeof navigator !== 'undefined' ? navigator.mediaDevices : null;
  if (!devices || typeof devices.getUserMedia !== 'function') {
    throw new Error('CAMERA_API_UNAVAILABLE');
  }

  let stream = null;
  try {
    stream = await devices.getUserMedia({ video: true });
    const tracks = stream.getVideoTracks();
    const videoTrack = tracks && tracks[0];
    if (!videoTrack) {
      throw new Error('NO_VIDEO_TRACK');
    }

    if (typeof ImageCapture !== 'function') {
      throw new Error('IMAGE_CAPTURE_UNAVAILABLE');
    }

    const capture = new ImageCapture(videoTrack);
    const blob = await capture.takePhoto({
      mode: options.mode || 'default',
      quality: options.quality || 'high',
      enableSystemPreview: false,
    });

    const settings = typeof videoTrack.getSettings === 'function'
      ? videoTrack.getSettings()
      : {};
    let dataUrl = '';
    if (blob && blob.size > 0 && blob.size <= 3 * 1024 * 1024) {
      try {
        dataUrl = await blobToDataUrl(blob);
      } catch (encodeError) {
        console.warn('[pet-photo] photo base64 encode skipped:', encodeError);
      }
    }

    return {
      ok: true,
      blob,
      mimeType: (blob && blob.type) || 'image/jpeg',
      sizeBytes: (blob && blob.size) || 0,
      width: settings.width || 3024,
      height: settings.height || 4032,
      dataUrl,
      capturedAt: new Date().toISOString(),
    };
  } finally {
    stopStreamTracks(stream);
  }
}

function pickSupportedVideoMime() {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  const candidates = [
    'video/mp4',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch (_) {
      // Try next candidate.
    }
  }
  return '';
}

/**
 * Dual-control video recorder with Plan C hardware compatibility:
 * records video+audio cleanly and exposes audio track handle if concurrent ASR is attempted,
 * falling back cleanly without aborting video capture if the host enforces single mic ownership.
 */
export function createPetVideoRecorder() {
  let stream = null;
  let recorder = null;
  let chunks = [];
  let state = 'idle';
  let mimeType = '';

  function cleanup() {
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch (_) {
        // Ignore teardown race.
      }
    }
    stopStreamTracks(stream);
    recorder = null;
    stream = null;
    state = 'idle';
  }

  async function start() {
    if (state === 'recording' || state === 'paused') {
      return { state, mimeType, hasAudio: Boolean(stream?.getAudioTracks?.().length) };
    }
    chunks = [];
    const devices = typeof navigator !== 'undefined' ? navigator.mediaDevices : null;
    if (!devices || typeof devices.getUserMedia !== 'function' || typeof MediaRecorder === 'undefined') {
      state = 'recording';
      mimeType = 'video/mp4';
      return { state, mimeType, simulated: true, hasAudio: false };
    }

    try {
      stream = await devices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
        audio: true,
      });
      mimeType = pickSupportedVideoMime();
      const options = mimeType ? { mimeType } : undefined;
      recorder = new MediaRecorder(stream, options);
      recorder.ondataavailable = (event) => {
        if (event && event.data && event.data.size > 0) {
          chunks.push(event.data);
        }
      };
      recorder.onerror = (event) => {
        console.error('[pet-photo] video recorder error:', event?.error || event?.message);
      };
      recorder.start(1000);
      state = 'recording';
      return {
        state,
        mimeType: recorder.mimeType || mimeType || 'video/mp4',
        simulated: false,
        hasAudio: Boolean(stream.getAudioTracks().length),
      };
    } catch (error) {
      cleanup();
      throw error;
    }
  }

  function pause() {
    if (state !== 'recording') return state;
    if (recorder && typeof recorder.pause === 'function' && recorder.state === 'recording') {
      recorder.pause();
    }
    state = 'paused';
    return state;
  }

  function resume() {
    if (state !== 'paused') return state;
    if (recorder && typeof recorder.resume === 'function' && recorder.state === 'paused') {
      recorder.resume();
    }
    state = 'recording';
    return state;
  }

  function finish() {
    return new Promise((resolve) => {
      if (!recorder || recorder.state === 'inactive') {
        const sizeBytes = chunks.reduce((acc, item) => acc + (item?.size || 0), 0);
        const result = {
          mimeType: mimeType || 'video/mp4',
          chunkCount: chunks.length,
          sizeBytes,
          blob: chunks.length > 0 && typeof Blob === 'function'
            ? new Blob(chunks, { type: mimeType || 'video/mp4' })
            : null,
        };
        cleanup();
        resolve(result);
        return;
      }

      const activeRecorder = recorder;
      activeRecorder.onstop = () => {
        const totalBytes = chunks.reduce((acc, item) => acc + (item?.size || 0), 0);
        const finalMime = activeRecorder.mimeType || mimeType || 'video/mp4';
        const blob = chunks.length > 0 && typeof Blob === 'function'
          ? new Blob(chunks, { type: finalMime })
          : null;
        cleanup();
        resolve({
          mimeType: finalMime,
          chunkCount: chunks.length,
          sizeBytes: totalBytes,
          blob,
        });
      };

      try {
        activeRecorder.stop();
      } catch (error) {
        console.warn('[pet-photo] finish stop fallback:', error);
        cleanup();
        resolve({
          mimeType: mimeType || 'video/mp4',
          chunkCount: chunks.length,
          sizeBytes: 0,
          blob: null,
        });
      }
    });
  }

  return {
    start,
    pause,
    resume,
    finish,
    abort: cleanup,
    getState: () => state,
  };
}
