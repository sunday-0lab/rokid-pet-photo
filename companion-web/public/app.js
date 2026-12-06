(() => {
  'use strict';

  const state = {
    activeTab: 'postcards',
    selectedPetId: 'all',
    heroRecordId: null,
    pets: [],
    records: [],
    clips: [],
    networkConfig: null,
    imageCache: new Map(),
  };

  const $ = (id) => document.getElementById(id);

  function showToast(msg) {
    const el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('is-show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.remove('is-show'), 3200);
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function loadImageCached(src) {
    if (!src) return Promise.resolve(null);
    if (state.imageCache.has(src)) return Promise.resolve(state.imageCache.get(src));
    return new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        state.imageCache.set(src, img);
        resolve(img);
      };
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  async function postJson(url, payload) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return res.json();
  }

  // --- Tab Navigation ---
  function switchTab(tabName) {
    state.activeTab = tabName;
    document.querySelectorAll('.nav-link').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.tab === tabName);
    });
    document.querySelectorAll('.tab-view').forEach((sec) => {
      sec.classList.toggle('is-hidden', sec.id !== `tab-${tabName}`);
    });
    if (tabName === 'cinema') cinemaPlayer.render();
    if (tabName === 'cloud') renderPairingQr();
  }

  // --- Render Pet Selector Strip ---
  function renderPetSelectorStrip() {
    const strip = $('petSelectorStrip');
    const allPill = `<button class="pet-pill pet-pill-all ${state.selectedPetId === 'all' ? 'is-active' : ''}" type="button" data-pet="all">全部时光 (${state.records.length})</button>`;
    const petPills = state.pets
      .map(
        (pet) => `
          <button class="pet-pill ${state.selectedPetId === pet.id ? 'is-active' : ''}" type="button" data-pet="${escapeHtml(pet.id)}">
            <img src="${escapeHtml(pet.photoUrl || '/assets/pet-xiaodu.jpg')}" alt="${escapeHtml(pet.name)}" />
            <span>${escapeHtml(pet.name)} · ${escapeHtml(pet.breed)}</span>
          </button>
        `,
      )
      .join('');
    strip.innerHTML = allPill + petPills;
    strip.querySelectorAll('.pet-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedPetId = btn.dataset.pet;
        state.heroRecordId = null;
        renderAllPostcardViews();
      });
    });
  }

  // --- Render Hero Dossier + 3D Flippable Physical Postcard ---
  function getFilteredRecords() {
    if (state.selectedPetId === 'all') return state.records;
    return state.records.filter((r) => r.petId === state.selectedPetId);
  }

  function renderHeroSpread() {
    const list = getFilteredRecords();
    const record = (state.heroRecordId && list.find((r) => r.id === state.heroRecordId)) || list[0] || state.records[0];
    const pet = (state.selectedPetId !== 'all' && state.pets.find((p) => p.id === state.selectedPetId))
      || (record && state.pets.find((p) => p.id === record.petId))
      || state.pets[0];
    if (!pet) return;

    const petRecordsCount = state.records.filter((r) => r.petId === pet.id).length;
    state.activeDossierPetId = pet.id;
    $('heroDossierCode').textContent = `ARCHIVE ${String(pet.id || '01').toUpperCase()} · CLOUD SYNCED`;
    $('heroPetName').textContent = pet.name;
    $('heroPetDays').textContent = `相伴第 ${pet.companionDays || 365} 天`;
    $('heroPetSubline').textContent = `${pet.breed} · ${pet.gender || '弟弟'} · ${pet.age} · ${pet.weight || ''}`;
    $('heroPetAvatar').src = pet.photoUrl || '/assets/pet-xiaodu.jpg';
    $('heroPetTheme').textContent = pet.postcardTheme || '森系胶片明信片';
    $('heroPetCoat').textContent = pet.coatColor || '自然毛色';
    $('heroPetBirthday').textContent = pet.birthday || '2025-04-12';
    $('heroPetOwner').textContent = pet.ownerName || '林先生';
    $('heroPetCardCount').textContent = `${String(petRecordsCount).padStart(2, '0')} 枚已封存`;
    $('heroPetTraits').innerHTML = (pet.traits || [])
      .map((t) => `<span class="trait-stamp">${escapeHtml(t)}</span>`)
      .join('');
    const launchBtn = $('btnLaunchPetCapture');
    if (launchBtn) launchBtn.textContent = `调取「${pet.name}」进入眼镜拍照`;

    if (!record) return;
    const dateShort = String(record.capturedAt || '2026-12-05').slice(0, 10).replace(/-/g, '.');
    $('heroCardImg').src = record.photoUrl || pet.photoUrl || '/assets/pet-xiaodu.jpg';
    $('heroStampThumb').src = record.photoUrl || pet.photoUrl || '/assets/pet-xiaodu.jpg';
    $('heroCardActivity').textContent = `${record.activity || '日常记录'} · ${record.mood || '开心撒欢'}`;
    $('heroCardIssue').textContent = record.issueNo || 'NO.014';
    $('heroCardFrontTitle').textContent = `${record.petName} · ${(record.address || '').split('·')[0].trim()}`;
    $('heroCardDate').textContent = dateShort;

    $('heroCardBackSerial').textContent = `${record.issueNo || 'NO.014'} · DAY ${record.companionDays || pet.companionDays || 602}`;
    const kws = Array.isArray(record.keywords) ? record.keywords : [];
    $('heroCardKeywords').innerHTML = [
      `<span class="ink-stamp-pill">${escapeHtml(record.activity || '日常遛狗')}</span>`,
      `<span class="ink-stamp-pill is-green">${escapeHtml(record.mood || '开心撒欢')}</span>`,
      ...kws.map((k) => `<span class="ink-stamp-pill is-green">${escapeHtml(k)}</span>`),
    ].join('');

    $('heroCardQuote').textContent = `“${record.postcardQuote || record.rawSpeech || '把温暖成长瞬间妥善封存。'}”`;
    $('heroCardRawSpeech').textContent = record.rawSpeech ? `语音原话：${record.rawSpeech}` : '';
    $('heroCardGeo').textContent = `${record.wgs84Text || ''} · ${record.address || ''}`;
    $('heroPostmarkDate').textContent = dateShort;
    $('heroPostmarkDay').textContent = `DAY ${record.companionDays || pet.companionDays || 602}`;
    $('heroAddrTo').textContent = `永远快乐的${record.petName}`;
    $('heroAddrBreed').textContent = `${record.breed || pet.breed} · ${record.age || pet.age}`;
    $('heroAddrMood').textContent = record.mood || '开心撒欢';
    $('heroAddrFrom').textContent = `${pet.ownerName || '主人'}的 Rokid 眼镜`;

    loadImageCached(record.photoUrl || pet.photoUrl);
  }

  // --- Export High-Res Printable Collectible Postcard PNG ---
  async function exportCurrentPostcardPng() {
    const list = getFilteredRecords();
    const record = (state.heroRecordId && list.find((r) => r.id === state.heroRecordId)) || list[0] || state.records[0];
    if (!record) return;

    const canvas = document.createElement('canvas');
    canvas.width = 1600;
    canvas.height = 1040;
    const ctx = canvas.getContext('2d');

    // Warm cotton paper card base
    ctx.fillStyle = '#FCF9F2';
    ctx.fillRect(0, 0, 1600, 1040);
    ctx.strokeStyle = 'rgba(30,24,20,0.18)';
    ctx.lineWidth = 4;
    ctx.strokeRect(24, 24, 1552, 992);

    // Left large fine-art photo (900x840)
    const img = await loadImageCached(record.photoUrl || '/assets/pet-xiaodu.jpg');
    if (img) {
      const fx = 64, fy = 64, fw = 860, fh = 760;
      ctx.save();
      ctx.beginPath();
      ctx.rect(fx, fy, fw, fh);
      ctx.clip();
      const s = Math.max(fw / img.naturalWidth, fh / img.naturalHeight);
      const dw = img.naturalWidth * s;
      const dh = img.naturalHeight * s;
      ctx.drawImage(img, fx + (fw - dw) / 2, fy + (fh - dh) / 2, dw, dh);
      ctx.restore();
    }

    // Right archival stationery panel
    const rx = 972;
    ctx.fillStyle = '#BE573C';
    ctx.font = '600 18px monospace';
    ctx.fillText(`PAR AVION · ${record.issueNo || 'NO.014'} · DAY ${record.companionDays || 602}`, rx, 100);

    ctx.fillStyle = '#1E1814';
    ctx.font = '700 54px "Noto Serif SC", serif';
    ctx.fillText(record.petName || '小杜', rx, 178);

    ctx.fillStyle = '#574B42';
    ctx.font = '400 22px "Noto Sans SC", sans-serif';
    ctx.fillText(`${record.breed} · ${record.age} · ${record.weight || ''}`, rx, 224);

    ctx.fillStyle = 'rgba(30,24,20,0.15)';
    ctx.fillRect(rx, 256, 560, 2);

    // Keyword badges
    const tags = [record.activity, record.mood, ...(record.keywords || [])].filter(Boolean).slice(0, 4);
    let tx = rx;
    let ty = 290;
    ctx.font = '500 20px "Noto Sans SC", sans-serif';
    for (const tag of tags) {
      const tw = ctx.measureText(tag).width + 32;
      if (tx + tw > 1540) { tx = rx; ty += 52; }
      ctx.fillStyle = 'rgba(47, 91, 72, 0.12)';
      ctx.fillRect(tx, ty, tw, 38);
      ctx.strokeStyle = 'rgba(47, 91, 72, 0.4)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(tx, ty, tw, 38);
      ctx.fillStyle = '#2F5B48';
      ctx.fillText(tag, tx + 16, ty + 26);
      tx += tw + 12;
    }

    // Quote wrapped
    ctx.fillStyle = '#1E1814';
    ctx.font = '500 28px "Noto Serif SC", serif';
    const quote = `“${record.postcardQuote || record.rawSpeech || '珍藏成长时光'}”`;
    let line = '';
    let qy = ty + 106;
    for (const ch of quote) {
      if (ctx.measureText(line + ch).width > 540) {
        ctx.fillText(line, rx, qy);
        line = ch;
        qy += 46;
      } else {
        line += ch;
      }
    }
    if (line) ctx.fillText(line, rx, qy);

    // Bottom stamp & coordinates
    ctx.fillStyle = '#8A7C70';
    ctx.font = '400 18px monospace';
    ctx.fillText(`${record.capturedAt}   |   ${record.wgs84Text}`, 64, 910);
    ctx.fillText(record.address || '', 64, 944);
    ctx.fillStyle = '#B0833E';
    ctx.fillText('ROKID GLASSES AIUI · PET ATELIER EDITION', rx, 944);

    const a = document.createElement('a');
    a.download = `postcard-${record.petName}-${record.issueNo || 'print'}.png`;
    a.href = canvas.toDataURL('image/png');
    a.click();
    showToast(`已导出 ${record.petName} 高清可打印明信片 PNG (1600×1040)`);
  }

  // --- Render Postcard Gallery ---
  function renderPostcardGallery() {
    const list = getFilteredRecords();
    const pet = state.selectedPetId !== 'all' ? state.pets.find((p) => p.id === state.selectedPetId) : null;
    $('galleryTitle').textContent = pet ? `${pet.name} 的时光明信片收藏` : '全部时光明信片收藏';
    $('galleryCounter').textContent = `${String(list.length).padStart(2, '0')} POSTCARDS`;

    const grid = $('postcardGalleryGrid');
    grid.innerHTML = list
      .map((rec) => {
        const kws = Array.isArray(rec.keywords) ? rec.keywords : [];
        return `
          <article class="gallery-card">
            <div class="gc-img-wrap">
              <img src="${escapeHtml(rec.photoUrl || '/assets/pet-xiaodu.jpg')}" alt="${escapeHtml(rec.petName)}" loading="lazy" />
              <span class="gc-issue-pill mono">${escapeHtml(rec.issueNo || 'NO.014')}</span>
            </div>
            <div class="gc-header">
              <h3 class="gc-title">${escapeHtml(rec.petName)} · ${escapeHtml(rec.activity || '日常记录')}</h3>
              <span class="gc-meta">${escapeHtml(rec.mood || '开心撒欢')}</span>
            </div>
            <div class="pc-stamp-tags">
              ${kws.map((k) => `<span class="ink-stamp-pill is-green">${escapeHtml(k)}</span>`).join('')}
            </div>
            <p class="gc-quote">“${escapeHtml(rec.postcardQuote || rec.rawSpeech)}”</p>
            <div class="gc-footer mono">
              <span>${escapeHtml(String(rec.capturedAt || '').slice(0, 16))}</span>
              <button class="gc-promote-btn" type="button" data-rec-id="${escapeHtml(rec.id)}">置于展台翻转</button>
            </div>
          </article>
        `;
      })
      .join('');

    grid.querySelectorAll('.gc-promote-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.heroRecordId = btn.dataset.recId;
        $('heroPostcard3d').classList.remove('is-flipped');
        renderHeroSpread();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    });
  }

  // --- Render Growth Timeline Tab ---
  function renderTimeline() {
    const acts = {};
    const moods = {};
    state.records.forEach((r) => {
      acts[r.activity || '日常'] = (acts[r.activity || '日常'] || 0) + 1;
      moods[r.mood || '开心'] = (moods[r.mood || '开心'] || 0) + 1;
    });
    const topAct = Object.entries(acts).sort((a, b) => b[1] - a[1])[0]?.[0] || '日常遛狗';
    const topMood = Object.entries(moods).sort((a, b) => b[1] - a[1])[0]?.[0] || '开心撒欢';

    $('timelineSummary').innerHTML = `
      <div class="tl-stat-card">
        <span class="tl-stat-k mono">ARCHIVED POSTCARDS</span>
        <strong class="tl-stat-v">${String(state.records.length).padStart(2, '0')} 枚</strong>
        <span class="tl-stat-sub">云端已封存实体明信片</span>
      </div>
      <div class="tl-stat-card">
        <span class="tl-stat-k mono">TOP ACTIVITY</span>
        <strong class="tl-stat-v">${escapeHtml(topAct)}</strong>
        <span class="tl-stat-sub">最高频陪伴项目</span>
      </div>
      <div class="tl-stat-card">
        <span class="tl-stat-k mono">DOMINANT MOOD</span>
        <strong class="tl-stat-v">${escapeHtml(topMood)}</strong>
        <span class="tl-stat-sub">情绪能量状态稳定</span>
      </div>
      <div class="tl-stat-card">
        <span class="tl-stat-k mono">PET ROSTER</span>
        <strong class="tl-stat-v">${String(state.pets.length).padStart(2, '0')} 位伙伴</strong>
        <span class="tl-stat-sub">眼镜端喊名即可秒调</span>
      </div>
    `;

    $('timelineStream').innerHTML = state.records
      .map(
        (rec) => `
          <article class="tl-entry">
            <img class="tl-thumb" src="${escapeHtml(rec.photoUrl || '/assets/pet-xiaodu.jpg')}" alt="${escapeHtml(rec.petName)}" loading="lazy" />
            <div class="tl-body">
              <span class="mono" style="font-size:11px;color:var(--terracotta)">${escapeHtml(rec.capturedAt)} · ${escapeHtml(rec.issueNo || '')} · DAY ${escapeHtml(rec.companionDays || 602)}</span>
              <h3>${escapeHtml(rec.petName)} · ${escapeHtml(rec.activity)}（${escapeHtml(rec.mood)}）</h3>
              <div class="pc-stamp-tags" style="margin-bottom:10px">
                ${(rec.keywords || []).map((k) => `<span class="ink-stamp-pill is-green">${escapeHtml(k)}</span>`).join('')}
              </div>
              <p class="gc-quote" style="margin-bottom:8px">“${escapeHtml(rec.postcardQuote || rec.rawSpeech)}”</p>
              <span class="mono" style="font-size:10.5px;color:var(--ink-muted)">${escapeHtml(rec.address)} · ${escapeHtml(rec.wgs84Text)}</span>
            </div>
          </article>
        `,
      )
      .join('');
  }

  // --- Darkroom 12s Cinema Player ---
  const cinemaPlayer = (() => {
    const canvas = $('petReelCanvas');
    const ctx = canvas.getContext('2d');
    const timeEl = $('reelTimecode');
    const rangeEl = $('reelRange');
    const playBtn = $('btnReelPlay');
    const exportBtn = $('btnReelExport');
    const chaptersEl = $('filmstripChapters');

    let clip = null;
    let t = 0;
    let playing = false;
    let rafId = null;
    let lastTs = 0;

    function setClip(nextClip) {
      if (!nextClip) return;
      clip = nextClip;
      $('reelTitle').textContent = clip.title;
      $('reelSubtitle').textContent = clip.subtitle;
      t = 0;
      rangeEl.value = '0';
      const scenes = clip.scenes || [];
      chaptersEl.innerHTML = scenes
        .map(
          (sc, i) => `
            <button class="film-frame-btn ${i === 0 ? 'is-active' : ''}" type="button" data-sec="${sc.start}">
              <img src="${escapeHtml(sc.image)}" alt="${escapeHtml(sc.headline)}" />
              <strong>${escapeHtml(sc.headline)}</strong>
              <span class="mono">0${sc.start}s – ${String(sc.end).padStart(2, '0')}s · ${escapeHtml(sc.kicker)}</span>
            </button>
          `,
        )
        .join('');
      chaptersEl.querySelectorAll('.film-frame-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          t = Number(btn.dataset.sec) || 0;
          rangeEl.value = String(t);
          render();
        });
      });
      Promise.all(scenes.map((sc) => loadImageCached(sc.image))).then(() => render());
    }

    function render() {
      const cw = canvas.width;
      const ch = canvas.height;
      ctx.clearRect(0, 0, cw, ch);
      if (!clip || !clip.scenes || !clip.scenes.length) return;

      const idx = Math.min(clip.scenes.length - 1, Math.max(0, clip.scenes.findIndex((s) => t >= s.start && t < s.end)));
      const scene = clip.scenes[idx] || clip.scenes[0];
      const lp = Math.max(0, Math.min(1, (t - scene.start) / Math.max(0.1, scene.end - scene.start)));
      const img = state.imageCache.get(scene.image);

      if (img) {
        const s = Math.max(cw / img.naturalWidth, ch / img.naturalHeight) * (1.03 + lp * 0.07);
        const dw = img.naturalWidth * s;
        const dh = img.naturalHeight * s;
        ctx.drawImage(img, (cw - dw) / 2 + (idx % 2 === 0 ? -1 : 1) * (lp - 0.5) * 30, (ch - dh) / 2 - lp * 10, dw, dh);
      }

      const grad = ctx.createLinearGradient(0, ch * 0.45, 0, ch);
      grad.addColorStop(0, 'rgba(18, 14, 11, 0.04)');
      grad.addColorStop(1, 'rgba(18, 14, 11, 0.88)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, cw, ch);

      ctx.fillStyle = 'rgba(245, 239, 229, 0.92)';
      ctx.fillRect(36, 32, 290, 36);
      ctx.fillStyle = '#BE573C';
      ctx.font = '600 16px monospace';
      ctx.fillText('PET ATELIER // 12S FILM REEL', 50, 56);

      ctx.fillStyle = '#E8BE82';
      ctx.font = '600 18px monospace';
      ctx.fillText(scene.kicker, 44, ch - 134);

      ctx.fillStyle = '#FFFFFF';
      ctx.font = '700 44px "Noto Serif SC", serif';
      ctx.fillText(scene.headline, 44, ch - 82);

      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.font = '400 20px "Noto Sans SC", sans-serif';
      ctx.fillText(scene.caption, 44, ch - 42);

      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.fillRect(0, ch - 6, cw, 6);
      ctx.fillStyle = '#D8A65A';
      ctx.fillRect(0, ch - 6, cw * (t / 12), 6);

      timeEl.textContent = `${t.toFixed(1).padStart(4, '0')}s / 12.0s`;
      chaptersEl.querySelectorAll('.film-frame-btn').forEach((btn, i) => btn.classList.toggle('is-active', i === idx));
    }

    function step(ts) {
      if (!playing) return;
      if (!lastTs) lastTs = ts;
      t += (ts - lastTs) / 1000;
      lastTs = ts;
      if (t >= 12) t = 0;
      rangeEl.value = t.toFixed(2);
      render();
      rafId = requestAnimationFrame(step);
    }

    playBtn.addEventListener('click', () => {
      playing = !playing;
      playBtn.textContent = playing ? '暂停放映' : '播放 12s 胶片短片';
      if (playing) { lastTs = 0; rafId = requestAnimationFrame(step); }
      else if (rafId) cancelAnimationFrame(rafId);
    });
    rangeEl.addEventListener('input', (e) => { t = Number(e.target.value) || 0; render(); });
    exportBtn.addEventListener('click', () => {
      render();
      const a = document.createElement('a');
      a.download = `pet-cinema-cover-${Date.now()}.png`;
      a.href = canvas.toDataURL('image/png');
      a.click();
      showToast('已导出 12s 影院高清封面 PNG');
    });

    return { setClip, render };
  })();

  // --- Tab 4: Computer Pet Archive Studio & Deterministic QR Pairing Matrix ---
  function renderCloudPetChips() {
    const box = $('cloudPetChips');
    box.innerHTML = state.pets
      .map(
        (pet) => `
          <button class="pet-pill" type="button" data-edit-id="${escapeHtml(pet.id)}">
            <img src="${escapeHtml(pet.photoUrl || '/assets/pet-xiaodu.jpg')}" alt="${escapeHtml(pet.name)}" />
            <span>编辑：${escapeHtml(pet.name)}</span>
          </button>
        `,
      )
      .join('');
    box.querySelectorAll('.pet-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pet = state.pets.find((p) => p.id === btn.dataset.editId);
        if (!pet) return;
        $('fieldPetId').value = pet.id;
        $('fieldPetName').value = pet.name;
        $('fieldPetAliases').value = (pet.aliases || []).filter((a) => a !== pet.name).join(' ');
        $('fieldPetBreed').value = pet.breed || '';
        $('fieldPetGender').value = pet.gender || '弟弟';
        $('fieldPetWeight').value = pet.weight || '';
        $('fieldPetBirthday').value = pet.birthday || '2025-04-12';
        $('fieldPetCoat').value = pet.coatColor || '';
        $('fieldPetOwner').value = pet.ownerName || '林先生';
        $('fieldPetScene').value = pet.defaultScene || '日常遛狗';
        $('fieldPetTheme').value = pet.postcardTheme || '森系胶片明信片';
        $('fieldPetTraits').value = (pet.traits || []).join(' ');
      });
    });
  }

  function renderPairingQr() {
    const cfg = state.networkConfig;
    if (!cfg) return;
    $('lanUrlText').textContent = cfg.lanUrl;
    $('fieldPublicUrl').value = cfg.publicUrl || '';
    $('fieldPairToken').value = cfg.pairToken || 'ROKID-PET-2026';

    const canvas = $('pairQrCanvas');
    const payload = cfg.pairPayload || cfg.activeUrl;
    if (window.PetQrEncoder && typeof window.PetQrEncoder.renderToCanvas === 'function') {
      window.PetQrEncoder.renderToCanvas(canvas, payload, {
        dark: '#1E1814',
        light: '#FFFFFF',
        quietZone: 4,
      });
    }
  }

  // --- Rokid Glasses 480x352 Monochrome-Green Live Simulator ---
  const sim = {
    view: 'LOOKUP', // LOOKUP | CAPTURE
    lookupFocus: 0,
    captureStage: 'READY', // READY | ONE_LINE_VOICE | POSTCARD_PREVIEW | VIDEO_REC | VIDEO_PAUSED
    activePet: null,
    draft: null,
    lastLine: '',
    supplementing: false,
    videoSec: 0,
    videoTimer: null,
    phase: 0,
    prompt: '欢迎使用宠物拍照，请报宠物姓名（档案由电脑/云端维护）。',
  };

  function simLog(tag, msg) {
    const box = $('simLogBox');
    const d = new Date();
    const ts = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
    const div = document.createElement('div');
    div.textContent = `[${ts}] ${tag}: ${msg}`;
    box.prepend(div);
  }

  function setSimPrompt(text) {
    sim.prompt = text;
    $('simPromptText').textContent = text;
    renderSimChips();
  }

  function renderSimChips() {
    const box = $('simQuickChips');
    let chips = [];
    if (sim.view === 'LOOKUP') {
      chips = ['小杜', '年糕', '豆包', '可乐', '给小杜拍照'];
    } else if (sim.captureStage === 'READY') {
      chips = ['进行拍照', '开始录像', '换宠物'];
    } else if (sim.captureStage === 'ONE_LINE_VOICE') {
      chips = [
        `${sim.activePet?.name || '小杜'}在草坪接飞盘撒欢超开心，奖励了冻干鸡肉`,
        `${sim.activePet?.name || '小杜'}刚洗完泡泡浴吹毛特别乖，毛发蓬松放松`,
        '跳过',
      ];
    } else if (sim.captureStage === 'POSTCARD_PREVIEW') {
      chips = ['保留', '补充', '重拍'];
    } else if (sim.captureStage === 'VIDEO_REC') {
      chips = ['[点击上方右侧确认键暂停]', '[点击上方右侧返回键停止录像]'];
    } else if (sim.captureStage === 'VIDEO_PAUSED') {
      chips = ['继续', '完成'];
    }

    box.innerHTML = chips
      .map((c) => `<button class="sim-chip" type="button" data-cmd="${escapeHtml(c)}">${escapeHtml(c)}</button>`)
      .join('');
    box.querySelectorAll('.sim-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cmd = btn.dataset.cmd;
        if (cmd.includes('确认键暂停')) handleTempleKey('Enter');
        else if (cmd.includes('返回键停止')) handleTempleKey('Backspace');
        else handleSimVoice(cmd);
      });
    });
  }

  async function handleSimVoice(rawText) {
    const text = String(rawText || '').trim();
    if (!text) return;
    simLog('USER ASR', text);

    if (sim.view === 'LOOKUP') {
      const wantsPhoto = /(进行拍照|拍照)/.test(text);
      const wantsVideo = /(开始录像|录像|摄影)/.test(text);
      const found = state.pets.find((p) => p.name === text || text.includes(p.name) || (p.aliases || []).some((a) => text.includes(a)));
      if (!found) {
        setSimPrompt(`云端暂无“${text}”档案，请先在「建档与云端配对」页建好，或重报已有宠名。`);
        return;
      }
      sim.view = 'CAPTURE';
      sim.activePet = found;
      sim.captureStage = 'READY';
      sim.draft = null;
      sim.lastLine = '';
      loadImageCached(found.photoUrl);
      simLog('CLOUD LOOKUP', `命中 ${found.name} (${found.breed} · DAY ${found.companionDays})`);
      if (wantsPhoto) {
        triggerSimPhoto();
      } else if (wantsVideo) {
        startSimVideo();
      } else {
        setSimPrompt(`已调取${found.name}的云端资料（${found.breed} · ${found.age}）。请说“进行拍照”或“开始录像”。`);
      }
      return;
    }

    if (sim.captureStage === 'READY') {
      if (/(进行拍照|拍照)/.test(text)) { triggerSimPhoto(); return; }
      if (/(开始录像|录像|摄影)/.test(text)) { startSimVideo(); return; }
      if (/(换宠物|返回)/.test(text)) { resetSim(); return; }
      return;
    }

    if (sim.captureStage === 'ONE_LINE_VOICE') {
      const skipped = /(跳过|不用)/.test(text);
      sim.lastLine = sim.supplementing && sim.lastLine ? `${sim.lastLine}；${text}` : (skipped ? '' : text);
      sim.supplementing = false;
      await fetchSimPostcardPreview(sim.lastLine);
      return;
    }

    if (sim.captureStage === 'POSTCARD_PREVIEW') {
      if (/(保留|确认|通过|满意)/.test(text)) {
        await postJson('/api/pet/postcard/commit', { draftId: sim.draft.draftId });
        sim.draft = null;
        sim.captureStage = 'READY';
        simLog('POSTCARD KEPT', '已正式归档并经 SSE 同步至全彩明信片画册');
        setSimPrompt(`已保留${sim.activePet.name}的成长明信片！继续说“进行拍照 / 开始录像 / 换宠物”。`);
      } else if (/(补充|修改)/.test(text)) {
        sim.supplementing = true;
        sim.captureStage = 'ONE_LINE_VOICE';
        setSimPrompt('好的，请再补充一句话，云端将重新提取关键词刷新明信片。');
      } else if (/(重拍|不通过)/.test(text)) {
        await postJson('/api/pet/postcard/discard', { draftId: sim.draft.draftId });
        sim.draft = null;
        simLog('RETAKE', '已丢弃旧草稿，沿用关键词重新拍照');
        await fetchSimPostcardPreview(sim.lastLine);
      }
      return;
    }

    if (sim.captureStage === 'VIDEO_PAUSED') {
      if (/(继续)/.test(text)) {
        sim.captureStage = 'VIDEO_REC';
        setSimPrompt('继续录像（保留原声）· 请通过右侧镜腿按键暂停或停止。');
      } else if (/(完成|停止)/.test(text)) {
        await finishSimVideo();
      }
    }
  }

  function triggerSimPhoto() {
    sim.captureStage = 'ONE_LINE_VOICE';
    sim.draft = null;
    simLog('CAMERA', `ImageCapture.takePhoto() OK for ${sim.activePet.name} + WGS-84`);
    setSimPrompt(`拍好了！请简单说一句此刻${sim.activePet.name}的状态（自动提取关键词），或者说“跳过”。`);
  }

  async function fetchSimPostcardPreview(rawSpeech) {
    const res = await postJson('/api/pet/postcard/preview', {
      petId: sim.activePet.id,
      petName: sim.activePet.name,
      rawSpeech,
      source: 'rokid-glasses-sim',
    });
    sim.draft = res.draft;
    sim.captureStage = 'POSTCARD_PREVIEW';
    await loadImageCached(sim.draft.photoUrl);
    simLog('CLOUD PREVIEW', `已提取关键词 [${(sim.draft.keywords || []).join(' / ')}] -> 单绿明信片头显预览就绪`);
    setSimPrompt(`云端已生成${sim.activePet.name}的成长明信片，请在左侧单绿眼镜头显预览！说“保留”、“补充”或“重拍”。`);
  }

  function startSimVideo() {
    sim.captureStage = 'VIDEO_REC';
    sim.videoSec = 0;
    clearInterval(sim.videoTimer);
    sim.videoTimer = setInterval(() => {
      if (sim.captureStage === 'VIDEO_REC') sim.videoSec += 1;
    }, 1000);
    simLog('VIDEO PLAN-A', '录像启动（保留完整原声），提示按右侧镜腿按键停止');
    setSimPrompt('录像中（完整保留现场原声 · 方案A）：请按右侧确认键暂停，或按右侧返回键停止录像。');
  }

  async function finishSimVideo() {
    clearInterval(sim.videoTimer);
    await postJson('/api/pet/videos', {
      petId: sim.activePet.id,
      petName: sim.activePet.name,
      durationSec: Math.max(4, sim.videoSec),
    });
    sim.captureStage = 'READY';
    simLog('12S REEL', `云端已生成 ${sim.activePet.name} 12s 胶片短片并推送影院`);
    setSimPrompt(`录像已停止，云端已生成${sim.activePet.name}的 12s 主题短片！`);
  }

  function resetSim() {
    clearInterval(sim.videoTimer);
    sim.view = 'LOOKUP';
    sim.captureStage = 'READY';
    sim.activePet = null;
    sim.draft = null;
    setSimPrompt('欢迎使用宠物拍照，请报宠物姓名（档案由电脑/云端维护）。');
  }

  function handleTempleKey(key) {
    if (key === 'Wake') {
      simLog('WAKEUP', 'onVoiceWakeup("和乐奇")');
      if (sim.captureStage === 'VIDEO_REC') {
        sim.captureStage = 'VIDEO_PAUSED';
        setSimPrompt('录像已暂停。按确认键/说“继续”恢复，按返回键/说“完成”停止。');
      }
      return;
    }
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      if (sim.view === 'LOOKUP' && state.pets.length) {
        sim.lookupFocus = (sim.lookupFocus + (key === 'ArrowDown' ? 1 : -1) + state.pets.length) % state.pets.length;
      }
      return;
    }
    if (key === 'Enter') {
      if (sim.view === 'LOOKUP' && state.pets[sim.lookupFocus]) handleSimVoice(state.pets[sim.lookupFocus].name);
      else if (sim.captureStage === 'READY') handleSimVoice('进行拍照');
      else if (sim.captureStage === 'POSTCARD_PREVIEW') handleSimVoice('保留');
      else if (sim.captureStage === 'VIDEO_REC') {
        sim.captureStage = 'VIDEO_PAUSED';
        setSimPrompt('录像已暂停（确认键恢复 · 返回键停止录像）。');
      } else if (sim.captureStage === 'VIDEO_PAUSED') {
        sim.captureStage = 'VIDEO_REC';
        setSimPrompt('继续录像（保留原声）· 按右侧返回键停止。');
      }
      return;
    }
    if (key === 'Backspace') {
      if (sim.captureStage === 'VIDEO_REC' || sim.captureStage === 'VIDEO_PAUSED') finishSimVideo();
      else if (sim.captureStage === 'POSTCARD_PREVIEW') handleSimVoice('重拍');
      else resetSim();
    }
  }

  // Draw authentic Monochrome-Green #40FF5E 480x352 Optical HUD (including real photo -> green luminance rendering!)
  function drawMonochromeGreenPhoto(ctx, img, fx, fy, fw, fh) {
    const off = document.createElement('canvas');
    off.width = fw;
    off.height = fh;
    const octx = off.getContext('2d');
    const s = Math.max(fw / img.naturalWidth, fh / img.naturalHeight);
    const dw = img.naturalWidth * s;
    const dh = img.naturalHeight * s;
    octx.drawImage(img, (fw - dw) / 2, (fh - dh) / 2, dw, dh);
    const imgData = octx.getImageData(0, 0, fw, fh);
    const d = imgData.data;
    for (let i = 0; i < d.length; i += 4) {
      const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      const boosted = Math.min(255, Math.max(0, (lum - 24) * 1.15));
      d[i] = Math.round(boosted * 0.25);
      d[i + 1] = Math.round(boosted);
      d[i + 2] = Math.round(boosted * 0.37);
    }
    octx.putImageData(imgData, 0, 0);
    ctx.drawImage(off, fx, fy);
  }

  function drawGlassesHud() {
    const canvas = $('glassesHudCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = 480, h = 352;
    sim.phase += 1;

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);

    // Top instrument bar
    ctx.fillStyle = '#40ff5e';
    ctx.beginPath();
    ctx.arc(22, 22, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = '500 13px "Noto Sans SC", sans-serif';
    ctx.fillText('宠物拍照', 32, 26);

    ctx.fillStyle = 'rgba(64,255,94,0.62)';
    ctx.font = '10px monospace';
    ctx.fillText(
      sim.view === 'LOOKUP'
        ? `| CLOUD OK (${state.pets.length})`
        : `| ${sim.activePet?.name} · DAY ${sim.activePet?.companionDays || 602}`,
      94,
      25,
    );

    const badge = sim.view === 'LOOKUP' ? 'CLOUD // LOOKUP' : sim.captureStage;
    ctx.strokeStyle = 'rgba(64,255,94,0.48)';
    ctx.strokeRect(330, 12, 134, 18);
    ctx.fillStyle = '#40ff5e';
    ctx.fillText(badge.slice(0, 19), 336, 24);

    ctx.fillStyle = 'rgba(64,255,94,0.24)';
    ctx.fillRect(16, 36, 448, 1);

    if (sim.view === 'LOOKUP') {
      ctx.fillStyle = 'rgba(64,255,94,0.06)';
      ctx.fillRect(16, 46, 448, 42);
      ctx.strokeStyle = 'rgba(64,255,94,0.48)';
      ctx.strokeRect(16, 46, 448, 42);
      ctx.fillStyle = '#40ff5e';
      ctx.font = '500 13px "Noto Sans SC", sans-serif';
      ctx.fillText('请报宠物姓名（云端档案自动调取）', 26, 71);

      state.pets.slice(0, 4).forEach((p, i) => {
        const y = 98 + i * 44;
        const active = sim.lookupFocus === i;
        if (active) { ctx.fillStyle = 'rgba(64,255,94,0.12)'; ctx.fillRect(16, y, 448, 38); }
        ctx.strokeStyle = active ? '#40ff5e' : 'rgba(64,255,94,0.24)';
        ctx.lineWidth = active ? 2 : 1;
        ctx.strokeRect(16, y, 448, 38);
        ctx.lineWidth = 1;

        ctx.fillStyle = 'rgba(64,255,94,0.48)';
        ctx.font = '11px monospace';
        ctx.fillText(`0${i + 1}`, 26, y + 23);
        ctx.fillStyle = '#40ff5e';
        ctx.font = '500 14px "Noto Sans SC", sans-serif';
        ctx.fillText(`${p.name} · ${p.breed}`, 56, y + 23);
        ctx.fillStyle = 'rgba(64,255,94,0.55)';
        ctx.font = '10px monospace';
        ctx.fillText(`${p.age} · DAY ${p.companionDays || 365}`, 320, y + 23);
      });
    } else if (sim.captureStage === 'POSTCARD_PREVIEW' && sim.draft) {
      // Monochrome-Green Collectible Postcard HUD Preview!
      const c = sim.draft;
      ctx.fillStyle = 'rgba(64,255,94,0.06)';
      ctx.fillRect(16, 46, 448, 172);
      ctx.strokeStyle = 'rgba(64,255,94,0.72)';
      ctx.strokeRect(16, 46, 448, 172);
      ctx.strokeStyle = 'rgba(64,255,94,0.24)';
      ctx.strokeRect(20, 50, 440, 164);

      const img = state.imageCache.get(c.photoUrl);
      ctx.strokeStyle = 'rgba(64,255,94,0.55)';
      ctx.strokeRect(28, 58, 148, 148);
      if (img) {
        drawMonochromeGreenPhoto(ctx, img, 29, 59, 146, 146);
      }
      ctx.fillStyle = 'rgba(0,0,0,0.7)';
      ctx.fillRect(29, 188, 146, 17);
      ctx.fillStyle = '#40ff5e';
      ctx.font = '9px monospace';
      ctx.fillText(`DAY ${c.companionDays || 602} // ${c.issueNo}`, 34, 199);

      // Right side postcard metadata & perforated stamp
      ctx.fillStyle = '#40ff5e';
      ctx.font = '500 14px "Noto Sans SC", sans-serif';
      ctx.fillText(`${c.petName} · 成长明信片`, 188, 74);

      ctx.save();
      ctx.strokeStyle = 'rgba(64,255,94,0.72)';
      ctx.setLineDash([2, 2]);
      ctx.strokeRect(390, 58, 62, 28);
      ctx.restore();
      ctx.font = '9px monospace';
      ctx.fillText('AIR MAIL', 396, 70);
      ctx.fillText(c.issueNo || 'NO.015', 399, 81);

      ctx.fillStyle = 'rgba(64,255,94,0.58)';
      ctx.fillText(`${c.breed} | ${c.age} | ${c.weight || ''}`.slice(0, 28), 188, 94);
      ctx.fillStyle = 'rgba(64,255,94,0.24)';
      ctx.fillRect(188, 102, 264, 1);

      ctx.fillStyle = '#40ff5e';
      ctx.font = '11px "Noto Sans SC", sans-serif';
      ctx.fillText(`[${c.activity}]  [${c.mood}]`, 188, 120);
      ctx.fillStyle = 'rgba(64,255,94,0.78)';
      ctx.fillText(`关键词: ${(c.keywords || []).slice(0, 3).join(' · ')}`.slice(0, 24), 188, 140);
      ctx.fillText(`“${String(c.postcardQuote || '').slice(0, 20)}”`, 188, 162);
      ctx.fillStyle = 'rgba(64,255,94,0.48)';
      ctx.font = '9px monospace';
      ctx.fillText(`${String(c.capturedAt || '').slice(0, 16)} · ${c.wgs84Text || ''}`.slice(0, 36), 188, 198);

      // Decision bar
      ctx.fillStyle = 'rgba(64,255,94,0.06)';
      ctx.fillRect(16, 226, 448, 90);
      ctx.strokeStyle = 'rgba(64,255,94,0.28)';
      ctx.strokeRect(16, 226, 448, 90);
      ctx.fillStyle = '#40ff5e';
      ctx.font = '500 13px "Noto Sans SC", sans-serif';
      ctx.fillText('云端明信片已就绪 · 满意请说“保留”，否则说“补充”或“重拍”', 26, 254);

      const btns = ['[ 保留明信片 ]', '[ 补充一句话 ]', '[ 重拍 ]'];
      btns.forEach((b, i) => {
        const bx = 26 + i * 144;
        if (i === 0) { ctx.fillStyle = 'rgba(64,255,94,0.14)'; ctx.fillRect(bx, 272, 130, 30); }
        ctx.strokeStyle = i === 0 ? '#40ff5e' : 'rgba(64,255,94,0.45)';
        ctx.strokeRect(bx, 272, 130, 30);
        ctx.fillStyle = i === 0 ? '#40ff5e' : 'rgba(64,255,94,0.72)';
        ctx.font = '11px "Noto Sans SC", sans-serif';
        ctx.fillText(b, bx + 20, 291);
      });
    } else if (sim.captureStage === 'VIDEO_REC' || sim.captureStage === 'VIDEO_PAUSED') {
      // Plan A Video HUD
      ctx.strokeStyle = 'rgba(64,255,94,0.72)';
      ctx.strokeRect(16, 48, 448, 162);
      ctx.fillStyle = 'rgba(64,255,94,0.12)';
      ctx.fillRect(36, 70, 408, 96);
      ctx.strokeRect(36, 70, 408, 96);
      ctx.fillStyle = '#40ff5e';
      ctx.font = '500 14px "Noto Sans SC", sans-serif';
      ctx.fillText(
        sim.captureStage === 'VIDEO_PAUSED' ? '录像已暂停 · 可按键或语音操作' : '录像中（完整保留现场原声 · 方案A）',
        56,
        102,
      );
      ctx.fillStyle = 'rgba(64,255,94,0.82)';
      ctx.font = '12px "Noto Sans SC", sans-serif';
      ctx.fillText('请按右侧镜腿按键：单击确认键暂停 · 按返回键停止录像', 56, 134);
      ctx.font = '14px monospace';
      ctx.fillStyle = '#40ff5e';
      ctx.fillText(`REC 00:00:${String(sim.videoSec).padStart(2, '0')}   |   ${sim.activePet?.name}`, 36, 196);
    } else {
      // Leica Viewfinder HUD
      ctx.strokeStyle = 'rgba(64,255,94,0.24)';
      ctx.strokeRect(16, 46, 448, 160);
      for (let x = 44; x <= 436; x += 14) {
        const major = (x - 44) % 56 === 0;
        ctx.strokeStyle = major ? 'rgba(64,255,94,0.72)' : 'rgba(64,255,94,0.24)';
        ctx.beginPath(); ctx.moveTo(x, 54); ctx.lineTo(x, major ? 62 : 58); ctx.stroke();
      }
      ctx.save();
      ctx.strokeStyle = 'rgba(64,255,94,0.48)';
      ctx.setLineDash([4, 4]);
      ctx.strokeRect(168, 76, 144, 80);
      ctx.restore();
      const pulse = Math.sin(sim.phase * 0.16) * 1.4;
      ctx.strokeStyle = '#40ff5e';
      ctx.beginPath(); ctx.arc(240, 118 + pulse, 28, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeRect(226, 108 + pulse, 7, 7);
      ctx.strokeRect(247, 108 + pulse, 7, 7);

      // Symmetric voice spectrum
      for (let i = 0; i < 17; i += 1) {
        const dist = Math.abs(i - 8);
        const env = Math.max(0.2, 1 - dist / 9.5);
        const bh = 3 + Math.abs(Math.sin(sim.phase * 0.35 + dist * 0.6)) * 15 * env;
        ctx.fillStyle = dist <= 2 ? '#40ff5e' : 'rgba(64,255,94,0.65)';
        ctx.fillRect(181 + i * 7, 196 - bh, 3, bh);
      }

      ctx.fillStyle = 'rgba(64,255,94,0.06)';
      ctx.fillRect(16, 216, 448, 100);
      ctx.strokeStyle = 'rgba(64,255,94,0.28)';
      ctx.strokeRect(16, 216, 448, 100);
      ctx.fillStyle = '#40ff5e';
      ctx.font = '500 13px "Noto Sans SC", sans-serif';
      ctx.fillText(sim.prompt.slice(0, 31), 26, 246);
      ctx.fillStyle = 'rgba(64,255,94,0.7)';
      ctx.font = '11px monospace';
      ctx.fillText('VOICE: 进行拍照 / 开始录像 / 换宠物', 26, 280);
    }

    ctx.fillStyle = 'rgba(64,255,94,0.58)';
    ctx.font = '10px monospace';
    ctx.fillText('ROKID MONOCHROME-GREEN · CLOUD POSTCARD EDITION', 16, 338);
    ctx.fillText('480×352', 418, 338);
  }

  function renderAllPostcardViews() {
    renderPetSelectorStrip();
    renderHeroSpread();
    renderPostcardGallery();
    renderTimeline();
    renderCloudPetChips();
    renderPairingQr();
  }

  // --- SSE Real-Time Link ---
  function connectSse() {
    const status = $('sseStatus');
    const txt = $('sseStatusText');
    const es = new EventSource('/api/events');

    es.onopen = () => {
      status.classList.remove('is-offline');
      txt.textContent = '云端 SSE 实时同步';
    };

    es.addEventListener('snapshot', (e) => {
      const data = JSON.parse(e.data);
      state.pets = data.pets || [];
      state.records = data.records || [];
      state.clips = data.clips || [];
      state.networkConfig = data.networkConfig || null;
      renderAllPostcardViews();
      if (state.clips[0]) cinemaPlayer.setClip(state.clips[0]);
      renderSimChips();
    });

    es.addEventListener('pet:updated', (e) => {
      const data = JSON.parse(e.data);
      if (Array.isArray(data.pets)) state.pets = data.pets;
      renderAllPostcardViews();
      showToast(`宠物档案已更新：${data.pet?.name}（眼镜喊名字即可调取）`);
    });

    es.addEventListener('pet:record', (e) => {
      const rec = JSON.parse(e.data);
      state.records = [rec, ...state.records.filter((r) => r.id !== rec.id)];
      state.heroRecordId = rec.id;
      $('heroPostcard3d').classList.remove('is-flipped');
      renderAllPostcardViews();
      showToast(`收到眼镜新明信片：${rec.petName} · ${rec.issueNo}`);
    });

    es.addEventListener('clip:generated', (e) => {
      const clip = JSON.parse(e.data);
      state.clips = [clip, ...state.clips.filter((c) => c.id !== clip.id)];
      cinemaPlayer.setClip(clip);
      showToast(`12s 成长短片已生成：${clip.title}`);
    });

    es.addEventListener('config:updated', (e) => {
      state.networkConfig = JSON.parse(e.data);
      renderPairingQr();
    });

    es.onerror = () => {
      status.classList.add('is-offline');
      txt.textContent = 'SSE 重连中...';
    };
  }

  function init() {
    document.querySelectorAll('.nav-link').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    const heroCard = $('heroPostcard3d');
    const flipBtn = $('btnFlipHeroCard');
    function toggleFlip() {
      const flipped = heroCard.classList.toggle('is-flipped');
      flipBtn.textContent = flipped ? '翻回明信片正面' : '翻转明信片背面';
    }
    heroCard.addEventListener('click', toggleFlip);
    flipBtn.addEventListener('click', toggleFlip);
    $('btnExportHeroPng').addEventListener('click', exportCurrentPostcardPng);

    // Pet Dossier Form
    $('btnNewPetReset').addEventListener('click', () => {
      $('petDossierForm').reset();
      $('fieldPetId').value = '';
    });

    $('petDossierForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {
        id: $('fieldPetId').value.trim() || undefined,
        name: $('fieldPetName').value.trim(),
        aliases: $('fieldPetAliases').value.trim(),
        breed: $('fieldPetBreed').value.trim(),
        gender: $('fieldPetGender').value,
        weight: $('fieldPetWeight').value.trim(),
        birthday: $('fieldPetBirthday').value,
        coatColor: $('fieldPetCoat').value.trim(),
        ownerName: $('fieldPetOwner').value.trim(),
        defaultScene: $('fieldPetScene').value,
        postcardTheme: $('fieldPetTheme').value.trim(),
        traits: $('fieldPetTraits').value.trim(),
      };
      const res = await postJson('/api/pets', payload);
      if (res.ok) {
        $('fieldPetId').value = res.pet.id;
        showToast(`已保存「${res.pet.name}」档案，眼镜端喊名字即可调取`);
      }
    });

    // Cloud Config Form
    $('cloudConfigForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const res = await postJson('/api/config', {
        publicUrl: $('fieldPublicUrl').value.trim(),
        pairToken: $('fieldPairToken').value.trim(),
      });
      if (res.ok) {
        state.networkConfig = res.config;
        renderPairingQr();
        showToast('云端配对地址已更新，请用眼镜扫码绑定');
      }
    });

    // Direct launch from Pet Dossier into locked Glasses Capture HUD
    const launchBtn = $('btnLaunchPetCapture');
    if (launchBtn) {
      launchBtn.addEventListener('click', () => {
        const pet = state.pets.find((p) => p.id === state.activeDossierPetId) || state.pets[0];
        $('glassesModal').classList.remove('is-hidden');
        if (pet) {
          resetSim();
          handleSimVoice(pet.name);
        }
      });
    }

    // Direct mouse click support on the 480x352 Glasses HUD canvas (pet rows & preview buttons)
    const hudCanvas = $('glassesHudCanvas');
    if (hudCanvas) {
      hudCanvas.style.cursor = 'pointer';
      hudCanvas.addEventListener('click', (ev) => {
        const rect = hudCanvas.getBoundingClientRect();
        const x = ((ev.clientX - rect.left) / rect.width) * 480;
        const y = ((ev.clientY - rect.top) / rect.height) * 352;
        if (sim.view === 'LOOKUP') {
          state.pets.slice(0, 4).forEach((p, i) => {
            const rowY = 98 + i * 44;
            if (x >= 16 && x <= 464 && y >= rowY && y <= rowY + 38) {
              sim.lookupFocus = i;
              handleSimVoice(p.name);
            }
          });
        } else if (sim.captureStage === 'POSTCARD_PREVIEW') {
          if (y >= 270 && y <= 306) {
            if (x >= 26 && x <= 156) handleSimVoice('保留');
            else if (x >= 170 && x <= 300) handleSimVoice('补充');
            else if (x >= 314 && x <= 444) handleSimVoice('重拍');
          }
        }
      });
    }

    // Glasses Modal
    $('btnOpenGlassesModal').addEventListener('click', () => $('glassesModal').classList.remove('is-hidden'));
    $('btnCloseGlassesModal').addEventListener('click', () => $('glassesModal').classList.add('is-hidden'));
    $('btnSimReset').addEventListener('click', resetSim);
    document.querySelectorAll('.t-key').forEach((btn) => {
      btn.addEventListener('click', () => handleTempleKey(btn.dataset.key));
    });
    $('simInputForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const inp = $('simVoiceInput');
      const v = inp.value.trim();
      if (!v) return;
      inp.value = '';
      handleSimVoice(v);
    });

    renderSimChips();
    setInterval(drawGlassesHud, 120);
    connectSse();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
