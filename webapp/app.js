'use strict';

const tg = window.Telegram && window.Telegram.WebApp;
const screenEl = document.getElementById('screen');
const titleEl = document.getElementById('title');
const coinsEl = document.getElementById('coins');
const pumpkinsEl = document.getElementById('pumpkins');
const treesEl = document.getElementById('trees');
const tabsEl = document.getElementById('tabs');
const backEl = document.getElementById('back');
const toastEl = document.getElementById('toast');
const settingsBtnEl = document.getElementById('settings-btn');

let CFG = null;
let PROFILE = null;
let currentCleanup = null;
let currentScreen = null;
let currentTab = 'games';
let inGame = false;
let maintenanceShown = false;
let subscribeShown = false;

/* ---------- переводы ---------- */

// Тексты приложения написаны по-русски. Для остальных языков переводим то,
// что видно на экране: каждый текстовый узел ищем в каталоге с сервера
// (/api/i18n — тот же каталог, что у бота). Оригинал храним в узле, чтобы
// перевести заново, если язык сменится.
const I18N = { lang: 'ru', exact: null, buckets: null };
const CYR = /[А-Яа-яЁё]/;
const RU_SPEAKING = ['ru', 'be', 'kk', 'ky', 'uz', 'tg', 'hy', 'az', 'ka', 'tk'];
const I18N_ATTRS = ['placeholder', 'title', 'aria-label'];

function guessLang() {
  const user = tg && tg.initDataUnsafe && tg.initDataUnsafe.user;
  const code = ((user && user.language_code) || '').slice(0, 2).toLowerCase();
  if (!code || RU_SPEAKING.includes(code)) return 'ru';
  return code === 'uk' ? 'uk' : 'en';
}

function unbrace(text) { return text.replace(/\{\{/g, '{').replace(/\}\}/g, '}'); }

function buildCatalog(data) {
  const exact = new Map();
  const buckets = new Map();
  Object.entries(data).forEach(([source, target]) => {
    if (!/\{\d+\}/.test(source.replace(/\{\{|\}\}/g, ''))) {
      exact.set(unbrace(source), unbrace(target));
      return;
    }
    const parts = source.split(/(?<!\{)\{(\d+)\}(?!\})/);
    const literals = parts.filter((_, i) => i % 2 === 0).map(unbrace);
    const order = parts.filter((_, i) => i % 2 === 1).map(Number);
    const pattern = literals.map((lit, i) => lit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + (i < order.length ? '(.+?)' : '')).join('');
    const key = literals[0].length >= 3 ? literals[0].slice(0, 3) : '';
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push({ re: new RegExp('^' + pattern + '$', 's'), order, target, weight: literals.join('').length });
  });
  buckets.forEach(list => list.sort((a, b) => b.weight - a.weight));
  return { exact, buckets };
}

function trLine(text, depth) {
  if (!I18N.exact || !CYR.test(text)) return text;
  const hit = I18N.exact.get(text);
  if (hit !== undefined) return hit;
  const list = (I18N.buckets.get(text.slice(0, 3)) || []).concat(I18N.buckets.get('') || []);
  for (const entry of list) {
    const m = entry.re.exec(text);
    if (!m) continue;
    const args = [];
    entry.order.forEach((index, i) => { args[index] = depth ? m[i + 1] : trLine(m[i + 1], 1); });
    return unbrace(entry.target.replace(/(?<!\{)\{(\d+)\}(?!\})/g, (_, i) => (args[i] !== undefined ? args[i] : '')));
  }
  // «Подпись: значение», склеенные в коде через +
  const colon = text.indexOf(': ');
  if (colon > 0 && !depth) {
    const head = I18N.exact.get(text.slice(0, colon + 1));
    if (head !== undefined) return head + ' ' + trLine(text.slice(colon + 2), 1);
  }
  return text;
}

function trText(text) {
  if (I18N.lang === 'ru' || !text || !CYR.test(text)) return text;
  return text.split('\n').map(line => {
    const core = line.trim();
    if (!core) return line;
    const start = line.indexOf(core);
    return line.slice(0, start) + trLine(core, 0) + line.slice(start + core.length);
  }).join('\n');
}

/** Переводит текстовый узел; повторный вызов на нашем же переводе ничего не делает. */
function trNode(node) {
  const current = node.nodeValue;
  if (node.__tr === current && node.__lang === I18N.lang) return;
  if (current !== node.__tr) node.__ru = current;
  node.__lang = I18N.lang;
  const out = trText(node.__ru);
  node.__tr = out;
  if (out !== current) node.nodeValue = out;
}

function trElementAttrs(element) {
  I18N_ATTRS.forEach(attr => {
    const value = element.getAttribute && element.getAttribute(attr);
    if (!value || !CYR.test(value) && !element['__ru_' + attr]) return;
    const key = '__ru_' + attr;
    if (element['__tr_' + attr] !== value) element[key] = value;
    const out = trText(element[key]);
    element['__tr_' + attr] = out;
    if (out !== value) element.setAttribute(attr, out);
  });
}

function trTree(root) {
  if (root.nodeType === Node.TEXT_NODE) { trNode(root); return; }
  if (root.nodeType !== Node.ELEMENT_NODE) return;
  trElementAttrs(root);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let node;
  while ((node = walker.nextNode())) {
    if (node.nodeType === Node.TEXT_NODE) trNode(node);
    else trElementAttrs(node);
  }
}

let i18nObserver = null;

async function loadLang(lang) {
  if (lang === I18N.lang) return;
  if (lang === 'ru') {
    I18N.lang = 'ru';
  } else {
    try {
      const data = await (await fetch('/api/i18n?lang=' + encodeURIComponent(lang))).json();
      Object.assign(I18N, buildCatalog(data), { lang });
    } catch (e) {
      return;                       // без каталога остаёмся на русском
    }
  }
  document.documentElement.lang = I18N.lang;
  trTree(document.body);
  document.title = trText(document.title);
  if (!i18nObserver) {
    i18nObserver = new MutationObserver(records => {
      if (I18N.lang === 'ru') return;
      records.forEach(r => {
        if (r.type === 'characterData') trNode(r.target);
        else if (r.type === 'attributes') trElementAttrs(r.target);
        else r.addedNodes.forEach(trTree);
      });
    });
    i18nObserver.observe(document.body, { childList: true, subtree: true, characterData: true,
      attributes: true, attributeFilter: I18N_ATTRS });
  }
}

/* ---------- режим отображения ---------- */

const MOBILE_PLATFORMS = ['android', 'android_x', 'ios'];
const LAYOUT_KEY = 'minigames:layout';

/** Телефон определяем по платформе Telegram, типу указателя и ширине экрана. */
function detectDevice() {
  const platform = (tg && tg.platform) || 'unknown';
  if (MOBILE_PLATFORMS.includes(platform)) return 'mobile';
  if (platform === 'tdesktop' || platform === 'macos' || platform === 'linux') return 'desktop';
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  return coarse || window.innerWidth < 560 ? 'mobile' : 'desktop';
}

function storedLayout() {
  try {
    return localStorage.getItem(LAYOUT_KEY);
  } catch (e) {
    return null;
  }
}

function setLayout(mode, remember) {
  document.documentElement.setAttribute('data-device', mode);
  if (remember) {
    try { localStorage.setItem(LAYOUT_KEY, mode); } catch (e) { /* приватный режим */ }
  }
}

function currentLayout() {
  return document.documentElement.getAttribute('data-device') || 'mobile';
}

settingsBtnEl.addEventListener('click', () => {
  haptic('tap');
  openSettings();
});

/** Подгоняет высоту под окно Telegram и учитывает вырезы экрана. */
function applyViewport() {
  const root = document.documentElement;
  const height = (tg && tg.viewportStableHeight) || window.innerHeight;
  root.style.setProperty('--app-height', height + 'px');

  const safe = (tg && (tg.contentSafeAreaInset || tg.safeAreaInset)) || {};
  root.style.setProperty('--safe-top', (safe.top || 0) + 'px');
  root.style.setProperty('--safe-bottom', (safe.bottom || 0) + 'px');
}

/* ---------- инфраструктура ---------- */

const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Иконка Font Awesome: icon('rocket') → <i class="fa-solid fa-rocket">. */
function icon(name, className) {
  const node = el('i', 'fa-solid fa-' + name + (className ? ' ' + className : ''));
  node.setAttribute('aria-hidden', 'true');
  return node;
}

function mark(text) { return text; }

function setLabel(node, text) {
  node.textContent = mark(text);
  return node;
}

function button(label, className, onClick) {
  const b = el('button', className || 'btn', label);
  b.addEventListener('click', event => {
    haptic('tap');
    onClick(event);
  });
  return b;
}

/** Короткая анимация-подсветка: снимает класс, чтобы её можно было повторить. */
function replay(node, className) {
  if (!node || REDUCED_MOTION) return;
  node.classList.remove(className);
  void node.offsetWidth;
  node.classList.add(className);
}

function toast(text, ms) {
  setLabel(toastEl, text);
  toastEl.hidden = false;
  replay(toastEl, 'toast');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { toastEl.hidden = true; }, ms || 1800);
}

/* ---------- настройки и звуки ---------- */

// Настройки живут на устройстве: звук на телефоне и на компьютере бывает нужен разный.
// Только язык хранится на сервере — он общий с ботом.
const SETTINGS_KEY = 'minigames:settings';
const SETTINGS = Object.assign({ volume: 2, haptics: true, ui: 'frames', grid: 'classic', winter: true }, readStored(SETTINGS_KEY));
const LOOKS = { frames: 'Кадры', dendy: 'Dendy', telegram: 'Telegram', notebook: 'Тетрадь', legacy: 'Легаси' };
if (!LOOKS[SETTINGS.ui]) Object.assign(SETTINGS, { grid: SETTINGS.ui, ui: SETTINGS.ui === 'compact' ? 'telegram' : 'frames' });

function readStored(key) {
  try { return JSON.parse(localStorage.getItem(key)) || {}; } catch (e) { return {}; }
}

function saveSettings() {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(SETTINGS)); } catch (e) { /* приватный режим */ }
}

// Звуки синтезирует WebAudio на лету: файлов качать не нужно.
// [частота, длительность, форма, громкость, задержка, частота в конце]
const SOUNDS = {
  tap: [[540, 0.04, 'triangle', 0.1]],
  win: [[523, 0.12, 'triangle'], [659, 0.12, 'triangle', 0.25, 0.1], [784, 0.12, 'triangle', 0.25, 0.2], [1047, 0.32, 'triangle', 0.25, 0.3]],
  lose: [[330, 0.18, 'sawtooth', 0.12], [220, 0.34, 'sawtooth', 0.12, 0.16]],
  tick: [[1500, 0.022, 'square', 0.05]],
  stop: [[150, 0.09, 'square', 0.18]],
  coin: [[988, 0.07, 'square', 0.1], [1319, 0.18, 'square', 0.1, 0.07]],
  click: [[95, 0.06, 'square', 0.3]],
  peg: [[1800, 0.03, 'sine', 0.08]],
  launch: [[180, 0.6, 'sawtooth', 0.08, 0, 720]],
  bang: [[0, 0.7, 'noise', 0.6]],
  crunch: [[0, 0.08, 'noise', 0.3], [0, 0.07, 'noise', 0.25, 0.12], [0, 0.06, 'noise', 0.2, 0.24]]
};
const VOLUME = [0, 0.35, 0.7, 1];
let audioCtx = null;
let noiseBuffer = null;
const lastSound = {};

function sound(name) {
  const level = VOLUME[SETTINGS.volume] || 0;
  if (!level || !SOUNDS[name]) return;
  const now = performance.now();
  if (now - (lastSound[name] || 0) < 60) return;          // один звук на два одинаковых события
  lastSound[name] = now;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    SOUNDS[name].forEach(([freq, dur, type, gain, delay, to]) => {
      const t = audioCtx.currentTime + (delay || 0);
      const amp = audioCtx.createGain();
      amp.gain.setValueAtTime((gain || 0.25) * level, t);
      amp.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      amp.connect(audioCtx.destination);
      let src;
      if (type === 'noise') {
        if (!noiseBuffer) {
          noiseBuffer = audioCtx.createBuffer(1, audioCtx.sampleRate, audioCtx.sampleRate);
          const data = noiseBuffer.getChannelData(0);
          for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
        }
        src = audioCtx.createBufferSource();
        src.buffer = noiseBuffer;
      } else {
        src = audioCtx.createOscillator();
        src.type = type || 'sine';
        src.frequency.setValueAtTime(freq, t);
        if (to) src.frequency.exponentialRampToValueAtTime(to, t + dur);
      }
      src.connect(amp);
      src.start(t);
      src.stop(t + dur + 0.02);
    });
  } catch (e) { /* звук недоступен — играем молча */ }
}

/** Короткий толчок без звука: барабан встал, шарик ударился о штырёк. */
function thud() {
  try { if (SETTINGS.haptics && tg && tg.HapticFeedback) tg.HapticFeedback.impactOccurred('rigid'); } catch (e) { /* нет вибрации */ }
}

function haptic(type) {
  sound(type === 'win' || type === 'lose' ? type : 'tap');
  if (!SETTINGS.haptics) return;
  try {
    if (!tg || !tg.HapticFeedback) return;
    if (type === 'win') tg.HapticFeedback.notificationOccurred('success');
    else if (type === 'lose') tg.HapticFeedback.notificationOccurred('error');
    else tg.HapticFeedback.impactOccurred('light');
  } catch (e) { /* haptics недоступны в браузере */ }
}

function randInt(n) { return Math.floor(Math.random() * n); }
function pick(list) { return list[randInt(list.length)]; }
function newSession() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

async function api(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Telegram-Init-Data': (tg && tg.initData) || ''
    },
    body: JSON.stringify(body || {})
  });
  if (!res.ok) {
    let code = 'HTTP ' + res.status;
    try { code = (await res.json()).error || code; } catch (e) { /* не JSON */ }
    // Тех. работы начались, пока игрок был внутри — узнаём подробности для заглушки
    if (code === 'maintenance' || code === 'subscribe') setTimeout(() => refreshProfile(false), 0);
    throw new Error(ERRORS[code] || code);
  }
  return res.json();
}

/** Действия, которые меняют баланс: их выполняет и проверяет сервер. */
function action(name, body) {
  return api('/api/action/' + name, body);
}

const ERRORS = {
  'too fast': 'Слишком быстро — подождите пару секунд',
  'no active round': 'Этот раунд уже закончился',
  'bad multiplier': 'Такого множителя нет',
  'server error': 'Что-то пошло не так — попробуйте ещё раз',
  'not enough coins': 'Монет пока не хватает — сыграйте пару партий',
  'not enough pumpkins': 'Тыкв пока не хватает',
  'too large': 'Слишком большой файл',
  'room not found': 'Комнаты с таким кодом нет',
  'room full': 'В комнате уже 6 игроков',
  'game is on': 'Там уже идёт раунд — подождите его конца',
  'need players': 'Нужно хотя бы два игрока',
  'bad picture': 'Рисунок не отправился — попробуйте ещё раз',
  'too late': 'Время уже вышло',
  'no chat': 'Сначала напишите боту, чтобы он мог прислать карточку',
  'not enough trees': 'Ёлочек пока не хватает',
  'calendar closed': 'Календарь сейчас закрыт',
  'unauthorized': 'Откройте приложение из чата с ботом — так мы узнаем, что это вы',
  'no active hand': 'Эта раздача уже закончилась',
  'not for sale': 'Этот предмет не продаётся',
  'not owned': 'Сначала купите предмет',
  'maintenance': 'Идут технические работы — новые партии ненадолго на паузе',
  'subscribe': 'Сначала подпишитесь на канал — это бесплатно'
};
const IDEA_KINDS = { game: 'Новая игра', update: 'Улучшение' };
const IDEA_STATUS = { new: 'читаем', accepted: 'в работе', done: 'сделана', declined: 'отложена' };

/** Плавно докручивает число монет и подсвечивает прибыль/убыль. */
function setCoins(profile) {
  if (!profile) return;
  const previous = PROFILE ? PROFILE.coins : null;
  const skinChanged = !PROFILE || PROFILE.theme !== profile.theme;
  PROFILE = profile;
  if (profile.lang && profile.lang !== I18N.lang) loadLang(profile.lang);
  if (skinChanged) applyLook();
  updatePumpkins();
  tabsEl.querySelector('[data-tab=season]').classList.toggle('dot', !!(profile.season && profile.season.claimable));
  syncWinter();
  syncSubscription(false);
  syncMaintenance(false);

  if (previous === null || previous === profile.coins || REDUCED_MOTION) {
    coinsEl.textContent = '🪙 ' + profile.coins;
    return;
  }

  coinsEl.classList.toggle('up', profile.coins > previous);
  coinsEl.classList.toggle('down', profile.coins < previous);
  replay(coinsEl, 'bump');

  const start = performance.now();
  const delta = profile.coins - previous;
  const step = now => {
    const t = Math.min(1, (now - start) / 550);
    const eased = 1 - Math.pow(1 - t, 3);
    coinsEl.textContent = '🪙 ' + Math.round(previous + delta * eased);
    if (t < 1) requestAnimationFrame(step);
    else setTimeout(() => coinsEl.classList.remove('up', 'down'), 500);
  };
  requestAnimationFrame(step);
}

function updatePumpkins() {
  const hw = PROFILE && PROFILE.events && PROFILE.events.halloween;
  const show = !!(hw && (hw.active || hw.pumpkins));
  pumpkinsEl.hidden = !show;
  if (show) pumpkinsEl.textContent = '🎃 ' + hw.pumpkins;
  const ny = PROFILE && PROFILE.events && PROFILE.events.newyear;
  const trees = !!(ny && (ny.active || ny.shop_open));
  treesEl.hidden = !trees;
  if (trees) treesEl.textContent = '🎄 ' + ny.trees;
}

function isWinter() {
  const ny = PROFILE && PROFILE.events && PROFILE.events.newyear;
  return !!(ny && (ny.active || ny.shop_open));
}

/** Снег, гирлянда и сугробы на вкладках. */
function syncWinter() {
  const on = isWinter() && SETTINGS.winter;
  const layer = document.querySelector('body > .snow');
  document.body.classList.toggle('winter', on);
  if (on && !layer) snowLayer(document.body);
  if (!on && layer) layer.remove();
}

function newYearLine() {
  const now = new Date(), left = 32 - now.getDate();
  if (now.getMonth() === 0) return 'С Новым годом!';
  if (left === 1) return 'Новый год уже этой ночью';
  return 'До Нового года ' + left + ' ' + plural(left, 'день', 'дня', 'дней');
}

async function report(payload) {
  try {
    const profile = await api('/api/report', payload);
    setCoins(profile);
    if (profile.new_record) {
      haptic('win');
      toast('Новый рекорд!', 2200);
    }
  } catch (e) {
    toast('Не получилось сохранить результат — проверьте интернет', 2600);
  }
}

/* ---------- навигация ---------- */

function openScreen(title, showBack, builder) {
  currentScreen = () => openScreen(title, showBack, builder);
  if (typeof currentCleanup === 'function') currentCleanup();
  releaseKeys();
  currentCleanup = null;
  screenEl.innerHTML = '';
  titleEl.textContent = title;
  paintHeader();
  inGame = showBack;
  const showTabs = !showBack && !maintenanceShown && !subscribeShown;
  backEl.hidden = !showBack;
  tabsEl.hidden = !showTabs;
  settingsBtnEl.hidden = false;
  document.body.classList.toggle('with-tabs', showTabs);
  if (tg && tg.BackButton) showBack ? tg.BackButton.show() : tg.BackButton.hide();
  replay(screenEl, 'swap');
  currentCleanup = builder(screenEl) || null;
  window.scrollTo(0, 0);
}

/* ---------- управление с клавиатуры (широкий экран) ---------- */

let keyHandler = null;

/** Вешает горячие клавиши на текущий экран; снимаются при переходе.
 *  onChar получает любой одиночный символ, не описанный в map. */
function bindKeys(map, onChar) {
  releaseKeys();
  keyHandler = event => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const action = map[event.key] || map[event.key.toLowerCase()];
    if (action) {
      event.preventDefault();
      action(event.key);
      return;
    }
    if (onChar && event.key.length === 1) {
      event.preventDefault();
      onChar(event.key.toLowerCase());
    }
  };
  window.addEventListener('keydown', keyHandler);
}

function releaseKeys() {
  if (keyHandler) window.removeEventListener('keydown', keyHandler);
  keyHandler = null;
}

/** Стрелки и WASD для игр с направлениями. */
function bindArrows(onMove, extra) {
  const map = {
    ArrowUp: () => onMove('up'), ArrowDown: () => onMove('down'),
    ArrowLeft: () => onMove('left'), ArrowRight: () => onMove('right'),
    w: () => onMove('up'), s: () => onMove('down'),
    a: () => onMove('left'), d: () => onMove('right'),
    ц: () => onMove('up'), ы: () => onMove('down'),
    ф: () => onMove('left'), в: () => onMove('right')
  };
  bindKeys(Object.assign(map, extra || {}));
}

const TABS = {
  games: ['Мини-игры', root => buildHome(root)],
  profile: ['Профиль', root => buildProfile(root)],
  shop: ['Лавка', root => buildShop(root)],
  season: ['Сезон', root => buildSeason(root)]
};

function openTab(name) {
  if (showLock()) return;
  currentTab = TABS[name] ? name : 'games';
  tabsEl.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.tab === currentTab));
  const [title, builder] = TABS[currentTab];
  openScreen(title, false, builder);
}

function goHome() {
  openTab(currentTab);
}

tabsEl.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
  haptic('tap');
  openTab(b.dataset.tab);
}));

backEl.addEventListener('click', goHome);

/* ---------- главный экран ---------- */

const HOME_SECTIONS = [
  ['Для одного', ['solo', 'quiz']],
  ['На монеты', ['luck', 'cards']],
  ['Против бота', ['vs_bot']]
];

/** Склонение: plural(5, 'партия', 'партии', 'партий') → «партий». */
function plural(n, one, few, many) {
  const m10 = Math.abs(n) % 10, m100 = Math.abs(n) % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

function sectionTitle(root, title, sub) {
  root.appendChild(el('div', 'section-title', mark(title)));
  if (sub) root.appendChild(el('div', 'section-sub', sub));
}

/** Цвета афиш в виде «Кадры». */
const FRAMES = {
  g2048: '#f59e1b', tetris: '#5b3fd6', snake: '#b9db4b', flappy: '#7ccbf5', wordle: '#f1e9da', hangman: '#c93221',
  minesweeper: '#c3c7cc', guess: '#f59ac0', reaction: '#1c7a47', tower: '#f7c9a3', rings: '#2459e8', blocks: '#1b1d22',
  moto: '#8fce7a', petrik: '#ffcb3d', quizgame: '#5b3fd6', millionaire: '#14235e', slot: '#c93221', plinko: '#5b3fd6',
  synth: '#12b5a6', rocket: '#14235e', roulette: '#7e1f3b', coin: '#ffcb3d', blackjack: '#1c7a47', poker: '#7e1f3b',
  rps: '#7ccbf5', ttt: '#f1e9da', checkers: '#a5673a', pong: '#1b1d22', combogame: '#ffcb3d'
};

function paint(node, key) {
  const color = SETTINGS.ui === 'frames' ? FRAMES[key] : '';
  node.style.setProperty('--c', color || '');
  node.style.setProperty('--ink', !color ? '' : contrast(color, '#ffffff') < 4.5 ? '#14181f' : '#ffffff');
  return color;
}

function paintHeader(key) {
  const color = paint(document.getElementById('topbar'), key);
  try { tg.setHeaderColor(color || getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()); } catch (e) { /* старый клиент */ }
}

/** Значок строки: афиша игры в виде «Кадры», в остальных эмодзи. */
function cover(key, emoji) {
  const game = CFG.games.find(g => g[0] === key);
  const node = el('span', 'cover', game ? game[2] : emoji);
  if (!game || SETTINGS.ui !== 'frames') return node;
  const img = el('img');
  Object.assign(img, { src: `frames/${key}.webp?v=3`, alt: '', loading: 'lazy' });
  paint(node, key);
  node.replaceChildren(img);
  return node;
}

function gameTile(key, emoji, name, note, onClick) {
  const tile = el('button', 'tile');
  tile.append(cover(key, emoji), el('span', 'tile-name', name));
  if (note) tile.appendChild(el('span', 'tile-note', note));
  tile.addEventListener('click', () => { haptic('tap'); onClick(); });
  return tile;
}

function gameGrid(root, title, sub, tiles, kind) {
  if (title) sectionTitle(root, title, sub);
  else if (sub) root.appendChild(el('div', 'section-sub', sub));
  const grid = el('div', 'grid ' + (kind || ''));
  grid.append(...tiles);
  root.appendChild(grid);
}

function gameNote(key) {
  if (CFG.until[key]) return `${trText('до')} ${CFG.until[key]}`;
  const best = PROFILE && PROFILE.records[key];
  if (SETTINGS.ui !== 'frames') return best ? String(best) : '';
  if (best) return `${trText('рекорд')} ${best}`;
  const played = PROFILE && PROFILE.game_stats[key] ? PROFILE.game_stats[key].played : 0;
  return played ? played + ' ' + plural(played, 'партия', 'партии', 'партий') : '';
}

function progressBar(label, value, total, good) {
  const wrap = el('div');
  const head = el('div', 'bar-label');
  head.appendChild(el('span', null, label));
  head.appendChild(el('span', null, value + ' / ' + total));
  const bar = el('div', 'bar' + (good ? ' good' : ''));
  const fill = el('i');
  bar.appendChild(fill);
  wrap.appendChild(head);
  wrap.appendChild(bar);
  // ширину задаём после вставки, чтобы полоса заполнялась анимацией
  requestAnimationFrame(() => {
    fill.style.width = Math.min(100, total ? (value / total) * 100 : 0) + '%';
  });
  return wrap;
}

const libraryState = { group: 'all', query: '', saved: false };

function buildHome(root) {
  const user = tg?.initDataUnsafe?.user;
  const storageKey = 'minigames:favorites:' + (user?.id || 'guest');
  const stored = readStored(storageKey);
  const favorites = new Set(Array.isArray(stored) ? stored : []);
  const games = CFG.games.map(([key, name, emoji, category]) => ({
    key, name, emoji, category, id: category + ':' + key, play: () => openGame(key, name)
  }));
  const online = ONLINE_GAMES.map(([key, name, emoji]) => ({
    name, emoji, id: 'online:' + key, play: () => openOnline(key)
  }));
  online.push({ name: 'Рисовалка', emoji: '🎨', id: 'online:draw', play: openDraw });
  const chat = CFG.chat_only.map(([key, name, emoji, query]) => ({
    name, emoji, id: 'chat:' + key, play: () => openChatGame(name, query)
  }));
  const groups = HOME_SECTIONS.map(([title, categories]) => ({
    title, id: categories[0], games: games.filter(game => categories.includes(game.category))
  }));
  groups.push({ id: 'online', title: 'Онлайн', games: online, rows: true },
    { id: 'chat', title: 'С друзьями в чате', games: chat, rows: true,
      sub: 'Бот отправит приглашение в чат, который вы выберете' });

  const total = games.length;
  if (SETTINGS.ui === 'dendy') root.appendChild(el('div', 'home-head', `${total} ${plural(total, 'игра', 'игры', 'игр')} в 1`));
  if (SETTINGS.ui === 'notebook') root.appendChild(el('div', 'home-head', 'Содержание'));

  const tools = el('div', 'library-tools');
  const select = el('select');
  select.setAttribute('aria-label', 'Раздел');
  for (const { title, id } of [{ title: 'Все игры', id: 'all' }, ...groups]) {
    select.appendChild(new Option(title, id));
  }
  select.value = libraryState.group;
  select.onchange = () => {
    libraryState.group = select.value;
    render();
  };
  tools.appendChild(select);

  function tool(label, symbol, action) {
    const control = button('', 'library-action', action);
    control.title = label;
    control.setAttribute('aria-label', label);
    control.appendChild(icon(symbol));
    tools.appendChild(control);
    return control;
  }
  const solo = games.filter(game => game.category === 'solo' && GAMES[game.key]);
  if (solo.length) tool('Случайная игра', 'shuffle', () => pick(solo).play());
  const saved = tool('Избранное', 'bookmark', () => {
    libraryState.saved = !libraryState.saved;
    render();
  });
  const input = el('input', 'library-search');
  input.type = 'search';
  input.placeholder = 'Найти игру';
  input.setAttribute('aria-label', input.placeholder);
  input.value = libraryState.query;
  input.hidden = !input.value;
  input.oninput = () => {
    libraryState.query = input.value;
    render();
  };
  const search = tool('Найти игру', 'magnifying-glass', () => {
    input.hidden = !input.hidden;
    search.setAttribute('aria-expanded', !input.hidden);
    if (input.hidden) {
      input.value = '';
      input.oninput();
    } else input.focus();
  });
  search.setAttribute('aria-expanded', !input.hidden);
  input.onkeydown = event => {
    if (event.key === 'Escape') { search.click(); search.focus(); }
  };

  const events = el('div', 'home-events');
  buildEvents(events);
  const results = el('div', 'library-results');
  root.append(tools, input, events, results);

  function entry(game) {
    const item = el('div', 'game-entry');
    paint(item, game.key);
    const tile = gameTile(game.key, game.emoji, game.name, game.key ? gameNote(game.key) : '', game.play);
    const save = button('', 'save-game', () => {
      if (favorites.has(game.id)) favorites.delete(game.id);
      else favorites.add(game.id);
      try { localStorage.setItem(storageKey, JSON.stringify([...favorites])); }
      catch (e) { toast('Не удалось сохранить избранное на устройстве'); }
      if (libraryState.saved) render();
      else save.setAttribute('aria-pressed', favorites.has(game.id));
    });
    save.setAttribute('aria-label', 'Избранное: ' + game.name);
    save.setAttribute('aria-pressed', favorites.has(game.id));
    save.appendChild(icon('bookmark'));
    item.append(tile, save);
    return item;
  }

  const plays = game => PROFILE?.game_stats?.[game.key]?.played || 0;
  const often = games.filter(game => plays(game) && !['luck', 'cards'].includes(game.category)).sort((a, b) => plays(b) - plays(a)).slice(0, 3);
  const normalize = s => s.trim().toLowerCase().replace(/ё/g, 'е');

  function render() {
    const query = normalize(libraryState.query);
    const browsing = !query && !libraryState.saved && libraryState.group === 'all';
    saved.setAttribute('aria-pressed', libraryState.saved);
    events.hidden = !browsing;
    results.replaceChildren();
    const featured = browsing && often.length === 3 ? often : [];
    if (featured.length) gameGrid(results, 'Часто играете', '', featured.map(entry), 'often');
    for (const group of groups) {
      if (libraryState.group !== 'all' && libraryState.group !== group.id) continue;
      const matches = group.games.filter(game => !featured.includes(game)
        && (!libraryState.saved || favorites.has(game.id))
        && (!query || [game.name, trText(game.name)].some(name => normalize(name).includes(query))));
      if (matches.length) {
        const title = libraryState.group === 'all' ? group.title : '';
        gameGrid(results, title, group.sub, matches.map(entry), group.rows ? 'rows' : '');
      }
    }
    if (!results.children.length) {
      const empty = el('div', 'library-empty');
      empty.setAttribute('role', 'status');
      empty.appendChild(el('p', null, libraryState.saved && !favorites.size
        ? 'Нажмите на закладку рядом с игрой, чтобы добавить её сюда.' : 'Игры не найдены'));
      empty.appendChild(button('Все игры', 'btn small', () => {
        libraryState.group = select.value = 'all';
        libraryState.saved = false;
        input.value = '';
        input.oninput();
        select.focus();
      }));
      results.appendChild(empty);
    }
  }
  render();

  const list = el('div', 'list feedback');
  listRow(list, cover(null, '💡'), 'Предложить игру', 'Лучшие идеи появляются в боте', null, openIdea);
  root.appendChild(list);
}

/* ---------- онлайн: партии с живыми людьми ---------- */
// Ходы проверяет сервер; клиент раз в секунду спрашивает, что изменилось.

const ONLINE_GAMES = [
  ['ttt', 'Крестики-нолики', '❌'],
  ['checkers', 'Шашки', '⚪'],
  ['rps', 'Камень-ножницы', '✂️']
];
// Чем кончилась партия: [для победителя, для проигравшего]; у ничьей одна строка
const ONLINE_WHY = {
  line: ['три в ряд', 'у соперника три в ряд'], resign: ['соперник сдался', 'вы сдались'],
  left: ['соперник вышел', 'вы надолго пропали'], timeout: ['у соперника кончилось время', 'кончилось время на ход'],
  'no moves': ['сопернику некуда ходить', 'вам некуда ходить'], score: ['два раунда ваши', 'соперник взял два раунда'],
  full: 'поле заполнено', quiet: '30 ходов без взятий'
};
const RPS_SIGNS = { rock: '✊', scissors: '✌️', paper: '✋' };
const RPS_NAMES = { rock: 'Камень', scissors: 'Ножницы', paper: 'Бумага' };

function openOnline(game, joinCode) {
  if (showLock()) return;
  const title = g => (ONLINE_GAMES.find(x => x[0] === g) || [, 'Онлайн'])[1];
  openScreen(title(game), true, root => {
    let alive = true, timer = null, tick = null, view = null, sending = false, selected = null, resignAsk = false;
    const box = el('div', 'online');
    root.appendChild(box);
    const call = (op, extra) => action('online', Object.assign({ op, game }, extra || {}));
    const expired = 'Приглашение уже не действует: друг вышел';

    function schedule(ms) {
      clearTimeout(timer);
      if (alive) timer = setTimeout(poll, ms);
    }

    async function poll() {
      if (!alive) return;
      try {
        apply(await call('poll', view ? { id: view.id, version: view.version } : {}));
      } catch (e) { /* сеть моргнула — спросим ещё раз */ }
      schedule(view && !view.result ? 1000 : 1500);
    }

    async function send(op, extra) {
      if (sending) return;
      sending = true;
      try {
        apply(await call(op, extra));
      } catch (e) {
        toast(e.message === 'invite expired' ? expired : e.message);
      } finally {
        sending = false;
      }
    }

    function apply(res) {
      if (!alive || !res) return;
      if (res.status === 'same') {
        if (view) { view.deadline = res.deadline; showTimer(); }
        return;
      }
      if (res.status === 'match') {
        const before = view;
        view = res.match;
        if (!before || before.id !== view.id) { selected = null; resignAsk = false; }
        if (before && before.id === view.id && !before.result && view.result) finished();
        else if (before && before.id === view.id && !before.my_turn && view.my_turn) { sound('tick'); haptic('tap'); }
        game = view.game;
        titleEl.textContent = title(game);
        return renderMatch();
      }
      view = null;
      if (res.status === 'search') renderSearch();
      else if (res.status === 'invite') renderInvite(res.code);
      else renderIdle();
    }

    function finished() {
      const outcome = view.result.outcome;
      sound(outcome === 'wins' ? 'win' : outcome === 'losses' ? 'lose' : 'tap');
      haptic(outcome === 'wins' ? 'win' : outcome === 'losses' ? 'lose' : 'tap');
      if (outcome === 'wins') celebrate();
      setTimeout(() => refreshProfile(false), 800);       // монеты за победу начислил сервер
    }

    function lobby(heading, text, extra) {
      box.innerHTML = '';
      const head = el('div', 'online-lobby');
      if (extra) head.appendChild(extra);
      head.appendChild(el('div', 'online-lead', heading));
      head.appendChild(el('div', 'hint', text));
      box.appendChild(head);
    }

    /* ---- до партии ---- */
    function renderIdle() {
      lobby('Сыграем?', 'Найдём того, кто тоже сейчас ищет игру, или позовите друга ссылкой.');
      box.appendChild(button('Найти соперника', 'btn wide', () => send('find')));
      box.appendChild(button('Позвать друга', 'btn wide secondary', () => send('invite')));
    }

    function renderSearch() {
      lobby('Ищем соперника', 'Не закрывайте экран — партия начнётся сама.', el('div', 'spinner'));
      box.appendChild(button('Позвать друга', 'btn wide secondary', () => send('invite')));
      box.appendChild(button('Отмена', 'btn wide ghost', () => send('cancel')));
    }

    function inviteLink(code) {
      return `https://t.me/${CFG.bot_username}?startapp=duel_${code}`;
    }

    function renderInvite(code) {
      lobby('Ждём друга', 'Отправьте ему ссылку. Как только зайдёт — начнём.', el('div', 'online-code', code));
      box.appendChild(button('Отправить ссылку', 'btn wide', () => {
        const text = `${trText('Сыграем')}: ${trText(title(game))}?`;
        openLink('https://t.me/share/url?url=' + encodeURIComponent(inviteLink(code)) + '&text=' + encodeURIComponent(text));
      }));
      box.appendChild(button('Отмена', 'btn wide ghost', () => send('cancel')));
    }

    /* ---- партия ---- */
    let statusEl = null, timerEl = null;

    function showTimer() {
      if (!timerEl || !view) return;
      const s = view.deadline;
      timerEl.textContent = view.result ? '' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
      timerEl.classList.toggle('low', !view.result && s <= 10);
    }

    function renderMatch() {
      box.innerHTML = '';
      const head = el('div', 'online-head');
      head.appendChild(el('span', 'me', 'Вы'));
      head.appendChild(el('span', 'vs', '·'));
      head.appendChild(el('span', 'rival', view.rival));
      timerEl = el('span', 'online-timer');
      head.appendChild(timerEl);
      box.appendChild(head);
      statusEl = el('div', 'status');
      box.appendChild(statusEl);

      if (view.result) {
        const text = { wins: 'Победа', losses: 'Поражение', draws: 'Ничья' }[view.result.outcome];
        const why = ONLINE_WHY[view.result.why] || '';
        const reason = Array.isArray(why) ? why[view.result.outcome === 'wins' ? 0 : 1] : why;
        statusEl.textContent = reason ? `${trText(text)} — ${trText(reason)}` : trText(text);
        statusEl.classList.toggle('win', view.result.outcome === 'wins');
        statusEl.classList.toggle('lose', view.result.outcome === 'losses');
      } else if (game === 'rps') {
        statusEl.textContent = view.picked ? `${trText('Ждём')} ${view.rival}` : 'Ваш ход';
      } else {
        statusEl.textContent = view.my_turn ? 'Ваш ход' : `${trText('Ходит')} ${view.rival}`;
      }
      showTimer();

      if (game === 'ttt') boardTtt();
      else if (game === 'checkers') boardCheckers();
      else boardRps();

      if (!view.result) {
        box.appendChild(button(resignAsk ? 'Точно сдаться?' : 'Сдаться', 'btn wide ghost', () => {
          if (!resignAsk) { resignAsk = true; return renderMatch(); }
          send('resign');
        }));
        return;
      }
      const again = view.rematch;
      if (again.rival && !again.me) box.appendChild(el('div', 'online-ask', `${view.rival} ${trText('хочет реванш')}`));
      box.appendChild(button(again.me ? 'Ждём ответа…' : 'Реванш', 'btn wide', () => { if (!again.me) send('rematch'); }));
      box.appendChild(button('Другой соперник', 'btn wide secondary', async () => {
        await send('leave');
        send('find');
      }));
    }

    function boardTtt() {
      const size = Math.min(92, fitCell(3, 280, 54));
      const board = makeBoard(box, 3, size);
      const mine = view.me === 0 ? 'X' : 'O';
      view.board.forEach((mark, i) => {
        const cell = el('button', 'cell', mark === 'X' ? '❌' : mark === 'O' ? '⭕' : '');
        cell.ariaLabel = square(i, 3, cell.textContent);
        cell.style.height = size + 'px';
        cell.style.fontSize = Math.round(size * 0.5) + 'px';
        if (view.last.includes(i)) cell.classList.add('pop');
        cell.addEventListener('click', () => {
          if (view.my_turn && !mark) send('move', { move: i });
        });
        board.appendChild(cell);
      });
      hintLine(box, `${trText('Вы ставите')} ${mine === 'X' ? '❌' : '⭕'}`);
    }

    function boardCheckers() {
      const side = view.me === 0 ? 'w' : 'b';
      const flip = side === 'b';              // свои шашки всегда внизу
      const size = fitCell(8, 420, 24);
      const board = makeBoard(box, 8, size, 0);
      board.classList.add('checkers');
      const list = view.my_turn ? CHECKERS.moves(view.board, side) : [];
      const movable = new Set(list.map(m => m.path[0]));
      const targets = selected === null ? new Set()
        : new Set(list.filter(m => m.path[0] === selected).map(m => m.path[m.path.length - 1]));
      for (let d = 0; d < 64; d++) {
        const i = flip ? 63 - d : d;
        const dark = (Math.floor(i / 8) + i % 8) % 2 === 1;
        const cell = el('button', 'cell ck-cell' + (dark ? ' dark' : ''));
        cell.style.width = cell.style.height = size + 'px';
        if (view.last.includes(i)) cell.classList.add('last');
        if (targets.has(i)) cell.classList.add('target');
        const p = view.board[i];
        cell.ariaLabel = square(i, 8, p && (CHECKERS.side(p) === 'w' ? '⚪' : '⚫'));
        if (p) {
          const man = el('span', 'ck-piece ' + (CHECKERS.side(p) === 'w' ? 'white' : 'black'));
          if (CHECKERS.isKing(p)) man.appendChild(icon('crown'));
          if (i === selected) man.classList.add('picked');
          else if (movable.has(i) && selected === null) man.classList.add('can');
          cell.appendChild(man);
        }
        cell.addEventListener('click', () => {
          if (!view.my_turn) return;
          if (p && CHECKERS.side(p) === side) {
            if (!movable.has(i)) {
              toast(list[0] && list[0].taken.length ? 'Сначала нужно бить' : 'Этой шашке некуда ходить');
              return;
            }
            selected = selected === i ? null : i;
            return renderMatch();
          }
          const options = list.filter(m => m.path[0] === selected && m.path[m.path.length - 1] === i)
            .sort((a, b) => b.taken.length - a.taken.length);
          if (options.length) {
            selected = null;
            send('move', { move: { path: options[0].path } });
          }
        });
        board.appendChild(cell);
      }
      hintLine(box, side === 'w' ? 'Вы за белых, ходите первым' : 'Вы за чёрных');
    }

    function boardRps() {
      const score = el('div', 'rps-score');
      score.appendChild(el('span', null, String(view.score[0])));
      score.appendChild(el('span', 'sep', ':'));
      score.appendChild(el('span', null, String(view.score[1])));
      box.appendChild(score);
      const last = view.rounds[view.rounds.length - 1];
      if (last) {
        const row = el('div', 'rps-last');
        row.appendChild(el('span', 'sign', RPS_SIGNS[last.me]));
        row.appendChild(el('span', null, last.won === null ? 'ничья' : last.won ? 'ваш раунд' : 'раунд соперника'));
        row.appendChild(el('span', 'sign', RPS_SIGNS[last.rival]));
        box.appendChild(row);
      }
      const pad = el('div', 'rps-pad');
      Object.keys(RPS_SIGNS).forEach(move => {
        const b = button(RPS_SIGNS[move] + '\n' + RPS_NAMES[move], 'btn secondary choice', () => send('move', { move }));
        b.disabled = !view.my_turn;
        pad.appendChild(b);
      });
      box.appendChild(pad);
      hintLine(box, 'До двух побед. Жест соперника видно, когда сходили оба.');
    }

    (async () => {
      try {
        const res = await call('poll');
        if (joinCode && (res.status !== 'match' || res.match.result)) {
          try { apply(await call('join', { code: joinCode })); }
          catch (e) { toast(e.message === 'invite expired' ? expired : e.message); apply(res); }
        } else apply(res);
      } catch (e) {
        box.appendChild(el('div', 'hint', e.message));
      }
      schedule(1000);
      tick = setInterval(() => {
        if (view && !view.result && view.deadline > 0) { view.deadline -= 1; showTimer(); }
      }, 1000);
    })();

    return () => {
      alive = false;
      clearTimeout(timer);
      clearInterval(tick);
      call('leave').catch(() => {});
    };
  });
}

/* ---------- рисовалка: комната на 2–6 игроков ---------- */
// У каждого своя тема, 5 минут на рисунок, потом все угадывают чужие рисунки.

const DRAW_COLORS = ['#1d1d1f', '#e5484d', '#f2994a', '#f2c94c', '#3fbf87', '#2f80ed', '#9b51e0', '#8d5a3b'];
const DRAW_SIZES = [4, 10, 24];

function drawPad(root) {
  const SIZE = 480;
  const canvas = el('canvas', 'draw-canvas');
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  const strokes = [];
  let color = DRAW_COLORS[0], size = DRAW_SIZES[1], eraser = false, current = null;
  ctx.lineCap = ctx.lineJoin = 'round';

  function line(s, from) {
    ctx.strokeStyle = s.color;
    ctx.lineWidth = s.size;
    ctx.beginPath();
    const pts = s.pts.slice(from);
    ctx.moveTo(pts[0][0], pts[0][1]);
    pts.forEach(([x, y]) => ctx.lineTo(x, y + (pts.length === 1 ? 0.01 : 0)));
    ctx.stroke();
  }
  function redraw() {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, SIZE, SIZE);
    strokes.forEach(s => line(s, 0));
  }
  const point = e => {
    const r = canvas.getBoundingClientRect();
    return [(e.clientX - r.left) * SIZE / r.width, (e.clientY - r.top) * SIZE / r.height];
  };
  canvas.addEventListener('pointerdown', e => {
    canvas.setPointerCapture(e.pointerId);
    current = { color: eraser ? '#fff' : color, size: eraser ? size * 2 : size, pts: [point(e)] };
    strokes.push(current);
    line(current, 0);
  });
  canvas.addEventListener('pointermove', e => {
    if (!current) return;
    current.pts.push(point(e));
    line(current, current.pts.length - 2);
  });
  ['pointerup', 'pointercancel'].forEach(name => canvas.addEventListener(name, () => { current = null; }));
  redraw();
  root.appendChild(canvas);

  const tools = el('div', 'draw-tools');
  const pick = (node, group) => { group.querySelectorAll('.on').forEach(b => b.classList.remove('on')); node.classList.add('on'); };
  const colors = el('div', 'draw-row');
  DRAW_COLORS.forEach((c, i) => {
    const b = el('button', 'draw-color' + (i ? '' : ' on'));
    b.style.background = c;
    b.addEventListener('click', () => { color = c; eraser = false; pick(b, tools); haptic('tap'); });
    colors.appendChild(b);
  });
  const rubber = el('button', 'draw-color draw-eraser');
  rubber.ariaLabel = 'Ластик';
  rubber.appendChild(icon('eraser'));
  rubber.addEventListener('click', () => { eraser = true; pick(rubber, tools); haptic('tap'); });
  colors.appendChild(rubber);
  const sizes = el('div', 'draw-row');
  DRAW_SIZES.forEach(s => {
    const b = el('button', 'draw-size' + (s === size ? ' on' : ''));
    const dot = el('i');
    dot.style.width = dot.style.height = Math.max(6, s * 0.8) + 'px';
    b.appendChild(dot);
    b.addEventListener('click', () => { size = s; pick(b, sizes); haptic('tap'); });
    sizes.appendChild(b);
  });
  [['rotate-left', 'Отменить', () => strokes.pop()], ['trash', 'Очистить', () => { strokes.length = 0; }]].forEach(([name, label, act]) => {
    const b = button('', 'draw-size', () => { act(); redraw(); });
    b.ariaLabel = label;
    b.appendChild(icon(name));
    sizes.appendChild(b);
  });
  tools.appendChild(colors);
  tools.appendChild(sizes);
  root.appendChild(tools);

  return {
    empty: () => !strokes.length,
    picture() {
      const webp = canvas.toDataURL('image/webp', 0.8);
      const pic = webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/png');
      return pic.length < 380000 ? pic : canvas.toDataURL('image/jpeg', 0.7);
    }
  };
}

