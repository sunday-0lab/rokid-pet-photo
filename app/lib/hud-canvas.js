import wx from 'wx';

const GREEN_100 = '#40ff5e';
const GREEN_72 = 'rgba(64, 255, 94, 0.72)';
const GREEN_48 = 'rgba(64, 255, 94, 0.48)';
const GREEN_24 = 'rgba(64, 255, 94, 0.24)';
const GREEN_12 = 'rgba(64, 255, 94, 0.12)';
const GREEN_06 = 'rgba(64, 255, 94, 0.06)';

function drawLeicaCorners(ctx, w, h, m = 5, bl = 14) {
  ctx.strokeStyle = GREEN_48;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(m, m + bl);
  ctx.lineTo(m, m);
  ctx.lineTo(m + bl, m);
  ctx.moveTo(w - m - bl, m);
  ctx.lineTo(w - m, m);
  ctx.lineTo(w - m, m + bl);
  ctx.moveTo(m, h - m - bl);
  ctx.lineTo(m, h - m);
  ctx.lineTo(m + bl, h - m);
  ctx.moveTo(w - m - bl, h - m);
  ctx.lineTo(w - m, h - m);
  ctx.lineTo(w - m, h - m - bl);
  ctx.stroke();
}

function drawSpectrum(ctx, w, baseY, phase, voiceActive) {
  const barCount = 17;
  const mid = Math.floor(barCount / 2);
  const barW = 3;
  const gap = 4;
  const totalW = barCount * barW + (barCount - 1) * gap;
  const startX = Math.round((w - totalW) / 2);
  for (let i = 0; i < barCount; i += 1) {
    const dist = Math.abs(i - mid);
    const env = Math.max(0.18, 1 - dist / (mid + 1.4));
    const bh = voiceActive
      ? 4 + Math.round(Math.abs(Math.sin(phase * 0.68 + dist * 0.58)) * 15 * env)
      : 2 + Math.round(env * 3);
    ctx.fillStyle = voiceActive ? (dist <= 2 ? GREEN_100 : GREEN_72) : GREEN_24;
    ctx.fillRect(startX + i * (barW + gap), baseY - bh, barW, bh);
  }
}

/**
 * Monochrome-Green 480x352 Optical Instrument Canvas supporting 3 refined modes:
 * - 'viewfinder': Leica-inspired rangefinder optics + dual-layer pet portrait lock + symmetric voice spectrum
 * - 'postcard': Collectible Airmail Postcard HUD preview (supports real captured ImageBitmap on left + postage stamp & extracted keyword pills on right)
 * - 'video': Plan A high-clarity recording HUD with explicit right-temple-key pause/stop prompt
 */
