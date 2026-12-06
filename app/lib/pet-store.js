import wx from 'wx';

const STORAGE_KEY_PETS = 'pet_photo_cloud_cache_v4';

const BUILTIN_HOMOPHONES = {
  xiaodu: ['小杜', '小度', '小渡', '小肚', '杜杜', '度度', '嘟嘟'],
  niangao: ['年糕', '小年糕', '糕糕', '粘糕', '年高', '莲糕', '黏糕'],
  doubao: ['豆包', '小豆包', '豆豆', '逗包', '豆宝', '兜包'],
  kele: ['可乐', '小可乐', '乐乐', '可了', '科乐', '壳乐'],
};

export const DEFAULT_CLOUD_PETS = [
  {
    id: 'xiaodu',
    name: '小杜',
    aliases: [...BUILTIN_HOMOPHONES.xiaodu],
    breed: '边境牧羊犬',
    gender: '弟弟',
    birthday: '2025-04-12',
    age: '1岁8个月',
    companionDays: 602,
    weight: '16.5kg',
    coatColor: '经典黑白',
    ownerName: '林先生',
    traits: ['黑白花纹', '琥珀双眸', '接飞盘达人'],
    defaultScene: '日常遛狗',
    defaultMood: '开心撒欢',
    postcardTheme: '森系胶片明信片',
    photoUrl: '/assets/pet-xiaodu.jpg',
    recordCount: 14,
  },
  {
    id: 'niangao',
    name: '年糕',
    aliases: [...BUILTIN_HOMOPHONES.niangao],
    breed: '奶油柴犬',
    gender: '妹妹',
    birthday: '2025-08-05',
    age: '1岁4个月',
    companionDays: 487,
    weight: '9.6kg',
    coatColor: '暖奶油白',
    ownerName: '林先生',
    traits: ['双耳竖立', '笑眼弯弯', '吹毛乖巧'],
    defaultScene: '洗护美容',
    defaultMood: '软萌放松',
    postcardTheme: '暖阳手账明信片',
    photoUrl: '/assets/pet-bath.jpg',
    recordCount: 11,
  },
  {
    id: 'doubao',
    name: '豆包',
    aliases: [...BUILTIN_HOMOPHONES.doubao],
    breed: '威尔士柯基',
    gender: '弟弟',
    birthday: '2024-11-02',
    age: '2岁1个月',
    companionDays: 763,
    weight: '11.2kg',
    coatColor: '黄白三色',
    ownerName: '林先生',
    traits: ['招牌短腿', '爱追飞盘', '社交达人'],
    defaultScene: '日常遛狗',
    defaultMood: '开心撒欢',
    postcardTheme: '秋日草坪明信片',
    photoUrl: '/assets/pet-walk.jpg',
    recordCount: 16,
  },
  {
    id: 'kele',
    name: '可乐',
    aliases: [...BUILTIN_HOMOPHONES.kele],
    breed: '金毛寻回犬',
    gender: '弟弟',
    birthday: '2026-04-01',
    age: '8个月',
    companionDays: 248,
    weight: '18.5kg',
    coatColor: '浅金长毛',
    ownerName: '林先生',
    traits: ['金色卷耳', '坐姿标准', '指令响应快'],
    defaultScene: '行为训练',
    defaultMood: '专注认真',
    postcardTheme: '成长档案明信片',
    photoUrl: '/assets/pet-train.jpg',
    recordCount: 8,
  },
];

function enrichPetAliases(pet) {
  if (!pet || typeof pet !== 'object') return pet;
  const baseAliases = Array.isArray(pet.aliases) ? pet.aliases : [];
  const extra = BUILTIN_HOMOPHONES[pet.id] || [];
  const merged = Array.from(new Set([pet.name, ...baseAliases, ...extra].filter(Boolean)));
  return {
    ...pet,
    aliases: merged,
    traits: Array.isArray(pet.traits) ? [...pet.traits] : ['活力满满'],
  };
}

function storageGet(key) {
  try {
    if (typeof wx?.getStorageSync === 'function') {
      const val = wx.getStorageSync(key);
      if (val !== undefined && val !== null && val !== '') return val;
    }
  } catch (_) {
    // Fall back to localStorage.
  }
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(key);
      if (raw) return JSON.parse(raw);
    }
  } catch (_) {
    // Ignore storage unavailability.
  }
  return null;
}

function storageSet(key, value) {
  try {
    if (typeof wx?.setStorageSync === 'function') {
      wx.setStorageSync(key, value);
    }
  } catch (_) {
    // Ignore wx storage errors.
  }
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, JSON.stringify(value));
    }
  } catch (_) {
    // Ignore localStorage quota issues.
  }
}

export function loadCachedPets() {
  try {
    const cached = storageGet(STORAGE_KEY_PETS);
    const parsed = typeof cached === 'string' ? JSON.parse(cached) : cached;
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.map(enrichPetAliases);
    }
  } catch (error) {
    console.warn('[pet-photo] loadCachedPets fallback:', error);
  }
  return DEFAULT_CLOUD_PETS.map(enrichPetAliases);
}

export function cacheCloudPets(pets) {
  if (!Array.isArray(pets) || pets.length === 0) return;
  const enriched = pets.map(enrichPetAliases);
  storageSet(STORAGE_KEY_PETS, enriched);
}

export function extractPetNameFromSpeech(rawText) {
  let text = String(rawText || '').trim();
  if (!text) return '';
  text = text.replace(/[，。！？、,.!?""''《》\s]+/g, '');
  text = text.replace(
    /^(和乐奇|乐奇|嗨乐奇|帮我|请|我想|我要|给我|给|调取|调用|选择|选|查一下|查找|查询|找一下|找|打开|宠物名字叫|宠物叫|名字叫|它叫|叫作|叫做|叫|是)/g,
    '',
  );
  text = text.replace(
    /(进行拍照|去拍照|拍照|拍一张|拍照片|开始录像|去录像|录像|摄影|拍视频|录视频|的资料|的档案|资料|档案|吧|呀|啊|呢)$/g,
    '',
  );
  return text.trim().slice(0, 8);
}