function openDraw(joinCode) {
  if (showLock()) return;
  openScreen('Рисовалка', true, root => {
    let alive = true, timer = null, tick = null, view = null, built = '', pad = null, sending = false, sent = false;
    let pics = {}, picsRound = '';
    const box = el('div', 'online draw');
    root.appendChild(box);
    const call = (op, extra) => action('draw', Object.assign({ op }, extra || {}));
    let timerEl = null, statusEl = null, guessInputs = {};

    function schedule(ms) {
      clearTimeout(timer);
      if (alive) timer = setTimeout(poll, ms);
    }

    async function poll() {
      if (!alive) return;
      try {
        apply(await call('poll', view ? { code: view.code, version: view.version, have: picsRound } : {}));
      } catch (e) { /* сеть моргнула — спросим ещё раз */ }
      schedule(view && view.phase !== 'lobby' && view.phase !== 'result' ? 1000 : 1500);
    }

    async function send(op, extra) {
      if (sending) return null;
      sending = true;
      try {
        const res = await call(op, Object.assign({ have: picsRound }, extra || {}));
        apply(res);
        return res;
      } catch (e) {
        toast(e.message);
        return null;
      } finally {
        sending = false;
      }
    }

    function apply(res) {
      if (!alive || !res) return;
      if (res.status === 'same') {
        if (view) { view.deadline = res.deadline; showTimer(); }
        return;
      }
      if (res.status !== 'room') {
        view = null;
        built = '';
        return renderIdle();
      }
      const before = view;
      view = res.room;
      if (view.pics) { pics = view.pics; picsRound = view.round; }
      if (before && before.phase !== view.phase) { sound('tick'); haptic('tap'); }
      if (before && before.phase === 'judge' && view.phase === 'result') finished();
      render();
    }

    function finished() {
      const mine = view.scores.find(s => s[2]);
      const top = view.scores.length ? view.scores[0][1] : 0;
      if (mine && top > 0 && mine[1] === top) { sound('win'); celebrate(); }
      setTimeout(() => refreshProfile(false), 800);
    }

    function showTimer() {
      if (!timerEl || !view) return;
      const s = view.deadline;
      timerEl.textContent = s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : '';
      timerEl.classList.toggle('low', s > 0 && s <= 15);
      if (s <= 2 && view.phase === 'draw' && !view.drawn && pad && !pad.empty() && !sent) submitDrawing();
      if (s <= 2 && view.phase === 'guess' && !view.guessed && !sent) submitGuesses();
    }

    function head(text) {
      const row = el('div', 'online-head');
      row.appendChild(el('span', 'me', text));
      timerEl = el('span', 'online-timer');
      row.appendChild(timerEl);
      box.appendChild(row);
      statusEl = el('div', 'status');
      box.appendChild(statusEl);
    }

    function waiting() {
      const left = view.players.filter(p => !p.done).length;
      return `${trText('Ждём остальных')}: ${left}`;
    }

    function render() {
      const key = view.code + view.round + view.phase;
      if (key === built && (view.phase === 'draw' || view.phase === 'guess')) {
        statusEl.textContent = (view.phase === 'draw' ? view.drawn : view.guessed) ? waiting() : statusEl.textContent;
        if (view.phase === 'draw' && view.drawn && pad) renderDrawn();
        if (view.phase === 'guess' && view.guessed) renderGuessed();
        return showTimer();
      }
      built = key;
      sent = false;
      box.innerHTML = '';
      pad = null;
      guessInputs = {};
      ({ lobby: renderLobby, draw: renderDraw, guess: renderGuess, judge: renderJudge, result: renderResult })[view.phase]();
      showTimer();
    }

    /* ---- без комнаты ---- */
    function renderIdle() {
      box.innerHTML = '';
      const lead = el('div', 'online-lobby');
      lead.appendChild(el('div', 'online-lead', 'Нарисуй и угадай'));
      lead.appendChild(el('div', 'hint', 'От 2 до 6 игроков. Каждый получает свою тему и 5 минут на рисунок, потом все угадывают чужие. Кто ближе — тому балл.'));
      box.appendChild(lead);
      box.appendChild(button('Создать комнату', 'btn wide', () => send('create')));
      const input = el('input', 'input draw-code-input');
      input.maxLength = 5;
      input.placeholder = trText('Код комнаты');
      input.autocapitalize = 'characters';
      box.appendChild(input);
      box.appendChild(button('Войти по коду', 'btn wide secondary', () => {
        if (input.value.trim()) send('join', { code: input.value.trim() });
      }));
    }

    function playerList(mark) {
      const list = el('div', 'draw-players');
      view.players.forEach(p => {
        const row = el('div', 'draw-player' + (p.seat === view.me ? ' me' : ''));
        row.appendChild(el('span', null, (p.host ? '👑 ' : '') + p.name));
        if (mark) row.appendChild(el('span', 'draw-mark', mark(p)));
        list.appendChild(row);
      });
      box.appendChild(list);
    }

    function leaveButton() {
      box.appendChild(button('Выйти из комнаты', 'btn wide ghost', () => send('leave')));
    }

    function renderLobby() {
      const lead = el('div', 'online-lobby');
      lead.appendChild(el('div', 'online-code', view.code));
      lead.appendChild(el('div', 'online-lead', `${trText('Игроков')}: ${view.players.length}/6`));
      lead.appendChild(el('div', 'hint', view.host ? 'Позовите друзей и начните, когда все соберутся' : 'Ждём, пока создатель комнаты начнёт игру'));
      box.appendChild(lead);
      playerList();
      box.appendChild(button('Позвать друзей', 'btn wide secondary', () => {
        const link = `https://t.me/${CFG.bot_username}?startapp=draw_${view.code}`;
        openLink('https://t.me/share/url?url=' + encodeURIComponent(link) + '&text=' + encodeURIComponent(trText('Порисуем? Угадай, что я нарисовал')));
      }));
      if (view.host) {
        const start = button('Начать', 'btn wide', () => send('start'));
        start.disabled = view.players.length < 2;
        box.appendChild(start);
      }
      leaveButton();
    }

    /* ---- рисуем ---- */
    async function submitDrawing() {
      if (sent || !pad || pad.empty()) return;
      sent = true;
      if (!await send('draw', { pic: pad.picture() })) sent = false;
    }

    function renderDraw() {
      head(trText('Ваша тема'));
      const theme = el('div', 'draw-theme', view.theme);
      box.insertBefore(theme, statusEl);
      if (view.drawn) return renderDrawn();
      statusEl.textContent = 'Нарисуйте тему, не подписывая её словами';
      pad = drawPad(box);
      box.appendChild(button('Готово', 'btn wide', () => {
        if (pad.empty()) return toast('Сначала нарисуйте что-нибудь');
        submitDrawing();
      }));
    }

    function renderDrawn() {
      box.querySelectorAll('.draw-canvas, .draw-tools, .draw-players, .btn').forEach(n => n.remove());
      pad = null;
      statusEl.textContent = waiting();
      playerList(p => p.done ? '✅' : '✏️');
    }

    /* ---- угадываем ---- */
    async function submitGuesses() {
      if (sent) return;
      sent = true;
      const guesses = {};
      Object.entries(guessInputs).forEach(([seat, input]) => { if (input.value.trim()) guesses[seat] = input.value.trim(); });
      if (!await send('guess', { guesses })) sent = false;
    }

    function renderGuess() {
      head(trText('Что здесь нарисовано?'));
      if (view.guessed) return renderGuessed();
      statusEl.textContent = 'Напишите догадку под каждым рисунком';
      const authors = Object.fromEntries(view.players.map(p => [p.seat, p.name]));
      Object.keys(pics).map(Number).filter(seat => seat !== view.me).forEach(seat => {
        const card = el('div', 'draw-card');
        const img = el('img', 'draw-pic');
        img.src = pics[seat];
        card.appendChild(img);
        if (authors[seat]) card.appendChild(el('div', 'hint', `${trText('Рисовал(а)')} ${authors[seat]}`));
        const input = el('input', 'input');
        input.maxLength = 40;
        input.placeholder = trText('Ваша догадка');
        card.appendChild(input);
        guessInputs[seat] = input;
        box.appendChild(card);
      });
      box.appendChild(button('Отправить ответы', 'btn wide', submitGuesses));
    }

    function renderGuessed() {
      box.querySelectorAll('.draw-card, .draw-players, .btn').forEach(n => n.remove());
      guessInputs = {};
      statusEl.textContent = waiting();
      playerList(p => p.done ? '✅' : '🤔');
    }

    function renderJudge() {
      const lead = el('div', 'online-lobby');
      lead.appendChild(el('div', 'spinner'));
      lead.appendChild(el('div', 'online-lead', 'Считаем баллы'));
      lead.appendChild(el('div', 'hint', 'Сверяем догадки с темами'));
      box.appendChild(lead);
    }

    /* ---- итоги ---- */
    function renderResult() {
      head(trText('Итоги'));
      const top = view.scores.length ? view.scores[0][1] : 0;
      statusEl.textContent = top ? '🏆 ' + view.scores.filter(s => s[1] === top).map(s => s[0]).join(', ') : 'Баллов никто не набрал';
      const scores = el('div', 'draw-players');
      view.scores.forEach(([name, points, me], i) => {
        const row = el('div', 'draw-player' + (me ? ' me' : ''));
        row.appendChild(el('span', null, (i === 0 && points ? '🏆 ' : '') + name));
        row.appendChild(el('b', null, String(points)));
        scores.appendChild(row);
      });
      box.appendChild(scores);
      if (!view.results.length) hintLine(box, 'Никто не успел нарисовать — попробуйте ещё раз');
      view.results.forEach(r => {
        const card = el('div', 'draw-card');
        if (pics[r.seat]) {
          const img = el('img', 'draw-pic');
          img.src = pics[r.seat];
          card.appendChild(img);
        }
        card.appendChild(el('div', 'draw-answer', `${r.name}: «${r.theme}»${r.guessed ? ' · +1' : ''}`));
        if (!r.guesses.length) card.appendChild(el('div', 'hint', 'Никто не угадывал'));
        r.guesses.forEach(g => {
          const row = el('div', 'draw-guess' + (g.point ? ' best' : '') + (g.me ? ' me' : ''));
          row.appendChild(el('span', null, `${g.name}: ${g.text}`));
          row.appendChild(el('span', 'draw-mark', g.score >= 50 ? `${g.score}%${g.point ? ' · +1' : ''}` : trText('мимо')));
          card.appendChild(row);
        });
        box.appendChild(card);
      });
      hintLine(box, 'Балл получает самая близкая догадка, а художник — если его рисунок угадали');
      if (view.host) box.appendChild(button('Ещё раунд', 'btn wide', () => send('start')));
      else hintLine(box, 'Новый раунд начнёт создатель комнаты');
      leaveButton();
    }

    (async () => {
      try {
        const res = await call('poll');
        if (joinCode && (res.status !== 'room' || res.room.code !== joinCode.toUpperCase())) {
          try { apply(await call('join', { code: joinCode })); }
          catch (e) { toast(e.message); apply(res); }
        } else apply(res);
      } catch (e) {
        box.appendChild(el('div', 'hint', e.message));
      }
      schedule(1000);
      tick = setInterval(() => {
        if (view && view.deadline > 0) { view.deadline -= 1; showTimer(); }
      }, 1000);
    })();

    return () => {
      alive = false;
      clearTimeout(timer);
      clearInterval(tick);
    };
  });
}

/* ---------- подписка на канал ---------- */

function subscriptionInfo() {
  const info = PROFILE && PROFILE.subscription;
  return info && info.required ? info : null;
}

function subscriptionBlocks() {
  return !!subscriptionInfo();
}

/** Закрывает игру заглушкой, если нужна подписка или идут тех. работы. */
function showLock() {
  if (subscriptionBlocks()) {
    showSubscribe();
    return true;
  }
  if (maintenanceBlocks()) {
    showMaintenance();
    return true;
  }
  return false;
}

function showSubscribe() {
  subscribeShown = true;
  openScreen('Почти готово', false, root => buildSubscribe(root));
}

function syncSubscription(manual) {
  if (subscriptionBlocks()) {
    if (manual || (!subscribeShown && !inGame)) showSubscribe();
    if (manual) toast('Подписка пока не видна — подпишитесь и нажмите ещё раз', 2600);
  } else if (subscribeShown) {
    subscribeShown = false;
    toast('Подписка есть — приятной игры!', 2400);
    openTab('games');
  }
}

function buildSubscribe(root) {
  const info = subscriptionInfo() || {};
  const box = el('div', 'maint');
  box.appendChild(cover(null, '📣'));
  box.appendChild(el('h1', null, 'Подпишитесь на канал'));
  box.appendChild(el('p', null,
    'Все игры бесплатные — мы просим только подписаться на наш канал. ' +
    'Там новости, ивенты и розыгрыши.'));
  if (info.channel_url) {
    box.appendChild(button('Подписаться', 'btn wide', () => openLink(info.channel_url)));
  }
  box.appendChild(button('Я подписался — проверить', 'btn wide secondary', () => refreshProfile(true)));
  root.appendChild(box);
}

/* ---------- админка (только владелец, вход по коду) ---------- */

const ADMIN_KEY = 'minigames:admin';
const ADMIN_ERRORS = {
  'code cooldown': 'Код уже отправлен — новый можно запросить через минуту',
  'wrong code': 'Неверный или просроченный код',
  'admin login': 'Сессия закончилась — войдите заново',
  'bad amount': 'Сумма — целое число, не ноль',
  'bad user': 'Не тот пользователь',
  'banner title': 'У баннера должен быть заголовок',
  'bad banner link': 'Ссылка кнопки — https://… или game:игра',
  'bad banner image': 'Не получилось прочитать фото',
  'too many banners': 'Больше 10 баннеров не поместится — удалите старый'
};

function adminToken() {
  try { return sessionStorage.getItem(ADMIN_KEY) || ''; } catch (e) { return ''; }
}

function setAdminToken(token) {
  try { token ? sessionStorage.setItem(ADMIN_KEY, token) : sessionStorage.removeItem(ADMIN_KEY); } catch (e) { /* приватный режим */ }
}

async function adminCall(op, body) {
  try {
    return await action('admin', Object.assign({ op, token: adminToken() }, body || {}));
  } catch (e) {
    const code = Object.keys(ADMIN_ERRORS).find(k => e.message === k);
    if (code === 'admin login') { setAdminToken(''); openAdmin(); }
    throw new Error(code ? ADMIN_ERRORS[code] : e.message);
  }
}

function openAdmin() {
  openScreen('Админка', true, root => (adminToken() ? buildAdmin(root) : buildAdminLogin(root)));
}

function buildAdminLogin(root) {
  const box = el('div', 'panel');
  box.appendChild(el('h2', null, 'Вход в админку'));
  box.appendChild(el('p', 'hint', 'Код придёт в консоль хостинга и на почту, если она настроена. Он действует 5 минут.'));
  const status = el('div', 'hint', '');
  const input = el('input', 'input');
  input.inputMode = 'numeric';
  input.maxLength = 6;
  input.placeholder = '000000';
  box.appendChild(button('Получить код', 'btn wide', async () => {
    try {
      const out = await adminCall('request_code');
      status.textContent = out.email ? 'Код отправлен в консоль и на почту' : 'Код отправлен в консоль хостинга';
      input.focus();
    } catch (e) { status.textContent = e.message; }
  }));
  box.appendChild(field('Код', input));
  box.appendChild(button('Войти', 'btn wide secondary', async () => {
    try {
      const out = await adminCall('verify', { code: input.value });
      setAdminToken(out.token);
      haptic('win');
      openAdmin();
    } catch (e) { haptic('lose'); status.textContent = e.message; }
  }));
  box.appendChild(status);
  root.appendChild(box);
}

function adminStat(grid, value, label) {
  const cell = el('div', 'stat');
  cell.appendChild(el('b', null, String(value)));
  cell.appendChild(el('span', null, label));
  grid.appendChild(cell);
}

function buildAdmin(root) {
  const status = el('div', 'hint', 'Загружаю…');
  root.appendChild(status);
  adminCall('summary').then(out => renderAdmin(root, out.summary)).catch(e => { status.textContent = e.message; });
}

function renderAdmin(root, sum) {
  root.innerHTML = '';
  const panel = el('div', 'panel');
  const grid = el('div', 'stat-row');
  adminStat(grid, sum.users, 'игроков');
  adminStat(grid, sum.active_day, 'играли за сутки');
  adminStat(grid, sum.active_week, 'за неделю');
  adminStat(grid, sum.games, 'партий всего');
  adminStat(grid, sum.live_games, 'партий сейчас');
  adminStat(grid, sum.coins, 'монет у игроков');
  adminStat(grid, sum.banned, 'в бане');
  adminStat(grid, sum.ideas_new, 'новых идей');
  panel.appendChild(grid);
  const biz = sum.business || {};
  panel.appendChild(el('p', 'hint', `Автоматизацию подключали: ${biz.total || 0}, подключено сейчас: ${biz.connected || 0}`));
  panel.appendChild(el('p', 'hint', `Напоминали за неделю: ${sum.reminded}, после этого сыграли: ${sum.returned}`));
  root.appendChild(panel);

  sectionTitle(root, sum.maintenance ? 'Идут тех. работы' : 'Бот работает');
  const mnt = el('div', 'panel');
  const note = textInput('input', sum.maintenance_note, 'Текст для игроков, например «Вернёмся к 18:00»', 500, () => {});
  mnt.appendChild(field('Текст на заглушке', note));
  mnt.appendChild(button('Сохранить текст', 'btn wide secondary', () =>
    adminCall('maintenance', { note: note.value }).then(out => { toast('Сохранено'); renderAdmin(root, out.summary); }).catch(e => toast(e.message))));
  mnt.appendChild(button(sum.maintenance ? 'Завершить тех. работы' : 'Начать тех. работы', 'btn wide', () => {
    if (!sum.maintenance && !confirm('Начать тех. работы? Новые партии закроются, начатые доиграются.')) return;
    adminCall('maintenance', { active: !sum.maintenance }).then(out => renderAdmin(root, out.summary)).catch(e => toast(e.message));
  }));
  root.appendChild(mnt);

  sectionTitle(root, 'Баннеры при входе', 'Всплывают, когда игрок открывает приложение');
  const promo = el('div', 'panel');
  sum.banners.forEach(item => promo.appendChild(adminBannerRow(item)));
  if (!sum.banners.length) promo.appendChild(el('div', 'hint', 'Баннеров пока нет'));
  promo.appendChild(button('Новый баннер', 'btn wide', () => openBannerEditor({})));
  root.appendChild(promo);

  sectionTitle(root, 'Игроки', 'ID, имя или @username');
  const search = el('div', 'panel');
  const query = textInput('input', '', 'Например, 123456789 или Максим', 64, () => {});
  const results = el('div', 'list');
  search.appendChild(field('Найти', query));
  search.appendChild(button('Искать', 'btn wide secondary', () =>
    adminCall('find', { query: query.value }).then(out => {
      results.innerHTML = '';
      if (!out.users.length) results.appendChild(el('div', 'hint', 'Никого не нашлось'));
      out.users.forEach(user => results.appendChild(adminUserCard(user)));
    }).catch(e => toast(e.message))));
  search.appendChild(results);
  root.appendChild(search);

  root.appendChild(button('Выйти из админки', 'btn wide secondary', () => {
    adminCall('logout').catch(() => {}).finally(() => { setAdminToken(''); goHome(); });
  }));
}

function adminUserCard(user) {
  const card = el('div', 'panel');
  card.appendChild(el('b', null, `${user.name} · ${user.id}`));
  card.appendChild(el('div', 'hint', `🪙 ${user.coins} · партий ${user.games}` +
    (user.banned ? ` · ⛔ в бане${user.ban_reason ? ': ' + user.ban_reason : ''}` : '') +
    (user.last_game_at ? ` · играл ${user.last_game_at}` : '')));
  const amount = textInput('input', '', 'Сколько монет: 100 или -100', 9, () => {});
  amount.inputMode = 'numeric';
  card.appendChild(field('Монеты', amount));
  card.appendChild(button('Изменить баланс', 'btn wide secondary', () =>
    adminCall('coins', { user: user.id, delta: amount.value }).then(out => card.replaceWith(adminUserCard(out.user)))
      .catch(e => toast(e.message))));
  card.appendChild(button(user.banned ? 'Разбанить' : 'Забанить', 'btn wide secondary', () => {
    const reason = user.banned ? '' : (prompt('Причина бана') || '');
    adminCall('ban', { user: user.id, banned: !user.banned, reason })
      .then(out => card.replaceWith(adminUserCard(out.user))).catch(e => toast(e.message));
  }));
  return card;
}

/* ---------- баннеры при входе ---------- */

const BANNERS_SEEN_KEY = 'minigames:banners-seen';

function adminBannerRow(item) {
  const row = el('div', 'banner-row');
  row.appendChild(el('b', null, (item.active ? '🟢 ' : '⚪ ') + item.title));
  row.appendChild(el('div', 'hint', (item.once ? 'Один раз' : 'При каждом входе') +
    (item.image ? ' · с фото' : '') + ' · кнопок: ' + item.buttons.length));
  const actions = el('div', 'row-actions');
  actions.appendChild(button('Изменить', 'btn secondary', () => openBannerEditor(item)));
  actions.appendChild(button('Показать', 'btn secondary', () => bannerPopup(item)));
  actions.appendChild(button('Удалить', 'btn secondary', () => {
    if (confirm('Удалить баннер «' + item.title + '»?')) adminCall('banner_delete', { id: item.id }).then(openAdmin).catch(e => toast(e.message));
  }));
  row.appendChild(actions);
  return row;
}

function shrinkImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 1280 / Math.max(img.width, img.height));
      const canvas = el('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const g = canvas.getContext('2d');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(img.src);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => reject(new Error('Не получилось открыть фото'));
    img.src = URL.createObjectURL(file);
  });
}

function checkRow(label, value, onChange) {
  const wrap = el('label', 'check');
  const box = el('input');
  box.type = 'checkbox';
  box.checked = value;
  box.addEventListener('change', () => onChange(box.checked));
  wrap.appendChild(box);
  wrap.appendChild(el('span', null, label));
  return wrap;
}

function openBannerEditor(item) {
  openScreen(item.id ? 'Баннер' : 'Новый баннер', true, root => buildBannerEditor(root, item));
}

