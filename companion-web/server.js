const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT || 8788);
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_FILE = path.join(__dirname, 'data', 'store.json');
const MAX_BODY_BYTES = 12 * 1024 * 1024;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
};

const sseClients = new Set();
const postcardDrafts = new Map();
let lastHudTelemetry = {
  app: 'pet-photo',
  view: 'LOOKUP',
  stage: 'READY',
  at: new Date().toISOString(),
};

function detectLanIp() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const iface of nets[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return '127.0.0.1';
}

function loadStore() {
  try {
    const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    return {
      cloudConfig: parsed.cloudConfig || { publicUrl: '', pairToken: 'ROKID-PET-2026' },
      pets: Array.isArray(parsed.pets) ? parsed.pets : [],
      records: Array.isArray(parsed.records) ? parsed.records : [],
      clips: Array.isArray(parsed.clips) ? parsed.clips : [],
    };
  } catch (error) {
    console.warn('[pet-companion] store fallback init:', error.message);
    return { cloudConfig: { publicUrl: '', pairToken: 'ROKID-PET-2026' }, pets: [], records: [], clips: [] };
  }
}

let store = loadStore();

function saveStore() {
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify(store, null, 2), 'utf8');
  } catch (error) {
    console.error('[pet-companion] persist error:', error.message);
  }
}

function formatNow() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function normalizeCapturedAt(raw) {
  const text = String(raw || '').trim();
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return formatNow();
  const year = Number(match[1]);
  const nowYear = new Date().getFullYear();
  if (year < 2024 || year > nowYear + 2) return formatNow();
  return text;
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

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Pair-Token');
}

function sendJson(res, statusCode, payload) {
  setCors(res);
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function broadcastSse(eventName, payload) {
  const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(frame);
    } catch (_) {
      sseClients.delete(res);
    }
  }
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch (_) {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}

function findPet(query) {
  const clean = String(query || '').trim().replace(/[，。！？、,.!?\s]+/g, '');
  if (!clean) return null;
  const exact = store.pets.find(
    (p) => p.id === clean || p.name === clean || (Array.isArray(p.aliases) && p.aliases.includes(clean)),
  );
  if (exact) return exact;
  return store.pets.find(
    (p) => (p.name && clean.includes(p.name))
      || (Array.isArray(p.aliases) && p.aliases.some((alias) => alias && clean.includes(alias))),
  ) || null;
}

function pickPetPhoto(activity = '', pet = null) {
  if (pet?.photoUrl) return pet.photoUrl;
  if (/(洗护|洗澡|美容|泡泡)/.test(activity)) return '/assets/pet-bath.jpg';
  if (/(训练|坐下|定格)/.test(activity)) return '/assets/pet-train.jpg';
  if (/(草坪|遛狗|玩耍|飞盘)/.test(activity)) return '/assets/pet-walk.jpg';
  return '/assets/pet-xiaodu.jpg';
}