const INDEX_PATTERNS = [
  [/^(?:第?一|1号|01|一号|第一个|第一只)$/, 0],
  [/^(?:第?二|2号|02|二号|第二个|第二只)$/, 1],
  [/^(?:第?三|3号|03|三号|第三个|第三只)$/, 2],
  [/^(?:第?四|4号|04|四号|第四个|第四只)$/, 3],
  [/^(?:第?五|5号|05|五号|第五个|第五只)$/, 4],
  [/^(?:第?六|6号|06|六号|第六个|第六只)$/, 5],
];

export function findPetInRoster(pets, rawText) {
  const list = Array.isArray(pets) ? pets : [];
  const clean = String(rawText || '').trim();
  if (!clean) return null;

  const stripped = clean.replace(/[，。！？、,.!?\s]+/g, '');
  for (const [re, idx] of INDEX_PATTERNS) {
    if (re.test(stripped) && list[idx]) return list[idx];
  }

  for (const pet of list) {
    if (pet.id === stripped || pet.name === stripped) return pet;
    if (Array.isArray(pet.aliases) && pet.aliases.includes(stripped)) return pet;
  }

  for (const pet of list) {
    if (pet.name && stripped.includes(pet.name)) return pet;
    if (Array.isArray(pet.aliases) && pet.aliases.some((alias) => alias && stripped.includes(alias))) {
      return pet;
    }
  }

  const extracted = extractPetNameFromSpeech(stripped);
  if (extracted) {
    for (const [re, idx] of INDEX_PATTERNS) {
      if (re.test(extracted) && list[idx]) return list[idx];
    }
    for (const pet of list) {
      if (pet.name === extracted || (Array.isArray(pet.aliases) && pet.aliases.includes(extracted))) {
        return pet;
      }
    }
  }
  return null;
}

/**
 * Extract structured postcard keywords from one casual spoken sentence.
 */
export function extractPostcardKeywords(rawSpeech, pet = {}) {
  const text = String(rawSpeech || '').trim();
  const skipped = !text || /^(跳过|没有|不用|直接生成|默认)$/.test(text.replace(/[，。！？\s]/g, ''));

  let activity = pet.defaultScene || '日常遛狗';
  let mood = pet.defaultMood || '开心撒欢';
  const keywords = [];

  if (!skipped) {
    if (/(洗护|洗澡|美容|泡泡|吹干|吹毛|剪指甲|梳毛)/.test(text)) activity = '洗护美容';
    else if (/(训练|坐下|握手|趴下|定格|召回|听指令|随行)/.test(text)) activity = '行为训练';
    else if (/(遛狗|散步|溜达|公园|绿道|出门)/.test(text)) activity = '日常遛狗';
    else if (/(飞盘|玩球|草坪|追逐|互动|玩耍)/.test(text)) activity = '草坪玩耍';
    else if (/(体检|疫苗|驱虫|医院|称重)/.test(text)) activity = '健康体检';
    else if (/(吃饭|干饭|加餐|鲜食|美食)/.test(text)) activity = '美食干饭';

    if (/(开心|兴奋|撒欢|疯玩|高兴|摇尾巴|雀跃)/.test(text)) mood = '开心撒欢';
    else if (/(乖巧|很乖|特别乖|配合|听话|安静)/.test(text)) mood = '乖巧配合';
    else if (/(放松|舒服|粘人|软萌|眯眼|晒太阳|打盹)/.test(text)) mood = '软萌放松';
    else if (/(专注|认真|眼神|坐定)/.test(text)) mood = '专注认真';
    else if (/(好奇|歪头|探索|嗅闻)/.test(text)) mood = '好奇探索';
    else if (/(紧张|害怕|抗拒|累|困)/.test(text)) mood = '需要安抚';

    const rulePairs = [
      [/(飞盘)/, '接飞盘高光'],
      [/(吹毛|吹干)/, '吹毛乖巧'],
      [/(泡泡|燕麦)/, '泡泡浴SPA'],
      [/(蓬松|顺滑|香喷喷)/, '毛发蓬松'],
      [/(冻干|鸡肉|鸭肉|零食|肉条|羊奶|罐头|奖励)/, '零食奖励'],
      [/(坐下|坐定|定格|握手|召回)/, '指令达标'],
      [/(阳光|落日|草坪|微风)/, '金色草坪'],
      [/(社交|小伙伴|朋友|打招呼)/, '社交达人'],
      [/(驱虫|疫苗|体检|健康)/, '健康打卡'],
      [/(胃口|光盘|干饭)/, '干饭积极'],
    ];
    for (const [regex, tag] of rulePairs) {
      if (regex.test(text) && !keywords.includes(tag)) keywords.push(tag);
    }

    const weightMatch = text.match(/(\d+(?:\.\d+)?)\s*(公斤|kg|斤)/i);
    if (weightMatch) {
      keywords.push(`体重 ${weightMatch[1]}${weightMatch[2]}`);
    }
  }

  if (keywords.length < 2) {
    const fallbackTraits = Array.isArray(pet.traits) ? pet.traits : ['镜头感满分', '元气满满'];
    for (const t of fallbackTraits) {
      if (keywords.length >= 3) break;
      if (!keywords.includes(t)) keywords.push(t);
    }
  }

  return {
    activity,
    mood,
    keywords: keywords.slice(0, 4),
    rawSpeech: skipped ? '' : text,
  };
}