function buildBannerEditor(root, item) {
  const draft = {
    id: item.id || '', title: item.title || '', text: item.text || '',
    buttons: (item.buttons || []).map(b => Object.assign({}, b)),
    active: item.active !== false, once: item.once !== false, image: '', drop_image: false
  };
  let preview = item.image || '';
  const box = el('div', 'panel');
  box.appendChild(field('Заголовок', textInput('input', draft.title, 'Новая игра — QBlocks!', 80, v => { draft.title = v; })));
  box.appendChild(field('Описание', textInput('textarea', draft.text, 'Пара строк о том, что нового', 1000, v => { draft.text = v; })));

  const photo = el('div', 'field');
  const file = el('input');
  file.type = 'file';
  file.accept = 'image/*';
  file.hidden = true;
  function renderPhoto() {
    photo.replaceChildren(el('span', 'field-label', 'Фото'), file);
    if (preview) {
      const img = el('img', 'promo-image');
      img.src = preview;
      photo.appendChild(img);
    }
    photo.appendChild(button(preview ? 'Заменить фото' : 'Добавить фото', 'btn wide secondary', () => file.click()));
    if (preview) photo.appendChild(button('Убрать фото', 'btn wide secondary', () => {
      Object.assign(draft, { image: '', drop_image: true });
      preview = '';
      renderPhoto();
    }));
  }
  file.addEventListener('change', () => {
    if (!file.files[0]) return;
    shrinkImage(file.files[0]).then(data => {
      Object.assign(draft, { image: data, drop_image: false });
      preview = data;
      renderPhoto();
    }).catch(e => toast(e.message));
  });
  renderPhoto();
  box.appendChild(photo);

  const links = el('div', 'field');
  const games = el('datalist');
  games.id = 'banner-games';
  CFG.games.forEach(([key, name]) => {
    const option = el('option');
    option.value = 'game:' + key;
    option.label = name;
    games.appendChild(option);
  });
  function renderLinks() {
    links.replaceChildren(el('span', 'field-label', 'Кнопки'), games);
    draft.buttons.forEach((b, i) => {
      const row = el('div', 'banner-link');
      row.appendChild(textInput('input', b.text, 'Текст кнопки', 32, v => { b.text = v; }));
      const url = textInput('input', b.url, 'https://t.me/… или game:blocks', 256, v => { b.url = v; });
      url.setAttribute('list', 'banner-games');
      row.appendChild(url);
      row.appendChild(button('✕', 'btn secondary', () => { draft.buttons.splice(i, 1); renderLinks(); }));
      links.appendChild(row);
    });
    if (draft.buttons.length < 3) links.appendChild(button('Добавить кнопку', 'btn wide secondary', () => {
      draft.buttons.push({ text: '', url: '' });
      renderLinks();
    }));
    links.appendChild(el('span', 'field-hint', 'Ссылка https://… или game:ключ — откроет игру в приложении'));
  }
  renderLinks();
  box.appendChild(links);

  box.appendChild(checkRow('Показывать игрокам', draft.active, v => { draft.active = v; }));
  box.appendChild(checkRow('Только один раз', draft.once, v => { draft.once = v; }));
  root.appendChild(box);

  root.appendChild(button('Предпросмотр', 'btn wide secondary', () =>
    bannerPopup(Object.assign({}, draft, { image: preview, buttons: draft.buttons.filter(b => b.text.trim()) }))));
  root.appendChild(button('Сохранить', 'btn wide', () =>
    adminCall('banner_save', draft).then(() => { toast('Сохранено'); openAdmin(); }).catch(e => toast(e.message))));
}

function bannerLink(url) {
  if (!url.startsWith('game:')) return openLink(url);
  const meta = CFG.games.find(g => g[0] === url.slice(5));
  if (meta) openGame(meta[0], meta[1]);
}

/** Окно поверх приложения: фото, заголовок, текст, кнопки и «Закрыть». */
function bannerPopup(item, onClose) {
  const shade = el('div', 'promo-shade');
  const card = el('div', 'promo');
  const close = () => { shade.remove(); if (onClose) onClose(); };
  if (item.image) {
    const img = el('img', 'promo-image');
    img.src = item.image;
    img.alt = '';
    card.appendChild(img);
  }
  card.appendChild(el('h2', null, item.title));
  if (item.text) card.appendChild(el('p', null, item.text));
  item.buttons.forEach(b => card.appendChild(button(b.text, 'btn wide', () => { shade.remove(); bannerLink(b.url); })));
  card.appendChild(button('Закрыть', 'btn wide secondary', close));
  shade.addEventListener('click', event => { if (event.target === shade) close(); });
  shade.appendChild(card);
  document.body.appendChild(shade);
}

function showStartBanners() {
  let seen = [];
  try { seen = JSON.parse(localStorage.getItem(BANNERS_SEEN_KEY) || '[]'); } catch (e) { /* приватный режим */ }
  const queue = ((PROFILE && PROFILE.banners) || []).filter(b => !b.once || !seen.includes(b.id));
  if (!queue.length) return;
  try { localStorage.setItem(BANNERS_SEEN_KEY, JSON.stringify(seen.concat(queue.map(b => b.id)).slice(-50))); } catch (e) { /* приватный режим */ }
  (function next() { if (queue.length) bannerPopup(queue.shift(), next); })();
}

/* ---------- технические работы ---------- */

function maintenanceInfo() {
  const info = PROFILE && PROFILE.maintenance;
  return info && info.active ? info : null;
}

/** Админы бота во время тех. работ играют как обычно — им видна только плашка. */
function maintenanceBlocks() {
  const info = maintenanceInfo();
  return !!(info && !info.admin);
}

function showMaintenance() {
  maintenanceShown = true;
  openScreen('Скоро вернёмся', false, root => buildMaintenance(root));
}

/** Сверяет экран с сервером: начатую партию не прерываем, заглушка ждёт выхода из неё. */
function syncMaintenance(manual) {
  if (subscriptionBlocks()) return;          // сначала подписка, потом всё остальное
  const blocked = maintenanceBlocks();
  if (blocked) {
    if (manual || (!maintenanceShown && !inGame)) showMaintenance();
    if (manual) toast('Пока ещё работаем — загляните чуть позже', 2400);
  } else if (maintenanceShown) {
    maintenanceShown = false;
    toast('Мы снова работаем — приятной игры!', 2600);
    openTab('games');
  }
}

async function refreshProfile(manual) {
  try {
    setCoins(await api('/api/profile', {}));
  } catch (e) {
    if (manual) toast(e.message);
    return;
  }
  if (manual) {
    syncSubscription(true);
    syncMaintenance(true);
  }
}

function openLink(url) {
  try {
    if (tg && tg.openTelegramLink && /^https:\/\/t\.me\//.test(url)) {
      tg.openTelegramLink(url);
      return;
    }
    if (tg && tg.openLink) {
      tg.openLink(url);
      return;
    }
  } catch (e) { /* старый клиент */ }
  window.open(url, '_blank');
}

function buildMaintenance(root) {
  const info = maintenanceInfo() || {};
  const box = el('div', 'maint');
  box.appendChild(cover(null, '🛠'));
  box.appendChild(el('h1', null, 'Мы на технических работах'));
  box.appendChild(el('p', null,
    'Ненадолго закрылись, чтобы сделать игры ещё лучше. Новую партию сейчас не начать, ' +
    'а если вы были в середине игры в чате — её можно спокойно доиграть.'));
  if (info.note) {
    const note = el('div', 'maint-note');
    note.appendChild(el('span', null, '💬'));
    note.appendChild(el('span', null, info.note));
    box.appendChild(note);
  }
  box.appendChild(el('p', null, 'Когда всё будет готово, расскажем в канале — загляните, чтобы не пропустить.'));
  if (info.channel_url) {
    box.appendChild(button('Следить за новостями', 'btn wide', () => openLink(info.channel_url)));
  }
  box.appendChild(button('Проверить ещё раз', 'btn wide secondary', () => refreshProfile(true)));
  box.appendChild(el('div', 'maint-foot', 'Спасибо, что ждёте нас'));
  root.appendChild(box);
}

/* ---------- предложить идею ---------- */

const IDEA_DRAFT_KEY = 'minigames:idea-draft';
const IDEA_MAX_SKETCHES = 5;

function loadIdeaDraft() {
  try {
    const draft = JSON.parse(localStorage.getItem(IDEA_DRAFT_KEY) || 'null');
    if (draft && typeof draft === 'object') return draft;
  } catch (e) { /* приватный режим или мусор в хранилище */ }
  return { kind: 'game', title: '', description: '', sketches: [] };
}

function saveIdeaDraft(draft) {
  try { localStorage.setItem(IDEA_DRAFT_KEY, JSON.stringify(draft)); } catch (e) { /* не страшно */ }
}

/** «🪨 Камень | ✂️ Ножницы» по строкам → [['🪨 Камень', '✂️ Ножницы']] */
function parseButtonRows(raw) {
  return String(raw || '').split('\n')
    .map(line => line.split('|').map(label => label.trim()).filter(Boolean).slice(0, 4))
    .filter(row => row.length)
    .slice(0, 5);
}

function field(labelText, control, hint) {
  const wrap = el('label', 'field');
  wrap.appendChild(el('span', 'field-label', labelText));
  wrap.appendChild(control);
  if (hint) wrap.appendChild(el('span', 'field-hint', hint));
  return wrap;
}

function textInput(tag, value, placeholder, maxLength, onInput) {
  const input = el(tag, 'input');
  input.value = value || '';
  input.placeholder = placeholder;
  input.maxLength = maxLength;
  if (tag === 'textarea') input.rows = 4;
  input.addEventListener('input', () => onInput(input.value));
  return input;
}

/** Сообщение в стиле чата Telegram: пузырь с текстом и кнопки под ним. */
function sketchPreview(sketch) {
  const box = el('div', 'tg-preview');
  const bubble = el('div', 'tg-bubble');
  bubble.appendChild(el('div', 'tg-name', '🎮 ' + ((CFG && CFG.bot_username) || 'Мини-игры')));
  bubble.appendChild(el('div', 'tg-text', sketch.text || 'Текст сообщения появится здесь…'));
  box.appendChild(bubble);
  const rows = parseButtonRows(sketch.buttons);
  if (rows.length) {
    const keys = el('div', 'tg-keys');
    rows.forEach(row => {
      const line = el('div', 'tg-key-row');
      row.forEach(label => line.appendChild(el('span', 'tg-key', label)));
      keys.appendChild(line);
    });
    box.appendChild(keys);
  }
  return box;
}

function openIdea() {
  if (showLock()) return;
  openScreen('Предложить идею', true, root => buildIdea(root));
}

/** Подсказки формы под выбранный вид идеи: новая игра или улучшение бота. */
const IDEA_COPY = {
  game: {
    intro: 'Расскажите, во что хотелось бы сыграть',
    title: 'Например: «Морской бой на четверых»',
    description: 'Как играть, сколько игроков, что происходит по кнопкам, за что награда…',
    hint: 'правила, сколько игроков, за что дают монеты',
    sketch: 'Необязательно, но очень помогает: покажите, как игра будет выглядеть в чате'
  },
  update: {
    intro: 'Что сделать в боте удобнее или веселее?',
    title: 'Например: «Показывать баланс после каждой игры»',
    description: 'Что сейчас неудобно или чего не хватает, где именно, как должно стать…',
    hint: 'что не так сейчас и как должно стать',
    sketch: 'Необязательно, но очень помогает: покажите, как сообщение бота будет выглядеть после улучшения'
  }
};

function buildIdea(root) {
  const draft = loadIdeaDraft();
  const save = () => saveIdeaDraft(draft);
  const copy = () => IDEA_COPY[draft.kind] || IDEA_COPY.game;

  const intro = el('div', 'panel idea-intro');
  const introTitle = el('b', null, copy().intro);
  intro.appendChild(introTitle);
  intro.appendChild(el('p', null,
    'Мы читаем каждое предложение. Если идею возьмём в работу — бот напишет вам. ' +
    'Черновик сохраняется сам, можно вернуться к нему позже.'));
  root.appendChild(intro);

  const seg = el('div', 'seg');
  Object.entries(IDEA_KINDS).forEach(([kind, label]) => {
    const b = el('button', 'seg-btn' + (draft.kind === kind ? ' on' : ''), mark(label));
    b.addEventListener('click', () => {
      draft.kind = kind;
      save();
      haptic('tap');
      seg.querySelectorAll('.seg-btn').forEach(x => x.classList.toggle('on', x === b));
      applyCopy();
    });
    seg.appendChild(b);
  });
  root.appendChild(seg);

  const title = textInput('input', draft.title, copy().title, 80, v => { draft.title = v; save(); });
  root.appendChild(field('Название', title));

  const counter = el('span', 'field-hint');
  const updateCounter = () => {
    const n = draft.description.trim().length;
    counter.textContent = n < 20 ? 'Ещё ' + (20 - n) + ' ' + plural(20 - n, 'символ', 'символа', 'символов') + ' — и можно отправлять'
      : n + ' / 3000 · ' + copy().hint;
  };
  const description = textInput('textarea', draft.description, copy().description, 3000,
    v => { draft.description = v; save(); updateCounter(); });
  description.rows = 6;
  const descField = field('Подробное описание', description);
  descField.appendChild(counter);
  updateCounter();
  root.appendChild(descField);

  sectionTitle(root, 'Набросок сообщений', copy().sketch);
  const sketchSub = root.lastChild;

  function applyCopy() {
    introTitle.textContent = copy().intro;
    title.placeholder = copy().title;
    description.placeholder = copy().description;
    sketchSub.textContent = copy().sketch;
    updateCounter();
  }

  const sketchesBox = el('div', 'sketches');
  root.appendChild(sketchesBox);
  const addBtn = button('Добавить набросок', 'btn wide secondary', () => {
    draft.sketches.push({ text: '', buttons: '' });
    save();
    renderSketches();
  });
  root.appendChild(addBtn);

  function renderSketches() {
    sketchesBox.innerHTML = '';
    draft.sketches.forEach((sketch, index) => {
      const card = el('div', 'panel sketch');
      const head = el('div', 'sketch-head');
      head.appendChild(el('b', null, 'Сообщение ' + (index + 1)));
      head.appendChild(button('Убрать', 'btn small secondary', () => {
        draft.sketches.splice(index, 1);
        save();
        renderSketches();
      }));
      card.appendChild(head);
      const preview = el('div');
      const refresh = () => {
        preview.innerHTML = '';
        preview.appendChild(sketchPreview(sketch));
      };
      card.appendChild(field('Текст', textInput('textarea', sketch.text,
        '🪨 Камень, ножницы, бумага!\nВыберите ход:', 1000, v => { sketch.text = v; save(); refresh(); })));
      card.appendChild(field('Кнопки', textInput('textarea', sketch.buttons,
        '🪨 Камень | ✂️ Ножницы | 📄 Бумага', 600, v => { sketch.buttons = v; save(); refresh(); }),
        'Одна строка — один ряд, кнопки в ряду через «|»'));
      card.appendChild(el('div', 'field-label', 'Так увидят игроки'));
      card.appendChild(preview);
      refresh();
      sketchesBox.appendChild(card);
    });
    addBtn.hidden = draft.sketches.length >= IDEA_MAX_SKETCHES;
  }
  renderSketches();

  const send = button('Отправить идею', 'btn wide', async () => {
    send.disabled = true;
    try {
      const payload = {
        kind: draft.kind,
        title: draft.title,
        description: draft.description,
        sketches: draft.sketches
          .filter(sk => (sk.text || '').trim() || (sk.buttons || '').trim())
          .map(sk => ({ text: sk.text, buttons: parseButtonRows(sk.buttons) }))
      };
      const out = await action('idea', payload);
      try { localStorage.removeItem(IDEA_DRAFT_KEY); } catch (e) { /* не страшно */ }
      showIdeaThanks(out);
    } catch (e) {
      haptic('lose');
      toast(e.message, 3200);
      send.disabled = false;
    }
  });
  root.appendChild(send);

  const mine = el('div');
  root.appendChild(mine);
  action('idea', { op: 'mine' }).then(data => {
    if (!data.ideas || !data.ideas.length) return;
    sectionTitle(mine, 'Ваши идеи');
    const list = el('div', 'list');
    data.ideas.forEach(item => {
      const row = el('div', 'list-row');
      row.appendChild(el('span', null, '#' + item.id + ' ' + item.title));
      row.appendChild(el('b', null, mark(IDEA_STATUS[item.status] || '')));
      list.appendChild(row);
    });
    mine.appendChild(list);
  }).catch(() => { /* список — приятная мелочь, без него форма работает */ });
}

function showIdeaThanks(out) {
  openScreen('Спасибо!', true, root => {
    const box = el('div', 'maint');
    box.appendChild(cover(null, '💡'));
    box.appendChild(el('h1', null, 'Идея у команды!'));
    box.appendChild(el('p', null, 'Предложение #' + out.id + ' «' + out.title + '» отправлено. ' +
      'Мы читаем каждое — и если возьмём его в работу, бот обязательно напишет вам.'));
    box.appendChild(button('К играм', 'btn wide', goHome));
    box.appendChild(button('Предложить ещё', 'btn wide secondary', openIdea));
    root.appendChild(box);
  });
  haptic('win');
}

/* ---------- оформление игрока ---------- */

const FRAME_DECOR = {
  gold: ['✨', '✨'], neon: ['⚡', '⚡'], news: ['📰', '📰'],
  web: ['🕸', '🕷'], anniversary: ['🎂', '🎉'], moon: ['🌕', '🦇'],
  snow: ['❄️', '❄️'], garland: ['🎄', '✨']
};

function avatarNode(frame, emoji) {
  const style = frame || (PROFILE && PROFILE.frame) || 'base';
  const wrap = el('div', 'avatar frame-' + style);
  wrap.appendChild(el('span', null, emoji || (PROFILE && PROFILE.avatar) || '🙂'));
  const decor = FRAME_DECOR[style];
  if (decor) {
    wrap.appendChild(el('i', 'decor left', decor[0]));
    wrap.appendChild(el('i', 'decor right', decor[1]));
  }
  return wrap;
}

/* ---------- списки и события ---------- */

function listRow(list, mark, title, text, side, onClick) {
  const row = el(onClick ? 'button' : 'div', 'list-row');
  if (mark) row.appendChild(mark);
  const body = el('span', 'list-body');
  body.appendChild(el('span', null, title));
  if (text) body.appendChild(el('small', null, text));
  row.appendChild(body);
  if (side) row.appendChild(side instanceof Node ? side : el('span', 'list-value', side));
  if (onClick) {
    row.appendChild(icon('chevron-right', 'list-arrow'));
    row.addEventListener('click', () => { haptic('tap'); onClick(); });
  }
  list.appendChild(row);
  return row;
}

function boostButton(boost) {
  const btn = button('Забустить', 'btn small secondary', async () => {
    if (!btn.dataset.sent) {
      btn.dataset.sent = '1';
      btn.textContent = 'Проверить';
      return openLink(boost.url);
    }
    try {
      const out = await action('boost', { op: 'check' });
      setCoins(out.profile);
      toast(out.note, 2600);
      if (out.delta > 0) { haptic('win'); celebrate(); }
      if (out.delta) goHome();
    } catch (e) { toast(e.message); }
  });
  return btn;
}

async function takeGift() {
  try {
    const out = await action('gift', {});
    setCoins(out.profile);
    haptic('win');
    toast(out.granted ? 'Получено: ' + out.reward : 'Подарок уже у вас', 2600);
    goHome();
  } catch (e) { toast(e.message); }
}

function buildEvents(root) {
  const list = el('div', 'list events');
  const info = maintenanceInfo();
  if (info && info.admin) listRow(list, cover(null, '🛠'), 'Идут тех. работы', 'Игроки видят заглушку, вам играть можно');
  const { halloween, anniversary, newyear, year } = (PROFILE && PROFILE.events) || {};
  const boost = PROFILE && PROFILE.boost;
  if (year && year.active && PROFILE.games_total) {
    listRow(list, cover(null, '📊'), `${trText('Итоги')} ${year.year}`, 'Ваши партии, победы и любимая игра', null, openYear);
  }
  if (newyear && newyear.active) {
    listRow(list, cover(null, '🎁'), 'Адвент-календарь',
      newyear.opened_today ? 'Следующая ячейка завтра' : `${trText('Ячейка')} ${newyear.day} ${trText('ещё закрыта')}`, null, openAdvent);
  } else if (newyear && newyear.shop_open) {
    listRow(list, cover(null, '🎁'), 'Новогодняя лавка', 'Работает до 7 января', null, openAdvent);
  }
  if (anniversary && anniversary.gift_available) {
    listRow(list, cover(null, '🎂'), 'Нам 1 год!', 'Монеты и рамка «1 год» в подарок', null, takeGift);
  }
  if (halloween && halloween.active) {
    listRow(list, cover(null, '🎃'), 'Ночь тыкв', 'Тыквы за каждую партию, лавка и общая цель', null, () => openChatCommand('/event'));
  }
  if (boost && boost.count < boost.max) {
    listRow(list, cover(null, '⚡'), `${boost.bonus} 🪙 ${trText('за голос')}`,
      `${trText('Голоса Premium за наш канал')}: ${boost.count} ${trText('из')} ${boost.max}`, boostButton(boost));
  }
  if (!list.children.length) return;
  if (isWinter()) sectionTitle(root, newYearLine());
  root.appendChild(list);
}

function openChatCommand(command) {
  try {
    if (tg && tg.openTelegramLink) {
      tg.openTelegramLink('https://t.me/' + CFG.bot_username + '?start=event');
      return;
    }
  } catch (e) { /* старый клиент */ }
  toast('Напишите боту ' + command, 2600);
}

/* ---------- Новый год: адвент-календарь ---------- */

const ADVENT_ICONS = { coins: 'coins', xp: 'star', trees: 'tree', item: 'gift' };
const ADVENT_ORDINAL = ['', 'Первая', 'Вторая', 'Третья', 'Четвёртая', 'Пятая', 'Шестая', 'Седьмая', 'Восьмая', 'Девятая',
  'Десятая', 'Одиннадцатая', 'Двенадцатая', 'Тринадцатая', 'Четырнадцатая', 'Пятнадцатая', 'Шестнадцатая',
  'Семнадцатая', 'Восемнадцатая', 'Девятнадцатая', 'Двадцатая', 'Двадцать первая', 'Двадцать вторая',
  'Двадцать третья', 'Двадцать четвёртая', 'Последняя'];

/** Крупные снежинки ближе и падают быстрее мелких. */
function snowLayer(root) {
  const layer = el('div', 'snow');
  if (!REDUCED_MOTION) {
    for (let i = 0; i < 28; i++) {
      const near = Math.random(), star = i % 5 === 0;
      const flake = star ? icon('snowflake') : el('i');
      flake.style.left = Math.random() * 100 + '%';
      if (star) flake.style.fontSize = (9 + near * 7) + 'px';
      else flake.style.width = flake.style.height = (2 + near * 4) + 'px';
      flake.style.setProperty('--drift', (Math.random() * 80 - 30) + 'px');
      flake.style.animationDuration = (16 - near * 8) + 's';
      flake.style.animationDelay = (-Math.random() * 16) + 's';
      flake.style.opacity = 0.35 + near * 0.45;
      layer.appendChild(flake);
    }
  }
  root.appendChild(layer);
}

function openAdvent() {
  if (showLock()) return;
  openScreen('Календарь', true, root => {
    if (SETTINGS.winter) snowLayer(root);
    const box = el('div', 'advent');
    root.appendChild(box);
    box.appendChild(el('div', 'hint', 'Секунду…'));
    let busy = false, prize = null;

    async function load(op, extra) {
      if (busy) return null;
      busy = true;
      try {
        const data = await action('newyear', Object.assign({ op: op || 'view' }, extra || {}));
        setCoins(data.profile);
        render(data);
        return data;
      } catch (e) {
        haptic('lose');
        toast(e.message);
        return null;
      } finally {
        busy = false;
      }
    }

    function render(data) {
      box.innerHTML = '';
      const head = el('div', 'advent-head');
      const balance = el('div', 'advent-balance');
      balance.appendChild(el('b', null, String(data.trees)));
      balance.appendChild(el('span', null, '🎄 ' + trText('ёлочек')));
      head.appendChild(balance);
      head.appendChild(el('span', 'advent-count', `${trText('открыто')} ${data.count} ${trText('из')} 25`));
      box.appendChild(head);
      if (prize) box.appendChild(prize);

      const before = !data.active && !data.cells.some(c => c.state !== 'locked');
      if (before) box.appendChild(el('div', 'advent-note', `${trText('Откроется')} ${data.cells[0].date}`));

      const grid = el('div', 'advent-grid');
      data.cells.forEach(cell => {
        const node = el('button', 'adv-cell ' + cell.state + (cell.day === 25 ? ' final' : ''));
        node.appendChild(el('span', 'adv-num', String(cell.day)));
        if (cell.state === 'opened') node.appendChild(icon(ADVENT_ICONS[cell.kind] || 'gift', 'adv-icon'));
        else if (cell.state === 'today') node.appendChild(el('span', 'adv-sub', 'сегодня'));
        else if (cell.state === 'locked') node.appendChild(el('span', 'adv-sub', cell.date));
        node.addEventListener('click', () => tap(cell, node));
        grid.appendChild(node);
      });
      box.appendChild(grid);

      box.appendChild(el('p', 'advent-text',
        `${trText('Одна ячейка в день, пропущенная сгорает. В последней, 1 января')}: ${data.final}. ` +
        `${trText('Откроете')} ${data.title_cells} — ${trText('получите титул')} «${data.title}».`));

      if (data.shop_open) {
        sectionTitle(box, 'Обмен', `${data.rate[0]} 🎄 = ${data.rate[1]} 🪙`);
        const row = el('div', 'chips');
        const all = Math.floor(data.trees / data.rate[0]);
        [1, 5, 10, all > 10 ? all : 0].filter(Boolean).forEach(packs => {
          const chip = button(`${packs * data.rate[0]} 🎄 → ${packs * data.rate[1]} 🪙`, 'chip', async () => {
            const out = await load('exchange', { packs });
            if (out && out.coins) { haptic('win'); sound('coin'); toast('+' + out.coins + ' 🪙'); }
          });
          chip.disabled = packs > all;
          row.appendChild(chip);
        });
        box.appendChild(row);
        box.appendChild(button('Новогодняя лавка', 'btn wide secondary', () => openTab('shop')));
      }
    }

    async function tap(cell, node) {
      if (cell.state === 'opened') return toast(cell.reward, 2200);
      if (cell.state === 'missed') return toast('Эта ячейка сгорела');
      if (cell.state === 'locked') return toast(`${trText('Откроется')} ${cell.date}`);
      node.classList.add('opening');
      prize = null;
      haptic('tap');
      await sleep(REDUCED_MOTION ? 0 : 450);
      const out = await load('open');
      if (!out || !out.opened) return;
      sound(out.opened.day === 25 ? 'win' : 'coin');
      if (out.opened.day === 25) celebrate();
      prize = el('div', 'advent-prize');
      prize.appendChild(icon(ADVENT_ICONS[Object.keys(out.opened.reward)[0]] || 'gift', 'advent-prize-icon'));
      const text = el('div');
      text.appendChild(el('span', 'hint', trText(`${ADVENT_ORDINAL[out.opened.day]} ячейка`)));
      text.appendChild(el('b', null, out.opened.text));
      prize.appendChild(text);
      box.insertBefore(prize, box.children[1]);
      replay(prize, 'pop');
    }

    load('view');
  });
}

/* ---------- итоги года ---------- */

const YEAR_TYPES = {
  arcade: ['gamepad', 'Рекордсмен', 'Вам не нужен соперник, чтобы выложиться: аркады и головоломки забрали больше всего партий.'],
  luck: ['dice', 'Любимчик удачи', 'Слоты, плинко и ракетка. Вы знаете, что шансы так себе, и всё равно жмёте.'],
  cards: ['heart', 'Картёжник', 'За карточным столом вас видели чаще, чем где-либо ещё.'],
  duel: ['khanda', 'Гроза ботов', 'Больше всего партий вы сыграли против бота. Он просит передышку.'],
  quiz: ['brain', 'Знаток', 'Вопросы и ответы заняли у вас больше партий, чем любые другие игры.'],
  social: ['users', 'Душа компании', 'Вы чаще всего играли с живыми людьми: дуэли, комнаты и пати.']
};

function openYear() {
  if (showLock()) return;
  openScreen('Итоги', true, root => {
    root.appendChild(el('div', 'spinner year-wait'));
    action('year', { op: 'view' }).then(data => {
      root.innerHTML = '';
      data.games ? yearSlides(root, data) : yearEmpty(root);
    }).catch(e => {
      root.innerHTML = '';
      hintLine(root, e.message);
    });
  });
}

function yearEmpty(root) {
  const box = el('div', 'online-lobby');
  box.appendChild(el('div', 'online-lead', 'Пока нечего подводить'));
  box.appendChild(el('div', 'hint', 'Сыграйте хотя бы одну партию, и здесь появятся ваши итоги.'));
  root.appendChild(box);
  root.appendChild(button('К играм', 'btn wide', goHome));
}

function yearSlides(root, d) {
  const num = n => Number(n).toLocaleString('ru-RU');
  const games = n => plural(n, 'партия', 'партии', 'партий');
  const line = (slide, text) => slide.appendChild(el('p', 'year-text', text));
  const big = (slide, value, label) => {
    slide.appendChild(el('div', 'year-big' + (num(value).length > 5 ? ' long' : ''), num(value)));
    slide.appendChild(el('div', 'year-label', label));
  };
  const facts = (slide, rows) => {
    const list = el('div', 'year-facts');
    rows.filter(([value]) => value).forEach(([value, label]) => {
      const row = el('div');
      row.appendChild(el('b', null, String(value)));
      row.appendChild(el('span', null, label));
      list.appendChild(row);
    });
    slide.appendChild(list);
  };
  const { pumpkins, cells, level } = d.events;
  const type = YEAR_TYPES[d.type];

  const slides = [
    ['#f2b84b', true, s => {
      s.appendChild(el('div', 'year-label', d.name));
      s.appendChild(el('div', 'year-big', String(d.year)));
      line(s, 'Посмотрим, каким он у вас получился.');
      if (d.year === 2026) s.appendChild(el('div', 'year-note', 'Считаем всё, что вы наиграли с запуска бота'));
    }],
    ['#3fbf87', true, s => {
      big(s, d.games, trText(games(d.games)));
      if (d.ahead < 50) return line(s, 'Хорошее начало');
      line(s, `${trText('Больше, чем у')} ${d.ahead}% ${trText('других игроков')}`);
      line(s, `${trText('Место в общем рейтинге')}: ${num(d.rank)} ${trText('из')} ${num(d.players)}`);
    }],
    ['#ff7a6b', d.top.length, s => {
      s.appendChild(el('div', 'year-label', 'Любимая игра'));
      s.appendChild(cover(d.top[0].key));
      s.appendChild(el('div', 'year-title', d.top[0].title));
      facts(s, d.top.map(g => [num(g.played), g.title]));
    }],
    ['#4ea3f0', d.wins, s => {
      big(s, d.wins, trText(plural(d.wins, 'победа', 'победы', 'побед')));
      facts(s, [[d.winrate + '%', 'доля побед'], [num(d.losses), plural(d.losses, 'поражение', 'поражения', 'поражений')],
        [num(d.draws), plural(d.draws, 'ничья', 'ничьи', 'ничьих')]]);
    }],
    ['#21c0c9', d.best_streak > 1, s => {
      big(s, d.best_streak, `${trText(plural(d.best_streak, 'день', 'дня', 'дней'))} ${trText('подряд')}`);
      line(s, 'Ваша самая длинная серия');
      facts(s, [[d.kinds, plural(d.kinds, 'игру попробовали', 'разные игры попробовали', 'разных игр попробовали')], [`${d.achievements}/${d.achievements_total}`, 'достижений открыто']]);
    }],
    ['#ff8fb3', pumpkins || cells || level, s => {
      s.appendChild(el('div', 'year-title', 'Праздники вы не пропустили'));
      facts(s, [[pumpkins && num(pumpkins), plural(pumpkins, 'тыква собрана на Хеллоуин', 'тыквы собраны на Хеллоуин', 'тыкв собрано на Хеллоуин')],
        [cells, plural(cells, 'ячейка календаря открыта', 'ячейки календаря открыты', 'ячеек календаря открыто')], [level, 'уровень сезонного пропуска']]);
    }],
    ['#8b7bf0', type, s => {
      s.appendChild(el('div', 'year-label', 'Ваш характер'));
      s.appendChild(icon(type[0], 'year-icon'));
      s.appendChild(el('div', 'year-title', type[1]));
      line(s, type[2]);
    }],
    ['#f2b84b', d.all.games > d.games, s => {
      s.appendChild(el('div', 'year-label', 'А все вместе мы сыграли'));
      big(s, d.all.games, trText(games(d.all.games)));
      if (d.all.favorite) line(s, `${trText('Чаще всего выбирали')}: ${d.all.favorite}`);
    }],
    ['#3fbf87', true, s => {
      s.appendChild(el('div', 'year-title', 'Спасибо, что играете с нами'));
      facts(s, [[num(d.games), games(d.games)], [d.wins && num(d.wins), plural(d.wins, 'победа', 'победы', 'побед')], [d.top[0] && d.top[0].title, 'любимая игра']]);
      const actions = el('div', 'year-actions');
      actions.appendChild(button('Карточка в чат', 'btn wide', async () => {
        try {
          await action('year', { op: 'card' });
          haptic('win');
          toast('Карточка уже в чате с ботом', 2600);
        } catch (e) { toast(e.message, 2600); }
      }));
      actions.appendChild(button('Поделиться', 'btn wide secondary', () => {
        const text = `${trText('Мои итоги года в MiniGames')}: ${num(d.games)} ${trText(games(d.games))}` +
          (d.top[0] ? `, ${trText('любимая игра')} — ${d.top[0].title}` : '');
        openLink('https://t.me/share/url?url=' + encodeURIComponent(d.link) + '&text=' + encodeURIComponent(text));
      }));
      s.appendChild(actions);
    }]
  ].filter(slide => slide[1]);

  const stage = el('div', 'year');
  const bars = el('div', 'year-bars');
  slides.forEach(() => bars.appendChild(el('i')));
  const holder = el('div', 'year-slide');
  stage.appendChild(bars);
  stage.appendChild(holder);
  root.appendChild(stage);
  let at = -1;

  function show(next) {
    if (next < 0 || next >= slides.length) return;
    at = next;
    stage.style.setProperty('--tint', slides[at][0]);
    [...bars.children].forEach((bar, i) => bar.classList.toggle('on', i <= at));
    holder.innerHTML = '';
    slides[at][2](holder);
    replay(holder, 'year-in');
    if (at === slides.length - 1) celebrate();
  }
  stage.addEventListener('click', event => {
    if (event.target.closest('button')) return;
    haptic('tap');
    const box = stage.getBoundingClientRect();
    show(at + (event.clientX - box.left < box.width / 3 ? -1 : 1));
  });
  bindKeys({ ArrowRight: () => show(at + 1), ArrowLeft: () => show(at - 1) });
  show(0);
}

/* ---------- профиль ---------- */

const RECORD_GAMES = { g2048: '2048', snake: 'Змейка', tetris: 'Тетрис', flappy: 'Flappy Bird', reaction: 'Блиц-реакция', tower: 'Башня',
  rings: 'Порт Соника', blocks: 'QBlocks', moto: 'Мототрип', petrik: 'Петрик, капусточка!' };