function extractKeywordsServer(rawSpeech, pet) {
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

function getNetworkConfig() {
  const lanIp = detectLanIp();
  const lanUrl = `http://${lanIp}:${PORT}`;
  const publicUrl = (store.cloudConfig?.publicUrl || '').trim();
  const activeUrl = publicUrl || lanUrl;
  const pairToken = store.cloudConfig?.pairToken || 'ROKID-PET-2026';
  return {
    lanIp,
    port: PORT,
    lanUrl,
    publicUrl,
    activeUrl,
    pairToken,
    pairPayload: JSON.stringify({ url: activeUrl, token: pairToken }),
  };
}

function serveStatic(reqPath, res) {
  const clean = reqPath === '/' ? '/index.html' : reqPath.split('?')[0];
  const resolved = path.normalize(path.join(PUBLIC_DIR, clean));
  if (!resolved.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.readFile(resolved, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
    });
    res.end(content);
  });
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = urlObj.pathname;

  if (req.method === 'OPTIONS') {
    setCors(res);
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method === 'GET' && pathname === '/api/health') {
    sendJson(res, 200, {
      ok: true,
      service: 'rokid-pet-photo-cloud',
      sseClients: sseClients.size,
      petCount: store.pets.length,
      recordCount: store.records.length,
      clipCount: store.clips.length,
    });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/config') {
    sendJson(res, 200, { ok: true, config: getNetworkConfig() });
    return;
  }

  if (req.method === 'POST' && pathname === '/api/config') {
    try {
      const body = await readJsonBody(req);
      store.cloudConfig = {
        publicUrl: String(body.publicUrl || '').trim().replace(/\/+$/, ''),
        pairToken: String(body.pairToken || store.cloudConfig?.pairToken || 'ROKID-PET-2026').trim(),
      };
      saveStore();
      const cfg = getNetworkConfig();
      broadcastSse('config:updated', cfg);
      sendJson(res, 200, { ok: true, config: cfg });
    } catch (error) {
      sendJson(res, 400, { ok: false, error: error.message });
    }
    return;
  }

  if (req.method === 'GET' && pathname === '/api/state') {
    sendJson(res, 200, {
      ...store,
      networkConfig: getNetworkConfig(),
      hudTelemetry: lastHudTelemetry,
    });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/pets') {
    sendJson(res, 200, { ok: true, pets: store.pets });
    return;
  }

  if (req.method === 'GET' && pathname === '/api/pet/lookup') {
    const name = urlObj.searchParams.get('name') || '';
    const pet = findPet(name);
    sendJson(res, 200, { ok: true, found: Boolean(pet), pet });
    return;
  }

  // Computer/Cloud Pet Archive Create or Update
  if (req.method === 'POST' && pathname === '/api/pets') {
    try {
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      if (!name) {
        sendJson(res, 400, { ok: false, error: 'PET_NAME_REQUIRED' });
        return;
      }
      const computed = computeAgeAndDays(body.birthday, body.age || '1岁');
      const existingIdx = store.pets.findIndex((p) => (body.id && p.id === body.id) || p.name === name);
      const existing = existingIdx >= 0 ? store.pets[existingIdx] : null;
      const aliasesRaw = Array.isArray(body.aliases)
        ? body.aliases
        : String(body.aliases || '').split(/[\s,，、]+/).filter(Boolean);
      const traitsRaw = Array.isArray(body.traits)
        ? body.traits
        : String(body.traits || '').split(/[\s,，、]+/).filter(Boolean);

      const pet = {
        id: existing?.id || body.id || `pet-${crypto.randomBytes(3).toString('hex')}`,
        name,
        aliases: Array.from(new Set([name, ...aliasesRaw])),
        breed: String(body.breed || existing?.breed || '萌宠伙伴').trim(),
        gender: String(body.gender || existing?.gender || '弟弟').trim(),
        birthday: String(body.birthday || existing?.birthday || '2025-05-01').trim(),
        age: String(body.age || computed.age).trim(),
        companionDays: Number(body.companionDays) || computed.companionDays,
        weight: String(body.weight || existing?.weight || '10.0kg').trim(),
        coatColor: String(body.coatColor || existing?.coatColor || '自然毛色').trim(),
        ownerName: String(body.ownerName || existing?.ownerName || '林先生').trim(),
        traits: traitsRaw.length ? traitsRaw : (existing?.traits || ['活力满满', '镜头感好']),
        defaultScene: String(body.defaultScene || existing?.defaultScene || '日常遛狗').trim(),
        defaultMood: String(body.defaultMood || existing?.defaultMood || '开心撒欢').trim(),
        postcardTheme: String(body.postcardTheme || existing?.postcardTheme || '森系胶片明信片').trim(),
        photoUrl: body.photoUrl || existing?.photoUrl || pickPetPhoto(body.defaultScene || ''),
        createdAt: existing?.createdAt || formatNow(),
      };

      if (existingIdx >= 0) store.pets[existingIdx] = pet;
      else store.pets = [pet, ...store.pets];
      saveStore();
      broadcastSse('pet:updated', { pet, pets: store.pets });
      sendJson(res, existing ? 200 : 201, { ok: true, updated: Boolean(existing), pet });
    } catch (error) {
      sendJson(res, 400, { ok: false, error: error.message });
    }
    return;
  }

  // Step 1 of Postcard Preview Loop: Cloud instantaneously packages a draft postcard for Glasses HUD
  if (req.method === 'POST' && pathname === '/api/pet/postcard/preview') {
    try {
      const body = await readJsonBody(req);
      const pet = findPet(body.petId) || findPet(body.petName) || store.pets[0];
      const extracted = extractKeywordsServer(body.rawSpeech || '', pet);
      const nextNum = store.records.length + 15;
      const draftId = `DRAFT-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const issueNo = `NO.${String(nextNum).padStart(3, '0')}`;

      const draft = {
        draftId,
        id: `PC-${Date.now().toString().slice(-6)}`,
        issueNo,
        petId: pet?.id || body.petId || 'xiaodu',
        petName: pet?.name || body.petName || '小杜',
        breed: pet?.breed || body.breed || '边境牧羊犬',
        age: pet?.age || body.age || '1岁8个月',
        weight: pet?.weight || body.weight || '16.5kg',
        companionDays: pet?.companionDays || body.companionDays || 602,
        activity: body.activity || extracted.activity,
        mood: body.mood || extracted.mood,
        keywords: Array.isArray(body.keywords) && body.keywords.length ? body.keywords : extracted.keywords,
        rawSpeech: body.rawSpeech || '',
        postcardQuote: extracted.postcardQuote,
        capturedAt: normalizeCapturedAt(body.capturedAt),
        wgs84Text: body.wgs84Text || '30.25961°N, 120.13026°E',
        address: body.address || '杭州市西湖区植物园 · 木栈道草坪',
        photoUrl: body.photoDataUrl || body.photoUrl || pickPetPhoto(extracted.activity, pet),
        source: body.source || 'rokid-glasses',
      };

      postcardDrafts.set(draftId, draft);
      broadcastSse('postcard:draft', draft);
      sendJson(res, 200, { ok: true, draft });
    } catch (error) {
      sendJson(res, 400, { ok: false, error: error.message });
    }
    return;
  }

  // Step 2: User approved preview on Glasses ("保留") -> commit to permanent archive + SSE push
  if (req.method === 'POST' && pathname === '/api/pet/postcard/commit') {
    try {
      const body = await readJsonBody(req);
      const draft = postcardDrafts.get(body.draftId) || body.draft;
      if (!draft) {
        sendJson(res, 404, { ok: false, error: 'DRAFT_NOT_FOUND' });
        return;
      }
      postcardDrafts.delete(draft.draftId);
      const record = { ...draft };
      delete record.draftId;
      store.records = [record, ...store.records].slice(0, 80);
      saveStore();
      broadcastSse('pet:record', record);
      sendJson(res, 201, { ok: true, record });
    } catch (error) {
      sendJson(res, 400, { ok: false, error: error.message });
    }
    return;
  }

  if (req.method === 'POST' && pathname === '/api/pet/postcard/discard') {
    try {
      const body = await readJsonBody(req);
      if (body.draftId) postcardDrafts.delete(body.draftId);
      sendJson(res, 200, { ok: true });
    } catch (error) {
      sendJson(res, 400, { ok: false, error: error.message });
    }
    return;
  }

  if (req.method === 'POST' && pathname === '/api/pet/videos') {
    try {
      const body = await readJsonBody(req);
      const pet = findPet(body.petId) || findPet(body.petName) || store.pets[0];
      const petName = pet?.name || body.petName || '小杜';
      const breed = pet?.breed || body.breed || '边境牧羊犬';
      const age = pet?.age || body.age || '1岁8个月';
      const scene = body.scene || pet?.defaultScene || '日常遛狗';
      const mood = body.mood || pet?.defaultMood || '开心撒欢';
      const clipTime = normalizeCapturedAt(body.capturedAt);
      const clip = {
        id: `CLIP-PET-${Date.now().toString().slice(-5)}`,
        title: `${petName} · 12s 成长胶片主题短片`,
        subtitle: `${breed} (${age}) · ${scene} · 方案A原声留影`,
        durationSec: 12,
        createdAt: clipTime,
        petName,
        breed,
        wgs84Text: body.wgs84Text || '30.25961°N, 120.13026°E',
        segments: Number(body.segments) || 1,
        scenes: [
          {
            start: 0,
            end: 4,
            image: pickPetPhoto(scene, pet),
            kicker: `REEL 01 · DAY ${pet?.companionDays || 602} · ${scene}`,
            headline: `${petName}的第一视角原声留影`,
            caption: `${age} ${breed} · 心情：${mood}`,
          },
          {
            start: 4,
            end: 8,
            image: '/assets/pet-walk.jpg',
            kicker: 'REEL 02 · SUNLIT MOTION',
            headline: '黄金光影漫步 · 胶片质感调色',
            caption: `坐标 ${body.wgs84Text || '30.25961°N, 120.13026°E'}`,
          },
          {
            start: 8,
            end: 12,
            image: '/assets/pet-train.jpg',
            kicker: 'REEL 03 · ARCHIVAL EDITION',
            headline: `${petName}成长画册年度精选`,
            caption: `${clipTime} · 已自动归档`,
          },
        ],
      };
      store.clips = [clip, ...store.clips].slice(0, 20);
      saveStore();
      broadcastSse('clip:generated', clip);
      sendJson(res, 201, { ok: true, clip });
    } catch (error) {
      sendJson(res, 400, { ok: false, error: error.message });
    }
    return;
  }

  if (req.method === 'GET' && pathname === '/api/events') {
    setCors(res);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });
    res.write(
      `event: snapshot\ndata: ${JSON.stringify({
        ...store,
        networkConfig: getNetworkConfig(),
        hudTelemetry: lastHudTelemetry,
      })}\n\n`,
    );
    sseClients.add(res);
    req.on('close', () => sseClients.delete(res));
    return;
  }

  if (req.method === 'POST' && pathname === '/api/hud/telemetry') {
    try {
      const body = await readJsonBody(req);
      lastHudTelemetry = { ...body, receivedAt: new Date().toISOString() };
      broadcastSse('hud:telemetry', lastHudTelemetry);
      sendJson(res, 200, { ok: true });
    } catch (error) {
      sendJson(res, 400, { ok: false, error: error.message });
    }
    return;
  }

  if (req.method === 'GET') {
    serveStatic(pathname, res);
    return;
  }

  res.writeHead(404);
  res.end('Not Found');
});

setInterval(() => {
  for (const res of sseClients) {
    try {
      res.write(': heartbeat\n\n');
    } catch (_) {
      sseClients.delete(res);
    }
  }
}, 20000).unref();

server.listen(PORT, HOST, () => {
  const cfg = getNetworkConfig();
  console.log(`[pet-companion] Rokid Pet Photo Atelier running at ${cfg.lanUrl} (localhost:${PORT})`);
});