export function renderPetHudCanvas(canvasId, state = {}) {
  const ctx = typeof wx?.createCanvasContext === 'function'
    ? wx.createCanvasContext(canvasId)
    : null;
  if (!ctx) return false;

  const w = Number(state.width) || 448;
  const h = Number(state.height) || 156;
  const mode = state.mode || 'viewfinder';
  const phase = Number(state.phase) || 0;
  const voiceActive = Boolean(state.voiceActive);

  ctx.clearRect(0, 0, w, h);

  if (mode === 'postcard') {
    const card = state.postcard || {};
    // Archival postcard double hairline frame
    ctx.fillStyle = GREEN_06;
    ctx.fillRect(2, 2, w - 4, h - 4);
    ctx.strokeStyle = GREEN_72;
    ctx.lineWidth = 1;
    ctx.strokeRect(2, 2, w - 4, h - 4);
    ctx.strokeStyle = GREEN_24;
    ctx.strokeRect(6, 6, w - 12, h - 12);

    // Left frame: captured photo preview (real ImageBitmap if available, else crisp silhouette)
    const fx = 12;
    const fy = 12;
    const fw = 148;
    const fh = h - 24;
    ctx.strokeStyle = GREEN_48;
    ctx.strokeRect(fx, fy, fw, fh);

    if (state.previewBitmap) {
      try {
        ctx.save();
        ctx.beginPath();
        ctx.rect(fx + 1, fy + 1, fw - 2, fh - 2);
        ctx.clip();
        ctx.drawImage(state.previewBitmap, fx + 1, fy + 1, fw - 2, fh - 2);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
        ctx.fillRect(fx + 1, fy + 1, fw - 2, fh - 2);
        ctx.restore();
      } catch (_) {
        // Fallback to geometric pet mark below if bitmap is closed.
      }
    } else {
      const px = fx + fw / 2;
      const py = fy + fh / 2 - 8;
      ctx.strokeStyle = GREEN_24;
      ctx.beginPath();
      ctx.moveTo(fx + 12, fy + fh - 32);
      ctx.lineTo(fx + fw - 12, fy + fh - 32);
      ctx.stroke();

      ctx.strokeStyle = GREEN_100;
      ctx.beginPath();
      ctx.moveTo(px - 22, py - 4);
      ctx.lineTo(px - 16, py - 24);
      ctx.lineTo(px - 6, py - 13);
      ctx.lineTo(px + 6, py - 13);
      ctx.lineTo(px + 16, py - 24);
      ctx.lineTo(px + 22, py - 4);
      ctx.arc(px, py + 5, 22, -0.32, Math.PI + 0.32);
      ctx.stroke();
      ctx.strokeRect(px - 11, py - 4, 6, 6);
      ctx.strokeRect(px + 5, py - 4, 6, 6);
    }

    // Bottom stamp strip on photo
    ctx.fillStyle = GREEN_12;
    ctx.fillRect(fx + 2, fy + fh - 18, fw - 4, 16);
    ctx.fillStyle = GREEN_100;
    ctx.font = '9px monospace';
    ctx.textBaseline = 'middle';
    ctx.fillText(`DAY ${card.companionDays || 602} // ${card.issueNo || 'NO.014'}`.slice(0, 20), fx + 6, fy + fh - 10);

    // Right side: Postcard Masthead + Perforated Stamp + Extracted Keywords + Quote
    const rx = 172;
    ctx.fillStyle = GREEN_100;
    ctx.font = '14px sans-serif';
    ctx.textBaseline = 'top';
    ctx.fillText(`${card.petName || '小杜'} · 成长明信片`, rx, 13);

    // Perforated Airmail Stamp Box (top-right)
    ctx.save();
    ctx.strokeStyle = GREEN_72;
    ctx.setLineDash([2, 2]);
    ctx.strokeRect(w - 76, 12, 62, 28);
    ctx.restore();
    ctx.fillStyle = GREEN_100;
    ctx.font = '9px monospace';
    ctx.fillText('AIR MAIL', w - 70, 17);
    ctx.fillStyle = GREEN_72;
    ctx.fillText(String(card.issueNo || 'NO.014').slice(0, 8), w - 68, 28);

    // Profile auto-filled metadata line
    ctx.fillStyle = GREEN_48;
    ctx.font = '10px monospace';
    ctx.fillText(
      `${card.breed || '边境牧羊犬'} | ${card.age || '1岁8个月'} | ${card.weight || '16.5kg'}`.slice(0, 30),
      rx,
      33,
    );

    ctx.fillStyle = GREEN_24;
    ctx.fillRect(rx, 48, w - rx - 14, 1);

    // Activity & Mood capsules
    ctx.fillStyle = GREEN_12;
    ctx.fillRect(rx, 54, 86, 17);
    ctx.strokeStyle = GREEN_72;
    ctx.strokeRect(rx, 54, 86, 17);
    ctx.fillStyle = GREEN_100;
    ctx.font = '10px sans-serif';
    ctx.fillText(`项目:${String(card.activity || '日常遛狗').slice(0, 5)}`, rx + 5, 58);

    ctx.fillStyle = GREEN_12;
    ctx.fillRect(rx + 92, 54, 86, 17);
    ctx.strokeStyle = GREEN_48;
    ctx.strokeRect(rx + 92, 54, 86, 17);
    ctx.fillStyle = GREEN_100;
    ctx.fillText(`心情:${String(card.mood || '开心撒欢').slice(0, 5)}`, rx + 97, 58);

    // Extracted Keywords Row
    const kws = Array.isArray(card.keywords) ? card.keywords : [];
    ctx.fillStyle = GREEN_72;
    ctx.font = '10px sans-serif';
    ctx.fillText(`关键词: ${kws.slice(0, 3).join(' · ') || '定格瞬间'}`.slice(0, 26), rx, 78);

    // Editorial Quote
    ctx.fillStyle = GREEN_24;
    ctx.fillRect(rx, 96, w - rx - 14, 1);
    ctx.fillStyle = GREEN_100;
    ctx.font = '11px sans-serif';
    ctx.fillText(`“${String(card.postcardQuote || '定格成长高光时刻').slice(0, 22)}”`, rx, 104);

    // Timestamp & WGS-84 Coordinates
    ctx.fillStyle = GREEN_48;
    ctx.font = '9px monospace';
    ctx.fillText(
      `${String(card.capturedAt || '').slice(0, 16)} · ${String(card.wgs84Text || '').slice(0, 20)}`,
      rx,
      128,
    );

    ctx.flush();
    return true;
  }

  drawLeicaCorners(ctx, w, h);

  // Precision optical rangefinder scale ticks along top edge
  for (let x = 36; x <= w - 36; x += 14) {
    const isMajor = (x - 36) % 56 === 0;
    ctx.strokeStyle = isMajor ? GREEN_72 : GREEN_24;
    ctx.beginPath();
    ctx.moveTo(x, 10);
    ctx.lineTo(x, 10 + (isMajor ? 7 : 3));
    ctx.stroke();
  }

  if (mode === 'video') {
    const paused = Boolean(state.paused);
    ctx.strokeStyle = paused ? GREEN_48 : GREEN_72;
    ctx.lineWidth = 1;
    ctx.strokeRect(26, 22, w - 52, h - 42);
    if (paused) {
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = GREEN_48;
      ctx.strokeRect(34, 28, w - 68, h - 54);
      ctx.restore();
    }

    ctx.fillStyle = GREEN_12;
    ctx.fillRect(42, 38, w - 84, 72);
    ctx.strokeStyle = GREEN_72;
    ctx.strokeRect(42, 38, w - 84, 72);

    ctx.fillStyle = GREEN_100;
    ctx.font = '13px sans-serif';
    ctx.textBaseline = 'top';
    ctx.fillText(
      paused ? '录像已暂停 · 可按键或语音操作' : '录像中（完整保留现场原声 · 方案A）',
      56,
      48,
    );

    ctx.fillStyle = GREEN_72;
    ctx.font = '12px sans-serif';
    ctx.fillText(
      paused
        ? '右侧确认键 / 说“继续”恢复  |  返回键 / 说“完成”停止'
        : '请按右侧镜腿按键：单击确认键暂停 · 按返回键停止录像',
      56,
      74,
    );

    ctx.fillStyle = GREEN_48;
    ctx.font = '10px monospace';
    ctx.fillText(`REC TC ${state.timecode || '00:00:00'}   |   ${state.petTag || 'PET REEL'}`, 42, h - 34);
    ctx.flush();
    return true;
  }

  // Leica-style Viewfinder Mode
  const cx = w / 2;
  const cy = h / 2 - 6;
  const pulse = Math.sin(phase * 0.22) * 1.2;

  // Golden-ratio rule-of-thirds subtle hairlines
  ctx.strokeStyle = GREEN_24;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(w / 3, 24);
  ctx.lineTo(w / 3, h - 26);
  ctx.moveTo((w * 2) / 3, 24);
  ctx.lineTo((w * 2) / 3, h - 26);
  ctx.stroke();

  // Concentric rangefinder lock brackets
  ctx.save();
  ctx.strokeStyle = GREEN_48;
  ctx.setLineDash([4, 4]);
  ctx.strokeRect(cx - 72, cy - 38, 144, 76);
  ctx.restore();

  // Active Pet Silhouette & Dual Eye-AF squares
  ctx.strokeStyle = GREEN_100;
  ctx.beginPath();
  ctx.moveTo(cx - 28, cy - 5 + pulse);
  ctx.lineTo(cx - 21, cy - 26 + pulse);
  ctx.lineTo(cx - 8, cy - 14 + pulse);
  ctx.lineTo(cx + 8, cy - 14 + pulse);
  ctx.lineTo(cx + 21, cy - 26 + pulse);
  ctx.lineTo(cx + 28, cy - 5 + pulse);
  ctx.arc(cx, cy + 5 + pulse, 27, -0.34, Math.PI + 0.34);
  ctx.stroke();
  ctx.strokeRect(cx - 13, cy - 4 + pulse, 7, 7);
  ctx.strokeRect(cx + 6, cy - 4 + pulse, 7, 7);

  // Upper-left monochrome lock chip
  ctx.fillStyle = GREEN_12;
  ctx.fillRect(18, 20, 152, 17);
  ctx.fillStyle = GREEN_100;
  ctx.font = '10px monospace';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(state.petTag || 'PET // LOCKED').slice(0, 22), 23, 28);

  // Upper-right optical exposure telemetry
  ctx.fillStyle = GREEN_48;
  ctx.font = '9px monospace';
  ctx.fillText('F/2.0  1/250  AF-EYE', w - 128, 28);

  drawSpectrum(ctx, w, h - 10, phase, voiceActive);
  ctx.flush();
  return true;
}