function buildProfile(root) {
  if (!PROFILE) {
    root.appendChild(el('div', 'hint', 'Откройте приложение из чата с ботом, чтобы увидеть свои партии и рекорды'));
    return;
  }
  const hero = el('div', 'hero');
  hero.appendChild(avatarNode());
  const who = el('div', 'who');
  who.appendChild(el('div', 'name', PROFILE.name));
  if (PROFILE.titles.length) who.appendChild(el('div', 'sub', PROFILE.titles.join(' · ')));
  hero.appendChild(who);
  root.appendChild(hero);

  const stats = el('div', 'list');
  const of = (value, total) => `${value} ${trText('из')} ${total}`;
  [['Партий сыграно', PROFILE.games_total], ['Дней подряд', PROFILE.streak], ['Лучшая серия дней', PROFILE.best_streak],
   ['Достижения', of(PROFILE.achievements, PROFILE.achievements_total)], ['Квесты', of(PROFILE.quests_done, PROFILE.quests_total)]]
    .forEach(([label, value]) => listRow(stats, null, label, '', String(value)));
  if (PROFILE.admin_panel) listRow(stats, null, 'Админка', '', null, openAdmin);
  root.appendChild(stats);

  const best = Object.entries(RECORD_GAMES).filter(([key]) => PROFILE.records[key]);
  if (best.length) {
    sectionTitle(root, 'Рекорды', 'Первые трое за неделю получают монеты');
    const records = el('div', 'list');
    best.forEach(([key, name]) => listRow(records, cover(key), name, '', String(PROFILE.records[key]), () => openRecords(key, name)));
    root.appendChild(records);
  }

  const names = Object.assign({}, CFG.game_titles, Object.fromEntries(CFG.games.concat(CFG.chat_only).map(([key, name]) => [key, name])));
  const played = Object.entries(PROFILE.game_stats).filter(([, row]) => row.played).sort((a, b) => b[1].played - a[1].played);
  if (played.length) {
    sectionTitle(root, 'Любимые игры');
    const list = el('div', 'list');
    played.slice(0, 8).forEach(([key, row]) => listRow(list, cover(key), names[key] || key,
      row.wins ? row.wins + ' ' + plural(row.wins, 'победа', 'победы', 'побед') : '',
      row.played + ' ' + plural(row.played, 'партия', 'партии', 'партий')));
    root.appendChild(list);
  }
}

function openRecords(game, name) {
  openScreen(name, true, root => {
    const status = el('div', 'hint', 'Загрузка…');
    root.appendChild(status);
    action('records', { game }).then(data => {
      status.remove();
      const head = el('div', 'list');
      listRow(head, null, 'Ваш рекорд', '', data.best != null ? data.best + ' ' + data.unit : '—');
      listRow(head, null, 'Ваш лучший за неделю', '', data.week_best != null ? data.week_best + ' ' + data.unit : '—');
      root.appendChild(head);
      const medals = { 1: '🥇', 2: '🥈', 3: '🥉' };
      if (data.prizes) {
        const prizes = el('div', 'prize-row');
        data.prizes.forEach((coins, i) => prizes.appendChild(el('span', null, medals[i + 1] + ' ' + coins + ' 🪙')));
        sectionTitle(root, 'Награды недели', 'Начисляются в понедельник первым трём местам');
        root.appendChild(prizes);
      }
      sectionTitle(root, 'Лучшие за неделю');
      const list = el('div', 'list');
      if (!data.top.length) list.appendChild(el('div', 'list-row', 'На этой неделе ещё никто не играл'));
      data.top.forEach(row => {
        const item = el('div', 'list-row' + (row.me ? ' me' : ''));
        item.appendChild(el('span', null, (medals[row.place] || row.place + '.') + ' ' + row.name));
        item.appendChild(el('b', null, row.score + ' ' + data.unit));
        list.appendChild(item);
      });
      root.appendChild(list);
      if (data.last_winners && data.last_winners.length) {
        sectionTitle(root, 'Победители прошлой недели');
        const past = el('div', 'list');
        data.last_winners.forEach(row => {
          const item = el('div', 'list-row');
          item.appendChild(el('span', null, medals[row.place] + ' ' + row.name));
          item.appendChild(el('b', null, row.score + ' ' + data.unit + ' · +' + row.prize + ' 🪙'));
          past.appendChild(item);
        });
        root.appendChild(past);
      }
      if (GAMES[game]) root.appendChild(button('Играть', 'btn wide', () => openGame(game, name)));
      else root.appendChild(el('div', 'hint', 'В эту игру играют в чате с ботом: команда /widgets'));
    }).catch(e => { status.textContent = e.message; });
  });
}

/* ---------- настройки ---------- */

/** Переключатель из нескольких вариантов. */
function segmented(options, current, onPick) {
  const seg = el('div', 'seg');
  seg.style.gridTemplateColumns = `repeat(${options.length}, auto)`;
  options.forEach(([value, label]) => {
    const b = el('button', 'seg-btn' + (value === current ? ' on' : ''), label);
    b.addEventListener('click', () => {
      seg.querySelectorAll('.seg-btn').forEach(other => other.classList.toggle('on', other === b));
      onPick(value);
      haptic('tap');
    });
    seg.appendChild(b);
  });
  return seg;
}

function openSettings() {
  openScreen('Настройки', true, buildSettings);
}

function settingRow(list, label, control, hint) {
  const row = el('div', 'list-row setting');
  const body = el('span', 'list-body');
  body.appendChild(el('span', null, label));
  if (hint) body.appendChild(el('small', null, hint));
  row.append(body, control);
  list.appendChild(row);
}

function toggle(label, value, onPick) {
  const input = el('input', 'switch');
  input.type = 'checkbox';
  input.checked = value;
  input.setAttribute('aria-label', label);
  input.addEventListener('change', () => { onPick(input.checked); haptic('tap'); });
  return input;
}

function lookPicker() {
  const seg = segmented(Object.entries(LOOKS), SETTINGS.ui, value => {
    SETTINGS.ui = value;
    saveSettings();
    applyLook();
    openSettings();
  });
  seg.classList.add('many');
  return seg;
}

function buildSettings(root) {
  settingsBtnEl.hidden = true;
  const set = (key, value) => { SETTINGS[key] = value; saveSettings(); };
  const list = el('div', 'list');
  const lang = PROFILE && PROFILE.lang ? PROFILE.lang : I18N.lang;

  settingRow(list, 'Вид', lookPicker(),
    'В Dendy и тетради тема из лавки меняет только цвет выделения');
  settingRow(list, 'Звук', segmented([[0, 'Выкл'], [1, 'Тихо'], [2, 'Средне'], [3, 'Громко']], SETTINGS.volume,
    value => { set('volume', value); sound('coin'); }));
  settingRow(list, 'Вибрация', toggle('Вибрация', SETTINGS.haptics, value => set('haptics', value)));
  settingRow(list, 'Язык', segmented([['ru', 'Русский'], ['en', 'English'], ['uk', 'Українська']], lang, async value => {
    try {
      setCoins((await action('settings', { op: 'lang', lang: value })).profile);
    } catch (e) {
      await loadLang(value);
    }
  }), 'Сменится и в чате с ботом');
  settingRow(list, 'Раскладка', segmented([['mobile', 'Телефон'], ['desktop', 'Широкий экран']], currentLayout(),
    value => setLayout(value, true)), 'На широком экране играть можно с клавиатуры');
  if (isWinter()) {
    settingRow(list, 'Новогоднее оформление', toggle('Новогоднее оформление', SETTINGS.winter, value => { set('winter', value); syncWinter(); }));
  }
  root.appendChild(list);

  const bot = CFG && CFG.bot_username;
  if (bot) {
    root.appendChild(button('Позвать друзей', 'btn wide secondary', () => openLink('https://t.me/share/url?url=' +
      encodeURIComponent(`https://t.me/${bot}?startapp`) + '&text=' + encodeURIComponent('Заходи поиграть в мини-игры'))));
  }
}

/* ---------- магазин ---------- */

const SHOP_SECTIONS = [
  ['trees', 'Новогодняя лавка'],
  ['pumpkins', 'Хеллоуин-лавка'],
  ['coins', 'За монеты'],
  ['special', 'Особые предметы']
];
const TYPE_LABEL = { avatar: 'Аватар', frame: 'Рамка', theme: 'Тема', victory: 'Эффект победы' };

function buildShop(root) {
  const status = el('div', 'hint', 'Загрузка…');
  root.appendChild(status);
  action('shop', { op: 'list' }).then(data => renderShop(root, data)).catch(e => { status.textContent = e.message; });
}

function shopPreview(item) {
  if (item.type === 'frame') return avatarNode(item.value);
  if (item.type !== 'theme') return el('span', 'shop-mark', item.value);
  const skin = SKINS[item.value] || {};
  const swatch = el('span', 'shop-mark swatch');
  swatch.style.background = `linear-gradient(135deg, ${skin['--accent']} 50%, ${skin['--accent-2']} 50%)`;
  return swatch;
}

function renderShop(root, data) {
  root.innerHTML = '';
  if (data.profile) setCoins(data.profile);
  const { newyear, halloween } = (PROFILE && PROFILE.events) || {};
  const wallet = { coins: PROFILE ? PROFILE.coins : 0, trees: newyear ? newyear.trees : 0, pumpkins: halloween ? halloween.pumpkins : 0 };
  SHOP_SECTIONS.forEach(([currency, title]) => {
    const items = data.items.filter(i => i.currency === currency);
    if (!items.length) return;
    sectionTitle(root, title);
    const list = el('div', 'list');
    items.forEach(item => {
      const op = item.owned ? 'apply' : 'buy';
      const price = item.price + ({ pumpkins: ' 🎃', trees: ' 🎄' }[currency] || ' 🪙');
      const btn = button(item.owned ? 'Надеть' : price, 'btn small secondary' + (!item.owned && item.price > wallet[currency] ? ' dim' : ''), async () => {
        try {
          const out = await action('shop', { op, item: item.id });
          haptic(op === 'buy' ? 'win' : 'tap');
          if (out.note) toast(out.note, 1800);
          renderShop(root, out);
        } catch (e) { haptic('lose'); toast(e.message); }
      });
      listRow(list, shopPreview(item), trText(item.name).split(': ').pop(), TYPE_LABEL[item.type], item.worn ? 'Надето' : btn);
    });
    root.appendChild(list);
  });
}

/* ---------- сезонный пропуск ---------- */

function buildSeason(root) {
  const season = PROFILE && PROFILE.season;
  if (!season || !season.active) {
    root.appendChild(el('div', 'hint', 'Сезонный пропуск сейчас закрыт'));
    return;
  }
  const status = el('div', 'hint', 'Загрузка…');
  root.appendChild(status);
  action('season', { op: 'view' }).then(data => renderSeason(root, data)).catch(e => { status.textContent = e.message; });
}

function renderSeason(root, data) {
  root.innerHTML = '';
  setCoins(data.profile);
  const s = data.profile.season;
  const head = el('div', 'panel');
  head.appendChild(el('div', 'season-level', `${trText('Уровень')} ${s.level} ${trText('из')} ${s.max}`));
  if (s.level < s.max) head.appendChild(progressBar('До следующего уровня', s.into, s.per));
  head.appendChild(el('div', 'hint', `${trText('Партия')} +${data.xp_play} XP, ${trText('победа')} +${data.xp_win} XP. ${trText('Сезон идёт до')} ${data.ends}`));
  const ready = data.levels.filter(l => l.state === 'ready').length;
  if (ready) {
    head.appendChild(button('Забрать награды: ' + ready, 'btn wide', async () => {
      try {
        const out = await action('season', { op: 'claim' });
        haptic('win');
        toast('Награды за уровни: ' + out.granted.join(', '), 2600);
        renderSeason(root, out);
      } catch (e) { toast(e.message); }
    }));
  }
  root.appendChild(head);
  sectionTitle(root, 'Награды');
  const list = el('div', 'list');
  data.levels.filter(l => l.special).forEach(l => {
    const side = { claimed: 'Получено', ready: 'Можно забрать' }[l.state];
    listRow(list, el('span', 'level-num', String(l.level)), l.reward.split(', ').map(trText).join(', '), '', side).classList.add(l.state);
  });
  listRow(list, null, 'Каждый из остальных уровней', '', data.levels.find(l => !l.special).reward);
  root.appendChild(list);
}

function openChatGame(name, query) {
  if (tg && typeof tg.switchInlineQuery === 'function' && query) {
    try {
      tg.switchInlineQuery(query, ['users', 'groups', 'channels']);
      return;
    } catch (e) { /* режим недоступен — покажем инструкцию */ }
  }
  toast('Напишите в чате @' + CFG.bot_username + ' ' + (query || name), 3200);
}

/* ---------- запуск игры ---------- */

const GAMES = {};

const NO_REPLAY = new Set(['minesweeper', 'g2048', 'snake', 'tetris', 'pong', 'wordle', 'hangman', 'millionaire', 'quizgame', 'guess', 'combogame']);

function openGame(key, name) {
  if (showLock()) return;
  const builder = GAMES[key];
  if (!builder || !CFG.games.some(g => g[0] === key)) {
    toast(builder ? 'Эта игра уже закончилась' : 'Эту игру ещё доделываем — скоро будет');
    return;
  }
  const session = newSession();
  let reported = false, screen = null;
  const ctx = {
    session,
    cfg: CFG,
    // Итог партии: play засчитывается один раз, результат — опционально
    finish(result, extra) {
      const payload = Object.assign({ game: key, session, result: result || null }, extra || {});
      reported = true;
      haptic(result === 'wins' ? 'win' : result === 'losses' ? 'lose' : 'tap');
      if (result === 'wins') celebrate();
      report(payload);
      if (!NO_REPLAY.has(key)) return;
      screen.querySelectorAll(':scope > .btn').forEach(b => b.remove());
      screen.appendChild(button('Ещё раз', 'btn wide again', () => openGame(key, name)));
    },
    started() {
      if (!reported) {
        reported = true;
        report({ game: key, session, result: null });
      }
    }
  };
  openScreen(name, true, root => {
    screen = root;
    paintHeader(key);
    if (RECORD_GAMES[key]) recordBar(root, key, name);
    if (CFG.until[key]) root.appendChild(el('div', 'game-note', `${trText('Временная игра, до')} ${CFG.until[key]}`));
    if (CFG.game_notes && CFG.game_notes[key]) root.appendChild(el('div', 'game-note', CFG.game_notes[key]));
    const stop = builder(root, ctx);
    const bets = root.querySelector('.bets'), main = bets && bets.previousElementSibling;
    if (main && SETTINGS.ui !== 'legacy' && (main.matches('.btn') || main.querySelector('.btn'))) bets.after(main);
    return stop;
  });
}

function recordBar(root, key, name) {
  const best = PROFILE && PROFILE.records ? PROFILE.records[key] : null;
  const bar = el('button', 'record-bar');
  bar.append(el('span', null, best != null ? 'Рекорд: ' + best : 'Рекорда пока нет'), el('span', null, 'Топ недели'));
  bar.addEventListener('click', () => openRecords(key, name));
  root.appendChild(bar);
}

/* ---------- вспомогательные элементы игр ---------- */

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const BET_STEPS = [10, 25, 50, 100, 250, 500];
let lastBet = 10;

/** Ставка чипами; недоступные по балансу гаснут. Выбор запоминается между играми. */
function betPicker(root) {
  const row = el('div', 'bets');
  function render() {
    row.innerHTML = '';
    const coins = PROFILE ? PROFILE.coins : 0;
    if (lastBet > coins) lastBet = BET_STEPS.filter(v => v <= coins).pop() || BET_STEPS[0];
    BET_STEPS.forEach(v => {
      const chip = button(String(v), 'seg-btn' + (v === lastBet ? ' on' : ''), () => {
        lastBet = v;
        haptic('tap');
        render();
      });
      chip.disabled = coins < v;
      row.appendChild(chip);
    });
  }
  render();
  root.appendChild(row);
  return { get: () => lastBet, refresh: render, el: row };
}

/** Строит клавиатуру рядами, как настоящую раскладку. */
function keyboard(container, rows, onKey, isUsed) {
  container.innerHTML = '';
  rows.forEach(row => {
    const line = el('div', 'key-row');
    row.forEach(item => {
      const [label, value, extraClass] = Array.isArray(item) ? item : [item.toUpperCase(), item, ''];
      const key = el('button', 'key' + (extraClass ? ' ' + extraClass : ''), label);
      const used = isUsed && isUsed(value);
      if (used) key.classList.add('used', String(used));
      key.addEventListener('click', () => { haptic('tap'); onKey(value); });
      line.appendChild(key);
    });
    container.appendChild(line);
  });
}

const RU_ROWS = ['йцукенгшщзх', 'фывапролджэ', 'ячсмитьбю'].map(r => r.split(''));
const RU_FULL_ROWS = ['абвгдеёжзийк', 'лмнопрстуфхц', 'чшщъыьэюя'].map(r => r.split(''));

function statusLine(root, text) {
  const node = el('div', 'status', text || '');
  root.appendChild(node);
  return node;
}

/** Показывает итог партии: текст + цвет + короткая вспышка, а победу — салютом. */
function showOutcome(node, text, result) {
  setLabel(node, text);
  node.classList.toggle('win', result === 'wins');
  node.classList.toggle('lose', result === 'losses');
  replay(node, 'flash');
  if (result === 'wins') celebrate();
}

/** Эффект победы: салют из эмодзи, купленного в лавке (по умолчанию 🎉). */
function celebrate() {
  // Победу сообщают и итог партии, и строка статуса — салют один
  if (Date.now() - (celebrate.last || 0) < 1500) return;
  celebrate.last = Date.now();
  const emoji = (PROFILE && PROFILE.victory) || '🎉';
  haptic('win');
  if (REDUCED_MOTION) {
    toast(emoji + ' Победа!', 1600);
    return;
  }
  const layer = el('div', 'confetti');
  const count = 26;
  for (let i = 0; i < count; i++) {
    const bit = el('span', null, i % 4 === 0 ? (isWinter() ? '❄️' : '✨') : emoji);
    const angle = (Math.PI * 2 * i) / count + Math.random() * 0.4;
    const distance = 120 + Math.random() * 140;
    bit.style.setProperty('--dx', Math.cos(angle) * distance + 'px');
    bit.style.setProperty('--dy', Math.sin(angle) * distance - 60 + 'px');
    bit.style.setProperty('--rot', (Math.random() * 540 - 270) + 'deg');
    bit.style.animationDelay = Math.random() * 120 + 'ms';
    bit.style.fontSize = 18 + Math.random() * 16 + 'px';
    layer.appendChild(bit);
  }
  const big = el('div', 'confetti-big', emoji);
  layer.appendChild(big);
  document.body.appendChild(layer);
  setTimeout(() => layer.remove(), 1700);
}

function hintLine(root, text) {
  root.appendChild(el('div', 'hint', text));
}

function makeBoard(root, cols, cellSize, gap) {
  const board = el('div', 'board');
  board.style.gridTemplateColumns = `repeat(${cols}, ${cellSize}px)`;
  if (gap) board.style.gap = gap + 'px';
  root.appendChild(board);
  return board;
}

function fitWidth(max, padding) {
  return Math.min(screenEl.clientWidth - (padding || 32), max);
}

function fitCell(cols, max, padding) {
  const available = (screenEl.clientWidth || 340) - (padding || 0);
  const limit = currentLayout() === 'desktop' ? Math.max(max || 0, 440) : 460;
  const width = Math.min(available, limit);
  return Math.max(20, Math.floor((width - (cols - 1) * 4) / cols));
}

function square(i, size, what) {
  return `${'ABCDEFGH'[i % size]}${size - Math.floor(i / size)} ${what || ''}`.trim();
}

const ARROWS = { up: 'Вверх', down: 'Вниз', left: 'Влево', right: 'Вправо' };

function arrow(node, dir, glyph) {
  if (SETTINGS.ui !== 'legacy') node.replaceChildren(icon(glyph || 'caret-' + dir));
  node.ariaLabel = ARROWS[dir];
  return node;
}

function addSwipe(target, onSwipe) {
  let x0 = null, y0 = null;
  target.addEventListener('touchstart', e => {
    x0 = e.touches[0].clientX;
    y0 = e.touches[0].clientY;
  }, { passive: true });
  target.addEventListener('touchend', e => {
    if (x0 === null) return;
    const dx = e.changedTouches[0].clientX - x0;
    const dy = e.changedTouches[0].clientY - y0;
    x0 = null;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
    onSwipe(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'));
  }, { passive: true });
}

function dpad(root, onMove, extraLabel, onExtra) {
  const pad = el('div', 'dpad');
  bindArrows(onMove, extraLabel ? { ' ': onExtra, Enter: onExtra } : null);
  root.appendChild(el('div', 'hint hint-keys',
    extraLabel ? 'Клавиши: стрелки или WASD, пробел — сбросить' : 'Клавиши: стрелки или WASD'));
  const mk = (label, dir) => arrow(button(label, 'btn', () => onMove(dir)), dir);
  pad.appendChild(el('div', 'spacer'));
  pad.appendChild(mk('▲', 'up'));
  pad.appendChild(el('div', 'spacer'));
  pad.appendChild(mk('◀', 'left'));
  pad.appendChild(extraLabel ? arrow(button(extraLabel, 'btn', onExtra), 'down', 'angles-down') : mk('▼', 'down'));
  pad.appendChild(mk('▶', 'right'));
  root.appendChild(pad);
  return pad;
}

/* ================= ИГРЫ ================= */

/* Камень-ножницы-бумага */
GAMES.rps = function (root, ctx) {
  const MOVES = { rock: '🪨 Камень', paper: '📄 Бумага', scissors: '✂️ Ножницы' };
  const BEATS = { rock: 'scissors', paper: 'rock', scissors: 'paper' };
  const status = statusLine(root, 'Выберите ход');
  hintLine(root, 'Три варианта, один бросок.');

  const row = el('div', 'row');
  Object.keys(MOVES).forEach(move => {
    row.appendChild(button(MOVES[move].replace(' ', '\n'), 'btn secondary choice', () => {
      const botMove = pick(Object.keys(MOVES));
      let result;
      if (move === botMove) result = 'draws';
      else if (BEATS[move] === botMove) result = 'wins';
      else result = 'losses';
      status.style.whiteSpace = 'pre-line';
      showOutcome(status, `Вы: ${MOVES[move]}\nБот: ${MOVES[botMove]}\n` +
        (result === 'wins' ? 'Победа!' : result === 'draws' ? 'Ничья' : 'В этот раз не повезло'), result);
      ctx.finish(result, { opponent: 'бот' });
    }));
  });
  root.appendChild(row);
};

/* Крестики-нолики против бота */
GAMES.ttt = function (root, ctx) {
  const WINS = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
  let board, over;
  const status = statusLine(root, 'Ваш ход — ❌');
  const size = Math.min(88, fitCell(3, 260, 54));
  const boardEl = makeBoard(root, 3, size);

  function winner(b, s) { return WINS.some(line => line.every(i => b[i] === s)); }

  function botMove() {
    const free = board.map((v, i) => v ? null : i).filter(i => i !== null);
    for (const symbol of ['⭕', '❌']) {
      for (const i of free) {
        const copy = board.slice();
        copy[i] = symbol;
        if (winner(copy, symbol)) return i;
      }
    }
    if (board[4] === '') return 4;
    return pick(free);
  }

  function render(justPlaced) {
    boardEl.innerHTML = '';
    board.forEach((value, index) => {
      const cell = el('button', 'cell', value || '');
      cell.ariaLabel = square(index, 3, value);
      cell.style.height = size + 'px';
      cell.style.fontSize = Math.round(size * 0.5) + 'px';
      if (value && (justPlaced === undefined || justPlaced === index)) cell.classList.add('pop');
      cell.addEventListener('click', () => play(index));
      boardEl.appendChild(cell);
    });
  }

  function finish(result) {
    over = true;
    showOutcome(status, result === 'wins' ? 'Вы победили!'
      : result === 'losses' ? 'Бот оказался сильнее' : 'Ничья', result);
    ctx.finish(result, { opponent: 'бот' });
  }

  function play(index) {
    if (over || board[index]) return;
    board[index] = '❌';
    render(index);
    if (winner(board, '❌')) return finish('wins');
    if (board.every(Boolean)) return finish('draws');

    const botIndex = botMove();
    board[botIndex] = '⭕';
    render(botIndex);
    if (winner(board, '⭕')) return finish('losses');
    if (board.every(Boolean)) return finish('draws');
    status.textContent = 'Ваш ход — ❌';
  }

  function reset() {
    board = Array(9).fill('');
    over = false;
    status.textContent = 'Ваш ход — ❌';
    render();
  }

  root.appendChild(button('Новая партия', 'btn wide secondary', reset));
  reset();
};

/* Миллионер */
GAMES.millionaire = function (root, ctx) {
  const question = pick(ctx.cfg.millionaire_questions);
  let attempts = 3;
  const status = statusLine(root, question.question);
  const left = el('div', 'hint', 'Осталось попыток: 3');
  root.appendChild(left);
  const box = el('div');
  root.appendChild(box);

  function settle() {
    box.querySelectorAll('button').forEach((b, i) => {
      b.disabled = true;
      b.classList.toggle('right', question.options[i] === question.answer);
    });
  }

  question.options.forEach(option => {
    const b = button(option, 'btn wide secondary', () => {
      if (attempts <= 0) return;
      if (option === question.answer) {
        showOutcome(status, 'Правильно: ' + option, 'wins');
        settle();
        attempts = 0;
        ctx.finish('wins');
        return;
      }
      attempts -= 1;
      replay(b, 'shake');
      b.disabled = true;
      b.classList.add('wrong');
      left.textContent = 'Осталось попыток: ' + attempts;
      if (attempts <= 0) {
        showOutcome(status, 'Правильный ответ: ' + question.answer, 'losses');
        settle();
        ctx.finish('losses');
      }
    });
    box.appendChild(b);
  });
};

/* Орёл или решка — монету бросает сервер */
GAMES.coin = function (root) {
  const face = el('div', 'coin-face', '🪙');
  root.appendChild(face);
  const status = statusLine(root, 'Выберите ставку и сторону');
  hintLine(root, 'Угадали — ставка удваивается. 50 на 50.');
  const picker = betPicker(root);
  const row = el('div', 'row');
  let busy = false;
  const LABEL = { heads: 'Орёл', tails: 'Решка' };
  ['heads', 'tails'].forEach(side => row.appendChild(button((side === 'heads' ? '🦅 ' : '🪙 ') + LABEL[side], 'btn', async () => {
    if (busy) return;
    busy = true;
    face.classList.add('flip');
    try {
      const [out] = await Promise.all([action('luck', { game: 'coin', side, bet: picker.get() }), sleep(650)]);
      face.textContent = out.got === 'heads' ? '🦅' : '🪙';
      const win = out.result === 'wins';
      showOutcome(status, `Выпал${out.got === 'heads' ? '' : 'а'} ${LABEL[out.got].toLowerCase()} — ${win ? '+' + out.bet : '−' + out.bet} 🪙`, out.result);
      haptic(win ? 'win' : 'lose');
      setCoins(out.profile);
      picker.refresh();
    } catch (e) {
      toast(e.message);
    } finally {
      face.classList.remove('flip');
      busy = false;
    }
  })));
  root.appendChild(row);
};

/* Угадай число */
GAMES.guess = function (root, ctx) {
  let target = 1 + randInt(10);
  let attempts = 3;
  const status = statusLine(root, 'Загадано число от 1 до 10');
  const left = el('div', 'hint', 'Попыток: 3');
  root.appendChild(left);

  const grid = makeBoard(root, 5, fitCell(5, 300, 54));
  const buttons = [];
  for (let i = 1; i <= 10; i++) {
    const cell = el('button', 'cell', String(i));
    cell.style.height = '46px';
    cell.addEventListener('click', () => guess(i, cell));
    buttons.push(cell);
    grid.appendChild(cell);
  }

  function stop(text, result) {
    showOutcome(status, text, result);
    buttons.forEach(b => { b.disabled = true; });
    ctx.finish(result);
  }

  function guess(value, cell) {
    if (attempts <= 0) return;
    if (value === target) {
      replay(cell, 'pop');
      return stop('Верно! Это ' + target, 'wins');
    }
    replay(cell, 'shake');
    cell.disabled = true;
    attempts -= 1;
    left.textContent = 'Попыток: ' + attempts;
    if (attempts <= 0) return stop('Было загадано ' + target, 'losses');
    status.textContent = value > target ? 'Загаданное меньше' : 'Загаданное больше';
  }
};

/* Блиц-реакция */
GAMES.reaction = function (root, ctx) {
  // Одно состояние на одну кнопку: idle → wait (рано жать) → go (жать!) → idle
  let phase = 'idle', startAt = 0, timer = null;
  const status = statusLine(root, 'Нажмите «Старт» и ждите сигнала');
  const pad = el('button', 'reaction-pad', 'Старт');
  root.appendChild(pad);

  function setPhase(next, label, text) {
    phase = next;
    pad.textContent = label;
    pad.dataset.phase = next;
    if (text !== undefined) status.textContent = text;
  }

  function press() {
    if (phase === 'idle') {
      haptic('tap');
      setPhase('wait', 'Ждите…', 'Нажмите, когда поле станет зелёным');
      status.classList.remove('win', 'lose');
      timer = setTimeout(() => {
        timer = null;
        startAt = performance.now();
        setPhase('go', 'Жми!', '');
        sound('coin');
      }, 1500 + randInt(3500));
    } else if (phase === 'wait') {
      clearTimeout(timer);
      timer = null;
      setPhase('idle', 'Ещё раз');
      showOutcome(status, 'Рано, поле ещё не зелёное', 'losses');
      haptic('lose');
      ctx.finish('losses');
    } else if (phase === 'go') {
      const ms = Math.round(performance.now() - startAt);
      const result = ms < 400 ? 'wins' : 'draws';
      setPhase('idle', 'Ещё раз');
      showOutcome(status, `${ms} мс`, result);
      ctx.finish(result, { score: ms + ' мс' });
    }
  }

  // pointerdown срабатывает раньше click — честнее для замера
  pad.addEventListener('pointerdown', event => { event.preventDefault(); press(); });
  pad.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') event.preventDefault(); });
  bindKeys({ ' ': press, Enter: press });
  hintLine(root, 'Быстрее 400 мс — победа');
  return () => { if (timer) clearTimeout(timer); };
};

/* Слоты — комбинацию выбирает сервер, клиент только крутит барабаны */
GAMES.slot = function (root) {
  const SYMBOLS = ['🍒', '🍋', '🍉', '⭐', '💎', '7️⃣'];
  const machine = el('div', 'slot-machine');
  const win = el('div', 'slot-window');
  const strips = [0, 1, 2].map(() => {
    const reel = el('div', 'slot-reel');
    const strip = el('div', 'slot-strip');
    reel.appendChild(strip);
    win.appendChild(reel);
    return strip;
  });
  win.appendChild(el('div', 'slot-line'));
  machine.appendChild(win);
  // Рычаг сбоку: за него можно дёрнуть, как за настоящий
  const leverArm = el('button', 'slot-lever');
  leverArm.setAttribute('aria-label', 'Крутить');
  leverArm.appendChild(el('i', 'slot-knob'));
  leverArm.addEventListener('click', () => lever.click());
  machine.appendChild(leverArm);
  root.appendChild(machine);

  const status = statusLine(root, 'Выберите ставку');
  const pays = el('div', 'slot-pays');
  [['7️⃣ 7️⃣ 7️⃣', '×20'], ['три одинаковых', '×10'], ['два одинаковых', '×1']].forEach(([combo, x]) => {
    const item = el('div', 'slot-pay');
    item.appendChild(el('span', null, combo));
    item.appendChild(el('b', null, x));
    pays.appendChild(item);
  });
  root.appendChild(pays);
  const picker = betPicker(root);
  let spinning = false, ticker = null;

  function fill(strip, symbols) {
    strip.innerHTML = '';
    symbols.forEach(symbol => strip.appendChild(el('div', 'slot-sym', symbol)));
  }
  strips.forEach(strip => fill(strip, [pick(SYMBOLS), pick(SYMBOLS), pick(SYMBOLS)]));

  /** Лента: сверху то, что остановится в окне, внизу то, что видно сейчас. Едет вниз. */
  function spinReel(strip, target, index) {
    const visible = Array.from(strip.children).slice(0, 3).map(n => n.textContent);
    const filler = Array.from({ length: 14 + index * 5 }, () => pick(SYMBOLS));
    fill(strip, [pick(SYMBOLS), target, pick(SYMBOLS)].concat(filler, visible));
    const size = strip.firstChild.offsetHeight;
    strip.style.transition = 'none';
    strip.style.transform = `translateY(${-(strip.children.length - 3) * size}px)`;
    void strip.offsetWidth;
    const duration = REDUCED_MOTION ? 10 : 1100 + index * 420;
    strip.style.transition = `transform ${duration}ms cubic-bezier(.15, .7, .25, 1.06)`;
    strip.style.transform = 'translateY(0)';
    return sleep(duration).then(() => {
      // Длинная лента больше не нужна: оставляем три видимых символа
      fill(strip, Array.from(strip.children).slice(0, 3).map(n => n.textContent));
      strip.style.transition = 'none';
      sound('stop');
      thud();
    });
  }

  const lever = button('Крутить', 'btn wide', async () => {
    if (spinning) return;
    spinning = true;
    lever.disabled = true;
    machine.classList.remove('won');
    machine.classList.add('spinning');
    status.classList.remove('win', 'lose');
    status.textContent = '';
    replay(leverArm, 'pulled');
    try {
      const out = await action('luck', { game: 'slot', bet: picker.get() });
      ticker = setInterval(() => sound('tick'), 85);
      await Promise.all(strips.map((strip, i) => spinReel(strip, out.reels[i], i)));
      clearInterval(ticker);
      const text = out.multiplier >= 20 ? `Джекпот! +${out.win - out.bet} 🪙`
        : out.multiplier >= 10 ? `Три в ряд: +${out.win - out.bet} 🪙`
        : out.multiplier === 1 ? 'Пара, ставка вернулась'
        : `Мимо, −${out.bet} 🪙`;
      if (out.multiplier > 1) machine.classList.add('won');
      showOutcome(status, text, out.result);
      haptic(out.result === 'wins' ? 'win' : out.result === 'losses' ? 'lose' : 'tap');
      setCoins(out.profile);
      picker.refresh();
    } catch (e) {
      status.textContent = 'Выберите ставку';
      toast(e.message);
    } finally {
      clearInterval(ticker);
      machine.classList.remove('spinning');
      lever.disabled = false;
      spinning = false;
    }
  });
  root.insertBefore(lever, picker.el);
  bindKeys({ ' ': () => lever.click(), Enter: () => lever.click() });
  return () => clearInterval(ticker);
};

/* ---------- холст и цвета для игр на удачу ---------- */

/** Холст с учётом плотности пикселей: на телефоне иначе всё мыльное. */
function hiDpiCanvas(width, height) {
  const canvas = el('canvas');
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  canvas.style.width = width + 'px';
  canvas.style.height = height + 'px';
  const g = canvas.getContext('2d');
  g.scale(ratio, ratio);
  return [canvas, g];
}

function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888';
}

