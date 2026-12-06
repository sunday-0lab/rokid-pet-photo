#!/usr/bin/env python3
"""
Build zero-dependency, 100% self-contained, double-clickable (file://) PET ATELIER HTML workbench.
Outputs:
  - pet-atelier.html  (repo root: download and double-click on Windows/macOS with zero Node.js/server)
  - docs/index.html   (GitHub Pages live online edition)
"""
import base64
import io
import json
import os
from pathlib import Path
from PIL import Image

ROOT = Path("/home/antigravity/rokid-pet-photo")
PUB = ROOT / "companion-web" / "public"
STORE_FILE = ROOT / "companion-web" / "data" / "store.json"


def encode_jpeg_data_uri(img_path: Path, max_dim: int = 760, quality: int = 80) -> str:
    with Image.open(img_path) as im:
        im = im.convert("RGB")
        w, h = im.size
        scale = min(1.0, max_dim / max(w, h))
        if scale < 1.0:
            im = im.resize((int(w * scale), int(h * scale)), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        im.save(buf, format="JPEG", quality=quality, optimize=True)
        b64 = base64.b64encode(buf.getvalue()).decode("ascii")
        return f"data:image/jpeg;base64,{b64}"


def build():
    css = (PUB / "styles.css").read_text(encoding="utf-8")
    qr_js = (PUB / "qr-encoder.js").read_text(encoding="utf-8")
    store = json.loads(STORE_FILE.read_text(encoding="utf-8"))

    assets_map = {}
    for fname in ["pet-xiaodu.jpg", "pet-bath.jpg", "pet-walk.jpg", "pet-train.jpg"]:
        p = PUB / "assets" / fname
        assets_map[f"/assets/{fname}"] = encode_jpeg_data_uri(p)

    # Keep /assets/... keys inside INITIAL_STORE so each image is embedded only ONCE (~300 KB total!)
    embedded_store = store
    default_photo = assets_map["/assets/pet-xiaodu.jpg"]

    extra_css = """
/* Standalone double-click (file://) mode enhancements */
#pairQrCanvas {
  width: 224px;
  height: 224px;
  image-rendering: pixelated;
  image-rendering: crisp-edges;
}
.standalone-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  color: var(--botanical);
  background: var(--botanical-soft);
  border: 1px solid rgba(47, 91, 72, 0.28);
  padding: 3px 10px;
  border-radius: 999px;
}
.qr-mode-tabs {
  display: flex;
  gap: 8px;
  margin-bottom: 14px;
  flex-wrap: wrap;
}
.qr-mode-btn {
  appearance: none;
  border: 1px solid var(--hairline-strong);
  background: var(--paper-card);
  color: var(--ink-body);
  padding: 6px 12px;
  border-radius: 999px;
  font-size: 12px;
  cursor: pointer;
  transition: all 0.16s ease;
}
.qr-mode-btn.is-active {
  background: var(--ink);
  color: var(--paper-card);
  border-color: var(--ink);
}
.backup-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
  padding-top: 12px;
  border-top: 1px dashed var(--hairline-strong);
}
.file-upload-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 13px;
  border-radius: 6px;
  border: 1px solid var(--hairline-strong);
  background: var(--paper-card);
  color: var(--ink);
  font-size: 12.5px;
  cursor: pointer;
  white-space: nowrap;
}
.file-upload-label:hover {
  border-color: var(--ink);
}
.file-upload-label input[type="file"] {
  display: none;
}
"""

    standalone_app_js = r"""
(() => {
  'use strict';

  const STORAGE_KEY = 'rokid_pet_atelier_standalone_v22';
  const ASSETS = window.__EMBEDDED_ASSETS__ || {};
  const INITIAL_STORE = window.__INITIAL_STORE__ || { pets: [], records: [], clips: [], cloudConfig: { publicUrl: '', pairToken: 'ROKID-PET-2026' } };

  const state = {
    activeTab: 'postcards',
    selectedPetId: 'all',
    activeDossierPetId: null,
    heroRecordId: null,
    qrMode: 'offline', // 'offline' | 'cloud'
    pets: [],
    records: [],
    clips: [],
    cloudConfig: { publicUrl: '', pairToken: 'ROKID-PET-2026' },
    remoteConnected: false,
    uploadedAvatarDataUrl: '',
    uploadedSimPhotoDataUrl: '',
    imageCache: new Map(),
  };

  const $ = (id) => document.getElementById(id);

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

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

  function formatNow() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  function computeAgeAndDays(birthdayStr, fallbackAge = '1岁') {
    if (!birthdayStr) return { age: fallbackAge, companionDays: 365 };
    const born = new Date(birthdayStr);
    if (Number.isNaN(born.getTime())) return { age: fallbackAge, companionDays: 365 };
    const diffDays = Math.max(1, Math.floor((Date.now() - born.getTime()) / (1000 * 60 * 60 * 24)));
    const years = Math.floor(diffDays / 365);
    const months = Math.floor((diffDays % 365) / 30);
    const age = years > 0 ? `${years}岁${months > 0 ? `${months}个月` : ''}` : `${Math.max(1, months)}个月`;
    return { age, companionDays: diffDays };
  }

  function resolvePhoto(url) {
    if (!url) return ASSETS['/assets/pet-xiaodu.jpg'] || '';
    if (ASSETS[url]) return ASSETS[url];
    return url;
  }

  function pickPetPhoto(activity = '', pet = null) {
    if (pet && pet.photoUrl) return resolvePhoto(pet.photoUrl);
    if (/(洗护|洗澡|美容|泡泡)/.test(activity)) return resolvePhoto('/assets/pet-bath.jpg');
    if (/(训练|坐下|定格)/.test(activity)) return resolvePhoto('/assets/pet-train.jpg');
    if (/(草坪|遛狗|玩耍|飞盘)/.test(activity)) return resolvePhoto('/assets/pet-walk.jpg');
    return resolvePhoto('/assets/pet-xiaodu.jpg');
  }

  function loadImageCached(src) {
    const realSrc = resolvePhoto(src);
    if (!realSrc) return Promise.resolve(null);
    if (state.imageCache.has(realSrc)) return Promise.resolve(state.imageCache.get(realSrc));
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        state.imageCache.set(realSrc, img);
        resolve(img);
      };
      img.onerror = () => resolve(null);
      img.src = realSrc;
    });
  }

  function saveLocalState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        pets: state.pets,
        records: state.records,
        clips: state.clips,
        cloudConfig: state.cloudConfig,
      }));
    } catch (e) {
      console.warn('[pet-atelier] localStorage full or restricted:', e);
    }
  }

  function loadLocalState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed.pets) && parsed.pets.length > 0) {
          state.pets = parsed.pets;
          state.records = Array.isArray(parsed.records) ? parsed.records : clone(INITIAL_STORE.records);
          state.clips = Array.isArray(parsed.clips) ? parsed.clips : clone(INITIAL_STORE.clips);
          state.cloudConfig = parsed.cloudConfig || clone(INITIAL_STORE.cloudConfig);
          return;
        }
      }
    } catch (_) {
      // Fall back to embedded defaults.
    }
    state.pets = clone(INITIAL_STORE.pets);
    state.records = clone(INITIAL_STORE.records);
    state.clips = clone(INITIAL_STORE.clips);
    state.cloudConfig = clone(INITIAL_STORE.cloudConfig);
  }

  function getRemoteBaseUrl() {
    const u = String(state.cloudConfig?.publicUrl || '').trim().replace(/\/+$/, '');
    return /^https?:\/\//i.test(u) ? u : '';
  }

  async function optionalRemotePost(apiPath, payload) {
    const base = getRemoteBaseUrl();
    if (!base) return null;
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (state.cloudConfig?.pairToken) headers['X-Pair-Token'] = state.cloudConfig.pairToken;
      const res = await fetch(`${base}${apiPath}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });
      if (!res.ok) return null;
      return await res.json();
    } catch (_) {
      return null;
    }
  }

  function extractKeywordsLocal(rawSpeech, pet) {
    const text = String(rawSpeech || '').trim();
    let activity = pet?.defaultScene || '日常遛狗';
    let mood = pet?.defaultMood || '开心撒欢';
    const keywords = [];

    if (text) {
      if (/(洗护|洗澡|美容|泡泡|吹毛|吹干|梳毛)/.test(text)) activity = '洗护美容';
      else if (/(训练|坐下|握手|定格|召回|听指令)/.test(text)) activity = '行为训练';
      else if (/(遛狗|散步|绿道|公园|出门)/.test(text)) activity = '日常遛狗';
      else if (/(飞盘|玩球|草坪|撒欢|玩耍)/.test(text)) activity = '草坪玩耍';
      else if (/(体检|疫苗|驱虫|医院|称重)/.test(text)) activity = '健康体检';
      else if (/(吃饭|干饭|鲜食|美食)/.test(text)) activity = '美食干饭';

      if (/(开心|兴奋|撒欢|疯玩|高兴|摇尾巴)/.test(text)) mood = '开心撒欢';
      else if (/(乖巧|很乖|特别乖|配合|听话)/.test(text)) mood = '乖巧配合';
      else if (/(放松|舒服|粘人|软萌|眯眼|晒太阳)/.test(text)) mood = '软萌放松';
      else if (/(专注|认真|坐定)/.test(text)) mood = '专注认真';
      else if (/(好奇|歪头|探索)/.test(text)) mood = '好奇探索';
      else if (/(紧张|害怕|累|困)/.test(text)) mood = '需要安抚';

      const rules = [
        [/(飞盘)/, '接飞盘高光'],
        [/(吹毛|吹干)/, '吹毛乖巧'],
        [/(泡泡|燕麦)/, '泡泡浴SPA'],
        [/(蓬松|顺滑|香喷喷)/, '毛发蓬松'],
        [/(冻干|鸡肉|零食|肉条|羊奶|罐头|奖励)/, '零食奖励'],
        [/(坐下|坐定|定格|握手)/, '指令达标'],
        [/(阳光|落日|草坪|木栈道)/, '金色草坪'],
        [/(社交|朋友|打招呼)/, '社交达人'],
        [/(驱虫|疫苗|体检|健康)/, '健康打卡'],
      ];
      for (const [re, tag] of rules) {
        if (re.test(text) && !keywords.includes(tag)) keywords.push(tag);
      }
      const weightMatch = text.match(/(\d+(?:\.\d+)?)\s*(公斤|kg|斤)/i);
      if (weightMatch) keywords.push(`体重 ${weightMatch[1]}${weightMatch[2]}`);
    }

    if (keywords.length < 2) {
      for (const t of (pet?.traits || ['镜头感满分', '元气满满'])) {
        if (keywords.length >= 3) break;
        if (!keywords.includes(t)) keywords.push(t);
      }
    }

    const postcardQuote = text
      ? `${text.replace(/[。！!]+$/, '')}，把相伴第 ${pet?.companionDays || 365} 天的光影妥善封存。`
      : `${pet?.name || '小杜'}在${activity}中保持${mood}，记录相伴第 ${pet?.companionDays || 365} 天的温暖时刻。`;

    return { activity, mood, keywords: keywords.slice(0, 4), postcardQuote };
  }

  function findPetLocal(query) {
    const clean = String(query || '').trim().replace(/[，。！？、,.!?\s]+/g, '');
    if (!clean) return null;
    const exact = state.pets.find(
      (p) => p.id === clean || p.name === clean || (Array.isArray(p.aliases) && p.aliases.includes(clean)),
    );
    if (exact) return exact;
    return state.pets.find(
      (p) => (p.name && clean.includes(p.name))
        || (Array.isArray(p.aliases) && p.aliases.some((alias) => alias && clean.includes(alias))),
    ) || null;
  }

  function compressUploadedFile(file, maxDim = 900) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('READ_FAILED'));
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
          const c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(img.naturalWidth * scale));
          c.height = Math.max(1, Math.round(img.naturalHeight * scale));
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL('image/jpeg', 0.82));
        };
        img.onerror = () => reject(new Error('DECODE_FAILED'));
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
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

  function renderPetSelectorStrip() {
    const strip = $('petSelectorStrip');
    const allPill = `<button class="pet-pill pet-pill-all ${state.selectedPetId === 'all' ? 'is-active' : ''}" type="button" data-pet="all">全部时光 (${state.records.length})</button>`;
    const petPills = state.pets
      .map(
        (pet) => `
          <button class="pet-pill ${state.selectedPetId === pet.id ? 'is-active' : ''}" type="button" data-pet="${escapeHtml(pet.id)}">
            <img src="${escapeHtml(resolvePhoto(pet.photoUrl))}" alt="${escapeHtml(pet.name)}" />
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
    $('heroDossierCode').textContent = `ARCHIVE ${String(pet.id || '01').toUpperCase()} · READY`;
    $('heroPetName').textContent = pet.name;
    $('heroPetDays').textContent = `相伴第 ${pet.companionDays || 365} 天`;
    $('heroPetSubline').textContent = `${pet.breed} · ${pet.gender || '弟弟'} · ${pet.age} · ${pet.weight || ''}`;
    $('heroPetAvatar').src = resolvePhoto(pet.photoUrl);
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
    const recPhoto = resolvePhoto(record.photoUrl || pet.photoUrl);
    const dateShort = String(record.capturedAt || '2026-12-05').slice(0, 10).replace(/-/g, '.');
    $('heroCardImg').src = recPhoto;
    $('heroStampThumb').src = recPhoto;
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

    loadImageCached(recPhoto);
  }

  async function exportCurrentPostcardPng() {
    const list = getFilteredRecords();
    const record = (state.heroRecordId && list.find((r) => r.id === state.heroRecordId)) || list[0] || state.records[0];
    if (!record) return;

    const canvas = document.createElement('canvas');
    canvas.width = 1600;
    canvas.height = 1040;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#FCF9F2';
    ctx.fillRect(0, 0, 1600, 1040);
    ctx.strokeStyle = 'rgba(30,24,20,0.18)';
    ctx.lineWidth = 4;
    ctx.strokeRect(24, 24, 1552, 992);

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

    const rx = 972;
    ctx.fillStyle = '#BE573C';
    ctx.font = '600 18px monospace';
    ctx.fillText(`PAR AVION · ${record.issueNo || 'NO.014'} · DAY ${record.companionDays || 602}`, rx, 100);

    ctx.fillStyle = '#1E1814';
    ctx.font = '700 54px "Noto Serif SC", Georgia, serif';
    ctx.fillText(record.petName || '小杜', rx, 178);

    ctx.fillStyle = '#574B42';
    ctx.font = '400 22px "Noto Sans SC", sans-serif';
    ctx.fillText(`${record.breed} · ${record.age} · ${record.weight || ''}`, rx, 224);

    ctx.fillStyle = 'rgba(30,24,20,0.15)';
    ctx.fillRect(rx, 256, 560, 2);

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

    ctx.fillStyle = '#1E1814';
    ctx.font = '500 28px "Noto Serif SC", Georgia, serif';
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
              <img src="${escapeHtml(resolvePhoto(rec.photoUrl))}" alt="${escapeHtml(rec.petName)}" loading="lazy" />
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
        <span class="tl-stat-sub">本地已封存实体明信片</span>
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
        <span class="tl-stat-sub">双击即可随时编辑建档</span>
      </div>
    `;

    $('timelineStream').innerHTML = state.records
      .map(
        (rec) => `
          <article class="tl-entry">
            <img class="tl-thumb" src="${escapeHtml(resolvePhoto(rec.photoUrl))}" alt="${escapeHtml(rec.petName)}" loading="lazy" />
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
              <img src="${escapeHtml(resolvePhoto(sc.image))}" alt="${escapeHtml(sc.headline)}" />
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
      const img = state.imageCache.get(resolvePhoto(scene.image));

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
      ctx.font = '700 44px "Noto Serif SC", Georgia, serif';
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

  // --- Tab 4: Computer Pet Archive Studio & Dual-Mode QR (Zero-Server Offline Roster QR + Optional Cloud QR) ---
  function renderCloudPetChips() {
    const box = $('cloudPetChips');
    box.innerHTML = state.pets
      .map(
        (pet) => `
          <button class="pet-pill" type="button" data-edit-id="${escapeHtml(pet.id)}">
            <img src="${escapeHtml(resolvePhoto(pet.photoUrl))}" alt="${escapeHtml(pet.name)}" />
            <span>编辑：${escapeHtml(pet.name)}</span>
          </button>
        `,
      )
      .join('');
    box.querySelectorAll('.pet-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pet = state.pets.find((p) => p.id === btn.dataset.editId);
        if (!pet) return;
        state.uploadedAvatarDataUrl = '';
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
        showToast(`已载入「${pet.name}」档案，修改后点保存即可`);
      });
    });
  }

  function buildOfflineRosterQrPayload() {
    const compactPets = state.pets.slice(0, 6).map((p) => ({
      id: p.id,
      n: p.name,
      a: (p.aliases || []).filter((x) => x && x !== p.name).slice(0, 3),
      b: (p.breed || '萌宠').slice(0, 8),
      d: Number(p.companionDays) || 365,
      w: String(p.weight || '').slice(0, 8),
    }));
    let payload = JSON.stringify({ type: 'pet-roster', pets: compactPets });
    while (new TextEncoder().encode(payload).length > 490 && compactPets.length > 1) {
      compactPets.pop();
      payload = JSON.stringify({ type: 'pet-roster', pets: compactPets });
    }
    return payload;
  }

  function renderPairingQr() {
    const canvas = $('pairQrCanvas');
    const remoteUrl = getRemoteBaseUrl();
    const token = state.cloudConfig?.pairToken || 'ROKID-PET-2026';
    $('fieldPublicUrl').value = state.cloudConfig?.publicUrl || '';
    $('fieldPairToken').value = token;

    const useCloud = state.qrMode === 'cloud' && Boolean(remoteUrl);
    const payload = useCloud
      ? JSON.stringify({ url: remoteUrl, token })
      : buildOfflineRosterQrPayload();

    $('qrCaptionText').textContent = useCloud
      ? 'CLOUD LIVE SERVER QR'
      : `OFFLINE PET ROSTER QR (${Math.min(6, state.pets.length)} PETS)`;
    $('qrModeDesc').textContent = useCloud
      ? `当前为「云端实时同步码」：眼镜扫码后连接 ${remoteUrl} 实时收发明信片与短片。`
      : '当前为「零服务器离线建档码」：无需装 Node.js，眼镜喊「扫码配对」扫此码即可直接导入上面建好的全部宠物档案！';

    document.querySelectorAll('.qr-mode-btn').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.qrmode === (useCloud ? 'cloud' : 'offline'));
    });

    if (window.PetQrEncoder && typeof window.PetQrEncoder.renderToCanvas === 'function') {
      try {
        window.PetQrEncoder.renderToCanvas(canvas, payload, {
          dark: '#1E1814',
          light: '#FFFFFF',
          quietZone: 4,
        });
      } catch (err) {
        console.warn('[pet-atelier] QR render error:', err);
      }
    }
  }

  // --- Rokid Glasses 480x352 Monochrome-Green Live Simulator (100% Standalone Local + Optional Cloud) ---
  const sim = {
    view: 'LOOKUP',
    lookupFocus: 0,
    captureStage: 'READY',
    activePet: null,
    draft: null,
    lastLine: '',
    supplementing: false,
    videoSec: 0,
    videoTimer: null,
    phase: 0,
    prompt: '欢迎使用宠物拍照，请报宠物姓名（或在左侧直接点击宠物）。',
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
      chips = [...state.pets.slice(0, 4).map((p) => p.name), '小度', `给${state.pets[0]?.name || '小杜'}拍照`];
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
      chips = ['[点击右侧确认键暂停]', '[点击右侧返回键停止录像]'];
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
      const found = findPetLocal(text);
      if (!found) {
        setSimPrompt(`暂无“${text}”档案，请先在「建档与云端配对」页建好，或重报已有宠名。`);
        return;
      }
      sim.view = 'CAPTURE';
      sim.activePet = found;
      sim.captureStage = 'READY';
      sim.draft = null;
      sim.lastLine = '';
      await loadImageCached(found.photoUrl);
      simLog('PROFILE LOCK', `命中 ${found.name} (${found.breed} · DAY ${found.companionDays})`);
      if (wantsPhoto) triggerSimPhoto();
      else if (wantsVideo) startSimVideo();
      else setSimPrompt(`已调取${found.name}的资料（${found.breed} · ${found.age}）。请说“进行拍照”或“开始录像”。`);
      return;
    }

    if (sim.captureStage === 'READY') {
      if (/(进行拍照|拍照)/.test(text)) { triggerSimPhoto(); return; }
      if (/(开始录像|录像|摄影)/.test(text)) { startSimVideo(); return; }
      if (/(换宠物|返回)/.test(text)) { resetSim(); return; }
      const other = findPetLocal(text);
      if (other && other.id !== sim.activePet?.id) {
        sim.activePet = other;
        await loadImageCached(other.photoUrl);
        setSimPrompt(`已切换为${other.name}（${other.breed}）。请说“进行拍照”或“开始录像”。`);
      }
      return;
    }

    if (sim.captureStage === 'ONE_LINE_VOICE') {
      const skipped = /(跳过|不用)/.test(text);
      sim.lastLine = sim.supplementing && sim.lastLine ? `${sim.lastLine}；${text}` : (skipped ? '' : text);
      sim.supplementing = false;
      await buildSimPostcardPreview(sim.lastLine);
      return;
    }

    if (sim.captureStage === 'POSTCARD_PREVIEW') {
      if (/(保留|确认|通过|满意)/.test(text)) {
        const record = { ...sim.draft };
        delete record.draftId;
        state.records = [record, ...state.records].slice(0, 80);
        state.heroRecordId = record.id;
        saveLocalState();
        optionalRemotePost('/api/pet/postcard/commit', { draft: sim.draft });
        sim.draft = null;
        sim.captureStage = 'READY';
        state.uploadedSimPhotoDataUrl = '';
        $('heroPostcard3d').classList.remove('is-flipped');
        renderAllPostcardViews();
        simLog('POSTCARD KEPT', `已正式归档 ${record.petName} · ${record.issueNo} 并刷新时光画册`);
        showToast(`已生成并保留 ${record.petName} 新明信片 (${record.issueNo})`);
        setSimPrompt(`已保留${sim.activePet.name}的成长明信片！继续说“进行拍照 / 开始录像 / 换宠物”。`);
      } else if (/(补充|修改)/.test(text)) {
        sim.supplementing = true;
        sim.captureStage = 'ONE_LINE_VOICE';
        setSimPrompt('好的，请再补充一句话，将重新提取关键词刷新明信片。');
      } else if (/(重拍|不通过)/.test(text)) {
        sim.draft = null;
        simLog('RETAKE', '已丢弃旧草稿，沿用关键词重新拍照');
        await buildSimPostcardPreview(sim.lastLine);
      }
      return;
    }

    if (sim.captureStage === 'VIDEO_PAUSED') {
      if (/(继续)/.test(text)) {
        sim.captureStage = 'VIDEO_REC';
        setSimPrompt('继续录像（保留原声）· 请按右侧返回键停止录像。');
      } else if (/(完成|停止)/.test(text)) {
        await finishSimVideo();
      }
    }
  }

  function triggerSimPhoto() {
    sim.captureStage = 'ONE_LINE_VOICE';
    sim.draft = null;
    simLog('CAMERA', `静默拍照 OK (${sim.activePet.name}) + 时间/坐标已采集`);
    setSimPrompt(`拍好了！请随口输入/选择一句此刻${sim.activePet.name}的状态（自动提词），或点“跳过”。`);
  }

  async function buildSimPostcardPreview(rawSpeech) {
    const pet = sim.activePet;
    const extracted = extractKeywordsLocal(rawSpeech, pet);
    const nextNum = state.records.length + 15;
    const issueNo = `NO.${String(nextNum).padStart(3, '0')}`;
    const photoUrl = state.uploadedSimPhotoDataUrl || pickPetPhoto(extracted.activity, pet);
    const draft = {
      draftId: `DRAFT-${Date.now()}`,
      id: `PC-${Date.now().toString().slice(-6)}`,
      issueNo,
      petId: pet.id,
      petName: pet.name,
      breed: pet.breed,
      age: pet.age,
      weight: pet.weight || '',
      companionDays: pet.companionDays || 365,
      activity: extracted.activity,
      mood: extracted.mood,
      keywords: extracted.keywords,
      rawSpeech: rawSpeech || '',
      postcardQuote: extracted.postcardQuote,
      capturedAt: formatNow(),
      wgs84Text: '30.25961°N, 120.13026°E',
      address: '杭州市西湖区植物园 · 木栈道草坪',
      photoUrl,
      source: 'rokid-glasses-standalone',
    };
    sim.draft = draft;
    sim.captureStage = 'POSTCARD_PREVIEW';
    await loadImageCached(photoUrl);
    simLog('PREVIEW READY', `已提取关键词 [${draft.keywords.join(' / ')}] -> 单绿明信片预览就绪`);
    setSimPrompt(`已生成${pet.name}的成长明信片，请在左侧单绿眼镜头显预览！点击或说“保留 / 补充 / 重拍”。`);
  }

  function startSimVideo() {
    sim.captureStage = 'VIDEO_REC';
    sim.videoSec = 0;
    clearInterval(sim.videoTimer);
    sim.videoTimer = setInterval(() => {
      if (sim.captureStage === 'VIDEO_REC') sim.videoSec += 1;
    }, 1000);
    simLog('VIDEO PLAN-A', '录像启动（保留完整原声），按右侧确认键暂停 / 返回键停止');
    setSimPrompt('录像中（完整保留现场原声 · 方案A）：请按右侧确认键暂停，或按右侧返回键停止录像。');
  }

  async function finishSimVideo() {
    clearInterval(sim.videoTimer);
    const pet = sim.activePet;
    const nowStr = formatNow();
    const clip = {
      id: `CLIP-PET-${Date.now().toString().slice(-5)}`,
      title: `${pet.name} · 12s 成长胶片主题短片`,
      subtitle: `${pet.breed} (${pet.age}) · ${pet.defaultScene || '日常遛狗'} · 方案A原声留影`,
      durationSec: 12,
      createdAt: nowStr,
      petName: pet.name,
      breed: pet.breed,
      wgs84Text: '30.25961°N, 120.13026°E',
      segments: 1,
      scenes: [
        {
          start: 0,
          end: 4,
          image: resolvePhoto(pet.photoUrl),
          kicker: `REEL 01 · DAY ${pet.companionDays || 602} · ${pet.defaultScene || '日常遛狗'}`,
          headline: `${pet.name}的第一视角原声留影`,
          caption: `${pet.age} ${pet.breed} · 心情：${pet.defaultMood || '开心撒欢'}`,
        },
        {
          start: 4,
          end: 8,
          image: resolvePhoto('/assets/pet-walk.jpg'),
          kicker: 'REEL 02 · SUNLIT MOTION',
          headline: '黄金光影漫步 · 胶片质感调色',
          caption: '坐标 30.25961°N, 120.13026°E',
        },
        {
          start: 8,
          end: 12,
          image: resolvePhoto('/assets/pet-train.jpg'),
          kicker: 'REEL 03 · ARCHIVAL EDITION',
          headline: `${pet.name}成长画册年度精选`,
          caption: `${nowStr} · 已自动归档`,
        },
      ],
    };
    state.clips = [clip, ...state.clips].slice(0, 20);
    saveLocalState();
    cinemaPlayer.setClip(clip);
    sim.captureStage = 'READY';
    simLog('12S REEL', `已生成 ${pet.name} 12s 成长主题短片，可在「12s 胶片影院」观看`);
    showToast(`已生成 ${pet.name} 12s 成长短片！`);
    setSimPrompt(`录像已停止，已生成${pet.name}的 12s 主题短片！`);
  }

  function resetSim() {
    clearInterval(sim.videoTimer);
    sim.view = 'LOOKUP';
    sim.captureStage = 'READY';
    sim.activePet = null;
    sim.draft = null;
    setSimPrompt('欢迎使用宠物拍照，请报宠物姓名（或在左侧直接点击宠物行）。');
  }

  function handleTempleKey(key) {
    if (key === 'Wake') {
      simLog('WAKEUP', 'onVoiceWakeup（页面内已拦截，不跳出系统百科）');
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
      else if (sim.captureStage === 'ONE_LINE_VOICE') handleSimVoice('跳过');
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
        ? `| ROSTER (${state.pets.length})`
        : `| ${sim.activePet?.name} · DAY ${sim.activePet?.companionDays || 602}`,
      94,
      25,
    );

    const badge = sim.view === 'LOOKUP' ? 'READY // LOOKUP' : sim.captureStage;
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
      ctx.fillText('请报宠物姓名（点击下方任意宠物也可直接进入）', 26, 71);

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
      const c = sim.draft;
      ctx.fillStyle = 'rgba(64,255,94,0.06)';
      ctx.fillRect(16, 46, 448, 172);
      ctx.strokeStyle = 'rgba(64,255,94,0.72)';
      ctx.strokeRect(16, 46, 448, 172);
      ctx.strokeStyle = 'rgba(64,255,94,0.24)';
      ctx.strokeRect(20, 50, 440, 164);

      const img = state.imageCache.get(resolvePhoto(c.photoUrl));
      ctx.strokeStyle = 'rgba(64,255,94,0.55)';
      ctx.strokeRect(28, 58, 148, 148);
      if (img) drawMonochromeGreenPhoto(ctx, img, 29, 59, 146, 146);
      ctx.fillStyle = 'rgba(0,0,0,0.7)';
      ctx.fillRect(29, 188, 146, 17);
      ctx.fillStyle = '#40ff5e';
      ctx.font = '9px monospace';
      ctx.fillText(`DAY ${c.companionDays || 602} // ${c.issueNo}`, 34, 199);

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

      ctx.fillStyle = 'rgba(64,255,94,0.06)';
      ctx.fillRect(16, 226, 448, 90);
      ctx.strokeStyle = 'rgba(64,255,94,0.28)';
      ctx.strokeRect(16, 226, 448, 90);
      ctx.fillStyle = '#40ff5e';
      ctx.font = '500 13px "Noto Sans SC", sans-serif';
      ctx.fillText('成长明信片已就绪 · 点击或说“保留 / 补充 / 重拍”', 26, 254);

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
    ctx.fillText('ROKID MONOCHROME-GREEN · STANDALONE EDITION', 16, 338);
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

  function init() {
    loadLocalState();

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

    // Direct launch from Pet Dossier into locked Glasses Capture HUD
    $('btnLaunchPetCapture').addEventListener('click', () => {
      const pet = state.pets.find((p) => p.id === state.activeDossierPetId) || state.pets[0];
      $('glassesModal').classList.remove('is-hidden');
      if (pet) {
        resetSim();
        handleSimVoice(pet.name);
      }
    });

    // Clickable 480x352 Glasses HUD canvas
    const hudCanvas = $('glassesHudCanvas');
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

    // Pet Avatar Local File Upload
    $('fieldPetPhotoFile').addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        state.uploadedAvatarDataUrl = await compressUploadedFile(f, 820);
        showToast('已载入本地宠物照片，点击「保存宠物档案」生效');
      } catch (_) {
        showToast('图片读取失败，请换一张 JPG/PNG 照片');
      }
    });

    // Simulator Real Local Photo Upload
    $('simLocalPhotoInput').addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        state.uploadedSimPhotoDataUrl = await compressUploadedFile(f, 960);
        await loadImageCached(state.uploadedSimPhotoDataUrl);
        showToast('已导入本地实拍照片，本次拍照明信片将使用这张实拍图！');
        if (sim.view === 'CAPTURE' && sim.captureStage === 'READY') {
          triggerSimPhoto();
        }
      } catch (_) {
        showToast('实拍照片读取失败');
      }
    });

    // Pet Dossier Form (100% local + optional remote sync)
    $('btnNewPetReset').addEventListener('click', () => {
      $('petDossierForm').reset();
      $('fieldPetId').value = '';
      state.uploadedAvatarDataUrl = '';
    });

    $('petDossierForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = $('fieldPetName').value.trim();
      if (!name) return;
      const editId = $('fieldPetId').value.trim();
      const existingIdx = state.pets.findIndex((p) => (editId && p.id === editId) || p.name === name);
      const existing = existingIdx >= 0 ? state.pets[existingIdx] : null;
      const birthday = $('fieldPetBirthday').value || existing?.birthday || '2025-05-01';
      const computed = computeAgeAndDays(birthday, existing?.age || '1岁');
      const aliasesRaw = $('fieldPetAliases').value.trim().split(/[\s,，、]+/).filter(Boolean);
      const traitsRaw = $('fieldPetTraits').value.trim().split(/[\s,，、]+/).filter(Boolean);

      const pet = {
        id: existing?.id || editId || `pet-${Date.now().toString(36).slice(-5)}`,
        name,
        aliases: Array.from(new Set([name, ...aliasesRaw])),
        breed: $('fieldPetBreed').value.trim() || existing?.breed || '萌宠伙伴',
        gender: $('fieldPetGender').value || existing?.gender || '弟弟',
        birthday,
        age: computed.age,
        companionDays: computed.companionDays,
        weight: $('fieldPetWeight').value.trim() || existing?.weight || '10.0kg',
        coatColor: $('fieldPetCoat').value.trim() || existing?.coatColor || '自然毛色',
        ownerName: $('fieldPetOwner').value.trim() || existing?.ownerName || '林先生',
        traits: traitsRaw.length ? traitsRaw : (existing?.traits || ['活力满满', '镜头感好']),
        defaultScene: $('fieldPetScene').value || existing?.defaultScene || '日常遛狗',
        defaultMood: existing?.defaultMood || '开心撒欢',
        postcardTheme: $('fieldPetTheme').value.trim() || existing?.postcardTheme || '森系胶片明信片',
        photoUrl: state.uploadedAvatarDataUrl || existing?.photoUrl || pickPetPhoto($('fieldPetScene').value || ''),
        createdAt: existing?.createdAt || formatNow(),
      };

      if (existingIdx >= 0) state.pets[existingIdx] = pet;
      else state.pets = [pet, ...state.pets];
      state.uploadedAvatarDataUrl = '';
      $('fieldPetId').value = pet.id;
      saveLocalState();
      optionalRemotePost('/api/pets', pet);
      renderAllPostcardViews();
      renderSimChips();
      showToast(`已保存「${pet.name}」档案并自动刷新右侧离线配对二维码！`);
    });

    // QR Mode Switcher
    document.querySelectorAll('.qr-mode-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.qrmode === 'cloud' && !getRemoteBaseUrl()) {
          showToast('请先在下方填写您的云端服务器网址后再切换云端同步码');
          return;
        }
        state.qrMode = btn.dataset.qrmode;
        renderPairingQr();
      });
    });

    // Optional Cloud Config Form
    $('cloudConfigForm').addEventListener('submit', (e) => {
      e.preventDefault();
      state.cloudConfig = {
        publicUrl: $('fieldPublicUrl').value.trim().replace(/\/+$/, ''),
        pairToken: $('fieldPairToken').value.trim() || 'ROKID-PET-2026',
      };
      state.qrMode = state.cloudConfig.publicUrl ? 'cloud' : 'offline';
      saveLocalState();
      renderPairingQr();
      showToast(state.cloudConfig.publicUrl ? '已切换为云端实时配对二维码' : '已切换为零服务器离线建档二维码');
    });

    // Backup Export & Import JSON
    $('btnExportBackup').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify({
        pets: state.pets,
        records: state.records,
        clips: state.clips,
        cloudConfig: state.cloudConfig,
      }, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.download = `pet-atelier-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.href = URL.createObjectURL(blob);
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1500);
      showToast('已导出全部宠物档案与明信片 JSON 备份');
    });

    $('importBackupInput').addEventListener('change', (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const obj = JSON.parse(String(reader.result || '{}'));
          if (Array.isArray(obj.pets) && obj.pets.length) state.pets = obj.pets;
          if (Array.isArray(obj.records)) state.records = obj.records;
          if (Array.isArray(obj.clips)) state.clips = obj.clips;
          if (obj.cloudConfig) state.cloudConfig = obj.cloudConfig;
          saveLocalState();
          renderAllPostcardViews();
          if (state.clips[0]) cinemaPlayer.setClip(state.clips[0]);
          showToast('备份已导入恢复！');
        } catch (_) {
          showToast('备份 JSON 格式有误');
        }
      };
      reader.readAsText(f);
    });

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

    renderAllPostcardViews();
    if (state.clips[0]) cinemaPlayer.setClip(state.clips[0]);
    renderSimChips();
    setInterval(drawGlassesHud, 120);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
"""

    html = f"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>PET ATELIER · Rokid 宠物时光明信片（免安装双击直开版）</title>
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='6' fill='%231E1814'/%3E%3Ctext x='16' y='21' text-anchor='middle' font-size='13' font-family='serif' fill='%23FAF6EE'%3EPA%3C/text%3E%3C/svg%3E" />
  <style>
{css}
{extra_css}
  </style>
</head>
<body>
  <div class="paper-grain" aria-hidden="true"></div>

  <header class="masthead-bar">
    <div class="masthead-inner">
      <div class="brand-lockup">
        <span class="brand-seal" aria-hidden="true">PA</span>
        <div>
          <span class="brand-edition mono">VOL. 02 · DOUBLE-CLICK STANDALONE EDITION</span>
          <strong class="brand-wordmark">宠物时光画册 · PET ATELIER</strong>
        </div>
      </div>

      <nav class="atelier-nav" aria-label="画册视图切换">
        <button class="nav-link is-active" type="button" data-tab="postcards">时光明信片</button>
        <button class="nav-link" type="button" data-tab="timeline">成长时间轴</button>
        <button class="nav-link" type="button" data-tab="cinema">12s 胶片影院</button>
        <button class="nav-link" type="button" data-tab="cloud">建档与眼镜扫码</button>
      </nav>

      <div class="masthead-tools">
        <div class="live-chip" id="sseStatus">
          <span class="live-dot"></span>
          <span id="sseStatusText">免安装双击直开 · 本地永久存储</span>
        </div>
        <button id="btnOpenGlassesModal" class="glasses-launch-btn" type="button">
          <span class="glasses-dot" aria-hidden="true"></span>
          眼镜 480×352 实机模拟
        </button>
      </div>
    </div>
  </header>

  <main class="atelier-main">
    <!-- TAB 1: POSTCARD ATELIER -->
    <section id="tab-postcards" class="tab-view">
      <div class="roster-ribbon">
        <span class="ribbon-label mono">ARCHIVE INDEX</span>
        <div id="petSelectorStrip" class="roster-pills"></div>
      </div>

      <section class="hero-spread" aria-label="精选宠物档案与实体3D明信片">
        <article class="dossier-column">
          <div class="dossier-eyebrow mono" id="heroDossierCode">ARCHIVE NO.01 · READY</div>
          <div class="dossier-title-row">
            <h1 id="heroPetName">小杜</h1>
            <span class="dossier-days mono" id="heroPetDays">相伴第 602 天</span>
          </div>
          <p class="dossier-subline" id="heroPetSubline">边境牧羊犬 · 弟弟 · 1岁8个月 · 16.5kg</p>

          <div class="dossier-portrait-row">
            <figure class="contact-portrait">
              <img id="heroPetAvatar" src="{default_photo}" alt="宠物档案肖像" />
              <figcaption class="mono" id="heroPetTheme">森系胶片明信片</figcaption>
            </figure>
            <div class="dossier-specs">
              <div class="spec-row"><span class="spec-k mono">COAT / 毛色</span><span class="spec-v" id="heroPetCoat">经典黑白</span></div>
              <div class="spec-row"><span class="spec-k mono">BIRTHDAY</span><span class="spec-v mono" id="heroPetBirthday">2025-04-12</span></div>
              <div class="spec-row"><span class="spec-k mono">OWNER</span><span class="spec-v" id="heroPetOwner">林先生</span></div>
              <div class="spec-row"><span class="spec-k mono">POSTCARDS</span><span class="spec-v mono" id="heroPetCardCount">01 枚已封存</span></div>
            </div>
          </div>

          <div class="dossier-traits" id="heroPetTraits"></div>

          <div class="dossier-actions">
            <button id="btnLaunchPetCapture" class="btn-ink" type="button">调取「小杜」进入眼镜拍照</button>
            <button id="btnFlipHeroCard" class="btn-paper" type="button">翻转明信片背面</button>
            <button id="btnExportHeroPng" class="btn-paper" type="button">导出高清明信片 PNG</button>
          </div>
        </article>

        <div class="postcard-stage">
          <div class="postcard-3d" id="heroPostcard3d" tabindex="0" role="button" aria-label="点击翻转实体成长明信片正反面">
            <div class="pc-face pc-front">
              <div class="pc-photo-mat">
                <img id="heroCardImg" src="{default_photo}" alt="明信片正面照片" />
                <span class="pc-corner-badge mono" id="heroCardActivity">日常遛狗</span>
              </div>
              <div class="pc-front-caption">
                <div class="pc-front-left">
                  <span class="pc-issue mono" id="heroCardIssue">NO.014</span>
                  <strong class="pc-front-title" id="heroCardFrontTitle">小杜 · 植物园木栈道草坪</strong>
                </div>
                <span class="pc-front-date mono" id="heroCardDate">2026.12.05</span>
              </div>
            </div>

            <div class="pc-face pc-back">
              <div class="pc-back-top">
                <span class="pc-airmail mono">PAR AVION · PET GROWTH POSTCARD</span>
                <span class="pc-back-serial mono" id="heroCardBackSerial">NO.014 · DAY 602</span>
              </div>

              <div class="pc-back-grid">
                <div class="pc-back-left">
                  <div class="pc-stamp-tags" id="heroCardKeywords"></div>
                  <blockquote class="pc-hand-quote" id="heroCardQuote"></blockquote>
                  <p class="pc-raw-speech" id="heroCardRawSpeech"></p>
                  <div class="pc-geo-foot mono" id="heroCardGeo"></div>
                </div>
                <div class="pc-back-divider" aria-hidden="true"></div>
                <div class="pc-back-right">
                  <div class="pc-postal-zone">
                    <div class="postmark-ring" aria-hidden="true">
                      <span class="pm-city mono">HANGZHOU</span>
                      <span class="pm-date mono" id="heroPostmarkDate">2026.12.05</span>
                      <span class="pm-day mono" id="heroPostmarkDay">DAY 602</span>
                    </div>
                    <div class="perforated-stamp">
                      <span class="stamp-val mono">ROKID</span>
                      <img id="heroStampThumb" src="{default_photo}" alt="邮票缩略图" />
                      <span class="stamp-sub mono">AIR MAIL</span>
                    </div>
                  </div>
                  <div class="address-lines">
                    <div class="addr-line"><span class="mono">TO</span><strong id="heroAddrTo">永远快乐的小杜</strong></div>
                    <div class="addr-line"><span class="mono">BREED</span><span id="heroAddrBreed">边境牧羊犬 · 1岁8个月</span></div>
                    <div class="addr-line"><span class="mono">MOOD</span><span id="heroAddrMood">开心撒欢</span></div>
                    <div class="addr-line"><span class="mono">FROM</span><span id="heroAddrFrom">林先生的 Rokid 眼镜</span></div>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <p class="stage-hint mono">CLICK POSTCARD TO FLIP FRONT / BACK · 点击明信片翻转正反面</p>
        </div>
      </section>

      <section class="gallery-section" aria-label="全部明信片收藏画廊">
        <div class="section-bar">
          <div>
            <span class="section-eyebrow mono">COLLECTIBLE POSTCARD GALLERY</span>
            <h2 id="galleryTitle">全部时光明信片收藏</h2>
          </div>
          <span class="section-counter mono" id="galleryCounter">04 POSTCARDS</span>
        </div>
        <div id="postcardGalleryGrid" class="postcard-grid"></div>
      </section>
    </section>

    <!-- TAB 2: GROWTH TIMELINE -->
    <section id="tab-timeline" class="tab-view is-hidden">
      <div class="section-bar">
        <div>
          <span class="section-eyebrow mono">CHRONOLOGICAL MILESTONES &amp; MOOD RHYTHM</span>
          <h2>宠物成长时光轴</h2>
        </div>
        <span class="section-counter mono">AUTO-EXTRACTED FROM VOICE KEYWORDS</span>
      </div>
      <div class="timeline-summary" id="timelineSummary"></div>
      <div class="timeline-stream" id="timelineStream"></div>
    </section>

    <!-- TAB 3: 12S DARKROOM CINEMA -->
    <section id="tab-cinema" class="tab-view is-hidden">
      <div class="darkroom-theater">
        <div class="darkroom-head">
          <div>
            <span class="darkroom-kicker mono">DARKROOM PROJECTION · 12S AI AUTO-CUT</span>
            <h2 id="reelTitle">小杜与伙伴们 · 冬日时光胶片集</h2>
            <p id="reelSubtitle">植物园木栈道 · 暖阳燕麦泡泡浴 · 西溪落日草坪 · 成长定格</p>
          </div>
          <div class="darkroom-actions">
            <button id="btnReelPlay" class="btn-brass" type="button">播放 12s 胶片短片</button>
            <button id="btnReelExport" class="btn-dark-outline" type="button">导出影院封面 PNG</button>
          </div>
        </div>
        <div class="theater-screen">
          <canvas id="petReelCanvas" width="1280" height="720"></canvas>
          <span class="theater-timecode mono" id="reelTimecode">00.0s / 12.0s</span>
        </div>
        <div class="theater-scrubber">
          <input id="reelRange" type="range" min="0" max="12" step="0.05" value="0" aria-label="短片时间轴" />
        </div>
        <div class="filmstrip-wrap">
          <div class="sprocket-row" aria-hidden="true"></div>
          <div id="filmstripChapters" class="filmstrip-grid"></div>
          <div class="sprocket-row" aria-hidden="true"></div>
        </div>
      </div>
    </section>

    <!-- TAB 4: PET STUDIO + ZERO-SERVER OFFLINE QR SYNC -->
    <section id="tab-cloud" class="tab-view is-hidden">
      <div class="cloud-grid">
        <section class="atelier-panel">
          <div class="panel-head">
            <div>
              <span class="section-eyebrow mono">COMPUTER ARCHIVE STUDIO</span>
              <h2>电脑端建档与档案管理（双击即用）</h2>
              <p class="panel-desc">无需装 Node.js 或开黑窗，直接在这里新建/编辑宠物档案并自动保存到本地；右侧自动生成离线二维码，眼镜扫一次即导入全部宠物！</p>
            </div>
            <button id="btnNewPetReset" class="btn-paper" type="button">+ 新建空白档案</button>
          </div>

          <div id="cloudPetChips" class="cloud-pet-chips"></div>

          <form id="petDossierForm" class="dossier-form">
            <input id="fieldPetId" type="hidden" />
            <div class="form-row-2">
              <label><span>宠物姓名 *</span><input id="fieldPetName" type="text" required placeholder="例如：小杜" /></label>
              <label><span>语音别称（防同音字，空格分隔）</span><input id="fieldPetAliases" type="text" placeholder="例如：小度 杜杜" /></label>
            </div>
            <div class="form-row-3">
              <label><span>品种</span><input id="fieldPetBreed" type="text" placeholder="例如：边境牧羊犬" /></label>
              <label><span>性别</span><select id="fieldPetGender"><option value="弟弟">弟弟</option><option value="妹妹">妹妹</option></select></label>
              <label><span>体重</span><input id="fieldPetWeight" type="text" placeholder="例如：16.5kg" /></label>
            </div>
            <div class="form-row-3">
              <label><span>出生/到家日期</span><input id="fieldPetBirthday" type="date" value="2025-04-12" /></label>
              <label><span>毛色特征</span><input id="fieldPetCoat" type="text" placeholder="例如：经典黑白" /></label>
              <label><span>主人落款</span><input id="fieldPetOwner" type="text" placeholder="例如：林先生" /></label>
            </div>
            <div class="form-row-2">
              <label><span>默认高频项目</span>
                <select id="fieldPetScene">
                  <option value="日常遛狗">日常遛狗</option>
                  <option value="洗护美容">洗护美容</option>
                  <option value="行为训练">行为训练</option>
                  <option value="草坪玩耍">草坪玩耍</option>
                  <option value="健康体检">健康体检</option>
                </select>
              </label>
              <label><span>明信片版式主题</span><input id="fieldPetTheme" type="text" placeholder="例如：森系胶片明信片" /></label>
            </div>
            <label><span>核心性格/外貌标签（空格分隔）</span><input id="fieldPetTraits" type="text" placeholder="例如：黑白花纹 琥珀双眸 接飞盘达人" /></label>
            <div class="form-footer" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;justify-content:space-between">
              <label class="file-upload-label">
                <span>上传本地宠物头像照片（可选）</span>
                <input id="fieldPetPhotoFile" type="file" accept="image/*" />
              </label>
              <button class="btn-ink" type="submit">保存宠物档案并刷新二维码</button>
            </div>
          </form>

          <div class="backup-strip">
            <button id="btnExportBackup" class="btn-paper" type="button">导出全部档案备份 (JSON)</button>
            <label class="file-upload-label">
              <span>导入恢复备份 (JSON)</span>
              <input id="importBackupInput" type="file" accept=".json,application/json" />
            </label>
          </div>
        </section>

        <section class="atelier-panel">
          <div class="panel-head">
            <div>
              <span class="section-eyebrow mono">ZERO-SERVER QR SYNC · 眼镜扫码直导</span>
              <h2>眼镜配对二维码（零服务器可用）</h2>
              <p class="panel-desc" id="qrModeDesc">当前为「零服务器离线建档码」：无需装 Node.js，眼镜喊「扫码配对」扫此码即可直接导入上面建好的全部宠物档案！</p>
            </div>
          </div>

          <div class="qr-mode-tabs">
            <button class="qr-mode-btn is-active" type="button" data-qrmode="offline">零服务器 · 离线宠物名录二维码（推荐）</button>
            <button class="qr-mode-btn" type="button" data-qrmode="cloud">云端服务器 · 实时同步二维码（可选）</button>
          </div>

          <div class="pairing-box">
            <div class="qr-frame">
              <canvas id="pairQrCanvas" width="236" height="236"></canvas>
              <span class="mono qr-caption" id="qrCaptionText">OFFLINE PET ROSTER QR</span>
            </div>
            <div class="pairing-meta">
              <div class="pair-step">
                <span class="step-num mono">01</span>
                <div>
                  <strong>零配置直接扫码导宠物（无需黑窗）</strong>
                  <p>在左侧建好您自己的宠物并保存 → 眼镜打开「宠物拍照」喊「扫码配对」→ 正视此二维码即可直接导入全部宠物资料。</p>
                </div>
              </div>
              <div class="pair-step">
                <span class="step-num mono">02</span>
                <div>
                  <strong>云端服务器地址（以后需要户外回传再填）</strong>
                  <p>如果您以后把后台部署到了自己的云服务器，把 HTTPS 网址填在下方并更新，即可切换为云端实时回传模式。</p>
                </div>
              </div>
            </div>
          </div>

          <form id="cloudConfigForm" class="cloud-config-form">
            <label><span>可选：公网云端服务器网址（留空则使用零服务器离线二维码）</span><input id="fieldPublicUrl" type="url" placeholder="例如：https://pet.yourdomain.com" /></label>
            <label><span>配对校验口令（Pair Token）</span><input id="fieldPairToken" type="text" value="ROKID-PET-2026" /></label>
            <div class="form-footer"><button class="btn-ink" type="submit">保存设置并刷新二维码</button></div>
          </form>
        </section>
      </div>
    </section>
  </main>

  <!-- ROKID GLASSES 480x352 LIVE OPTICAL SIMULATOR MODAL -->
  <div id="glassesModal" class="modal-backdrop is-hidden" role="dialog" aria-modal="true" aria-label="Rokid 眼镜 480x352 单绿实机模拟器">
    <div class="modal-sheet">
      <div class="modal-head">
        <div>
          <span class="section-eyebrow mono">ROKID GLASSES · MONOCHROME-GREEN 480×352 LIVE SIMULATOR</span>
          <h2>单绿光学 HUD 联调器（选宠 → 拍照/传本地实拍图 → 一句话提词 → 明信片单绿预览 → 方案A录像）</h2>
        </div>
        <div class="modal-head-actions">
          <label class="file-upload-label">
            <span>导入电脑实拍图拍照</span>
            <input id="simLocalPhotoInput" type="file" accept="image/*" />
          </label>
          <button id="btnSimReset" class="btn-paper" type="button">回选宠物列表</button>
          <button id="btnCloseGlassesModal" class="btn-ink" type="button">关闭</button>
        </div>
      </div>

      <div class="modal-body">
        <div class="glasses-housing">
          <div class="housing-top mono"><span>WAVEGUIDE · #40FF5E ONLY</span><span>480 × 352 PX · INK 0.21</span></div>
          <canvas id="glassesHudCanvas" width="480" height="352"></canvas>
          <div class="temple-row">
            <button class="t-key" type="button" data-key="Wake">拦截唤醒</button>
            <button class="t-key" type="button" data-key="ArrowUp">镜腿 ↑</button>
            <button class="t-key" type="button" data-key="ArrowDown">镜腿 ↓</button>
            <button class="t-key t-key-main" type="button" data-key="Enter">右侧确认键</button>
            <button class="t-key" type="button" data-key="Backspace">右侧返回键</button>
          </div>
        </div>

        <div class="sim-controls">
          <div class="sim-tts-card">
            <span class="mono sim-kicker">SYSTEM TTS (防回声播完开麦)</span>
            <p id="simPromptText">欢迎使用宠物拍照，请报宠物姓名。</p>
          </div>
          <div class="sim-chip-wrap">
            <span class="mono sim-kicker">快捷语音测试（实时写入本地画册与时间轴）</span>
            <div id="simQuickChips" class="sim-chip-grid"></div>
          </div>
          <form id="simInputForm" class="sim-input-form">
            <input id="simVoiceInput" type="text" placeholder="输入宠名或一句话，例如：小度 / 年糕 / 进行拍照 / 小杜在草坪接飞盘超开心 / 保留..." autocomplete="off" />
            <button class="btn-ink" type="submit">发送语音</button>
          </form>
          <div class="sim-log-card">
            <span class="mono sim-kicker">TELEMETRY LOG</span>
            <div id="simLogBox" class="sim-log-box mono"></div>
          </div>
        </div>
      </div>
    </div>
  </div>

  <div id="toast" class="toast" role="status" aria-live="polite"></div>

  <script>
window.__EMBEDDED_ASSETS__ = {json.dumps(assets_map, ensure_ascii=False)};
window.__INITIAL_STORE__ = {json.dumps(embedded_store, ensure_ascii=False)};
  </script>
  <script>
{qr_js}
  </script>
  <script>
{standalone_app_js}
  </script>
</body>
</html>
"""

    out_root = ROOT / "pet-atelier.html"
    out_docs = ROOT / "docs" / "index.html"
    out_docs.parent.mkdir(parents=True, exist_ok=True)
    out_root.write_text(html, encoding="utf-8")
    out_docs.write_text(html, encoding="utf-8")
    print(f"Built standalone HTML: {out_root} ({out_root.stat().st_size / 1024:.1f} KB) and {out_docs}")


if __name__ == "__main__":
    build()