/* Башня — блок ездит над вершиной, по нажатию падает, лишнее срезается */
GAMES.tower = function (root, ctx) {
  const BH = 16, R = 130, H = 420;
  const width = fitWidth(400);
  const [canvas, g] = hiDpiCanvas(width, H);
  canvas.className = 'tower-canvas';
  const wrap = el('div', 'tower-wrap');
  wrap.appendChild(canvas);
  const scoreEl = el('div', 'tower-score', '0');
  const flashEl = el('div', 'tower-flash');
  wrap.appendChild(scoreEl);
  wrap.appendChild(flashEl);
  root.appendChild(wrap);
  const status = statusLine(root, 'Нажмите, чтобы уронить блок');
  hintLine(root, currentLayout() === 'desktop' ? 'Пробел или клик — уронить блок' : 'Нажимайте, когда блок над башней');
  const k = width / 330;
  let st, cam = 0, last = 0, raf = null;

  const col = (n, l) => 'hsl(' + ((210 + n * 9) % 360) + ',62%,' + l + '%)';
  const P = (x, y, z) => [width / 2 + (x - z) * 0.866 * k, H * 0.58 + (x + z) * 0.5 * k - (y - cam) * k];
  function poly(points, fill) {
    g.fillStyle = fill;
    g.beginPath();
    points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
    g.fill();
  }
  function box(b) {
    const x0 = b.x - b.w / 2, x1 = b.x + b.w / 2, z0 = b.z - b.d / 2, z1 = b.z + b.d / 2, t = b.y + BH;
    poly([P(x0, t, z0), P(x1, t, z0), P(x1, t, z1), P(x0, t, z1)], col(b.n, 66));
    poly([P(x1, t, z0), P(x1, t, z1), P(x1, b.y, z1), P(x1, b.y, z0)], col(b.n, 48));
    poly([P(x0, t, z1), P(x1, t, z1), P(x1, b.y, z1), P(x0, b.y, z1)], col(b.n, 36));
  }
  const peak = () => st.tower[st.tower.length - 1];
  const score = () => peak().n;

  function spawn() {
    const p = peak(), n = p.n + 1;
    st.cur = Object.assign({}, p, { y: p.y + BH, n, ax: n % 2 ? 'x' : 'z', t: 0, v: 2.4 + Math.min(n, 40) * 0.07 });
  }
  function reset() {
    st = { tower: [], bits: [], cur: null, over: false };
    for (let i = 5; i >= 0; i--) st.tower.push({ x: 0, z: 0, w: 100, d: 100, y: -i * BH, n: -i });
    spawn();
    scoreEl.textContent = '0';
    flashEl.textContent = '';
    status.classList.remove('win', 'lose');
    status.textContent = 'Нажмите, чтобы уронить блок';
  }
  function drop() {
    if (st.over) return reset();
    const c = st.cur, p = peak(), a = c.ax, side = a === 'x' ? 'w' : 'd';
    const delta = c[a] - p[a], overlap = p[side] - Math.abs(delta);
    if (overlap <= 0) {
      st.bits.push(Object.assign({}, c, { vy: 0 }));
      st.cur = null;
      return end();
    }
    if (Math.abs(delta) < 4) {
      c[a] = p[a];
      flashEl.textContent = 'Идеально!';
      sound('coin');
      thud();
    } else {
      const cut = Object.assign({}, c, { vy: 0 });
      cut[side] = c[side] - overlap;
      cut[a] = c[a] + Math.sign(delta) * overlap / 2;
      c[side] = overlap;
      c[a] = p[a] + delta / 2;
      st.bits.push(cut);
      flashEl.textContent = '';
      sound('tick');
      thud();
    }
    st.tower.push(c);
    if (st.tower.length > 24) st.tower.shift();
    scoreEl.textContent = String(score());
    spawn();
  }
  function end() {
    st.over = true;
    const n = score();
    const result = n >= 15 ? 'wins' : 'losses';
    showOutcome(status, `Башня упала: ${n} ${plural(n, 'этаж', 'этажа', 'этажей')}. Нажмите, чтобы начать заново`, result);
    if (result === 'losses') haptic('lose');
    ctx.finish(result, { score: String(n) });
  }
  function frame(ts) {
    const c = st.cur, dt = Math.min(3, (ts - (last || ts)) / 16.7);
    last = ts;
    if (c) {
      c.t += c.v * dt;
      const q = c.t % (4 * R);
      c[c.ax] = peak()[c.ax] + (q < 2 * R ? q - R : 3 * R - q);
    }
    cam += (score() * BH - cam) * Math.min(1, 0.12 * dt);
    g.clearRect(0, 0, width, H);
    st.tower.forEach(b => { if (b.y > cam - 14 * BH) box(b); });
    if (c) box(c);
    st.bits = st.bits.filter(b => { b.vy += 0.6 * dt; b.y -= b.vy * dt; box(b); return b.y > cam - 30 * BH; });
    raf = requestAnimationFrame(frame);
  }

  canvas.addEventListener('pointerdown', event => { event.preventDefault(); drop(); });
  bindKeys({ ' ': drop, Enter: drop });
  reset();
  raf = requestAnimationFrame(frame);
  ctx.started();
  return () => cancelAnimationFrame(raf);
};

/* Порт Соника: бег сам, прыжок нажатием (в воздухе — ещё один), собираем кольца */
GAMES.rings = function (root, ctx) {
  const H = 300, GROUND = H - 46, PX = 72, PW = 26, PH = 30;
  const width = fitWidth(420);
  const [canvas, g] = hiDpiCanvas(width, H);
  canvas.className = 'rings-canvas';
  root.appendChild(canvas);
  const status = statusLine(root, 'Нажмите, чтобы начать');
  hintLine(root, currentLayout() === 'desktop' ? 'Пробел — прыжок, в воздухе можно ещё один'
    : 'Нажмите — прыжок, в воздухе можно ещё один');
  let st, raf = null, last = 0;

  function reset() {
    st = { x: 0, speed: 4.2, y: GROUND - PH, vy: 0, jumps: 0, rings: 0, items: [], next: 420, over: false, run: false, t: 0, sparks: [] };
    status.classList.remove('win', 'lose');
    status.textContent = 'Нажмите, чтобы начать';
  }

  // Новый участок трассы: препятствие и кольца рядом с ним
  function spawn() {
    const x = st.next, fast = st.speed > 6;
    const kind = pick(fast ? ['spikes', 'wall', 'pit', 'spikes', 'wall'] : ['spikes', 'wall', 'spikes']);
    const w = kind === 'pit' ? 60 + randInt(40) : kind === 'wall' ? 28 : 24 + randInt(2) * 24;
    const h = kind === 'wall' ? 30 + randInt(30) : 18;
    st.items.push({ kind, x, w, h });
    if (randInt(2)) {
      // дуга колец над препятствием — награда за прыжок
      for (let i = 0; i < 5; i++) {
        const k = (i - 2) / 2;
        st.items.push({ kind: 'ring', x: x + w / 2 + k * 34, y: GROUND - 62 - h * (kind === 'wall' ? 1 : 0.4) - (1 - k * k) * 34 });
      }
    } else {
      for (let i = 0; i < 4; i++) st.items.push({ kind: 'ring', x: x - 150 + i * 30, y: GROUND - 18 });
    }
    st.next = x + w + 190 + randInt(170) + st.speed * 12;
  }

  const solid = (it, wx) => (it.kind === 'pit' || it.kind === 'wall') && wx + PW > it.x && wx < it.x + it.w;

  function jump() {
    if (st.over) { reset(); return; }
    if (!st.run) { st.run = true; status.textContent = 'Кольца: 0'; ctx.started(); }
    if (st.jumps >= 2) return;
    st.vy = st.jumps ? -9.2 : -10.6;
    st.jumps += 1;
    sound('tap');
  }

  function crash(text) {
    st.over = true; st.run = false;
    sound('lose');
    haptic('lose');
    const result = st.rings >= 30 ? 'wins' : 'losses';
    showOutcome(status, `${trText(text)}. ${trText('Колец')}: ${st.rings}`, result);
    ctx.finish(result, { score: String(st.rings) });
  }

  function update(dt) {
    st.t += dt;
    st.speed = Math.min(10, st.speed + 0.0016 * dt);
    st.x += st.speed * dt;
    while (st.next < st.x + width + 60) spawn();
    st.items = st.items.filter(it => it.x + (it.w || 20) > st.x - 80);

    const wx = st.x + PX;              // левый край героя в координатах трассы
    const prevBottom = st.y + PH;
    st.vy += 0.55 * dt;
    st.y += st.vy * dt;
    // опора под ногами: земля, если не яма, или верх стены
    let floor = st.items.some(it => it.kind === 'pit' && wx + 6 > it.x && wx + PW - 6 < it.x + it.w) ? H + 99 : GROUND;
    for (const it of st.items) {
      if (it.kind === 'wall' && solid(it, wx) && prevBottom <= GROUND - it.h + 2) floor = Math.min(floor, GROUND - it.h);
    }
    if (st.y + PH >= floor && st.vy >= 0) { st.y = floor - PH; st.vy = 0; st.jumps = 0; }
    if (st.y > H) return crash('Упали в яму');

    for (const it of st.items) {
      if (it.kind === 'ring' && !it.got && Math.abs(it.x - (wx + PW / 2)) < 20 && Math.abs(it.y - (st.y + PH / 2)) < 24) {
        it.got = true;
        st.rings += 1;
        status.textContent = 'Кольца: ' + st.rings;
        sound('coin');
        st.sparks.push({ x: it.x - st.x, y: it.y, t: 0 });
      } else if (it.kind === 'wall' && solid(it, wx) && st.y + PH > GROUND - it.h + 3) {
        return crash('Врезались в стену');
      } else if (it.kind === 'spikes' && wx + PW - 5 > it.x && wx + 5 < it.x + it.w && st.y + PH > GROUND - it.h + 4) {
        return crash('Наступили на шипы');
      }
    }
  }

  function draw() {
    const sx = st.x;
    const sky = g.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#1d3b6e');
    sky.addColorStop(1, '#3f7fb8');
    g.fillStyle = sky;
    g.fillRect(0, 0, width, H);
    // холмы на фоне едут медленнее трассы
    g.fillStyle = '#2f6f5a';
    for (let i = -1; i < width / 160 + 2; i++) {
      const hx = i * 160 - (sx * 0.3) % 160;
      g.beginPath();
      g.arc(hx, GROUND + 20, 90, Math.PI, 0);
      g.fill();
    }
    // земля с ямами
    g.fillStyle = '#7a5230';
    g.fillRect(0, GROUND, width, H - GROUND);
    g.fillStyle = '#4caf7d';
    g.fillRect(0, GROUND, width, 8);
    for (const it of st.items) {
      const x = it.x - sx;
      if (it.kind === 'pit') {
        g.fillStyle = '#0d1b2e';
        g.fillRect(x, GROUND, it.w, H - GROUND);
      } else if (it.kind === 'wall') {
        g.fillStyle = '#9c6b3f';
        g.fillRect(x, GROUND - it.h, it.w, it.h);
        g.fillStyle = '#b8834f';
        g.fillRect(x, GROUND - it.h, it.w, 6);
      } else if (it.kind === 'spikes') {
        g.fillStyle = '#d9dee5';
        for (let k = 0; k < it.w / 12; k++) {
          g.beginPath();
          g.moveTo(x + k * 12, GROUND);
          g.lineTo(x + k * 12 + 6, GROUND - it.h);
          g.lineTo(x + k * 12 + 12, GROUND);
          g.fill();
        }
      } else if (it.kind === 'ring' && !it.got) {
        const squeeze = Math.abs(Math.cos(st.t / 9 + it.x / 50));
        g.strokeStyle = '#ffd166';
        g.lineWidth = 3.5;
        g.beginPath();
        g.ellipse(x, it.y, 3 + 6 * squeeze, 9, 0, 0, Math.PI * 2);
        g.stroke();
      }
    }
    st.sparks = st.sparks.filter(s => {
      s.t += 1;
      g.fillStyle = `rgba(255, 209, 102, ${1 - s.t / 20})`;
      g.font = '14px sans-serif';
      g.fillText('+1', s.x - 6, s.y - s.t);
      return s.t < 20;
    });
    hero();
    g.fillStyle = '#fff';
    g.font = '700 16px sans-serif';
    g.fillText('◎ ' + st.rings, 12, 24);
  }

  // Герой — круглый бегун с повязкой; ноги мелькают на бегу, в прыжке он крутится
  function hero() {
    const cx = PX + PW / 2, cy = st.y + PH / 2;
    g.save();
    g.translate(cx, cy);
    if (st.jumps) g.rotate(st.t / 4);
    if (st.run && !st.jumps) {
      const leg = Math.sin(st.t / 2.2) * 6;
      g.strokeStyle = '#3a2a1e';
      g.lineWidth = 4;
      g.beginPath();
      g.moveTo(-4, 8); g.lineTo(-4 + leg, 16);
      g.moveTo(4, 8); g.lineTo(4 - leg, 16);
      g.stroke();
    }
    g.fillStyle = '#ff8a3d';
    g.beginPath();
    g.arc(0, 0, 14, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#e5384f';
    g.fillRect(-14, -7, 28, 5);
    g.fillRect(-20, -6, 7, 3);
    g.fillStyle = '#fff';
    g.beginPath();
    g.arc(6, -1, 4, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#1b1b1b';
    g.beginPath();
    g.arc(7.5, -1, 2, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }

  function frame(ts) {
    const dt = Math.min(3, (ts - (last || ts)) / 16.7);
    last = ts;
    if (st.run) update(dt);
    draw();
    raf = requestAnimationFrame(frame);
  }

  canvas.addEventListener('pointerdown', e => { e.preventDefault(); jump(); });
  bindKeys({ ' ': jump, Enter: jump, ArrowUp: jump, w: jump, ц: jump });
  root.appendChild(button('Прыжок', 'btn wide', jump));
  reset();
  raf = requestAnimationFrame(frame);
  return () => cancelAnimationFrame(raf);
};

/* Блоки: ставим фигуры на поле 8×8, заполненный ряд или столбец исчезает */
const BLOCK_SHAPES = [
  [[0, 0]],
  [[0, 0], [0, 1]], [[0, 0], [1, 0]],
  [[0, 0], [0, 1], [0, 2]], [[0, 0], [1, 0], [2, 0]],
  [[0, 0], [0, 1], [0, 2], [0, 3]], [[0, 0], [1, 0], [2, 0], [3, 0]],
  [[0, 0], [0, 1], [0, 2], [0, 3], [0, 4]], [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0]],
  [[0, 0], [0, 1], [1, 0], [1, 1]],
  [[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2], [2, 0], [2, 1], [2, 2]],
  [[0, 0], [1, 0], [1, 1]], [[0, 1], [1, 0], [1, 1]], [[0, 0], [0, 1], [1, 0]], [[0, 0], [0, 1], [1, 1]],
  [[0, 0], [1, 0], [2, 0], [2, 1]], [[0, 0], [0, 1], [0, 2], [1, 0]], [[0, 0], [0, 1], [1, 1], [2, 1]], [[1, 0], [1, 1], [1, 2], [0, 2]],
  [[0, 0], [0, 1], [0, 2], [1, 1]], [[1, 0], [1, 1], [1, 2], [0, 1]],
  [[0, 0], [1, 0], [2, 0], [1, 1]], [[0, 1], [1, 1], [2, 1], [1, 0]],
  [[0, 0], [0, 1], [1, 1], [1, 2]], [[1, 0], [1, 1], [0, 1], [0, 2]],
  [[0, 0], [1, 0], [2, 0], [2, 1], [2, 2]], [[0, 2], [1, 2], [2, 2], [2, 1], [2, 0]]
];
const BLOCK_COLORS = ['#e5695b', '#f2a54a', '#e8cf4d', '#4caf7d', '#4ea3f0', '#8a6cf0', '#e05fa4'];

/* Петрик, капусточка: капусту он ест, только когда смотрит на вас */
const PETRIK_VOICE = {};

function petrikVoice(name, force) {
  const level = VOLUME[SETTINGS.volume] || 0;
  if (!level) return;
  const clip = PETRIK_VOICE[name] = PETRIK_VOICE[name] || new Audio('petrik/' + name + '.mp3');
  if (!force && !clip.paused) return;
  clip.volume = level;
  clip.currentTime = 0;
  clip.play().catch(() => {});
}

GAMES.petrik = function (root, ctx) {
  const status = statusLine(root, 'Нажмите «Капусточка», чтобы начать');
  const stage = el('div', 'petrik-stage');
  const hearts = el('div', 'petrik-hearts');
  const hare = el('img', 'petrik');
  const cabbage = el('div', 'petrik-cabbage', '🥬');
  hare.alt = 'Петрик';
  stage.append(hearts, el('div', 'petrik-eyes', '👀'), hare, cabbage);
  root.appendChild(stage);
  root.appendChild(button('🥬 Капусточка', 'btn wide petrik-feed', tap));
  hintLine(root, 'Давайте капусту, только когда Петрик смотрит на вас. Отвлёкся — проигнорирует.');
  ['look', 'chew', 'groom', 'away'].forEach(name => { new Image().src = `petrik/${name}.webp`; });
  bindKeys({ ' ': tap, Enter: tap });

  let st, timer = null;
  const later = (ms, fn) => { clearTimeout(timer); timer = setTimeout(fn, ms); };
  const pose = name => { st.pose = name; hare.src = `petrik/${name}.webp`; stage.classList.toggle('looking', name === 'look'); };
  const drawHearts = () => { hearts.textContent = '❤️'.repeat(st.lives) + '🤍'.repeat(3 - st.lives); };
  const score = () => `Капусток: ${st.score}` + (st.streak >= 10 ? ' · ×2' : '');

  function reset() {
    st = { run: false, over: false, busy: false, score: 0, streak: 0, lives: 3, pose: 'look' };
    pose('look');
    drawHearts();
  }

  // Петрик занят своим делом, а потом ненадолго смотрит на игрока; ближе к концу ещё и дёргается впустую
  function distract() {
    pose(Math.random() < 0.5 ? 'groom' : 'away');
    const wait = 600 + Math.random() * Math.max(400, 1800 - st.score * 30);
    if (st.score > 8 && Math.random() < 0.35) later(wait / 2, () => { replay(hare, 'shake'); later(wait / 2, look); });
    else later(wait, look);
  }

  function look() {
    pose('look');
    later(Math.max(380, 1100 - st.score * 20), distract);
  }

  function start() {
    reset();
    st.run = true;
    status.classList.remove('win', 'lose');
    status.textContent = score();
    petrikVoice('start', true);
    ctx.started();
    later(1600, distract);
  }

  function finish() {
    st.run = false;
    st.over = true;
    clearTimeout(timer);
    pose('away');
    const result = st.score >= 30 ? 'wins' : 'losses';
    showOutcome(status, `${trText('Петрик наелся')}. ${trText('Капусток')}: ${st.score}`, result);
    ctx.finish(result, { score: String(st.score) });
    setTimeout(() => { st.over = false; }, 900);
  }

  function tap() {
    if (!st.run) {
      if (!st.over) start();
      return;
    }
    if (st.busy) return;
    st.busy = true;
    if (st.pose === 'look') {
      clearTimeout(timer);
      st.streak += 1;
      st.score += st.streak > 10 ? 2 : 1;
      pose('chew');
      replay(cabbage, 'fly');
      sound('crunch');
      haptic('tap');
      petrikVoice('kapusta');
      status.textContent = score();
      if (st.streak === 10) toast('🔥 10 подряд — теперь капуста ×2!');
      setTimeout(() => { st.busy = false; if (st.run) distract(); }, 450);
      return;
    }
    st.streak = 0;
    st.lives -= 1;
    drawHearts();
    replay(stage, 'shake');
    haptic('lose');
    petrikVoice('sad', true);
    status.textContent = st.lives ? trText('Петрик проигнорировал') + ' · ' + score() : '';
    setTimeout(() => { st.busy = false; }, 350);
    if (!st.lives) finish();
  }

  reset();
  return () => { clearTimeout(timer); st.run = false; };
};

GAMES.blocks = function (root, ctx) {
  const N = 8;
  let grid, tray, score, combo, over, drag = null, chosen = null;
  const status = statusLine(root, 'Очки: 0');
  const cell = fitCell(N, 400, 36);
  const step = cell + 3;
  const boardEl = makeBoard(root, N, cell, 3);
  boardEl.classList.add('blocks-board');
  const trayEl = el('div', 'blocks-tray');
  root.appendChild(trayEl);
  hintLine(root, 'Перетаскивайте фигуры на поле. Полный ряд или столбец исчезает.');
  const cells = [];
  for (let i = 0; i < N * N; i++) {
    const c = el('div', 'cell blk-cell');
    c.style.height = cell + 'px';
    c.addEventListener('click', () => { if (chosen !== null) place(chosen, Math.floor(i / N), i % N); });
    cells.push(c);
    boardEl.appendChild(c);
  }

  const fits = (shape, r, c) => shape.every(([dr, dc]) =>
    r + dr >= 0 && r + dr < N && c + dc >= 0 && c + dc < N && !grid[(r + dr) * N + c + dc]);
  const fitsAnywhere = shape => grid.some((_, i) => fits(shape, Math.floor(i / N), i % N));

  // Ряды и столбцы, которые заполнятся, если поставить фигуру сюда
  function lines(shape, r, c) {
    const g = grid.slice();
    shape.forEach(([dr, dc]) => { g[(r + dr) * N + c + dc] = 1; });
    const cleared = new Set();
    let count = 0;
    for (let k = 0; k < N; k++) {
      let row = true, col = true;
      for (let j = 0; j < N; j++) { row = row && !!g[k * N + j]; col = col && !!g[j * N + k]; }
      if (row) { count++; for (let j = 0; j < N; j++) cleared.add(k * N + j); }
      if (col) { count++; for (let j = 0; j < N; j++) cleared.add(j * N + k); }
    }
    return { cleared, count };
  }

  function paint(preview) {
    cells.forEach((c, i) => {
      c.style.background = grid[i] || '';
      c.classList.toggle('filled', !!grid[i]);
      c.classList.remove('ghost', 'clearing');
    });
    if (!preview) return;
    preview.cells.forEach(i => { cells[i].classList.add('ghost'); cells[i].style.background = preview.color; });
    preview.cleared.forEach(i => cells[i].classList.add('clearing'));
  }

  function newTray() {
    tray = [0, 1, 2].map(() => ({ shape: pick(BLOCK_SHAPES), color: pick(BLOCK_COLORS), used: false }));
  }

  function renderTray() {
    trayEl.innerHTML = '';
    const mini = Math.max(12, Math.floor(cell * 0.5));
    tray.forEach((piece, index) => {
      const slot = el('div', 'blk-slot' + (chosen === index ? ' on' : ''));
      if (!piece.used) {
        const shape = shapeEl(piece, mini, 2);
        if (!over && !fitsAnywhere(piece.shape)) shape.classList.add('stuck');
        slot.appendChild(shape);
        slot.addEventListener('pointerdown', e => startDrag(e, index));
      }
      trayEl.appendChild(slot);
    });
  }

  function shapeEl(piece, size, gap) {
    const rows = Math.max(...piece.shape.map(p => p[0])) + 1;
    const cols = Math.max(...piece.shape.map(p => p[1])) + 1;
    const node = el('div', 'blk-shape');
    node.style.gridTemplateColumns = `repeat(${cols}, ${size}px)`;
    node.style.gridTemplateRows = `repeat(${rows}, ${size}px)`;
    node.style.gap = gap + 'px';
    piece.shape.forEach(([r, c]) => {
      const b = el('i');
      b.style.gridRow = r + 1;
      b.style.gridColumn = c + 1;
      b.style.background = piece.color;
      node.appendChild(b);
    });
    return node;
  }

  // Клетка поля под верхним левым углом фигуры, которую несёт палец
  function target(x, y) {
    const box = boardEl.getBoundingClientRect();
    const pad = parseFloat(getComputedStyle(boardEl).paddingLeft) || 0;
    return [Math.round((y - drag.dy - box.top - pad) / step), Math.round((x - drag.dx - box.left - pad) / step)];
  }

  function startDrag(e, index) {
    if (over || tray[index].used) return;
    e.preventDefault();
    const piece = tray[index];
    const ghost = shapeEl(piece, cell, 3);
    ghost.classList.add('blk-drag');
    document.body.appendChild(ghost);
    const rows = Math.max(...piece.shape.map(p => p[0])) + 1;
    const cols = Math.max(...piece.shape.map(p => p[1])) + 1;
    // фигура плывёт над пальцем, чтобы её было видно
    drag = { index, ghost, x0: e.clientX, y0: e.clientY, moved: false, dx: cols * step / 2, dy: rows * step + 28, spot: null };
    move(e);
    const onMove = ev => move(ev);
    const onUp = ev => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      drop(ev);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }

  function move(e) {
    if (!drag) return;
    if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > 8) drag.moved = true;
    drag.ghost.style.transform = `translate(${e.clientX - drag.dx}px, ${e.clientY - drag.dy}px)`;
    const [r, c] = target(e.clientX, e.clientY);
    const piece = tray[drag.index];
    if (fits(piece.shape, r, c)) {
      drag.spot = [r, c];
      paint({ cells: piece.shape.map(([dr, dc]) => (r + dr) * N + c + dc), color: piece.color, cleared: lines(piece.shape, r, c).cleared });
    } else {
      drag.spot = null;
      paint();
    }
  }

  function drop() {
    const d = drag;
    drag = null;
    d.ghost.remove();
    if (d.spot) return place(d.index, d.spot[0], d.spot[1]);
    paint();
    // короткое касание без переноса — выбрать фигуру и поставить её нажатием на поле
    if (!d.moved) {
      chosen = chosen === d.index ? null : d.index;
      renderTray();
    }
  }

  function place(index, r, c) {
    const piece = tray[index];
    if (!fits(piece.shape, r, c)) {
      haptic('lose');
      return;
    }
    const { cleared, count } = lines(piece.shape, r, c);
    piece.shape.forEach(([dr, dc]) => { grid[(r + dr) * N + c + dc] = piece.color; });
    piece.used = true;
    chosen = null;
    score += piece.shape.length;
    if (count) {
      combo += 1;
      score += count * count * 10 + (combo - 1) * 10;
      cleared.forEach(i => { grid[i] = 0; });
      sound('coin');
      haptic('win');
    } else {
      combo = 0;
      sound('tick');
      haptic('tap');
    }
    status.textContent = 'Очки: ' + score;
    if (count > 1) toast(`${trText('Сразу линий')}: ${count}`);
    else if (combo > 1) toast(`${trText('Комбо')} ×${combo}`);
    if (tray.every(p => p.used)) newTray();
    paint();
    if (count) cleared.forEach(i => replay(cells[i], 'pop'));
    if (!tray.some(p => !p.used && fitsAnywhere(p.shape))) return end();
    renderTray();
  }

  function end() {
    over = true;
    renderTray();
    const result = score >= 300 ? 'wins' : 'losses';
    showOutcome(status, trText('Фигуры больше некуда ставить') + '. ' + trText('Очки') + ': ' + score, result);
    ctx.finish(result, { score: String(score) });
  }

  function reset() {
    grid = Array(N * N).fill(0);
    score = 0; combo = 0; over = false; chosen = null;
    status.classList.remove('win', 'lose');
    status.textContent = 'Очки: 0';
    newTray();
    paint();
    renderTray();
  }

  root.appendChild(button('Заново', 'btn wide secondary', reset));
  reset();
  ctx.started();
  return () => { if (drag) drag.ghost.remove(); };
};

/* Шашки: русские правила против бота */

/* Ходы по русским правилам. Доска — 64 клетки: '' пусто, w/b — шашки, W/B — дамки.
   Бить обязательно и до конца; сбитые снимаются после хода («турецкий удар» запрещён);
   простая, дошедшая до края во время боя, дальше бьёт как дамка. */
const CHECKERS = (() => {
  const DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  const at = (r, c) => (r >= 0 && r < 8 && c >= 0 && c < 8 ? r * 8 + c : -1);
  const side = p => p.toLowerCase();
  const isKing = p => p === 'W' || p === 'B';
  const lastRow = s => (s === 'w' ? 0 : 7);
  const forward = s => (s === 'w' ? -1 : 1);

  function start() {
    const b = Array(64).fill('');
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        if ((r + c) % 2 === 1 && r < 3) b[r * 8 + c] = 'b';
        if ((r + c) % 2 === 1 && r > 4) b[r * 8 + c] = 'w';
      }
    }
    return b;
  }

  // Продолжения боя с клетки sq: шашка уже снята с from, сбитые лежат до конца хода
  function jumps(b, s, sq, king, path, taken, out) {
    const r = Math.floor(sq / 8), c = sq % 8;
    const free = i => i >= 0 && (b[i] === '' || i === path[0]) && !taken.includes(i);
    const enemy = i => i >= 0 && b[i] && side(b[i]) !== s && !taken.includes(i) && i !== path[0];
    for (const [dr, dc] of DIRS) {
      let k = 1;
      if (king) while (free(at(r + dr * k, c + dc * k))) k++;
      const victim = at(r + dr * k, c + dc * k);
      if (!enemy(victim)) continue;
      const lands = [];
      for (let j = k + 1; ; j++) {
        const land = at(r + dr * j, c + dc * j);
        if (!free(land)) break;
        lands.push(land);
        if (!king) break;
      }
      // Дамка обязана встать туда, откуда бой продолжается, если такое поле есть
      const tries = lands.map(land => {
        const crowned = king || Math.floor(land / 8) === lastRow(s);
        const more = [];
        jumps(b, s, land, crowned, path.concat(land), taken.concat(victim), more);
        return { land, crowned, more };
      });
      const going = tries.filter(t => t.more.length);
      for (const t of going.length ? going : tries) {
        if (t.more.length) out.push(...t.more);
        else out.push({ path: path.concat(t.land), taken: taken.concat(victim), crown: t.crowned });
      }
    }
  }

  function moves(b, s) {
    const caps = [], steps = [];
    for (let i = 0; i < 64; i++) {
      if (!b[i] || side(b[i]) !== s) continue;
      const king = isKing(b[i]);
      const before = caps.length;
      jumps(b, s, i, king, [i], [], caps);
      for (let j = before; j < caps.length; j++) caps[j].crown = caps[j].crown && !king;
      if (caps.length) continue;
      const r = Math.floor(i / 8), c = i % 8;
      for (const [dr, dc] of DIRS) {
        if (!king && dr !== forward(s)) continue;
        for (let k = 1; ; k++) {
          const to = at(r + dr * k, c + dc * k);
          if (to < 0 || b[to]) break;
          steps.push({ path: [i, to], taken: [], crown: !king && Math.floor(to / 8) === lastRow(s) });
          if (!king) break;
        }
      }
    }
    return caps.length ? caps : steps;
  }

  function apply(b, m) {
    const n = b.slice();
    const from = m.path[0], to = m.path[m.path.length - 1];
    const piece = n[from];
    n[from] = '';
    m.taken.forEach(i => { n[i] = ''; });
    n[to] = m.crown ? piece.toUpperCase() : piece;
    return n;
  }

  // Оценка для чёрных (бота): дамка дороже, простые ценнее ближе к превращению
  function score(b) {
    let v = 0;
    b.forEach((p, i) => {
      if (!p) return;
      const r = Math.floor(i / 8), c = i % 8;
      const center = (c > 1 && c < 6 && r > 1 && r < 6) ? 0.1 : 0;
      const val = isKing(p) ? 3 : 1 + (side(p) === 'b' ? r : 7 - r) * 0.05;
      v += (side(p) === 'b' ? 1 : -1) * (val + center);
    });
    return v;
  }

  function search(b, s, depth, alpha, beta) {
    const list = moves(b, s);
    if (!list.length) return s === 'b' ? -100 - depth : 100 + depth;
    if (depth === 0) return score(b);
    let best = s === 'b' ? -Infinity : Infinity;
    for (const m of list) {
      const v = search(apply(b, m), s === 'b' ? 'w' : 'b', depth - 1, alpha, beta);
      if (s === 'b') { best = Math.max(best, v); alpha = Math.max(alpha, v); }
      else { best = Math.min(best, v); beta = Math.min(beta, v); }
      if (beta <= alpha) break;
    }
    return best;
  }

  function botMove(b, depth) {
    const list = moves(b, 'b');
    let best = -Infinity, pickList = [];
    for (const m of list) {
      const v = search(apply(b, m), 'w', depth - 1, -Infinity, Infinity) + Math.random() * 0.05;
      if (v > best) { best = v; pickList = [m]; }
    }
    return pickList[0] || null;
  }

  return { start, moves, apply, botMove, isKing, side };
})();

GAMES.checkers = function (root, ctx) {
  let board, turn, selected, over, lastMove, quiet;
  const status = statusLine(root, 'Ваш ход');
  const size = fitCell(8, 420, 24);
  const boardEl = makeBoard(root, 8, size, 0);
  boardEl.classList.add('checkers');
  hintLine(root, 'Бить обязательно. Дамка ходит на любое расстояние.');

  function legal() { return CHECKERS.moves(board, 'w'); }

  function render() {
    boardEl.innerHTML = '';
    const list = over || turn !== 'w' ? [] : legal();
    const movable = new Set(list.map(m => m.path[0]));
    const targets = selected === null ? new Set() :
      new Set(list.filter(m => m.path[0] === selected).map(m => m.path[m.path.length - 1]));
    for (let i = 0; i < 64; i++) {
      const dark = (Math.floor(i / 8) + i % 8) % 2 === 1;
      const cell = el('button', 'cell ck-cell' + (dark ? ' dark' : ''));
      cell.style.width = cell.style.height = size + 'px';
      if (lastMove && lastMove.includes(i)) cell.classList.add('last');
      if (targets.has(i)) cell.classList.add('target');
      const p = board[i];
      cell.ariaLabel = square(i, 8, p && (CHECKERS.side(p) === 'w' ? '⚪' : '⚫'));
      if (p) {
        const man = el('span', 'ck-piece ' + (CHECKERS.side(p) === 'w' ? 'white' : 'black'));
        if (CHECKERS.isKing(p)) man.appendChild(icon('crown'));
        if (i === selected) man.classList.add('picked');
        else if (movable.has(i) && selected === null) man.classList.add('can');
        cell.appendChild(man);
      }
      cell.addEventListener('click', () => tap(i, list));
      boardEl.appendChild(cell);
    }
  }

  function tap(i, list) {
    if (over || turn !== 'w') return;
    if (board[i] && CHECKERS.side(board[i]) === 'w') {
      if (!list.some(m => m.path[0] === i)) {
        toast(list[0] && list[0].taken.length ? 'Сначала нужно бить' : 'Этой шашке некуда ходить');
        return;
      }
      selected = selected === i ? null : i;
      haptic('tap');
      return render();
    }
    if (selected === null) return;
    // одно и то же поле бывает концом разных цепочек — берём ту, где больше сбитых
    const options = list.filter(m => m.path[0] === selected && m.path[m.path.length - 1] === i)
      .sort((a, b) => b.taken.length - a.taken.length);
    if (!options.length) return;
    play(options[0], 'w');
  }

  function play(m, who) {
    board = CHECKERS.apply(board, m);
    lastMove = m.path;
    selected = null;
    quiet = m.taken.length ? 0 : quiet + 1;
    sound(m.taken.length ? 'coin' : 'tick');
    turn = who === 'w' ? 'b' : 'w';
    render();
    if (check()) return;
    if (turn === 'b') {
      status.textContent = 'Бот думает';
      setTimeout(() => {
        if (over) return;
        play(CHECKERS.botMove(board, 4), 'b');
      }, 450);
    } else {
      status.textContent = legal()[0].taken.length ? 'Ваш ход, нужно бить' : 'Ваш ход';
    }
  }

  function check() {
    const left = s => board.some(p => p && CHECKERS.side(p) === s);
    let result = null, text = '';
    if (!left('b') || !CHECKERS.moves(board, 'b').length && turn === 'b') {
      result = 'wins'; text = 'Победа';
    } else if (!left('w') || !CHECKERS.moves(board, 'w').length && turn === 'w') {
      result = 'losses'; text = 'Бот выиграл';
    } else if (quiet >= 60) {
      result = 'draws'; text = 'Ничья: 30 ходов без взятий';
    }
    if (!result) return false;
    over = true;
    render();
    showOutcome(status, text, result);
    ctx.finish(result, { opponent: 'бот' });
    return true;
  }

  function reset() {
    board = CHECKERS.start();
    turn = 'w'; selected = null; over = false; lastMove = null; quiet = 0;
    status.classList.remove('win', 'lose');
    status.textContent = 'Ваш ход';
    render();
  }

  root.appendChild(button('Новая партия', 'btn wide secondary', reset));
  reset();
  return () => { over = true; };
};

/* Мототрип: байк сверху на трёхполосной дороге. Бак пустеет — ловим канистры, объезжаем всё,
   что на дороге. Каждый километр — новый уровень и новая местность. */
GAMES.moto = function (root, ctx) {
  const W = fitWidth(400);
  const H = Math.max(420, Math.min(540, window.innerHeight - 300));
  const [canvas, g] = hiDpiCanvas(W, H);
  canvas.className = 'moto-canvas';
  root.appendChild(canvas);
  const status = statusLine(root, '');

  const SIDE = Math.round(W * 0.13), RW = W - SIDE * 2, LANE = RW / 3, PY = H - 110;
  const lane = i => SIDE + LANE * (i + 0.5);
  const KM = trText('км'), LV = trText('ур.');      // на холсте переводчик страницы текст не видит
  // Скруглённый прямоугольник новым контуром: иначе fill() перекрасит и всё нарисованное до него.
  // roundRect есть не во всех встроенных браузерах Telegram.
  const rrect = (x, y, w, h, r) => { g.beginPath(); if (g.roundRect) g.roundRect(x, y, w, h, r); else g.rect(x, y, w, h); };
  const rnd = (a, b) => a + Math.random() * (b - a);

  // Местность меняется каждый километр; после серпантина всё по кругу, только быстрее
  const ZONES = [
    { name: 'Деревня', ground: '#5d9b3f', dots: '#4e8a33', shoulder: '#b99a6b', props: ['palm', 'hut', 'palm', 'fence', 'banana'] },
    { name: 'Рисовые поля', ground: '#86b84c', dots: '#6fa33b', shoulder: '#a88e62', props: ['paddy', 'paddy', 'palm', 'hut'] },
    { name: 'Город', ground: '#8d9096', dots: '#80838a', shoulder: '#b5b7bb', props: ['house', 'house', 'lamp', 'stall', 'parked'] },
    { name: 'Ночной рынок', ground: '#6e6258', dots: '#62574e', shoulder: '#9c8f80', props: ['stall', 'stall', 'lamp', 'house'], night: true },
    { name: 'Горный серпантин', ground: '#7d7a5c', dots: '#6c6a4f', shoulder: '#a39c82', props: ['rock', 'pine', 'rock', 'pine'] }
  ];

  let st, raf = null, last = 0;
  const held = { left: false, right: false };

  function reset() {
    st = {
      x: lane(1), vx: 0, v: 4, dist: 0, time: 0, level: 1, fuel: 100, score: 0,
      coins: 0, cans: 0, close: 0, items: [], props: [], fx: [], pops: [], warn: [],
      gap: 320, propGap: 0, run: false, over: false, tick: 0, shake: 0,
      shield: false, guard: 0, nitro: 0, slip: 0, cause: ''
    };
    for (let y = H; y > -60; y -= 70) addProp(y);
    status.classList.remove('win', 'lose');
    status.textContent = 'Нажмите «Поехали»';
  }

  const zone = () => ZONES[(st.level - 1) % ZONES.length];

  /* ---------- обочина ---------- */
  function addProp(y) {
    const z = zone();
    ['L', 'R'].forEach(side => {
      if (Math.random() < 0.25) return;
      st.props.push({ side, y: y + rnd(-20, 20), type: pick(z.props), seed: Math.random(), zone: z });
    });
  }

  function drawProp(p) {
    const x = p.side === 'L' ? SIDE * 0.45 : W - SIDE * 0.45, y = p.y, s = Math.min(1.2, SIDE / 48), k = p.seed;
    g.save();
    g.translate(x, y);
    g.scale(s, s);
    shadow(4, 6, 16, 8);
    switch (p.type) {
      case 'palm':
        g.strokeStyle = '#2f7a3a'; g.lineWidth = 5;
        for (let i = 0; i < 6; i++) {
          const a = k * 6 + i * Math.PI / 3;
          g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(Math.cos(a) * 12, Math.sin(a) * 12 - 4, Math.cos(a) * 20, Math.sin(a) * 20); g.stroke();
        }
        g.fillStyle = '#6b4a2b'; circle(0, 0, 4);
        break;
      case 'banana':
        g.fillStyle = '#3f9442';
        for (let i = 0; i < 4; i++) { g.save(); g.rotate(k * 3 + i * 1.57); g.beginPath(); g.ellipse(9, 0, 10, 4, 0, 0, Math.PI * 2); g.fill(); g.restore(); }
        break;
      case 'hut':
        g.fillStyle = '#c89b55'; g.fillRect(-15, -13, 30, 26);
        g.fillStyle = '#a77b3c'; g.beginPath(); g.moveTo(-15, -13); g.lineTo(0, 0); g.lineTo(-15, 13); g.fill();
        g.beginPath(); g.moveTo(15, -13); g.lineTo(0, 0); g.lineTo(15, 13); g.fill();
        break;
      case 'fence':
        g.fillStyle = '#8b6a43';
        for (let i = -2; i <= 2; i++) g.fillRect(-2, i * 9 - 2, 4, 4);
        g.fillRect(-1, -20, 2, 40);
        break;
      case 'paddy':
        g.fillStyle = '#5aa0c8'; g.fillRect(-16, -16, 32, 32);
        g.fillStyle = '#7cc35a';
        for (let i = -12; i <= 12; i += 6) for (let j = -12; j <= 12; j += 6) g.fillRect(i - 1, j - 1, 3, 3);
        g.strokeStyle = '#9b8456'; g.lineWidth = 2; g.strokeRect(-16, -16, 32, 32);
        break;
      case 'house': {
        const roofs = ['#c0504d', '#4f81bd', '#9bbb59', '#e0a03a', '#8064a2'];
        g.fillStyle = roofs[Math.floor(k * roofs.length)]; g.fillRect(-18, -22, 36, 44);
        g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(0, -22, 18, 44);
        g.fillStyle = '#d9d9d9'; g.fillRect(-12, -14, 8, 6);
        break;
      }
      case 'lamp':
        g.fillStyle = '#555'; g.fillRect(-2, -2, 4, 4);
        g.strokeStyle = '#555'; g.lineWidth = 2; g.beginPath(); g.moveTo(0, 0); g.lineTo(p.side === 'L' ? 14 : -14, 0); g.stroke();
        g.fillStyle = '#ffe9a3'; circle(p.side === 'L' ? 15 : -15, 0, 3);
        break;
      case 'stall': {
        const tents = ['#e5384f', '#f2a54a', '#3fbf87', '#4ea3f0'];
        g.fillStyle = tents[Math.floor(k * tents.length)]; circle(0, 0, 16);
        g.strokeStyle = 'rgba(255,255,255,.7)'; g.lineWidth = 1.5;
        for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.cos(a) * 16, Math.sin(a) * 16); g.stroke(); }
        break;
      }
      case 'parked':
        g.rotate(Math.PI / 2 + (k - 0.5) * 0.4);
        bike(0, 0, 0, ['#4ea3f0', '#3fbf87', '#ffd166'][Math.floor(k * 3)], null, true);
        break;
      case 'rock':
        g.fillStyle = '#8a8478'; g.beginPath();
        for (let i = 0; i < 7; i++) { const a = i * 0.9, r = 11 + ((k * 97 * (i + 1)) % 7); g.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
        g.fill(); g.fillStyle = 'rgba(255,255,255,.15)'; circle(-4, -4, 4);
        break;
      case 'pine':
        g.fillStyle = '#2d5e3a'; circle(0, 0, 14); g.fillStyle = '#3b7449'; circle(-2, -2, 9); g.fillStyle = '#4a8a57'; circle(-3, -3, 4);
        break;
    }
    g.restore();
  }

  /* ---------- рисование ---------- */
  function circle(x, y, r) { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); }
  function shadow(dx, dy, rx, ry) { g.fillStyle = 'rgba(0,0,0,.22)'; g.beginPath(); g.ellipse(dx, dy, rx, ry, 0, 0, Math.PI * 2); g.fill(); }

  // Мотоцикл сверху: колёса, бак, седок в шлеме; lean — наклон на повороте
  function bike(x, y, lean, color, helmet, parked) {
    g.save();
    g.translate(x, y);
    if (!parked) shadow(3, 5, 10, 22);
    g.rotate(lean);
    g.fillStyle = '#1d1d1f';
    rrect(-3.5, -24, 7, 13, 3); g.fill();
    rrect(-3.5, 11, 7, 14, 3); g.fill();
    g.fillStyle = color;
    rrect(-7, -15, 14, 30, 6); g.fill();
    g.fillStyle = 'rgba(255,255,255,.35)'; rrect(-4, -13, 4, 10, 2); g.fill();
    g.strokeStyle = '#2b2b2b'; g.lineWidth = 2.5; g.beginPath(); g.moveTo(-11, -14); g.lineTo(11, -14); g.stroke();
    if (helmet) {
      g.fillStyle = '#3a3f4a'; g.beginPath(); g.ellipse(0, 3, 11, 6.5, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#2b2f37'; circle(-9, -4, 2.5); circle(9, -4, 2.5);          // руки на руле
      g.fillStyle = helmet; circle(0, 0, 6.5);
      g.strokeStyle = 'rgba(20,30,40,.9)'; g.lineWidth = 2.5;
      g.beginPath(); g.arc(0, 0, 5, Math.PI * 1.2, Math.PI * 1.8); g.stroke();   // козырёк спереди
      g.fillStyle = 'rgba(255,255,255,.45)'; circle(-2.5, 1.5, 1.6);
    }
    g.restore();
  }

  function tuk(it) {
    g.save();
    g.translate(it.x, it.y);
    shadow(4, 6, 20, 26);
    g.fillStyle = '#1d1d1f';
    g.fillRect(-3, -27, 6, 9); g.fillRect(-20, 10, 6, 12); g.fillRect(14, 10, 6, 12);
    g.fillStyle = it.color;                                                     // корпус: нос уже кузова
    g.beginPath(); g.moveTo(-6, -24); g.lineTo(6, -24); g.lineTo(17, -8); g.lineTo(17, 24); g.lineTo(-17, 24); g.lineTo(-17, -8); g.closePath(); g.fill();
    g.fillStyle = '#9fd3f5'; g.fillRect(-9, -16, 18, 4);                       // лобовое стекло
    g.fillStyle = 'rgba(25, 35, 55, .85)'; rrect(-12, -4, 24, 24, 5); g.fill();   // тент над пассажирами
    g.fillStyle = 'rgba(255,255,255,.25)';
    for (let x = -8; x < 12; x += 7) g.fillRect(x, -4, 2.5, 24);
    g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(-17, 18, 34, 6);
    g.fillStyle = '#f4d19b'; circle(0, -19, 3.5);                               // водитель
    g.fillStyle = '#2b2b2b'; g.beginPath(); g.arc(0, -19, 3.5, Math.PI, 0); g.fill();
    if (it.blink && Math.floor(st.tick / 8) % 2) {
      g.fillStyle = '#ffb300';
      circle(it.blink > 0 ? 16 : -16, 22, 3.5); circle(it.blink > 0 ? 16 : -16, -18, 3.5);
    }
    g.restore();
  }

  function truck(it) {
    g.save();
    g.translate(it.x, it.y);
    shadow(5, 7, 22, 42);
    g.fillStyle = '#1d1d1f';
    [-34, -8, 26].forEach(y => { g.fillRect(-23, y, 5, 12); g.fillRect(18, y, 5, 12); });
    g.fillStyle = it.color; rrect(-20, -44, 40, 64, 4); g.fill();               // кузов
    g.strokeStyle = 'rgba(0,0,0,.2)'; g.lineWidth = 2;
    for (let y = -36; y < 18; y += 9) { g.beginPath(); g.moveTo(-18, y); g.lineTo(18, y); g.stroke(); }
    g.fillStyle = '#d64541'; rrect(-19, 20, 38, 24, 6); g.fill();               // кабина снизу: едет на нас
    g.fillStyle = '#9fd3f5'; rrect(-15, 34, 30, 8, 3); g.fill();
    g.fillStyle = '#fff6c4'; circle(-13, 44, 3); circle(13, 44, 3);
    g.restore();
  }

  function cow(it) {
    g.save();
    g.translate(it.x, it.y);
    g.rotate(Math.sin(st.tick / 40 + it.seed * 6) * 0.25 + it.turn);
    shadow(4, 5, 16, 22);
    g.fillStyle = '#f3efe6'; g.beginPath(); g.ellipse(0, 0, 13, 20, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#2b2b2b'; circle(-5, -6, 5); circle(6, 6, 6); circle(-3, 11, 3);
    g.fillStyle = '#f3efe6'; g.beginPath(); g.ellipse(0, -23, 8, 9, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#f1b7a6'; g.beginPath(); g.ellipse(0, -29, 6, 4, 0, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#d8cbb0'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(-6, -24); g.lineTo(-12, -28); g.moveTo(6, -24); g.lineTo(12, -28); g.stroke();
    g.strokeStyle = '#2b2b2b'; g.lineWidth = 2; g.beginPath(); g.moveTo(0, 20); g.lineTo(Math.sin(st.tick / 6) * 5, 28); g.stroke();
    g.restore();
  }

  function chicken(it) {
    g.save();
    g.translate(it.x, it.y);
    g.rotate(Math.atan2(it.vy2 || 0, it.vx) + Math.PI / 2);
    shadow(2, 3, 8, 9);
    g.strokeStyle = '#e09a2b'; g.lineWidth = 2;
    const step = Math.sin(st.tick / 2) * 3;
    g.beginPath(); g.moveTo(-3, 4); g.lineTo(-3, 9 + step); g.moveTo(3, 4); g.lineTo(3, 9 - step); g.stroke();
    g.fillStyle = '#fff'; g.beginPath(); g.ellipse(0, 0, 7, 9, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#e5384f'; circle(0, -9, 3);
    g.fillStyle = '#f2a54a'; g.beginPath(); g.moveTo(-2, -11); g.lineTo(0, -15); g.lineTo(2, -11); g.fill();
    g.restore();
  }

  function hole(it) {
    g.save();
    g.translate(it.x, it.y);
    g.fillStyle = '#5a5d63'; g.beginPath();
    for (let i = 0; i < 9; i++) { const a = i * 0.7, r = 1 + Math.sin(it.seed * 20 + i * 2) * 0.18; g.lineTo(Math.cos(a) * 19 * r, Math.sin(a) * 12 * r); }
    g.fill();
    g.fillStyle = '#1e2023'; g.beginPath(); g.ellipse(0, 1, 14, 8, 0, 0, Math.PI * 2); g.fill();
    g.restore();
  }

  function puddle(it) {
    g.fillStyle = 'rgba(90, 150, 210, .55)';
    g.beginPath(); g.ellipse(it.x, it.y, 26, 16, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(255, 255, 255, .35)';
    g.beginPath(); g.ellipse(it.x - 8, it.y - 5, 8, 3, -0.4, 0, Math.PI * 2); g.fill();
  }

  // Праздничная процессия: полотно через полосу, люди, флажки и зонт
  function ceremony(it) {
    const x0 = it.x - it.w / 2, y0 = it.y - it.h / 2;
    g.fillStyle = '#c0392b'; g.fillRect(x0 + 4, y0, it.w - 8, it.h);
    g.fillStyle = '#f2c14e';
    for (let y = y0 + 10; y < y0 + it.h; y += 26) g.fillRect(x0 + 4, y, it.w - 8, 6);
    const colors = ['#ffd166', '#9b5de5', '#f4a261', '#00bbf9', '#e76f51'];
    for (let i = 0; i < 14; i++) {
      const px = x0 + 10 + ((i * 37) % (it.w - 20)), py = y0 + 14 + i * (it.h - 28) / 14 + Math.sin(st.tick / 10 + i) * 3;
      g.fillStyle = 'rgba(0,0,0,.2)'; g.beginPath(); g.ellipse(px + 2, py + 2, 8, 5, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = colors[i % colors.length]; g.beginPath(); g.ellipse(px, py, 8, 5, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#c98e5a'; circle(px, py - 1, 3.6);
      g.fillStyle = '#1f1f1f'; g.beginPath(); g.arc(px, py - 1, 3.6, Math.PI * 0.9, Math.PI * 2.1); g.fill();
    }
    g.fillStyle = '#f2a54a'; circle(it.x, y0 + it.h * 0.3, 14);
    g.strokeStyle = '#fff'; g.lineWidth = 1.5;
    for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4 + st.tick / 30; g.beginPath(); g.moveTo(it.x, y0 + it.h * 0.3); g.lineTo(it.x + Math.cos(a) * 14, y0 + it.h * 0.3 + Math.sin(a) * 14); g.stroke(); }
  }

  function pickup(it) {
    const bob = Math.sin(st.tick / 8 + it.seed * 6) * 2;
    g.save();
    g.translate(it.x, it.y + bob);
    shadow(2, 10 - bob, 10, 4);
    if (it.kind === 'fuel') {
      g.fillStyle = '#d62f2f'; rrect(-10, -12, 20, 24, 4); g.fill();
      g.fillStyle = '#9e1f1f'; g.fillRect(-6, -16, 9, 5);
      g.strokeStyle = '#ffd166'; g.lineWidth = 2; g.beginPath(); g.moveTo(-6, -6); g.lineTo(6, 6); g.moveTo(6, -6); g.lineTo(-6, 6); g.stroke();
    } else if (it.kind === 'coin') {
      const sq = Math.abs(Math.cos(st.tick / 10 + it.seed * 6));
      g.fillStyle = '#e8b923'; g.beginPath(); g.ellipse(0, 0, 3 + 7 * sq, 10, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#fff2a8'; g.beginPath(); g.ellipse(-1, -2, 1 + 2 * sq, 4, 0, 0, Math.PI * 2); g.fill();
    } else if (it.kind === 'shield') {
      g.strokeStyle = '#7fd1ff'; g.lineWidth = 3; g.beginPath(); g.arc(0, 0, 12, 0, Math.PI * 2); g.stroke();
      g.fillStyle = 'rgba(127, 209, 255, .35)'; circle(0, 0, 12);
      g.fillStyle = '#fff'; g.font = '700 12px sans-serif'; g.fillText('🛡', 0, 1);
    } else if (it.kind === 'nitro') {
      g.fillStyle = '#6c4cf0'; rrect(-8, -13, 16, 26, 6); g.fill();
      g.fillStyle = '#ffd166'; g.beginPath(); g.moveTo(2, -9); g.lineTo(-5, 2); g.lineTo(0, 2); g.lineTo(-2, 9); g.lineTo(5, -2); g.lineTo(0, -2); g.fill();
    }
    g.restore();
  }

  /* ---------- дорога и препятствия ---------- */
  const KINDS = {
    cow: { w: 26, h: 50, vy: 0 }, hole: { w: 34, h: 22, vy: 0 }, puddle: { w: 50, h: 30, vy: 0, soft: true },
    chicken: { w: 16, h: 18, vy: 0 }, tuk: { w: 34, h: 48, vy: -1.6 }, truck: { w: 42, h: 88, vy: 3.4 },
    scooter: { w: 18, h: 46, vy: -6 }, ceremony: { w: LANE - 4, h: 230, vy: 0 },
    fuel: { w: 24, h: 28, vy: 0, item: true }, coin: { w: 22, h: 22, vy: 0, item: true },
    shield: { w: 26, h: 26, vy: 0, item: true }, nitro: { w: 22, h: 28, vy: 0, item: true }
  };
  const BLOCKERS = ['cow', 'hole', 'tuk', 'ceremony', 'puddle'];

  function add(kind, x, y, extra) {
    const it = Object.assign({ kind, x, y, vx: 0, seed: Math.random(), turn: 0 }, KINDS[kind], extra || {});
    st.items.push(it);
    return it;
  }

  // Ряд: одна полоса всегда свободна; встречку и обгоняющих сначала показываем значком
  function spawnRow() {
    const lv = st.level, free = randInt(3);
    const lanes = [0, 1, 2].filter(i => i !== free);
    const pool = ['cow', 'hole', 'tuk', 'chicken', 'cow', 'tuk'];
    if (lv >= 2) pool.push('truck', 'scooter', 'puddle');
    if (lv >= 3) pool.push('ceremony', 'truck', 'scooter');
    const kind = pick(pool), at = pick(lanes);
    if (kind === 'truck') st.warn.push({ lane: 0, top: true, t: 50, spawn: () => add('truck', lane(0), -110, { color: pick(['#4ea3f0', '#2f9e8f', '#e0a03a']) }) });
    else if (kind === 'scooter') {
      const ln = pick([1, 2]);
      st.warn.push({ lane: ln, top: false, t: 55, spawn: () => add('scooter', lane(ln), H + 40, { vy: -(st.v + rnd(2.2, 3.2)), color: pick(['#e05fa4', '#4ea3f0', '#3fbf87']), helmet: pick(['#ffd166', '#fff', '#ef6a5c']) }) });
    } else if (kind === 'chicken') {
      const fromLeft = randInt(2) === 0;
      add('chicken', fromLeft ? SIDE - 8 : SIDE + RW + 8, -30, { vx: (fromLeft ? 1 : -1) * rnd(1.2, 2.2), zig: rnd(0.04, 0.09) });
    } else if (kind === 'tuk') {
      add('tuk', lane(at), -60, { color: pick(['#3fbf87', '#f2c14e', '#4ea3f0']), change: at && lv >= 2 && randInt(2) ? rnd(40, 120) : 0 });
    } else add(kind, lane(at), kind === 'ceremony' ? -240 : -50, kind === 'cow' ? { turn: rnd(-0.4, 0.4), drift: rnd(-0.25, 0.25) } : null);
    if (lv >= 4 && free !== 0 && randInt(3) === 0) add(pick(['cow', 'hole']), lane(lanes.find(i => i !== at)), -50, { drift: 0 });

    // в свободной полосе — то, что стоит взять
    const roll = randInt(100);
    if (roll < (st.fuel < 40 ? 55 : 28)) add('fuel', lane(free), -140);
    else if (roll < 70) for (let i = 0; i < 3; i++) add('coin', lane(free), -110 - i * 34);
    else if (roll < 75 && !st.shield) add('shield', lane(free), -140);
    else if (roll < 80 && lv >= 2) add('nitro', lane(free), -140);
    st.gap = Math.max(95, 200 - lv * 13) + randInt(80) + (kind === 'ceremony' ? 270 : 0);
  }

  function pop(text, x, y, color) { st.pops.push({ text, x, y, t: 0, color: color || '#ffd166' }); }
  function burst(x, y, color, n, speed) {
    for (let i = 0; i < n; i++) {
      const a = rnd(0, Math.PI * 2), s = rnd(1, speed);
      st.fx.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, t: 0, life: rnd(20, 40), color, r: rnd(1.5, 3.5) });
    }
  }

  const CAUSES = {
    cow: 'Корова не уступила', hole: 'Влетели в яму', chicken: 'Курица выскочила под колёса', tuk: 'Догнали тук-тук',
    truck: 'Лоб в лоб с грузовиком', scooter: 'Сзади въехал скутер', ceremony: 'Врезались в процессию'
  };

  function hit(it) {
    if (st.guard > 0) return false;
    if (st.shield) {
      st.shield = false; st.guard = 70; st.shake = 8;
      it.gone = true;
      burst(it.x, it.y, '#7fd1ff', 24, 5);
      pop('Щит спас', st.x, PY - 40, '#7fd1ff');
      sound('stop'); haptic('lose');
      return false;
    }
    crash(CAUSES[it.kind]);
    return true;
  }

  function crash(text) {
    st.over = true; st.run = false; st.cause = text; st.shake = 14;
    burst(st.x, PY, '#ffb347', 40, 6);
    burst(st.x, PY, '#555', 20, 3);
    sound('bang'); haptic('lose');
    const result = st.dist >= 2000 ? 'wins' : 'losses';
    showOutcome(status, `${trText(text)}. ${trText('Очки')}: ${Math.floor(st.score)}`, result);
    ctx.finish(result, { score: String(Math.floor(st.score)) });
    go.textContent = 'Ещё раз';
  }

  function update(dt) {
    st.time += dt / 60;
    st.tick += dt;
    const boost = st.nitro > 0 ? 1.6 : 1;
    st.v = Math.min(10, 4 + (st.level - 1) * 0.55 + Math.min(1, (st.dist % 1000) / 1000) * 0.4) * boost;
    const meters = st.v * dt * 0.06;
    st.dist += meters;
    st.score += meters * (st.nitro > 0 ? 2 : 1);
    const level = 1 + Math.floor(st.dist / 1000);
    if (level > st.level) {
      st.level = level;
      toast(`🏁 ${trText('Уровень')} ${level}: ${trText(zone().name)}`);
      sound('win');
    }
    st.fuel -= dt * (0.06 + st.level * 0.008) * (st.nitro > 0 ? 1.5 : 1);
    if (st.fuel <= 0) { st.fuel = 0; return crash('Кончился бензин'); }
    if (st.nitro > 0) st.nitro -= dt;
    if (st.guard > 0) st.guard -= dt;
    if (st.slip > 0) st.slip -= dt;

    // руль с разгоном и сносом; на луже держит хуже
    const want = (held.right ? 1 : 0) - (held.left ? 1 : 0);
    const grip = st.slip > 0 ? 0.04 : 0.28;
    st.vx += (want * 5.2 - st.vx) * grip * dt;
    if (st.slip > 0) st.vx += Math.sin(st.tick / 5) * 0.35 * dt;
    st.x += st.vx * dt;
    if (st.x < SIDE + 12 || st.x > SIDE + RW - 12) { st.x = Math.max(SIDE + 12, Math.min(SIDE + RW - 12, st.x)); st.vx *= -0.3; }

    st.gap -= st.v * dt;
    if (st.gap <= 0) spawnRow();
    st.propGap -= st.v * dt;
    if (st.propGap <= 0) { addProp(-50); st.propGap = rnd(55, 85); }
    st.props.forEach(p => { p.y += st.v * dt; });
    st.props = st.props.filter(p => p.y < H + 60);

    st.warn = st.warn.filter(w => { w.t -= dt; if (w.t <= 0) { w.spawn(); sound('tick'); return false; } return true; });

    for (const it of st.items) {
      it.y += (st.v + it.vy) * dt;
      it.x += it.vx * dt;
      if (it.kind === 'chicken') {                 // курица бежит зигзагом
        it.vy2 = Math.sin(st.tick * it.zig) * 2;
        it.y += it.vy2 * 0.3 * dt;
      }
      if (it.kind === 'cow' && it.drift) it.x = Math.max(SIDE + 14, Math.min(SIDE + RW - 14, it.x + it.drift * 0.2 * dt));
      // тук-тук мигает и перестраивается в соседнюю полосу
      if (it.kind === 'tuk' && it.change && it.y > 0) {
        it.change -= dt;
        if (it.change <= 0 && it.blink === undefined) {
          const from = Math.round((it.x - SIDE) / LANE - 0.5), to = from === 1 ? 2 : 1;
          it.blink = to > from ? 1 : -1; it.target = lane(to); it.change = 0;
          it.go = 45;
        }
      }
      if (it.blink !== undefined && it.go !== undefined) {
        it.go -= dt;
        if (it.go <= 0) it.x += (it.target - it.x) * 0.06 * dt;
      }
    }
    st.items = st.items.filter(it => !it.gone && it.y < H + 280 && it.y > -420 && it.x > -50 && it.x < W + 50);

    const bx = st.x, bw = 14, bh = 40;
    for (const it of st.items) {
      const dx = Math.abs(it.x - bx), dy = Math.abs(it.y - PY);
      const touch = dx < (it.w + bw) / 2 - 3 && dy < (it.h + bh) / 2 - 6;
      if (it.item) {
        if (!touch) continue;
        it.gone = true;
        if (it.kind === 'fuel') { st.fuel = Math.min(100, st.fuel + 34); st.cans++; st.score += 10; pop('⛽ +34%', it.x, it.y, '#ff8a5c'); sound('coin'); }
        if (it.kind === 'coin') { st.coins++; st.score += 25; pop('+25', it.x, it.y); sound('peg'); }
        if (it.kind === 'shield') { st.shield = true; pop('Щит', it.x, it.y, '#7fd1ff'); sound('coin'); }
        if (it.kind === 'nitro') { st.nitro = 180; pop('Нитро ×2', it.x, it.y, '#b49cff'); sound('launch'); }
        burst(it.x, it.y, '#fff3b0', 8, 2.5);
        haptic('tap');
        continue;
      }
      if (it.kind === 'puddle') {
        if (touch && st.slip <= 0) { st.slip = 50; pop('Занос', bx, PY - 40, '#9fd3f5'); sound('tick'); }
        continue;
      }
      if (touch) { if (hit(it)) return; continue; }
      // впритирку: машина или животное прошли совсем рядом
      if (!it.passed && it.y - it.h / 2 > PY + bh / 2 && it.kind !== 'ceremony' && it.kind !== 'hole') {
        it.passed = true;
        if (dx < (it.w + bw) / 2 + 12) {
          st.close++; st.score += 50;
          pop('Впритирку +50', bx, PY - 46, '#7ef0b0');
          sound('tick');
        }
      }
    }

    // дым из выхлопа
    if (Math.floor(st.tick) % 3 === 0) st.fx.push({ x: bx + rnd(-2, 2), y: PY + 24, vx: rnd(-0.3, 0.3), vy: st.v * 0.5, t: 0, life: 26, color: st.nitro > 0 ? '#b49cff' : 'rgba(200,200,200,.6)', r: st.nitro > 0 ? 4 : 3, smoke: true });
  }

  /* ---------- кадр ---------- */
  function draw() {
    const z = zone();
    g.save();
    if (st.shake > 0) { g.translate(rnd(-st.shake, st.shake), rnd(-st.shake, st.shake)); st.shake *= 0.88; if (st.shake < 0.3) st.shake = 0; }
    const scroll = st.dist / 0.06;
    // земля с пятнами
    g.fillStyle = z.ground; g.fillRect(-20, -20, W + 40, H + 40);
    g.fillStyle = z.dots;
    for (let i = 0; i < 26; i++) {
      const y = ((i * 53 + scroll) % (H + 40)) - 20, x = (i * 97) % SIDE;
      g.fillRect(i % 2 ? x : W - x - 6, y, 6, 4);
    }
    st.props.forEach(drawProp);
    // обочина, асфальт, разметка
    g.fillStyle = z.shoulder; g.fillRect(SIDE - 8, -20, RW + 16, H + 40);
    g.fillStyle = '#44474d'; g.fillRect(SIDE, -20, RW, H + 40);
    g.fillStyle = 'rgba(255,255,255,.04)';
    for (let i = 0; i < 40; i++) g.fillRect(SIDE + (i * 61) % RW, ((i * 89 + scroll) % (H + 20)) - 10, 3, 3);
    g.fillStyle = '#efe9da';
    g.fillRect(SIDE + 3, -20, 3, H + 40); g.fillRect(SIDE + RW - 6, -20, 3, H + 40);
    g.fillStyle = '#f2c14e';                       // сплошная отделяет встречку
    g.fillRect(SIDE + LANE - 3, -20, 2, H + 40); g.fillRect(SIDE + LANE + 1, -20, 2, H + 40);
    g.fillStyle = '#efe9da';
    for (let y = -40 + scroll % 44; y < H; y += 44) g.fillRect(SIDE + LANE * 2 - 2, y, 4, 24);

    g.textAlign = 'center'; g.textBaseline = 'middle';
    const order = ['puddle', 'hole', 'ceremony', 'fuel', 'coin', 'shield', 'nitro', 'chicken', 'cow', 'tuk', 'scooter', 'truck'];
    st.items.slice().sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind)).forEach(it => {
      if (it.kind === 'cow') cow(it);
      else if (it.kind === 'chicken') chicken(it);
      else if (it.kind === 'hole') hole(it);
      else if (it.kind === 'puddle') puddle(it);
      else if (it.kind === 'tuk') tuk(it);
      else if (it.kind === 'truck') truck(it);
      else if (it.kind === 'scooter') bike(it.x, it.y, 0, it.color, it.helmet);
      else if (it.kind === 'ceremony') ceremony(it);
      else pickup(it);
    });

    // дым и частицы под игроком, сам игрок
    st.fx = st.fx.filter(p => {
      p.t += 1; p.x += p.vx; p.y += p.vy;
      if (!p.smoke) { p.vx *= 0.94; p.vy *= 0.94; }
      g.globalAlpha = Math.max(0, 1 - p.t / p.life);
      g.fillStyle = p.color; circle(p.x, p.y, p.smoke ? p.r + p.t * 0.15 : p.r);
      g.globalAlpha = 1;
      return p.t < p.life;
    });
    if (!st.over) {
      if (st.nitro > 0) {
        g.fillStyle = `rgba(180, 156, 255, ${0.5 + Math.sin(st.tick) * 0.2})`;
        g.beginPath(); g.moveTo(st.x - 5, PY + 26); g.lineTo(st.x, PY + 44 + rnd(0, 10)); g.lineTo(st.x + 5, PY + 26); g.fill();
      }
      if (!(st.guard > 0 && Math.floor(st.tick / 5) % 2)) bike(st.x, PY, st.vx * 0.05, '#e5384f', '#f5f1ea');
      if (st.shield) { g.strokeStyle = 'rgba(127, 209, 255, .8)'; g.lineWidth = 2.5; g.beginPath(); g.arc(st.x, PY, 30, 0, Math.PI * 2); g.stroke(); }
    }
    if (z.night) night();
    warnings();
    g.restore();

    st.pops = st.pops.filter(p => {
      p.t += 1;
      g.globalAlpha = Math.max(0, 1 - p.t / 45);
      g.fillStyle = p.color; g.font = '800 15px sans-serif';
      g.fillText(trText(p.text), p.x, p.y - p.t * 0.8);
      g.globalAlpha = 1;
      return p.t < 45;
    });
    hud();
    if (!st.run) overlay();
  }

  // Ночь: темнота поверх, свет фары и фонарей складывается с картинкой
  function night() {
    g.fillStyle = 'rgba(8, 12, 35, .62)'; g.fillRect(-20, -20, W + 40, H + 40);
    g.globalCompositeOperation = 'lighter';
    const beam = g.createRadialGradient(st.x, PY - 90, 10, st.x, PY - 90, 120);
    beam.addColorStop(0, 'rgba(255, 236, 170, .55)'); beam.addColorStop(1, 'rgba(255, 236, 170, 0)');
    g.fillStyle = beam; g.beginPath(); g.moveTo(st.x - 6, PY - 18); g.lineTo(st.x - 70, PY - 220); g.lineTo(st.x + 70, PY - 220); g.lineTo(st.x + 6, PY - 18); g.fill();
    st.props.forEach(p => {
      if (p.type !== 'stall' && p.type !== 'lamp') return;
      const x = p.side === 'L' ? SIDE * 0.45 : W - SIDE * 0.45;
      const glow = g.createRadialGradient(x, p.y, 2, x, p.y, 46);
      glow.addColorStop(0, 'rgba(255, 190, 90, .5)'); glow.addColorStop(1, 'rgba(255, 190, 90, 0)');
      g.fillStyle = glow; g.fillRect(x - 46, p.y - 46, 92, 92);
    });
    st.items.forEach(it => {
      if (it.kind !== 'truck' && it.kind !== 'scooter') return;
      const y = it.kind === 'truck' ? it.y + 44 : it.y - 22;
      const glow = g.createRadialGradient(it.x, y, 2, it.x, y, 50);
      glow.addColorStop(0, 'rgba(255, 245, 200, .6)'); glow.addColorStop(1, 'rgba(255, 245, 200, 0)');
      g.fillStyle = glow; g.fillRect(it.x - 50, y - 50, 100, 100);
    });
    g.globalCompositeOperation = 'source-over';
  }

  function warnings() {
    st.warn.forEach(w => {
      if (Math.floor(w.t / 6) % 2) return;
      const x = lane(w.lane), y = w.top ? 56 : H - 26;
      g.fillStyle = w.top ? '#ef6a5c' : '#ffb300';
      g.beginPath();
      if (w.top) { g.moveTo(x, y + 14); g.lineTo(x - 14, y - 10); g.lineTo(x + 14, y - 10); }
      else { g.moveTo(x, y - 14); g.lineTo(x - 14, y + 10); g.lineTo(x + 14, y + 10); }
      g.fill();
      g.fillStyle = '#fff'; g.font = '900 14px sans-serif'; g.fillText('!', x, y + (w.top ? -1 : 3));
    });
  }

  function hud() {
    g.fillStyle = 'rgba(0, 0, 0, .5)';
    g.beginPath(); rrect(8, 8, W - 16, 38, 12); g.fill();
    const t = Math.floor(st.time);
    g.textAlign = 'left'; g.fillStyle = '#fff';
    g.font = '800 17px sans-serif';
    g.fillText(String(Math.floor(st.score)), 18, 22);
    g.font = '600 11px sans-serif'; g.fillStyle = 'rgba(255,255,255,.8)';
    g.fillText(`${(st.dist / 1000).toFixed(2)} ${KM} · ${LV} ${st.level} · ${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`, 18, 37);
    // бак
    const bw = Math.min(96, W * 0.26), bx = W - bw - 18;
    g.fillStyle = 'rgba(255, 255, 255, .2)'; g.beginPath(); rrect(bx, 20, bw, 12, 6); g.fill();
    const low = st.fuel < 25;
    g.fillStyle = low ? (Math.floor(st.tick / 15) % 2 ? '#ef6a5c' : '#ffd166') : '#3fbf87';
    g.beginPath(); rrect(bx, 20, Math.max(4, bw * st.fuel / 100), 12, 6); g.fill();
    g.textAlign = 'right'; g.fillStyle = '#fff'; g.font = '13px sans-serif';
    g.fillText('⛽', bx - 5, 27);
    let icons = '';
    if (st.shield) icons += '🛡';
    if (st.nitro > 0) icons += '⚡';
    if (icons) { g.textAlign = 'left'; g.font = '16px sans-serif'; g.fillText(icons, 14, 64); }
    g.textAlign = 'center';
  }

  // Заставка, пауза и итог заезда прямо на поле
  function overlay() {
    g.fillStyle = 'rgba(10, 14, 22, .62)'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#fff'; g.textAlign = 'center';
    const lines = st.over ? [
      ['800 22px sans-serif', trText(st.cause)],
      ['800 34px sans-serif', String(Math.floor(st.score))],
      ['600 13px sans-serif', trText('очков')],
      ['', ''],
      ['600 14px sans-serif', `${(st.dist / 1000).toFixed(2)} ${KM} · ${LV} ${st.level}`],
      ['600 14px sans-serif', `${trText('канистр')} ${st.cans} · ${trText('монет')} ${st.coins} · ${trText('впритирку')} ${st.close}`]
    ] : st.time > 0 ? [['800 26px sans-serif', trText('Пауза')]] : [
      ['800 26px sans-serif', trText('Мототрип')],
      ['', ''],
      ['600 14px sans-serif', trText('Рулите кнопками или половинками экрана')],
      ['600 14px sans-serif', trText('Бензин кончается — подбирайте канистры')],
      ['600 14px sans-serif', trText('Красный знак сверху — встречный грузовик')]
    ];
    const step = font => (font ? parseInt(font.split(' ')[1], 10) + 12 : 10);
    let y = H / 2 - lines.reduce((sum, [font]) => sum + step(font), 0) / 2;
    lines.forEach(([font, text]) => {
      if (font) { g.font = font; g.fillText(text, W / 2, y + step(font) / 2, W - 24); }
      y += step(font);
    });
  }

  function frame(ts) {
    const dt = Math.min(3, (ts - (last || ts)) / 16.7);
    last = ts;
    if (st.run) update(dt);
    draw();
    raf = requestAnimationFrame(frame);
  }

  function start() {
    if (st.run) return;
    if (st.over) reset();
    st.run = true;
    go.textContent = 'Пауза';
    status.classList.remove('win', 'lose');
    status.textContent = trText(zone().name);
    ctx.started();
  }

  function toggle() {
    if (st.run) { st.run = false; go.textContent = 'Дальше'; status.textContent = ''; }
    else start();
  }

  // Руль: держим кнопку, половину поля или стрелку
  function hold(side, on) { held[side] = on; if (on && !st.run && !st.over && st.time === 0) start(); }
  const pad = el('div', 'moto-pad');
  [['left', '◀'], ['right', '▶']].forEach(([side, label]) => {
    const b = arrow(el('button', 'btn moto-btn', label), side);
    b.addEventListener('pointerdown', e => { e.preventDefault(); b.setPointerCapture(e.pointerId); hold(side, true); });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(n => b.addEventListener(n, () => hold(side, false)));
    pad.appendChild(b);
  });
  canvas.addEventListener('pointerdown', e => {
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    hold(e.offsetX < W / 2 ? 'left' : 'right', true);
  });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(n => canvas.addEventListener(n, () => { held.left = held.right = false; }));
  const keys = { ArrowLeft: 'left', a: 'left', ф: 'left', ArrowRight: 'right', d: 'right', в: 'right' };
  const down = e => {
    if (keys[e.key]) { e.preventDefault(); hold(keys[e.key], true); }
    else if (e.key === 'Enter' || e.key === ' ' || e.key === 'p' || e.key === 'з') { e.preventDefault(); toggle(); }
  };
  const up = e => { if (keys[e.key]) held[keys[e.key]] = false; };
  window.addEventListener('keydown', down);
  window.addEventListener('keyup', up);
  const hide = () => { if (document.hidden && st.run) toggle(); };
  document.addEventListener('visibilitychange', hide);

  const go = button('Поехали', 'btn wide', toggle);
  root.appendChild(pad);
  root.appendChild(go);
  hintLine(root, 'Очки дают метры, монеты и обгоны впритирку. Щит выдержит один удар, нитро удваивает очки.');
  reset();
  raf = requestAnimationFrame(frame);
  return () => {
    cancelAnimationFrame(raf);
    window.removeEventListener('keydown', down);
    window.removeEventListener('keyup', up);
    document.removeEventListener('visibilitychange', hide);
  };
};

/* Плинко — путь шарика выбирает сервер */
GAMES.plinko = function (root) {
  const ROWS = 10;
  const MULTS = [25, 5, 2, 1.2, 0.6, 0.4, 0.6, 1.2, 2, 5, 25];
  const STEP = 150;                       // мс на один ряд штырьков
  const MAX_BALLS = 6;
  const width = fitWidth(380);
  const gap = width / (ROWS + 2);
  const rowH = gap * 0.92;
  const top = gap * 0.9;
  const slotY = top + ROWS * rowH + 6;
  const height = slotY + 34;
  const [canvas, g] = hiDpiCanvas(width, height);
  canvas.className = 'plinko-board';
  root.appendChild(canvas);
  const status = statusLine(root, 'Выберите ставку');
  hintLine(root, 'Ставка умножается на число лунки, куда упал шарик');
  const picker = betPicker(root);
  const balls = [];
  const glow = {};
  let raf = null, sent = 0, newest = { seq: 0, profile: null };

  // Шарик в ряду row, сделавший right отскоков вправо; штырёк под ним — тот же x
  const xAt = (row, right) => width / 2 + (right - row / 2) * gap;
  const slotColor = m => m >= 5 ? '#ef6a5c' : m >= 2 ? '#ff9a4d' : m > 1 ? '#f2b84b' : '#5d7fa8';

  function ballPos(ball, now) {
    const t = (now - ball.start) / STEP;
    const r = gap * 0.22;                 // шарик лежит на штырьке, а не насквозь
    if (t < 1) return [width / 2, top - r - gap * 0.8 * (1 - Math.max(0, t) ** 2)];  // падает на первый штырёк
    const seg = Math.min(ROWS, Math.floor(t - 1));
    const f = Math.min(1, t - 1 - seg);
    const right = ball.path.slice(0, seg).reduce((a, b) => a + b, 0);
    if (seg >= ROWS) return [xAt(ROWS, right), slotY - r];
    const next = right + ball.path[seg];
    const x0 = xAt(seg, right), x1 = xAt(seg + 1, next);
    const y0 = top + seg * rowH, y1 = top + (seg + 1) * rowH;
    // Отскок: чуть вверх, потом вниз к следующему ряду
    return [x0 + (x1 - x0) * f, y0 - r + (y1 - y0) * f * f - Math.sin(Math.PI * f) * rowH * 0.35];
  }

  function draw(now) {
    g.clearRect(0, 0, width, height);
    g.fillStyle = cssVar('--muted');
    for (let row = 0; row < ROWS; row++) {
      for (let j = 0; j < row + 3; j++) {
        g.beginPath();
        g.arc(width / 2 + (j - (row + 2) / 2) * gap, top + row * rowH, 2.6, 0, Math.PI * 2);
        g.fill();
      }
    }
    MULTS.forEach((m, k) => {
      const x = xAt(ROWS, k), w = gap - 3, lit = glow[k] && now - glow[k] < 500;
      g.fillStyle = slotColor(m);
      g.globalAlpha = lit ? 1 : 0.78;
      const lift = lit ? -4 * (1 - (now - glow[k]) / 500) : 0;
      g.beginPath();
      if (g.roundRect) g.roundRect(x - w / 2, slotY - 2 + lift, w, 26, 6);
      else g.rect(x - w / 2, slotY - 2 + lift, w, 26);
      g.fill();
      g.globalAlpha = 1;
      g.fillStyle = '#fff';
      g.font = `800 ${gap < 30 ? 9 : 10.5}px sans-serif`;
      g.textAlign = 'center';
      g.fillText(m + '×', x, slotY + 15 + lift);
    });
    balls.forEach(ball => {
      const [x, y] = ballPos(ball, now);
      g.fillStyle = cssVar('--accent-2');
      g.beginPath();
      g.arc(x, y, gap * 0.22, 0, Math.PI * 2);
      g.fill();
    });
  }

  function land(ball) {
    glow[ball.slot] = performance.now();
    if (newest.profile) setCoins(newest.profile);
    picker.refresh();
    const profit = ball.win - ball.bet;
    const text = `${ball.mult}×: ` + (profit > 0 ? `+${profit} 🪙` : profit === 0 ? 'ставка вернулась' : `−${-profit} 🪙`);
    showOutcome(status, text, profit > 0 ? 'wins' : profit < 0 ? 'losses' : 'draws');
    if (ball.mult >= 5) haptic('win');
    else sound(ball.mult > 1 ? 'coin' : 'stop');
  }

  function loop(now) {
    for (let i = balls.length - 1; i >= 0; i--) {
      const ball = balls[i];
      const row = Math.floor((now - ball.start) / STEP) - 1;
      if (row > ball.row && row < ROWS) { ball.row = row; sound('peg'); thud(); }
      if (now - ball.start >= (ROWS + 1) * STEP) {
        balls.splice(i, 1);
        land(ball);
      }
    }
    draw(now);
    const glowing = Object.values(glow).some(t => now - t < 500);
    raf = balls.length || glowing ? requestAnimationFrame(loop) : null;
  }

  async function drop() {
    if (balls.length >= MAX_BALLS) return toast('Подождите, пока упадут шарики');
    const seq = ++sent;
    try {
      const out = await action('luck', { game: 'plinko', bet: picker.get() });
      if (seq > newest.seq) newest = { seq, profile: out.profile };
      balls.push({ path: out.path, slot: out.slot, mult: out.multiplier, win: out.win, bet: out.bet,
        start: performance.now(), row: -1 });
      if (!raf) raf = requestAnimationFrame(loop);
    } catch (e) {
      toast(e.message);
    }
  }

  root.insertBefore(button('Бросить шарик', 'btn wide', drop), picker.el);
  bindKeys({ ' ': drop, Enter: drop });
  draw(performance.now());
  return () => { if (raf) cancelAnimationFrame(raf); };
};

/* Синтез — колесо с зелёным сектором, чем больше множитель, тем он уже */
GAMES.synth = function (root) {
  const MULTS = [1.5, 2, 3, 5, 10, 25, 50];
  const RTP = 0.95;
  let mult = 2, rotation = 0, busy = false, raf = null;

  const stage = el('div', 'wheel-stage');
  const wheel = el('div', 'wheel');
  const hub = el('div', 'wheel-hub');
  stage.appendChild(wheel);
  stage.appendChild(el('div', 'wheel-pointer'));
  stage.appendChild(hub);
  root.appendChild(stage);
  const status = statusLine(root, 'Выберите множитель и ставку');
  const chance = el('div', 'hint');
  root.appendChild(chance);
  const chips = el('div', 'chips');
  root.appendChild(chips);
  const picker = betPicker(root);

  function paint() {
    wheel.style.setProperty('--win', (360 * RTP / mult) + 'deg');
    hub.textContent = mult + '×';
    chance.textContent = `Шанс ${(RTP / mult * 100).toFixed(1)}%`;
    chips.innerHTML = '';
    MULTS.forEach(m => {
      const chip = button(m + '×', 'chip' + (m === mult ? ' on' : ''), () => {
        if (busy) return;
        mult = m;
        paint();
      });
      chips.appendChild(chip);
    });
  }

  /** Щелчки, пока колесо проходит деления: угол читаем из текущей матрицы поворота. */
  function tickWhileSpinning() {
    let last = null;
    const step = () => {
      const m = new DOMMatrixReadOnly(getComputedStyle(wheel).transform);
      const angle = (Math.atan2(m.b, m.a) * 180 / Math.PI + 360) % 360;
      const mark = Math.floor(angle / 15);
      if (last !== null && mark !== last) sound('tick');
      last = mark;
      if (busy) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  }

  const spin = button('Запустить', 'btn wide', async () => {
    if (busy) return;
    busy = true;
    spin.disabled = true;
    status.classList.remove('win', 'lose');
    status.textContent = '';
    try {
      const out = await action('luck', { game: 'synth', bet: picker.get(), multiplier: mult });
      // Точка out.angle колеса должна встать под стрелку сверху
      rotation = Math.ceil(rotation / 360) * 360 + 360 * 5 + (360 - out.angle) % 360;
      const duration = REDUCED_MOTION ? 10 : 4200;
      wheel.style.transition = `transform ${duration}ms cubic-bezier(.12, .7, .14, 1)`;
      wheel.style.transform = `rotate(${rotation}deg)`;
      tickWhileSpinning();
      await sleep(duration + 80);
      const won = out.win > 0;
      stage.classList.toggle('won', won);
      showOutcome(status, won ? `Попали: +${out.win - out.bet} 🪙` : `Мимо, −${out.bet} 🪙`,
        won ? 'wins' : 'losses');
      haptic(won ? 'win' : 'lose');
      setCoins(out.profile);
      picker.refresh();
    } catch (e) {
      status.textContent = 'Выберите множитель и ставку';
      toast(e.message);
    } finally {
      busy = false;
      spin.disabled = false;
    }
  });
  root.insertBefore(spin, picker.el);
  bindKeys({ ' ': () => spin.click(), Enter: () => spin.click() });
  paint();
  return () => { busy = false; if (raf) cancelAnimationFrame(raf); };
};

/* Ракетка — когда взорвётся, знает только сервер */
GAMES.rocket = function (root) {
  const width = fitWidth(380);
  const height = 250;
  const [canvas, g] = hiDpiCanvas(width, height);
  canvas.className = 'rocket-sky';
  const sky = el('div', 'rocket-wrap');
  sky.appendChild(canvas);
  const big = el('div', 'rocket-x', '1.00×');
  sky.appendChild(big);
  root.appendChild(sky);
  const status = statusLine(root, 'Выберите ставку');
  hintLine(root, 'Множитель растёт, пока ракета летит. Заберите выигрыш до взрыва');
  const picker = betPicker(root);
  const stars = Array.from({ length: 34 }, () => [Math.random() * width, Math.random() * height, Math.random() * 1.4 + 0.3]);
  if (document.fonts) document.fonts.load('900 24px "Font Awesome 7 Free"', '\uf135').catch(() => {});
  let round = null, t0 = 0, raf = null, poll = null, busy = false, finalX = null;

  const multAt = t => Math.floor(100 * Math.exp(round.rate * Math.max(0, t))) / 100;
  const elapsed = () => (performance.now() - t0) / 1000;

  function draw(t, m, state) {
    g.clearRect(0, 0, width, height);
    stars.forEach(([x, y, r]) => {
      g.fillStyle = 'rgba(255,255,255,.55)';
      g.beginPath();
      g.arc(((x - t * 12 * r) % width + width) % width, y, r, 0, Math.PI * 2);
      g.fill();
    });
    const span = Math.max(8, t * 1.15), top = Math.max(2, m * 1.25);
    const px = s => 18 + (s / span) * (width - 50);
    const py = v => height - 20 - ((v - 1) / (top - 1)) * (height - 60);
    g.lineWidth = 3;
    g.strokeStyle = state === 'crashed' ? '#ef6a5c' : state === 'cashed' ? '#3fbf87' : cssVar('--accent-2');
    g.beginPath();
    for (let i = 0; i <= 40; i++) {
      const s = t * i / 40;
      const v = Math.exp(round.rate * s);
      i ? g.lineTo(px(s), py(v)) : g.moveTo(px(s), py(v));
    }
    g.stroke();
    const x = px(t), y = py(m);
    // Ракета и взрыв — глифы Font Awesome (fa-rocket, fa-burst)
    g.font = '900 24px "Font Awesome 7 Free"';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = state === 'crashed' ? '#ef6a5c' : '#fff';
    if (state === 'crashed') {
      g.fillText('\ue4dc', x, y);
    } else {
      g.save();
      g.translate(x, y);
      // Значок смотрит вправо-вверх (−45°): доворачиваем его по касательной к кривой
      const back = Math.max(0, t - 0.3);
      g.rotate(Math.atan2(y - py(Math.exp(round.rate * back)), x - px(back)) + Math.PI / 4);
      g.fillText('\uf135', 0, 0);
      g.restore();
    }
  }

  function frame() {
    if (!round) return;
    const t = finalX ? Math.log(finalX) / round.rate : elapsed();
    const m = finalX || multAt(t);
    big.textContent = m.toFixed(2) + '×';
    draw(t, m, round.status);
    if (round.status === 'flying') raf = requestAnimationFrame(frame);
  }

  function stopTimers() {
    clearInterval(poll);
    poll = null;
    if (raf) cancelAnimationFrame(raf);
    raf = null;
  }

  function show(view) {
    round = view;
    if (view.status === 'flying') {
      finalX = null;
      t0 = performance.now() - view.elapsed * 1000;
      sky.className = 'rocket-wrap flying';
      setLabel(main, 'Забрать');
      main.classList.add('cashout');
      picker.el.hidden = true;
      if (!poll) poll = setInterval(check, 700);
      if (!raf) raf = requestAnimationFrame(frame);
      return;
    }
    stopTimers();
    finalX = view.status === 'cashed' ? view.cashed : view.crash;
    sky.className = 'rocket-wrap ' + view.status;
    frame();
    if (view.status === 'cashed') {
      showOutcome(status, `Забрали на ${view.cashed.toFixed(2)}×: +${view.win - view.bet} 🪙\nВзрыв был бы на ${view.crash.toFixed(2)}×`,
        view.win > view.bet ? 'wins' : 'draws');
      sound('coin');
    } else {
      showOutcome(status, `Взрыв на ${view.crash.toFixed(2)}×, −${view.bet} 🪙`, 'losses');
      sound('bang');
      haptic('lose');
      replay(sky, 'shake');
    }
    status.style.whiteSpace = 'pre-line';
    setLabel(main, 'Запустить');
    main.classList.remove('cashout');
    picker.el.hidden = false;
    picker.refresh();
  }

  // Ответ на опрос может прийти позже ответа на «Забрать» — устаревший не показываем
  let sentSeq = 0, shownSeq = 0;
  async function send(op) {
    const seq = ++sentSeq;
    const out = await action('luck', { game: 'rocket', action: op, bet: picker.get() });
    if (seq < shownSeq) return;
    shownSeq = seq;
    setCoins(out.profile);
    if (out.round) show(out.round);
  }

  async function check() {
    try { await send('status'); } catch (e) { /* связь мигнула — спросим ещё раз */ }
  }

  const main = button('Запустить', 'btn wide', async () => {
    if (busy) return;
    busy = true;
    try {
      if (round && round.status === 'flying') {
        await send('cashout');
      } else {
        status.classList.remove('win', 'lose');
        status.textContent = '';
        sound('launch');
        await send('start');
      }
    } catch (e) {
      toast(e.message);
    } finally {
      busy = false;
    }
  });
  setLabel(main, 'Запустить');
  root.insertBefore(main, picker.el);
  bindKeys({ ' ': () => main.click(), Enter: () => main.click() });
  // Полёт, начатый до закрытия приложения, продолжается
  action('luck', { game: 'rocket', action: 'status' }).then(out => {
    if (out.round && out.round.status === 'flying') show(out.round);
  }).catch(() => {});
  return stopTimers;
};

/* Русская рулетка против бота — барабан заряжает сервер */
GAMES.roulette = function (root) {
  const CHAMBERS = 6;
  const table = el('div', 'rr-table');
  const you = setLabel(el('div', 'rr-seat'), 'Вы');
  const botSeat = setLabel(el('div', 'rr-seat'), 'Бот');
  const drum = el('div', 'rr-drum');
  const chambers = Array.from({ length: CHAMBERS }, (_, i) => {
    const c = el('i', 'rr-chamber');
    c.style.setProperty('--i', i);
    drum.appendChild(c);
    return c;
  });
  table.appendChild(you);
  table.appendChild(drum);
  table.appendChild(botSeat);
  root.appendChild(table);
  const status = statusLine(root, 'Шесть гнёзд, один патрон');
  hintLine(root, 'Вы стреляете первым. Если патрон достанется боту, ставка удвоится. Шансы 50 на 50');
  const picker = betPicker(root);
  let round = null, busy = false;

  function seat(who) {
    you.classList.toggle('turn', who === 'you');
    botSeat.classList.toggle('turn', who === 'bot');
  }

  function reset() {
    drum.style.setProperty('--turn', 0);
    chambers.forEach(c => { c.className = 'rr-chamber'; });
  }

  async function animateShot(shot) {
    seat(shot.who);
    if (shot.who === 'bot') {
      status.textContent = 'Стреляет бот…';
      await sleep(900);
    }
    const index = round.shotsDone++;
    drum.style.setProperty('--turn', index + 1);
    sound('tick');
    await sleep(550);
    chambers[index].classList.add(shot.bang ? 'fired' : 'empty');
    if (shot.bang) {
      sound('bang');
      replay(table, 'shake');
      return;
    }
    sound('click');
    thud();
    status.textContent = shot.who === 'you' ? 'Щёлк. Пусто' : 'Щёлк. Бот цел, ваш ход';
  }

  async function render(view, shots) {
    for (const shot of shots) await animateShot(shot);
    round.view = view;
    actions.innerHTML = '';
    if (view.status === 'playing') {
      seat('you');
      if (!shots.length) status.textContent = 'Ваш ход';
      picker.el.hidden = true;
      actions.appendChild(button('Нажать на курок', 'btn wide danger', () => send({ action: 'pull' })));
      return;
    }
    seat(null);
    const won = view.result === 'wins';
    showOutcome(status, won ? `Патрон достался боту: +${view.bet} 🪙` : `Патрон достался вам, −${view.bet} 🪙`, view.result);
    haptic(won ? 'win' : 'lose');
    picker.el.hidden = false;
    picker.refresh();
    actions.appendChild(button('Ещё раз', 'btn wide', () => send({ action: 'start', bet: picker.get() })));
  }

  async function send(body) {
    if (busy) return;
    busy = true;
    try {
      const out = await action('luck', Object.assign({ game: 'roulette' }, body));
      if (body.action === 'start') {
        reset();
        round = { shotsDone: out.round.shot };
        for (let i = 0; i < out.round.shot; i++) chambers[i].classList.add('empty');
        drum.style.setProperty('--turn', out.round.shot);
        status.classList.remove('win', 'lose');
      }
      await render(out.round, out.round.shots);
      setCoins(out.profile);
    } catch (e) {
      toast(e.message);
    } finally {
      busy = false;
    }
  }

  const actions = el('div');
  root.insertBefore(actions, picker.el);
  actions.appendChild(button('Зарядить', 'btn wide', () => send({ action: 'start', bet: picker.get() })));
  root.appendChild(button('Играть с другом в чате', 'btn wide secondary', () => openChatGame('Русская рулетка', 'рулетка')));
};

/* Wordle */
GAMES.wordle = function (root, ctx) {
  const words = ctx.cfg.wordle_words;
  const target = pick(words);
  const attempts = [];
  let current = '';
  let over = false;

  const status = statusLine(root, 'Угадайте слово из 5 букв');
  const gridEl = makeBoard(root, 5, fitCell(5, 300, 54));
  const keysEl = el('div', 'keys');
  root.appendChild(keysEl);

  function evaluate(guess) {
    const marks = Array(5).fill('miss');
    const rest = {};
    for (let i = 0; i < 5; i++) {
      if (guess[i] === target[i]) marks[i] = 'hit';
      else rest[target[i]] = (rest[target[i]] || 0) + 1;
    }
    for (let i = 0; i < 5; i++) {
      if (marks[i] === 'hit') continue;
      if (rest[guess[i]] > 0) { marks[i] = 'near'; rest[guess[i]] -= 1; }
    }
    return marks;
  }

  const COLORS = { hit: 'var(--hit, #4caf7d)', near: 'var(--near, #c9a227)', miss: 'var(--miss, #3a4653)' };

  function render() {
    gridEl.innerHTML = '';
    for (let row = 0; row < 6; row++) {
      const attempt = attempts[row];
      const text = attempt ? attempt.guess : (row === attempts.length ? current.padEnd(5) : '     ');
      for (let i = 0; i < 5; i++) {
        const cell = el('div', 'cell', (text[i] || '').toUpperCase());
        cell.style.height = '46px';
        if (attempt) {
          cell.style.background = COLORS[attempt.marks[i]];
          cell.style.color = '#fff';
          if (row === attempts.length - 1) {
            cell.classList.add('pop');
            cell.style.animationDelay = i * 80 + 'ms';
          }
        }
        gridEl.appendChild(cell);
      }
    }

    const rows = RU_ROWS.concat([[['Стереть', '\b', 'wide'], ['Готово', '\n', 'wide']]]);
    keyboard(keysEl, rows, value => {
      if (over) return;
      if (value === '\n') return submit();
      if (value === '\b') { current = current.slice(0, -1); return render(); }
      if (current.length >= 5) return;
      current += value;
      render();
    }, ch => ['hit', 'near', 'miss'].find(m => attempts.some(a => a.marks.some((mark, i) => mark === m && a.guess[i] === ch))));
  }

  function submit() {
    if (over) return;
    if (current.length !== 5) return toast('Нужно 5 букв');
    if (words.indexOf(current) === -1) return toast('Слова нет в словаре');
    attempts.push({ guess: current, marks: evaluate(current) });
    const won = current === target;
    current = '';
    if (won) {
      over = true;
      setLabel(status, 'Победа!');
      ctx.finish('wins', { score: attempts.length + '/6' });
    } else if (attempts.length >= 6) {
      over = true;
      setLabel(status, 'Слово было: ' + target.toUpperCase());
      ctx.finish('losses');
    }
    render();
    if (over) showOutcome(status, status.textContent, won ? 'wins' : 'losses');
  }

  render();
  bindKeys({
    Enter: submit,
    Backspace: () => { if (!over) { current = current.slice(0, -1); render(); } }
  }, ch => {
    if (over || current.length >= 5) return;
    if (!'йцукенгшщзхфывапролджэячсмитьбю'.includes(ch)) return;
    current += ch;
    render();
  });
};

/* Виселица */
const GALLOWS = ['M12 108H60M28 108V8H84V22', 'M72 34A12 12 0 1 0 96 34A12 12 0 1 0 72 34', 'M84 46V76', 'M84 52L68 66', 'M84 52L100 66', 'M84 76L70 96', 'M84 76L98 96'];

GAMES.hangman = function (root, ctx) {
  const entries = Object.keys(ctx.cfg.hangman_words);
  const word = pick(entries);
  const hint = ctx.cfg.hangman_words[word];
  const stages = ctx.cfg.hangman_stages;
  const guessed = new Set();
  const wrong = new Set();
  const maxWrong = 6;
  let over = false;

  const art = el('div', 'mono');
  root.appendChild(art);
  const status = statusLine(root, '');
  const keysEl = el('div', 'keys');
  root.appendChild(keysEl);
  let hintUsed = false;
  const hintBtn = button('Подсказка', 'btn wide secondary', () => {
    hintUsed = true;
    hintBtn.disabled = true;
    toast(hint, 3000);
    render();
  });
  root.appendChild(hintBtn);

  function solved() { return word.split('').every(ch => guessed.has(ch)); }

  function render() {
    if (SETTINGS.ui === 'legacy') art.textContent = stages[Math.min(wrong.size, stages.length - 1)];
    else art.innerHTML = `<svg viewBox="0 0 120 112"><path d="${GALLOWS.slice(0, wrong.size + 1).join('')}"/></svg>`;
    status.classList.toggle('word', !over);
    const shown = word.split('').map(ch => (guessed.has(ch) ? ch.toUpperCase() : '_')).join(' ');
    status.textContent = shown + '\nОшибок: ' + wrong.size + '/' + maxWrong + (hintUsed ? '\n💡 ' + hint : '');
    status.style.whiteSpace = 'pre-line';

    const letters = ctx.cfg.hangman_alphabet.split('');
    const size = Math.ceil(letters.length / 3);
    const rows = [letters.slice(0, size), letters.slice(size, size * 2), letters.slice(size * 2)];
    keyboard(keysEl, rows, guess, ch => guessed.has(ch) || wrong.has(ch));
  }

  function guess(ch) {
    if (over || guessed.has(ch) || wrong.has(ch)) return;
    const correct = word.indexOf(ch) >= 0;
    if (correct) guessed.add(ch); else wrong.add(ch);
    if (!correct) replay(art, 'shake');
    if (solved()) {
      over = true;
      render();
      showOutcome(status, 'Слово: ' + word.toUpperCase(), 'wins');
      ctx.finish('wins');
      return;
    }
    if (wrong.size >= maxWrong) {
      over = true;
      render();
      showOutcome(status, 'Слово было: ' + word.toUpperCase(), 'losses');
      ctx.finish('losses');
      return;
    }
    render();
  }

  render();
  bindKeys({}, guess);
};

/* Сапёр */
GAMES.minesweeper = function (root, ctx) {
  const SIZE = 6, MINES = 6;
  const board = [];
  const mines = new Set();
  const revealed = new Set();
  const flags = new Set();
  let over = false;

  for (let i = 0; i < SIZE; i++) board.push(new Array(SIZE).fill(0));
  while (mines.size < MINES) mines.add(randInt(SIZE * SIZE));
  mines.forEach(index => {
    const r = Math.floor(index / SIZE), c = index % SIZE;
    board[r][c] = -1;
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const nr = r + dr, nc = c + dc;
        if (nr >= 0 && nr < SIZE && nc >= 0 && nc < SIZE && board[nr][nc] !== -1) board[nr][nc] += 1;
      }
    }
  });

  const status = statusLine(root, `Мин: ${MINES}. Долгое нажатие — флажок`);
  const cellSize = fitCell(SIZE, 320, 54);
  const gridEl = makeBoard(root, SIZE, cellSize);

  function open(index) {
    if (over || revealed.has(index) || flags.has(index)) return;
    const r = Math.floor(index / SIZE), c = index % SIZE;
    if (board[r][c] === -1) {
      over = true;
      mines.forEach(m => revealed.add(m));
      showOutcome(status, 'Мина!', 'losses');
      render();
      replay(gridEl, 'shake');
      ctx.finish('losses');
      return;
    }
    flood(r, c);
    if (revealed.size === SIZE * SIZE - MINES) {
      over = true;
      showOutcome(status, 'Поле разминировано!', 'wins');
      render();
      ctx.finish('wins');
      return;
    }
    render();
  }

  function flood(r, c) {
    const index = r * SIZE + c;
    if (r < 0 || r >= SIZE || c < 0 || c >= SIZE || revealed.has(index)) return;
    revealed.add(index);
    if (board[r][c] !== 0) return;
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) if (dr || dc) flood(r + dr, c + dc);
    }
  }

  function render() {
    gridEl.innerHTML = '';
    for (let index = 0; index < SIZE * SIZE; index++) {
      const r = Math.floor(index / SIZE), c = index % SIZE;
      const cell = el('button', 'cell');
      cell.style.height = cellSize + 'px';
      cell.style.fontSize = Math.round(cellSize * 0.45) + 'px';
      if (revealed.has(index)) {
        cell.style.background = 'var(--opened)';
        cell.textContent = board[r][c] === -1 ? '💣' : (board[r][c] || '');
        cell.dataset.n = board[r][c];
        cell.classList.add('pop');
      } else if (flags.has(index)) {
        cell.textContent = '🚩';
      }
      cell.ariaLabel = square(index, SIZE, cell.textContent || (revealed.has(index) ? '0' : ''));

      let hold = null;
      cell.addEventListener('pointerdown', () => {
        hold = setTimeout(() => {
          hold = null;
          if (over || revealed.has(index)) return;
          flags.has(index) ? flags.delete(index) : flags.add(index);
          haptic('tap');
          render();
        }, 400);
      });
      const cancel = () => { if (hold) { clearTimeout(hold); hold = null; } };
      cell.addEventListener('pointerup', () => { if (hold) { cancel(); open(index); } });
      cell.addEventListener('pointerleave', cancel);
      cell.addEventListener('pointercancel', cancel);
      gridEl.appendChild(cell);
    }
  }

  render();
};

/* 2048 */
GAMES.g2048 = function (root, ctx) {
  const COLORS = {
    2: '#5c4b3a', 4: '#6b543c', 8: '#8a5a2b', 16: '#a2622a',
    32: '#b45f28', 64: 'var(--near, #c9a227)', 128: 'var(--near, #c9a227)', 256: '#2f6f9f',
    512: '#2f6f9f', 1024: '#6f4b9f', 2048: 'var(--hit, #4caf7d)'
  };
  let board = [[0,0,0,0],[0,0,0,0],[0,0,0,0],[0,0,0,0]];
  let score = 0, over = false, previous = new Array(16).fill(0);

  const status = statusLine(root, 'Очки: 0');
  const cellSize = fitCell(4, 300, 54);
  const gridEl = makeBoard(root, 4, cellSize);

  function spawn() {
    const free = [];
    board.forEach((row, y) => row.forEach((v, x) => { if (!v) free.push([y, x]); }));
    if (!free.length) return;
    const [y, x] = pick(free);
    board[y][x] = Math.random() < 0.9 ? 2 : 4;
  }

  function slide(row) {
    const values = row.filter(Boolean);
    const out = [];
    for (let i = 0; i < values.length; i++) {
      if (values[i] === values[i + 1]) {
        out.push(values[i] * 2);
        score += values[i] * 2;
        i++;
      } else out.push(values[i]);
    }
    while (out.length < 4) out.push(0);
    return out;
  }

  function move(dir) {
    if (over) return;
    const before = JSON.stringify(board);
    if (dir === 'left' || dir === 'right') {
      board = board.map(row => {
        const source = dir === 'right' ? row.slice().reverse() : row;
        const moved = slide(source);
        return dir === 'right' ? moved.reverse() : moved;
      });
    } else {
      for (let x = 0; x < 4; x++) {
        let column = [0, 1, 2, 3].map(y => board[y][x]);
        if (dir === 'down') column.reverse();
        column = slide(column);
        if (dir === 'down') column.reverse();
        for (let y = 0; y < 4; y++) board[y][x] = column[y];
      }
    }
    if (JSON.stringify(board) === before) return;
    spawn();
    render();

    const flat = board.flat();
    if (flat.includes(2048)) {
      over = true;
      showOutcome(status, '2048! Очки: ' + score, 'wins');
      ctx.finish('wins', { score: String(score) });
      return;
    }
    if (!movesLeft()) {
      over = true;
      showOutcome(status, 'Ходов больше нет. Очки: ' + score, 'losses');
      ctx.finish('losses', { score: String(score) });
    }
  }

  function movesLeft() {
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        if (!board[y][x]) return true;
        if (x < 3 && board[y][x] === board[y][x + 1]) return true;
        if (y < 3 && board[y][x] === board[y + 1][x]) return true;
      }
    }
    return false;
  }

  function render() {
    status.textContent = 'Очки: ' + score;
    gridEl.innerHTML = '';
    board.flat().forEach((value, i) => {
      const cell = el('div', value ? 'cell num' : 'cell', value || '');
      cell.style.height = cellSize + 'px';
      cell.style.fontSize = Math.round(cellSize * (value > 999 ? 0.28 : 0.36)) + 'px';
      cell.style.background = value ? COLORS[value] || '#6f4b9f' : 'var(--empty)';
      if (value && value !== previous[i]) cell.classList.add('pop');
      gridEl.appendChild(cell);
    });
    previous = board.flat();
  }

  addSwipe(gridEl, move);
  dpad(root, move);
  spawn(); spawn(); render();
  ctx.started();
};

/* Змейка */
GAMES.snake = function (root, ctx) {
  const W = 12, H = 12;
  let snake = [[6, 6], [5, 6], [4, 6]];
  let dir = 'right', food = null, score = 0, timer = null, over = false;

  const status = statusLine(root, 'Очки: 0');
  const cellSize = fitCell(W, 320, 30);
  const gridEl = makeBoard(root, W, cellSize, 2);

  function placeFood() {
    do { food = [randInt(W), randInt(H)]; }
    while (snake.some(([x, y]) => x === food[0] && y === food[1]));
  }

  function render() {
    gridEl.innerHTML = '';
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const cell = el('div', 'cell');
        cell.style.height = cellSize + 'px';
        const headIndex = snake.findIndex(([sx, sy]) => sx === x && sy === y);
        if (headIndex === 0) cell.style.background = '#4caf7d';
        else if (headIndex > 0) cell.style.background = '#3d8b5f';
        else if (food && food[0] === x && food[1] === y) cell.style.background = '#e5695b';
        else cell.style.background = 'var(--empty)';
        gridEl.appendChild(cell);
      }
    }
  }

  function step() {
    const deltas = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
    const [dx, dy] = deltas[dir];
    const head = [snake[0][0] + dx, snake[0][1] + dy];
    const hitWall = head[0] < 0 || head[0] >= W || head[1] < 0 || head[1] >= H;
    const hitSelf = snake.some(([x, y]) => x === head[0] && y === head[1]);
    if (hitWall || hitSelf) return stop();

    snake.unshift(head);
    if (food && head[0] === food[0] && head[1] === food[1]) {
      score += 1;
      status.textContent = 'Очки: ' + score;
      placeFood();
    } else snake.pop();
    render();
  }

  function stop() {
    if (over) return;
    over = true;
    clearInterval(timer);
    timer = null;
    const result = score >= 5 ? 'wins' : 'losses';
    showOutcome(status, 'Игра окончена. Очки: ' + score, result);
    ctx.finish(result, { score: String(score) });
  }

  function turn(next) {
    const opposite = { up: 'down', down: 'up', left: 'right', right: 'left' };
    if (over || opposite[next] === dir) return;
    dir = next;
  }

  addSwipe(gridEl, turn);
  dpad(root, turn);
  placeFood();
  render();
  timer = setInterval(step, 260);
  ctx.started();
  return () => clearInterval(timer);
};

/* Тетрис */
GAMES.tetris = function (root, ctx) {
  const W = 10, H = 16;
  const SHAPES = [
    [[1, 1, 1, 1]], [[1, 1], [1, 1]], [[1, 1, 1], [0, 1, 0]],
    [[1, 1, 1], [1, 0, 0]], [[1, 1, 1], [0, 0, 1]],
    [[1, 1, 0], [0, 1, 1]], [[0, 1, 1], [1, 1, 0]]
  ];
  const COLORS = ['#e5695b', '#d98b3a', '#c9a227', '#4caf7d', '#3d8bcd', '#8b5cc9', '#a0725a'];
  let board = Array.from({ length: H }, () => new Array(W).fill(0));
  let piece = null, score = 0, timer = null, over = false;

  const status = statusLine(root, 'Очки: 0');
  const cellSize = fitCell(W, 300, 30);
  const gridEl = makeBoard(root, W, cellSize, 2);

  function spawn() {
    const shapeIndex = randInt(SHAPES.length);
    piece = { shape: SHAPES[shapeIndex], color: shapeIndex + 1, x: Math.floor((W - SHAPES[shapeIndex][0].length) / 2), y: 0 };
    if (!fits(piece.shape, piece.x, piece.y)) stop();
  }

  function fits(shape, px, py) {
    return shape.every((row, dy) => row.every((v, dx) => {
      if (!v) return true;
      const x = px + dx, y = py + dy;
      return x >= 0 && x < W && y >= 0 && y < H && !board[y][x];
    }));
  }

  function lock() {
    piece.shape.forEach((row, dy) => row.forEach((v, dx) => {
      if (v) board[piece.y + dy][piece.x + dx] = piece.color;
    }));
    const kept = board.filter(row => !row.every(Boolean));
    const cleared = H - kept.length;
    if (cleared) {
      score += cleared * 100;
      while (kept.length < H) kept.unshift(new Array(W).fill(0));
      board = kept;
      status.textContent = 'Очки: ' + score;
    }
    spawn();
  }

  function tick() {
    if (over || !piece) return;
    if (fits(piece.shape, piece.x, piece.y + 1)) piece.y += 1;
    else lock();
    render();
  }

  function rotate() {
    if (over || !piece) return;
    const rows = piece.shape.length, cols = piece.shape[0].length;
    const rotated = Array.from({ length: cols }, (_, y) =>
      Array.from({ length: rows }, (_, x) => piece.shape[rows - 1 - x][y]));
    if (fits(rotated, piece.x, piece.y)) piece.shape = rotated;
    render();
  }

  function move(dir) {
    if (over || !piece) return;
    if (dir === 'up') return rotate();
    if (dir === 'down') {
      while (fits(piece.shape, piece.x, piece.y + 1)) piece.y += 1;
      lock();
      return render();
    }
    const dx = dir === 'left' ? -1 : 1;
    if (fits(piece.shape, piece.x + dx, piece.y)) piece.x += dx;
    render();
  }

  function stop() {
    if (over) return;
    over = true;
    clearInterval(timer);
    timer = null;
    piece = null;
    const result = score >= 300 ? 'wins' : 'losses';
    showOutcome(status, 'Партия окончена. Очки: ' + score, result);
    ctx.finish(result, { score: String(score) });
  }

  function render() {
    const view = board.map(row => row.slice());
    if (piece) {
      piece.shape.forEach((row, dy) => row.forEach((v, dx) => {
        const y = piece.y + dy, x = piece.x + dx;
        if (v && y >= 0 && y < H && x >= 0 && x < W) view[y][x] = piece.color;
      }));
    }
    gridEl.innerHTML = '';
    view.flat().forEach(value => {
      const cell = el('div', 'cell');
      cell.style.height = cellSize + 'px';
      cell.style.background = value ? COLORS[value - 1] : 'var(--empty)';
      gridEl.appendChild(cell);
    });
  }

  addSwipe(gridEl, move);
  dpad(root, move, '⤓', () => move('down'));
  bindArrows(move, { ' ': () => move('down'), Enter: () => move('down') });
  spawn();
  render();
  timer = setInterval(tick, 620);
  ctx.started();
  return () => clearInterval(timer);
};

/* Flappy Bird */
GAMES.flappy = function (root, ctx) {
  const width = fitWidth(360);
  const height = 420;
  const canvas = el('canvas');
  canvas.width = width;
  canvas.height = height;
  root.appendChild(canvas);
  const g = canvas.getContext('2d');

  const status = statusLine(root, 'Нажмите по полю, чтобы взлететь');
  let bird = height / 2, velocity = 0, pipes = [], score = 0, running = false, over = false, raf = null;

  function reset() {
    bird = height / 2; velocity = 0; score = 0; pipes = [];
    for (let i = 0; i < 3; i++) pipes.push({ x: width + i * 160, gap: 90 + randInt(160) });
    over = false; running = true;
    status.textContent = 'Очки: 0';
    loop();
  }

  function flap() {
    if (over) return reset();
    if (!running) return reset();
    velocity = -5.6;
    haptic('tap');
  }

  function stop() {
    over = true; running = false;
    if (raf) cancelAnimationFrame(raf);
    raf = null;
    const result = score >= 5 ? 'wins' : 'losses';
    showOutcome(status, 'Очки: ' + score + '. Нажмите, чтобы начать заново', result);
    ctx.finish(result, { score: String(score) });
  }

  function loop() {
    velocity += 0.32;
    bird += velocity;

    pipes.forEach(p => { p.x -= 2.2; });
    if (pipes[0].x < -60) { pipes.shift(); pipes.push({ x: pipes[pipes.length - 1].x + 160, gap: 90 + randInt(160) }); }

    g.fillStyle = '#0f1720';
    g.fillRect(0, 0, width, height);
    g.fillStyle = '#4caf7d';
    pipes.forEach(p => {
      g.fillRect(p.x, 0, 46, p.gap - 60);
      g.fillRect(p.x, p.gap + 60, 46, height);
      if (!p.passed && p.x + 46 < 60) { p.passed = true; score += 1; status.textContent = 'Очки: ' + score; }
    });
    g.fillStyle = '#ffd166';
    g.beginPath();
    g.arc(60, bird, 11, 0, Math.PI * 2);
    g.fill();

    const crashed = bird < 10 || bird > height - 10 || pipes.some(p =>
      p.x < 71 && p.x + 46 > 49 && (bird < p.gap - 60 || bird > p.gap + 60));
    if (crashed) return stop();
    raf = requestAnimationFrame(loop);
  }

  canvas.addEventListener('pointerdown', flap);
  bindKeys({ ' ': flap, Enter: flap, ArrowUp: flap, w: flap, ц: flap });
  root.appendChild(button('Взлёт', 'btn wide', flap));
  reset();
  ctx.started();
  return () => { if (raf) cancelAnimationFrame(raf); };
};

/* Пинг-понг против бота */
GAMES.pong = function (root, ctx) {
  const width = fitWidth(360);
  const height = 380;
  const canvas = el('canvas');
  canvas.width = width;
  canvas.height = height;
  root.appendChild(canvas);
  const g = canvas.getContext('2d');
  const status = statusLine(root, 'До 5 очков');

  // Мяч ускоряется после каждого отбития, а бот видит его с ошибкой и двигается
  // не быстрее BOT_SPEED: на длинном розыгрыше он начинает промахиваться.
  const PADDLE = 62, THICK = 9, START_SPEED = 4.1, MAX_SPEED = 9.5, BOT_SPEED = 3.3;
  let playerX = width / 2 - PADDLE / 2;
  let botX = playerX;
  let ball, botAim = width / 2;
  let score = [0, 0], raf = null, over = false;

  function move(clientX) {
    const rect = canvas.getBoundingClientRect();
    playerX = Math.max(0, Math.min(width - PADDLE, clientX - rect.left - PADDLE / 2));
  }

  canvas.addEventListener('pointermove', e => { e.preventDefault(); move(e.clientX); });
  canvas.addEventListener('pointerdown', e => move(e.clientX));

  function launch(angle, speed, direction) {
    ball.dx = Math.sin(angle) * speed;
    ball.dy = Math.cos(angle) * speed * direction;
  }

  function reset(direction) {
    ball = { x: width / 2, y: height / 2, speed: START_SPEED };
    launch((Math.random() - 0.5) * 0.9, START_SPEED, direction);
    aimBot();
  }

  /** Бот прикидывает, куда прилетит мяч; чем быстрее мяч, тем сильнее ошибается. */
  function aimBot() {
    const miss = (ball.speed - START_SPEED) * 9 + 6;
    botAim = ball.x + ball.dx / Math.abs(ball.dy || 1) * (ball.y - 24) + (Math.random() - 0.5) * 2 * miss;
    while (botAim < 0 || botAim > width) botAim = botAim < 0 ? -botAim : 2 * width - botAim;
  }

  /** Отбитие: угол зависит от того, какой частью ракетки попали, скорость растёт. */
  function bounce(paddleX, direction) {
    const offset = Math.max(-1, Math.min(1, (ball.x - paddleX - PADDLE / 2) / (PADDLE / 2)));
    ball.speed = Math.min(MAX_SPEED, ball.speed * 1.07);
    launch(offset * 1.05, ball.speed, direction);
    sound('tick');
    if (direction < 0) aimBot();          // мяч полетел к боту
  }
  reset(-1);

  function stop(playerWon) {
    over = true;
    if (raf) cancelAnimationFrame(raf);
    raf = null;
    showOutcome(status, (playerWon ? 'Вы победили ' : 'Бот победил ') + score[0] + ':' + score[1], playerWon ? 'wins' : 'losses');
    ctx.finish(playerWon ? 'wins' : 'losses', { score: score[0] + ':' + score[1], opponent: 'бот' });
  }

  function loop() {
    // Пока мяч летит к игроку, бот не гадает, а возвращается к центру
    const target = ball.dy < 0 ? botAim : width / 2;
    botX += Math.max(-BOT_SPEED, Math.min(BOT_SPEED, (target - PADDLE / 2) - botX));
    botX = Math.max(0, Math.min(width - PADDLE, botX));

    ball.x += ball.dx;
    ball.y += ball.dy;
    if (ball.x < 6 || ball.x > width - 6) {
      ball.dx *= -1;
      ball.x = Math.max(6, Math.min(width - 6, ball.x));
    }

    if (ball.dy > 0 && ball.y > height - 24 && ball.y < height - 8 && ball.x > playerX - 4 && ball.x < playerX + PADDLE + 4) bounce(playerX, -1);
    if (ball.dy < 0 && ball.y < 24 && ball.y > 8 && ball.x > botX - 4 && ball.x < botX + PADDLE + 4) bounce(botX, 1);

    if (ball.y > height) { score[1] += 1; sound('lose'); reset(-1); }
    if (ball.y < 0) { score[0] += 1; sound('coin'); reset(1); }
    status.textContent = 'Вы ' + score[0] + ' : ' + score[1] + ' Бот';

    g.fillStyle = '#0f1720';
    g.fillRect(0, 0, width, height);
    g.fillStyle = '#5aa9e6';
    g.fillRect(playerX, height - 20, PADDLE, THICK);
    g.fillStyle = '#e5695b';
    g.fillRect(botX, 14, PADDLE, THICK);
    g.fillStyle = '#f5f7fa';
    g.beginPath();
    g.arc(ball.x, ball.y, 6, 0, Math.PI * 2);
    g.fill();

    if (score[0] >= 5) return stop(true);
    if (score[1] >= 5) return stop(false);
    if (!over) raf = requestAnimationFrame(loop);
  }

  bindKeys({
    ArrowLeft: () => { playerX = Math.max(0, playerX - 26); },
    ArrowRight: () => { playerX = Math.min(width - PADDLE, playerX + 26); },
    a: () => { playerX = Math.max(0, playerX - 26); },
    d: () => { playerX = Math.min(width - PADDLE, playerX + 26); }
  });
  hintLine(root, currentLayout() === 'desktop'
    ? 'Двигайте ракетку стрелками ← → или мышью.'
    : 'Ведите пальцем по полю, чтобы двигать ракетку.');
  loop();
  ctx.started();
  return () => { if (raf) cancelAnimationFrame(raf); };
};

/* Викторина */
GAMES.quizgame = function (root, ctx) {
  const question = pick(ctx.cfg.quiz_questions);
  let answer = '';
  let over = false;

  const status = statusLine(root, question.q);
  const input = el('div', 'cards', '—');
  root.appendChild(input);
  const keysEl = el('div', 'keys');
  root.appendChild(keysEl);

  function render() {
    input.textContent = answer || '—';
    const rows = RU_FULL_ROWS.concat([
      '0123456789'.split(''),
      [['Пробел', ' ', 'wide'], ['Стереть', '\b', 'wide']]
    ]);
    keyboard(keysEl, rows, value => {
      if (over) return;
      if (value === '\b') { answer = answer.slice(0, -1); return render(); }
      if (answer.length >= 32) return;
      answer += value;
      render();
    });
  }

  root.appendChild(button('Ответить', 'btn wide', () => {
    if (over) return;
    if (!answer.trim()) return toast('Введите ответ');
    over = true;
    const correct = answer.trim().toLowerCase() === String(question.a).toLowerCase();
    showOutcome(status, correct ? 'Верно!' : 'Правильный ответ: ' + question.a, correct ? 'wins' : 'losses');
    ctx.finish(correct ? 'wins' : 'losses');
  }));

  render();
};

/* Комбо-битва */
GAMES.combogame = function (root, ctx) {
  const CHOICES = ctx.cfg.combo_choices;
  const BEATS = ctx.cfg.combo_beats;
  let round = 1, mine = 0, theirs = 0, over = false;

  const status = statusLine(root, 'Раунд 1 из 3');
  const log = el('div', 'hint', 'Счёт 0 : 0');
  root.appendChild(log);
  const row = el('div', 'row');
  root.appendChild(row);

  Object.keys(CHOICES).forEach(key => {
    row.appendChild(button(CHOICES[key].replace(' ', '\n'), 'btn secondary choice', () => play(key)));
  });

  function play(key) {
    if (over) return;
    const botKey = pick(Object.keys(CHOICES));
    let line;
    if (key === botKey) line = 'Ничья в раунде';
    else if (BEATS[key] === botKey) { mine += 1; line = 'Раунд ваш'; }
    else { theirs += 1; line = 'Раунд за ботом'; }

    setLabel(status, `${CHOICES[key]} против ${CHOICES[botKey]}\n${line}`);
    status.style.whiteSpace = 'pre-line';
    log.textContent = `Счёт ${mine} : ${theirs}`;

    if (round >= 3) {
      over = true;
      const result = mine > theirs ? 'wins' : mine < theirs ? 'losses' : 'draws';
      showOutcome(status, status.textContent + '\n' + (result === 'wins' ? 'Вы выиграли битву!' : result === 'losses' ? 'Бот выиграл битву' : 'Полная ничья'), result);
      ctx.finish(result, { rounds: '3', score: mine + ':' + theirs, opponent: 'бот' });
      return;
    }
    round += 1;
    log.textContent += ' · раунд ' + round + ' из 3';
  }
};

/* ---------- карты ---------- */

function cardLabel(card) { return card[0] + card[1]; }
function isRed(card) { return card[1] === '♥' || card[1] === '♦'; }

function renderCards(node, cards, hiddenFrom) {
  node.innerHTML = '';
  cards.forEach((card, index) => {
    const hidden = hiddenFrom !== undefined && index >= hiddenFrom;
    const back = hidden || card[0] === '?';
    const span = el('span', 'card-in' + (back ? ' back' : isRed(card) ? ' red' : ''), back ? '🂠 ' : cardLabel(card) + ' ');
    span.style.animationDelay = Math.min(index * 70, 350) + 'ms';
    node.appendChild(span);
  });
}

/* Блэкджек — колода и дилер на сервере */
GAMES.blackjack = function (root) {
  const dealerEl = el('div', 'cards hand');
  const playerEl = el('div', 'cards hand');
  root.appendChild(el('div', 'hint', 'Дилер'));
  root.appendChild(dealerEl);
  root.appendChild(el('div', 'hint', 'Вы'));
  root.appendChild(playerEl);
  const status = statusLine(root, 'Выберите ставку и раздайте карты');
  const actions = el('div', 'row');
  root.appendChild(actions);
  const picker = betPicker(root);
  let busy = false;

  async function send(body) {
    if (busy) return;
    busy = true;
    try {
      const out = await action('luck', Object.assign({ game: 'blackjack' }, body));
      setCoins(out.profile);
      render(out.table);
    } catch (e) {
      toast(e.message);
    } finally {
      busy = false;
    }
  }

  function render(t) {
    const hidden = Array(t.dealer_hidden).fill(['?', '?']);
    renderCards(dealerEl, t.dealer.concat(hidden), t.dealer.length);
    dealerEl.appendChild(el('span', null, ' (' + t.dealer_value + (t.dealer_hidden ? '+?' : '') + ')'));
    renderCards(playerEl, t.player);
    playerEl.appendChild(el('span', null, ' (' + t.player_value + ')'));
    actions.innerHTML = '';
    if (t.status === 'playing') {
      status.textContent = `Ставка ${t.bet} 🪙`;
      picker.el.hidden = true;
      actions.appendChild(button('Ещё', 'btn', () => send({ action: 'hit' })));
      actions.appendChild(button('Хватит', 'btn secondary', () => send({ action: 'stand' })));
      return;
    }
    const text = t.result === 'wins' ? `Вы выиграли +${t.bet} 🪙` : t.result === 'losses' ? `Дилер выиграл −${t.bet} 🪙` : 'Ничья — ставка вернулась';
    showOutcome(status, text, t.result);
    haptic(t.result === 'wins' ? 'win' : t.result === 'losses' ? 'lose' : 'tap');
    picker.el.hidden = false;
    picker.refresh();
    actions.appendChild(button('Новая раздача', 'btn', () => send({ action: 'start', bet: picker.get() })));
  }

  actions.appendChild(button('Раздать', 'btn', () => send({ action: 'start', bet: picker.get() })));
};

/* Покер — техасский холдем против бота, раздаёт сервер */
GAMES.poker = function (root) {
  const STAGE_LABEL = { preflop: 'Префлоп', flop: 'Флоп', turn: 'Тёрн', river: 'Ривер', showdown: 'Вскрытие' };
  const info = el('div', 'hint', 'Выберите ставку и садитесь за стол');
  root.appendChild(info);
  root.appendChild(el('div', 'hint', 'Общие карты'));
  const communityEl = el('div', 'cards hand', '—');
  root.appendChild(communityEl);
  root.appendChild(el('div', 'hint', 'Бот'));
  const botEl = el('div', 'cards hand', '—');
  root.appendChild(botEl);
  root.appendChild(el('div', 'hint', 'Вы'));
  const playerEl = el('div', 'cards hand', '—');
  root.appendChild(playerEl);
  const status = statusLine(root, '');
  const actions = el('div', 'row');
  root.appendChild(actions);
  const picker = betPicker(root);
  let busy = false;

  async function send(body) {
    if (busy) return;
    busy = true;
    try {
      const out = await action('luck', Object.assign({ game: 'poker' }, body));
      setCoins(out.profile);
      render(out.table);
    } catch (e) {
      toast(e.message);
    } finally {
      busy = false;
    }
  }

  function render(t) {
    info.textContent = `Ставка ${t.bet} 🪙 · ${STAGE_LABEL[t.stage]}`;
    renderCards(communityEl, t.community);
    if (!t.community.length) communityEl.textContent = '—';
    renderCards(botEl, t.bot.length ? t.bot : [['?', '?'], ['?', '?']], t.bot.length ? undefined : 0);
    renderCards(playerEl, t.player);
    actions.innerHTML = '';
    if (t.status === 'playing') {
      status.textContent = '';
      picker.el.hidden = true;
      actions.appendChild(button(t.stage === 'river' ? 'Вскрыть' : 'Чек', 'btn', () => send({ action: 'next' })));
      actions.appendChild(button('Сбросить', 'btn secondary', () => send({ action: 'fold' })));
      return;
    }
    status.style.whiteSpace = 'pre-line';
    const head = t.result === 'wins' ? `Вы победили +${t.bet} 🪙` : t.result === 'losses' ? `Бот победил −${t.bet} 🪙` : 'Ничья — ставка вернулась';
    showOutcome(status, t.player_hand ? `${head}\nУ вас: ${t.player_hand}\nУ бота: ${t.bot_hand}` : head, t.result);
    haptic(t.result === 'wins' ? 'win' : t.result === 'losses' ? 'lose' : 'tap');
    picker.el.hidden = false;
    picker.refresh();
    actions.appendChild(button('Новая раздача', 'btn', () => send({ action: 'start', bet: picker.get() })));
  }

  actions.appendChild(button('Сесть за стол', 'btn', () => send({ action: 'start', bet: picker.get() })));
};

/* ---------- запуск ---------- */

/** Подставляет цвета Telegram и достраивает недостающие оттенки под схему. */
function applyTheme() {
  const params = (tg && tg.themeParams) || {};
  const root = document.documentElement;
  const light = (tg && tg.colorScheme) === 'light', grouped = light && SETTINGS.ui === 'telegram';
  root.setAttribute('data-forced-dark', light ? 'no' : 'yes');

  const map = {
    '--bg': grouped ? params.secondary_bg_color : params.bg_color,
    '--card': grouped ? params.bg_color : params.secondary_bg_color,
    '--text': params.text_color,
    '--muted': params.hint_color,
    '--accent': params.button_color
  };
  Object.entries(map).forEach(([name, value]) => {
    if (value) root.style.setProperty(name, value);
  });

  if (params.secondary_bg_color) {
    // «Приподнятый» слой и разделители выводим из основной подложки
    root.style.setProperty('--card-2', mix(params.secondary_bg_color, light ? '#000000' : '#ffffff', light ? 0.05 : 0.06));
    root.style.setProperty('--line', light ? 'rgba(16,32,48,.1)' : 'rgba(255,255,255,.08)');
  }
  // --accent-2 не берём из темы: тёплый второй цвет остаётся одинаковым у всех
}

/* Темы из лавки красят акценты поверх цветов Telegram; «Dark» ещё и затемняет фон */
const SKINS = {
  dark: { '--accent': '#8fa6c4', '--accent-2': '#c49a6c', '--bg': '#0c0e12', '--card': '#16191f', '--card-2': '#1e222a', '--text': '#eef0f3', '--muted': '#8b93a0', '--line': 'rgba(255,255,255,.07)', '--raise': '16%' },
  cyber: { '--accent': '#12c9bd', '--accent-2': '#ff3fd0' },
  news: { '--accent': '#2f7cf6', '--accent-2': '#f2b84b' },
  halloween: { '--accent': '#f07a1a', '--accent-2': '#8b4dff' },
  anniversary: { '--accent': '#f0609a', '--accent-2': '#ffb84d' },
  winter: { '--accent': '#5fb8ff', '--accent-2': '#e9c46a', '--bg': '#0b1422', '--card': '#122034', '--card-2': '#1a2c45', '--text': '#eef4fb', '--muted': '#8ea3bb', '--line': 'rgba(160,200,255,.1)', '--raise': '16%' }
};
const PALETTES = {
  dendy: { '--accent': '#f8b800', '--accent-2': '#3cbcfc', '--bg': '#000000', '--card': '#000000', '--card-2': '#1c1c1c', '--text': '#fcfcfc', '--muted': '#9c9c9c', '--line': '#3a3a3a', '--raise': '22%' },
  notebook: { '--accent': '#c62f2f', '--accent-2': '#22388f', '--bg': '#fbfaf4', '--card': '#fffefa', '--card-2': '#eceef4', '--text': '#22388f', '--muted': '#6672a6', '--line': '#c5d8ea', '--raise': '0%' }
};
const TONES = { '--muted': '--muted', '--link': '--accent', '--good-ink': '--good', '--bad-ink': '--bad', '--gold': '--warn' };
const LOOK_KEYS = Array.from(new Set([...Object.keys(TONES), '--btn', '--on-btn', ...Object.values(SKINS), ...Object.values(PALETTES)].flatMap(Object.keys)));

/** Цвета Telegram, тема игрока и вид из настроек. */
function applyLook() {
  const root = document.documentElement;
  const skin = SKINS[PROFILE && PROFILE.theme], palette = PALETTES[SETTINGS.ui];
  LOOK_KEYS.forEach(key => root.style.removeProperty(key));
  if (tg) applyTheme();
  if (palette) root.setAttribute('data-forced-dark', SETTINGS.ui === 'dendy' ? 'yes' : 'no');
  root.setAttribute('data-ui', SETTINGS.ui);
  root.setAttribute('data-grid', SETTINGS.grid);
  document.querySelectorAll('[data-css]').forEach(link => { link.media = (link.dataset.css === 'legacy') === (SETTINGS.ui === 'legacy') ? 'all' : 'none'; });
  root.setAttribute('data-skin', skin ? PROFILE.theme : 'classic');
  const vars = Object.assign({}, skin, palette, palette && skin && { '--accent': mix(skin['--accent'], '#000000', SETTINGS.ui === 'dendy' ? 0 : 0.3) });
  Object.entries(vars).forEach(([key, value]) => root.style.setProperty(key, value));
  if (SETTINGS.ui !== 'legacy') applyContrast(root);
  const bg = getComputedStyle(root).getPropertyValue('--bg').trim();
  try {
    tg.setHeaderColor(document.getElementById('topbar').style.getPropertyValue('--c') || bg);
    tg.setBackgroundColor(bg);
  } catch (e) { /* старые клиенты не умеют менять цвета */ }
}

function luma(hex) {
  return [1, 3, 5].reduce((sum, at, i) => {
    const c = parseInt(hex.slice(at, at + 2), 16) / 255;
    return sum + [0.2126, 0.7152, 0.0722][i] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  }, 0);
}

function contrast(a, b) {
  const [low, high] = [luma(a), luma(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

function readable(color, target, grounds) {
  let out = color;
  for (let k = 0; k < 1 && grounds.some(ground => contrast(out, ground) < 4.5); k += 0.04) out = mix(color, target, k);
  return out;
}

function applyContrast(root) {
  const tone = name => mix(getComputedStyle(root).getPropertyValue(name).trim(), '#000000', 0);
  const grounds = ['--bg', '--card', '--card-2'].map(tone), text = tone('--text'), accent = tone('--accent');
  Object.entries(TONES).forEach(([name, from]) => root.style.setProperty(name, readable(tone(from), text, grounds)));
  const pale = contrast(accent, '#ffffff') < 3;
  root.style.setProperty('--btn', pale ? accent : readable(accent, '#000000', ['#ffffff']));
  root.style.setProperty('--on-btn', pale ? '#14181f' : '#ffffff');
}

function mix(hex, target, amount) {
  const parse = value => {
    const clean = String(value).replace('#', '');
    const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean;
    return [0, 2, 4].map(i => parseInt(full.slice(i, i + 2), 16));
  };
  try {
    const a = parse(hex), b = parse(target);
    const out = a.map((v, i) => Math.round(v + (b[i] - v) * amount));
    return '#' + out.map(v => v.toString(16).padStart(2, '0')).join('');
  } catch (e) {
    return hex;
  }
}

async function boot() {
  try {
    setLayout(storedLayout() || detectDevice(), false);
    applyViewport();
    applyLook();
    window.addEventListener('resize', applyViewport);

    if (tg) {
      tg.ready();
      tg.expand();
      if (tg.BackButton) tg.BackButton.onClick(goHome);
      if (tg.onEvent) {
        tg.onEvent('themeChanged', applyLook);
        tg.onEvent('viewportChanged', applyViewport);
        tg.onEvent('safeAreaChanged', applyViewport);
      }
      // Свайпы в играх не должны закрывать приложение
      try { if (tg.disableVerticalSwipes) tg.disableVerticalSwipes(); } catch (e) { /* старый клиент */ }
    }

    await loadLang(guessLang());
    CFG = await (await fetch('/api/config')).json();
    try {
      setCoins(await api('/api/profile', {}));
    } catch (e) {
      coinsEl.textContent = '🪙 —';
      toast('Откройте приложение из чата с ботом, чтобы прогресс сохранялся', 3000);
    }

    goHome();
    // Раз в минуту сверяем баланс и не начались ли тех. работы
    setInterval(() => { if (!document.hidden) refreshProfile(false); }, 60000);

    // Ссылки t.me/<бот>?startapp=game_slot (или settings, idea) открывают нужный экран
    const params = new URLSearchParams(location.search);
    const start = (tg && tg.initDataUnsafe && tg.initDataUnsafe.start_param) || '';
    const screen = params.get('screen') || (start.startsWith('game_') ? '' : start);
    if (screen === 'idea') openIdea();
    if (screen === 'advent') openAdvent();
    if (screen === 'year') openYear();
    // t.me/<бот>?startapp=duel_КОД — приглашение в онлайн-партию
    if (start.startsWith('duel_')) openOnline('ttt', start.slice(5));
    if (start.startsWith('draw_')) openDraw(start.slice(5));
    if (screen === 'settings') openSettings();
    const requested = params.get('game') || (start.startsWith('game_') ? start.slice(5) : '');
    if (requested && GAMES[requested]) {
      const meta = CFG.games.find(g => g[0] === requested);
      openGame(requested, meta ? meta[1] : requested);
    }
    if (!screen && !requested && !start && !subscriptionBlocks() && !maintenanceBlocks()) showStartBanners();
  } catch (e) {
    screenEl.innerHTML = '';
    const box = el('div', 'oops');
    box.appendChild(el('h1', null, 'Ой, не получилось загрузиться'));
    box.appendChild(el('p', null, 'Скорее всего, шалит интернет. Попробуйте ещё раз — обычно со второго раза всё открывается.'));
    box.appendChild(button('Попробовать ещё раз', 'btn wide', () => location.reload()));
    box.appendChild(el('div', 'maint-foot', 'Подробности для поддержки: ' + e.message));
    screenEl.appendChild(box);
  }
}

document.addEventListener('DOMContentLoaded', boot);
