/* Вид «Легаси» */
(() => {
function ripple(event, node) {
  if (REDUCED_MOTION) return;
  const rect = node.getBoundingClientRect();
  const size = Math.max(rect.width, rect.height);
  const wave = el('span', 'ripple');
  wave.style.width = wave.style.height = size + 'px';
  wave.style.left = ((event.clientX || rect.left + rect.width / 2) - rect.left - size / 2) + 'px';
  wave.style.top = ((event.clientY || rect.top + rect.height / 2) - rect.top - size / 2) + 'px';
  node.appendChild(wave);
  setTimeout(() => wave.remove(), 600);
}

function setLabel(node, iconName, text) {
  node.replaceChildren(...(iconName ? [icon(iconName), document.createTextNode(' ' + text)] : [text]));
  return node;
}

function button(label, className, onClick, iconName) {
  const b = el('button', className || 'btn', label);
  if (iconName) setLabel(b, iconName, label);
  b.addEventListener('click', event => {
    ripple(event, b);
    haptic('tap');
    onClick(event);
  });
  return b;
}

function stagger(nodes, step) {
  if (REDUCED_MOTION) return;
  Array.from(nodes).forEach((node, i) => {
    node.style.animationDelay = Math.min(i * (step || 22), 400) + 'ms';
  });
}

const CATEGORY_TITLES = {
  solo: ['Поиграть в одиночку', 'Головоломки и аркады — в своём темпе'],
  luck: ['Испытать удачу', 'Ставите монеты — и смотрите, повезёт ли'],
  cards: ['За карточным столом', 'Бот уже тасует колоду'],
  vs_bot: ['Сразиться с ботом', 'Он старается, но иногда поддаётся'],
  quiz: ['Проверить смекалку', 'Вопросы на эрудицию и сообразительность']
};

const CATEGORY_TINT = {
  solo: '#3fbf87', luck: '#f2b84b', cards: '#ff7a6b', vs_bot: '#8b7bf0', quiz: '#4ea3f0', chat: '#ff8fb3', online: '#21c0c9'
};

function greeting() {
  const hour = new Date().getHours();
  if (hour < 5) return 'Доброй ночи';
  if (hour < 12) return 'Доброе утро';
  if (hour < 18) return 'Добрый день';
  return 'Добрый вечер';
}

function firstName() {
  const fromTg = tg && tg.initDataUnsafe && tg.initDataUnsafe.user && tg.initDataUnsafe.user.first_name;
  const name = (PROFILE && PROFILE.name) || fromTg || '';
  return String(name).trim().split(/\s+/)[0] || '';
}

function streakLine() {
  if (!PROFILE) return 'Откройте приложение из чата с ботом — и мы запомним ваш прогресс';
  const streak = PROFILE.streak;
  if (!streak) return 'Сыграйте партию — и начнётся ваша серия дней';
  if (streak === 1) return 'Сегодня вы уже играли — заходите завтра, чтобы продлить серию';
  return 'Вы с нами ' + streak + ' ' + plural(streak, 'день', 'дня', 'дней') + ' подряд — так держать!';
}

function newYearLine() {
  const now = new Date(), left = 32 - now.getDate();
  if (now.getMonth() === 0) return '🎄 С Новым годом!';
  if (left === 1) return '🎄 Новый год уже этой ночью!';
  return '🎄 До Нового года ' + left + ' ' + plural(left, 'день', 'дня', 'дней');
}

const GAME_ICONS = {
  g2048: 'table-cells', tetris: 'shapes', snake: 'worm', flappy: 'dove', wordle: 'spell-check',
  hangman: 'font', minesweeper: 'bomb', guess: 'bullseye', reaction: 'bolt', slot: 'dice',
  plinko: 'circle-dot', synth: 'atom', rocket: 'rocket', roulette: 'gun', coin: 'coins',
  blackjack: 'heart', poker: 'clover', rps: 'hand-scissors', ttt: 'xmark', pong: 'table-tennis-paddle-ball',
  combogame: 'khanda', quizgame: 'brain', millionaire: 'sack-dollar', bship: 'ship', chess: 'chess-knight',
  mafia: 'masks-theater', wordgame: 'comments', iduel: 'hand-fist', tower: 'layer-group',
  rings: 'ring', blocks: 'cubes', draw: 'palette', checkers: 'chess-board', moto: 'motorcycle', petrik: 'carrot'
};

function gameTile(key, emoji, name, category, extra) {
  const tile = el('button', 'tile');
  tile.style.setProperty('--tint', CATEGORY_TINT[category] || CATEGORY_TINT.solo);
  const badge = el('span', 'emoji');
  badge.appendChild(GAME_ICONS[key] ? icon(GAME_ICONS[key]) : document.createTextNode(emoji));
  tile.appendChild(badge);
  const label = el('span');
  label.appendChild(document.createTextNode(name));
  if (extra) label.appendChild(extra);
  tile.appendChild(label);
  return tile;
}

function maintenanceAdminBanner(root) {
  const info = maintenanceInfo();
  if (!info || !info.admin) return;
  banner(root, 'maint-admin', '🛠', 'Идут тех. работы',
    'Игроки видят заглушку, а вы как админ можете играть и проверять.');
}

function banner(root, cls, badge, title, text, buttonLabel, onClick) {
  const box = el('div', 'banner ' + cls);
  const mark = el('div', 'banner-icon' + (badge.startsWith('fa:') ? ' fa-badge' : ''), badge.startsWith('fa:') ? '' : badge);
  if (badge.startsWith('fa:')) mark.appendChild(icon(badge.slice(3)));
  box.appendChild(mark);
  const body = el('div', 'banner-body');
  body.appendChild(el('b', null, title));
  body.appendChild(el('span', null, text));
  box.appendChild(body);
  if (buttonLabel) box.appendChild(button(buttonLabel, 'btn small', onClick));
  root.appendChild(box);
  return box;
}

function buildBanners(root) {
  if (!PROFILE || !PROFILE.events) return;
  const { halloween, anniversary, newyear, year } = PROFILE.events;
  if (year && year.active && PROFILE.games_total) {
    const box = banner(root, 'year-banner', 'fa:champagne-glasses', `${trText('Итоги')} ${year.year}`,
      'Сколько сыграли, во что и какой у вас характер', 'Смотреть', () => openYear());
    box.addEventListener('click', event => { if (!event.target.closest('button')) openYear(); });
  }
  if (newyear && newyear.active) {
    const box = banner(root, 'winter', 'fa:gift', 'Адвент-календарь',
      newyear.opened_today ? 'На сегодня всё, следующая ячейка завтра' : `${trText('Ячейка')} ${newyear.day} ${trText('ещё закрыта')}`,
      newyear.opened_today ? null : 'Открыть', () => openAdvent());
    box.addEventListener('click', event => { if (!event.target.closest('button')) openAdvent(); });
  } else if (newyear && newyear.shop_open) {
    banner(root, 'winter', 'fa:bag-shopping', 'Новогодняя лавка', 'Работает до 7 января', 'Открыть', () => openAdvent());
  }
  const boost = PROFILE.boost;
  if (boost && boost.count < boost.max) {
    const box = banner(root, 'boost', 'fa:rocket', `${boost.bonus} 🪙 ${trText('за голос')}`,
      `${trText('Голоса Premium за наш канал')}: ${boost.count} ${trText('из')} ${boost.max}`, null, null);
    const actions = el('div', 'banner-actions');
    actions.appendChild(button('Забустить', 'btn small', () => openLink(boost.url)));
    const check = button('Проверить', 'btn small secondary', async () => {
      try {
        const out = await action('boost', { op: 'check' });
        setCoins(out.profile);
        toast(out.note, 2600);
        if (out.delta > 0) { haptic('win'); celebrate(); }
        if (out.delta) goHome();
      } catch (e) { toast(e.message); }
    });
    actions.appendChild(check);
    box.appendChild(actions);
  }
  if (anniversary && anniversary.gift_available) {
    banner(root, 'party', '🎂', 'Нам 1 год!', 'Заберите подарок: монеты и рамку «1 год»', 'Забрать', async () => {
      try {
        const out = await action('gift', {});
        setCoins(out.profile);
        haptic('win');
        toast(out.granted ? '🎁 Получено: ' + out.reward : 'Подарок уже у вас', 2600);
        goHome();
      } catch (e) { toast(e.message); }
    });
  }
  if (halloween && halloween.active) {
    banner(root, 'spooky', '🎃', 'Ночь тыкв', 'Тыквы за каждую партию, лавка и общая цель — в боте: /event',
      'Открыть', () => openChatCommand('/event'));
  }
  const season = PROFILE.season;
  if (season && season.active) {
    const box = banner(root, 'season', '⭐', 'Сезон 1 · уровень ' + season.level,
      season.claimable ? 'Награды ждут: ' + season.claimable : 'XP за каждую партию и победу',
      season.claimable ? 'Забрать' : null, () => openTab('season'));
    box.addEventListener('click', event => { if (event.target === box || !event.target.closest('button')) openTab('season'); });
    box.appendChild(progressBar('', season.into, season.per, true));
  }
}

function onlineSection(root) {
  sectionTitle(root, 'Онлайн', 'С живыми людьми');
  const grid = el('div', 'grid');
  ONLINE_GAMES.forEach(([key, name, emoji]) => {
    const tile = gameTile(key, emoji, name, 'online', el('span', 'played', 'против человека'));
    tile.addEventListener('click', event => {
      ripple(event, tile);
      haptic('tap');
      openOnline(key);
    });
    grid.appendChild(tile);
  });
  const draw = gameTile('draw', '🎨', 'Рисовалка', 'online', el('span', 'played', '2–6 игроков'));
  draw.addEventListener('click', event => {
    ripple(event, draw);
    haptic('tap');
    openDraw();
  });
  grid.appendChild(draw);
  stagger(grid.children);
  root.appendChild(grid);
}

function buildHome(root) {
  const panel = el('div', 'panel');

  const hero = el('div', 'hero');
  hero.appendChild(avatarNode());
  const who = el('div', 'who');
  const hello = el('div', 'name', greeting() + (firstName() ? ', ' + firstName() : '') + ' ');
  hello.appendChild(el('span', 'wave', '👋'));
  who.appendChild(hello);
  if (PROFILE && PROFILE.titles && PROFILE.titles.length) {
    who.appendChild(el('div', 'titles', PROFILE.titles.join(' · ')));
  }
  who.appendChild(el('div', 'sub', streakLine()));
  if (isWinter()) who.appendChild(el('div', 'ny-line', newYearLine()));
  hero.appendChild(who);
  panel.appendChild(hero);

  const stats = el('div', 'stat-row');
  const games = PROFILE ? PROFILE.games_total : 0;
  const coins = PROFILE ? PROFILE.coins : 0;
  const streak = PROFILE ? PROFILE.streak : 0;
  const values = [
    [PROFILE ? games : '—', plural(games, 'партия', 'партии', 'партий')],
    [PROFILE ? coins : '—', plural(coins, 'монета', 'монеты', 'монет')],
    [PROFILE ? streak : '—', plural(streak, 'день', 'дня', 'дней') + ' подряд'],
    [PROFILE ? PROFILE.achievements + '/' + PROFILE.achievements_total : '—', 'наград']
  ];
  values.forEach(([value, label]) => {
    const box = el('div', 'stat');
    box.appendChild(el('b', null, String(value)));
    box.appendChild(el('span', null, label));
    stats.appendChild(box);
  });
  stagger(stats.children, 60);
  panel.appendChild(stats);

  if (PROFILE) {
    const bars = el('div', 'bars');
    if (PROFILE.achievements_total) {
      bars.appendChild(progressBar('Достижения', PROFILE.achievements, PROFILE.achievements_total));
    }
    if (PROFILE.quests_total) {
      bars.appendChild(progressBar('Квесты', PROFILE.quests_done, PROFILE.quests_total, true));
    }
    if (bars.children.length) panel.appendChild(bars);
  }

  root.appendChild(panel);
  maintenanceAdminBanner(root);
  buildBanners(root);

  const byCategory = {};
  CFG.games.forEach(([key, name, emoji, category]) => {
    (byCategory[category] = byCategory[category] || []).push([key, name, emoji]);
  });

  Object.keys(CATEGORY_TITLES).forEach(category => {
    const items = byCategory[category];
    if (!items) return;
    sectionTitle(root, CATEGORY_TITLES[category][0], CATEGORY_TITLES[category][1]);
    const grid = el('div', 'grid');
    items.forEach(([key, name, emoji]) => {
      const played = PROFILE && PROFILE.game_stats[key] ? PROFILE.game_stats[key].played : 0;
      const best = PROFILE && PROFILE.records ? PROFILE.records[key] : null;
      const note = CFG.until[key] ? el('span', 'played', `⏳ ${trText('до')} ${CFG.until[key]}`)
        : best ? el('span', 'played record', '🏆 рекорд ' + best)
        : played ? el('span', 'played', played + ' ' + plural(played, 'партия', 'партии', 'партий'))
        : el('span', 'played', 'ещё не играли');
      const tile = gameTile(key, emoji, name, category, note);
      tile.addEventListener('click', event => {
        ripple(event, tile);
        haptic('tap');
        openGame(key, name);
      });
      grid.appendChild(tile);
    });
    stagger(grid.children);
    root.appendChild(grid);
  });

  onlineSection(root);

  sectionTitle(root, 'Позвать друга', 'Эти игры для двоих — бот отправит приглашение в любой чат');
  const chatGrid = el('div', 'grid');
  CFG.chat_only.forEach(([key, name, emoji, query]) => {
    const tile = gameTile(key, emoji, name, 'chat', el('span', 'played', 'нужен второй игрок'));
    tile.addEventListener('click', event => {
      ripple(event, tile);
      openChatGame(name, query);
    });
    chatGrid.appendChild(tile);
  });
  stagger(chatGrid.children);
  root.appendChild(chatGrid);

  const idea = banner(root, 'idea', '💡', 'Есть идея игры?',
    'Расскажите её нам — лучшие идеи появляются в боте', 'Предложить', () => openIdea());
  idea.addEventListener('click', event => { if (!event.target.closest('button')) openIdea(); });
}

function buildProfile(root) {
  if (!PROFILE) {
    root.appendChild(el('div', 'panel', 'Откройте приложение из чата с ботом — тогда здесь появятся ваши партии, рекорды и достижения.'));
    return;
  }
  const panel = el('div', 'panel profile');
  const hero = el('div', 'hero');
  hero.appendChild(avatarNode());
  const who = el('div', 'who');
  who.appendChild(el('div', 'name', PROFILE.name));
  who.appendChild(el('div', 'sub', PROFILE.titles.length ? PROFILE.titles.join(' · ') : 'Титулы появятся за достижения — всё впереди'));
  hero.appendChild(who);
  panel.appendChild(hero);

  const stats = el('div', 'stat-row');
  [[PROFILE.games_total, 'партий'], [PROFILE.best_streak, 'лучшая серия'],
   [PROFILE.achievements + '/' + PROFILE.achievements_total, 'достижений'],
   [PROFILE.quests_done + '/' + PROFILE.quests_total, 'квестов']].forEach(([v, l]) => {
    const box = el('div', 'stat');
    box.appendChild(el('b', null, String(v)));
    box.appendChild(el('span', null, l));
    stats.appendChild(box);
  });
  panel.appendChild(stats);
  root.appendChild(panel);
  if (PROFILE.admin_panel) {
    root.appendChild(button('🛡 Админка', 'btn wide secondary', () => openAdmin()));
  }

  sectionTitle(root, 'Ваши рекорды', 'Первые трое за неделю получают монеты — нажмите на игру, чтобы увидеть топ');
  const records = el('div', 'list');
  Object.entries(RECORD_GAMES).filter(([key]) => PROFILE.records[key] || CFG.games.some(g => g[0] === key)).forEach(([key, name]) => {
    const row = el('button', 'list-row');
    row.appendChild(el('span', null, name));
    const best = PROFILE.records[key];
    row.appendChild(el('b', null, best ? String(best) : '—'));
    row.addEventListener('click', () => openRecords(key, name));
    records.appendChild(row);
  });
  root.appendChild(records);

  const played = Object.entries(PROFILE.game_stats || {})
    .filter(([, row]) => row && row.played)
    .sort((a, b) => b[1].played - a[1].played);
  if (played.length) {
    sectionTitle(root, 'Любимые игры', 'Во что вы играете чаще всего');
    const list = el('div', 'list');
    const names = Object.assign({}, CFG.game_titles || {},
      Object.fromEntries(CFG.games.concat(CFG.chat_only).map(([k, n, e]) => [k, e + ' ' + n])));
    played.slice(0, 8).forEach(([key, row]) => {
      const item = el('div', 'list-row');
      item.appendChild(el('span', null, names[key] || key));
      item.appendChild(el('b', null, row.played + ' · 🏆 ' + (row.wins || 0)));
      list.appendChild(item);
    });
    root.appendChild(list);
  }
}

function openRecords(game, name) {
  openScreen('🏆 ' + name, true, root => {
    const status = el('div', 'hint', 'Собираем лучших игроков недели…');
    root.appendChild(status);
    action('records', { game }).then(data => {
      status.remove();
      const head = el('div', 'panel');
      head.appendChild(el('div', 'bar-label', 'Ваш рекорд: ' + (data.best != null ? data.best + ' ' + data.unit : '—')));
      head.appendChild(el('div', 'hint', 'Лучший за неделю: ' + (data.week_best != null ? data.week_best + ' ' + data.unit : '—')));
      root.appendChild(head);
      const medals = { 1: '🥇', 2: '🥈', 3: '🥉' };
      if (data.prizes) {
        const prizes = el('div', 'prize-row');
        data.prizes.forEach((coins, i) => prizes.appendChild(setLabel(el('span', 'place-' + (i + 1)), 'medal', coins + ' 🪙')));
        sectionTitle(root, 'Награды недели', 'Начисляются в понедельник первым трём местам');
        root.appendChild(prizes);
      }
      sectionTitle(root, 'Лучшие за неделю');
      const list = el('div', 'list');
      if (!data.top.length) list.appendChild(el('div', 'list-row', 'На этой неделе здесь пусто — займите первое место!'));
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
      if (GAMES[game]) root.appendChild(button('▶️ Попробовать побить', 'btn wide', () => openGame(game, name)));
      else root.appendChild(el('div', 'hint', 'В эту игру играют в чате с ботом: команда /widgets'));
    }).catch(e => { status.textContent = e.message; });
  });
}

function recordBar(root, key, name) {
  const bar = el('button', 'record-bar');
  const best = PROFILE && PROFILE.records ? PROFILE.records[key] : null;
  bar.appendChild(el('span', null, '🏆 Рекорд: ' + (best != null ? best : '—')));
  bar.appendChild(el('span', 'hint', 'Топ недели ›'));
  bar.addEventListener('click', () => openRecords(key, name));
  root.appendChild(bar);
}

const UI_STYLES = {
  classic: 'Плитки в сетку',
  compact: 'Список: на экране помещается больше игр',
  arcade: 'Крупные цветные карточки'
};

function settingRow(iconName, labelText, control, hint) {
  const wrap = el('div', 'field setting');
  wrap.appendChild(setLabel(el('span', 'field-label'), iconName, labelText));
  wrap.appendChild(control);
  if (hint) wrap.appendChild(el('span', 'field-hint', hint));
  return wrap;
}

function buildSettings(root) {
  const set = (key, value) => { SETTINGS[key] = value; saveSettings(); };
  root.appendChild(settingRow('eye', 'Вид', lookPicker()));
  root.appendChild(settingRow('volume-high', 'Звук', segmented(
    [[0, 'Выкл'], [1, 'Тихо'], [2, 'Средне'], [3, 'Громко']], SETTINGS.volume,
    value => { set('volume', value); sound('coin'); }),
    'Кнопки, барабаны, выигрыш, взрыв ракеты'));
  root.appendChild(settingRow('mobile-screen', 'Вибрация', segmented(
    [[true, 'Вкл'], [false, 'Выкл']], SETTINGS.haptics, value => set('haptics', value))));

  const lang = PROFILE && PROFILE.lang ? PROFILE.lang : I18N.lang;
  root.appendChild(settingRow('globe', 'Язык', segmented(
    [['ru', 'Русский'], ['en', 'English'], ['uk', 'Українська']], lang, async value => {
      try {
        setCoins((await action('settings', { op: 'lang', lang: value })).profile);
      } catch (e) {
        await loadLang(value);
      }
    }), 'Сменится и в чате с ботом'));

  const styleHint = el('div', 'field-hint', UI_STYLES[SETTINGS.grid]);
  const styleField = settingRow('palette', 'Оформление', segmented(
    [['classic', 'Классика'], ['compact', 'Компакт'], ['arcade', 'Аркада']], SETTINGS.grid, value => {
      set('grid', value);
      applyLook();
      styleHint.textContent = UI_STYLES[value];
    }));
  styleField.appendChild(styleHint);
  root.appendChild(styleField);

  if (isWinter()) {
    root.appendChild(settingRow('snowflake', 'Новогоднее оформление', segmented(
      [[true, 'Вкл'], [false, 'Выкл']], SETTINGS.winter, value => { set('winter', value); syncWinter(); }),
      'Снег, гирлянда и сугробы'));
  }

  root.appendChild(settingRow('display', 'Раскладка', segmented(
    [['mobile', 'Телефон'], ['desktop', 'Широкий экран']], currentLayout(),
    value => setLayout(value, true)), 'На широком экране играть можно с клавиатуры'));

  const bot = CFG && CFG.bot_username;
  if (bot) {
    sectionTitle(root, 'Позвать друзей', 'Ссылка открывает игры сразу в Telegram');
    root.appendChild(button('Поделиться ссылкой', 'btn wide secondary', () => {
      const link = `https://t.me/${bot}?startapp`;
      openLink('https://t.me/share/url?url=' + encodeURIComponent(link) +
        '&text=' + encodeURIComponent('Заходи поиграть в мини-игры'));
    }, 'share-nodes'));
  }
}

const SHOP_SECTIONS = [
  ['coins', '🪙 За монеты'],
  ['pumpkins', '🎃 Хеллоуин-лавка'],
  ['trees', '🎄 Новогодняя лавка'],
  ['special', '🎁 Особые предметы']
];

function renderShop(root, data) {
  root.innerHTML = '';
  if (data.profile) setCoins(data.profile);
  SHOP_SECTIONS.forEach(([currency, title]) => {
    const items = data.items.filter(i => i.currency === currency);
    if (!items.length) return;
    sectionTitle(root, title);
    const grid = el('div', 'grid shop');
    items.forEach(item => {
      const card = el('div', 'shop-card' + (item.worn ? ' worn' : ''));
      const preview = item.type === 'avatar' || item.type === 'victory' ? item.value
        : item.type === 'frame' ? ((FRAME_DECOR[item.value] || ['🖼'])[0]) : '🎨';
      card.appendChild(el('div', 'shop-preview', preview));
      card.appendChild(el('b', null, item.name.split(': ').pop()));
      card.appendChild(el('span', 'hint', TYPE_LABEL[item.type] || ''));
      let label, op;
      if (item.worn) { label = '✓ Надето'; op = null; }
      else if (item.owned) { label = 'Надеть'; op = 'apply'; }
      else { label = item.price + ({ pumpkins: ' 🎃', trees: ' 🎄' }[currency] || ' 🪙'); op = 'buy'; }
      const btn = button(label, 'btn small' + (op === 'buy' ? '' : ' secondary'), async () => {
        if (!op) return;
        try {
          const out = await action('shop', { op, item: item.id });
          haptic(op === 'buy' ? 'win' : 'tap');
          if (out.note) toast(out.note, 1800);
          renderShop(root, out);
        } catch (e) { haptic('lose'); toast(e.message); }
      });
      btn.disabled = !op;
      card.appendChild(btn);
      grid.appendChild(card);
    });
    stagger(grid.children, 30);
    root.appendChild(grid);
  });
}

function renderSeason(root, data) {
  root.innerHTML = '';
  setCoins(data.profile);
  const s = data.profile.season;
  const head = el('div', 'panel season-head');
  head.appendChild(el('div', 'season-level', String(s.level)));
  const info = el('div', 'who');
  info.appendChild(el('div', 'name', 'Сезон 1 · уровень ' + s.level + ' из ' + s.max));
  info.appendChild(el('div', 'sub', 'до ' + data.ends + ' · партия +' + data.xp_play + ' XP, победа +' + data.xp_win + ' XP'));
  head.appendChild(info);
  root.appendChild(head);
  if (s.level < s.max) root.appendChild(progressBar('До следующего уровня', s.into, s.per, true));
  const ready = data.levels.filter(l => l.state === 'ready').length;
  if (ready) {
    root.appendChild(button('🎁 Забрать награды (' + ready + ')', 'btn wide', async () => {
      try {
        const out = await action('season', { op: 'claim' });
        haptic('win');
        toast('🎁 Награды за уровни: ' + out.granted.join(', '), 2600);
        renderSeason(root, out);
      } catch (e) { toast(e.message); }
    }));
  }
  const list = el('div', 'levels');
  data.levels.forEach(l => {
    const row = el('div', 'level ' + l.state + (l.special ? ' special' : ''));
    row.appendChild(el('span', 'level-num', String(l.level)));
    row.appendChild(el('span', 'level-reward', l.reward));
    row.appendChild(el('span', 'level-state', l.state === 'claimed' ? '✅' : l.state === 'ready' ? '🎁' : '🔒'));
    list.appendChild(row);
  });
  root.appendChild(list);
}

function betPicker(root) {
  const row = el('div', 'chips');
  function render() {
    row.innerHTML = '';
    const coins = PROFILE ? PROFILE.coins : 0;
    if (lastBet > coins) lastBet = BET_STEPS.filter(v => v <= coins).pop() || BET_STEPS[0];
    BET_STEPS.forEach(v => {
      const chip = button(v + ' 🪙', 'chip' + (v === lastBet ? ' on' : ''), () => {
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

const LABEL_ICONS = {
  'Найти соперника': 'magnifying-glass', 'Позвать друга': 'user-plus', 'Позвать друзей': 'user-plus', 'Отправить ссылку': 'paper-plane',
  'Создать комнату': 'palette', 'Войти по коду': 'right-to-bracket', 'Начать': 'play', 'Готово': 'check', 'Отправить ответы': 'paper-plane',
  'Ещё раунд': 'rotate-right', 'Новогодняя лавка': 'bag-shopping', 'Карточка в чат': 'image', 'Поделиться': 'share', 'Бросить шарик': 'arrow-down',
  'Запустить': 'rocket', 'Забрать': 'hand-holding-dollar', 'Нажать на курок': 'gun', 'Играть с другом в чате': 'users', 'Вы': 'user', 'Бот': 'robot'
};

const MARKS = Object.entries({
  '🏆': /^(Вы победили \+|Вы выиграли битву|Новый рекорд)/,
  '🎉': /^(Вы победили|Вы выиграли \+|Победа!|Правильно:|Верно!|Слово: |Поле разминировано|2048! |Раунд ваш|Подписка есть|Мы снова работаем)/,
  '😅': /^(Бот оказался|Бот победил|Бот выиграл|Дилер выиграл|В этот раз)/,
  '🤝': /^(Ничья|Полная ничья)/,
  '😢': /^(Раунд за ботом|Правильный ответ)/,
  '🙈': /^(Было загадано|Слово было)/,
  '💥': /^(Мина!|Игра окончена|Очки: .*заново)/,
  '🏁': /^Партия окончена/,
  '🧩': /^Ходов больше нет/,
  '🃏': /^(Новая раздача|Раздать|Сесть за стол)/,
  '🔁': /^Новая партия/,
  '➕': /^(Ещё$|Новый баннер|Добавить кнопку)/,
  '🛑': /^Хватит/,
  '➡️': /^Чек$/,
  '🏳️': /^Сбросить/,
  '⬆️': /^Взлёт/,
  '✅': /^(Ответить|Разбанить|Завершить|в работе)/,
  '💡': /^(Подсказка|Предложить ещё)/,
  '🚀': /^Отправить идею/,
  '＋': /^Добавить набросок/,
  '📣': /^(Подписаться|Следить|Сначала подпишитесь)/,
  '🛠': /^(Идут тех|Начать тех)/,
  '🎁': /^Получено/,
  '🎮': /^Новая игра$/,
  '✨': /^Улучшение/,
  '🆕': /^читаем/,
  '💤': /^отложена/,
  '🟢': /^Бот работает/,
  '📢': /^Баннеры при входе/,
  '👥': /^Игроки$/,
  '📨': /^Получить код/,
  '🔍': /^(Искать|Вскрыть)/,
  '🚪': /^Выйти из админки/,
  '🪙': /^Изменить баланс/,
  '⛔': /^Забанить/,
  '🖼': /^(Заменить|Добавить) фото/,
  '👁': /^Предпросмотр/,
  '💾': /^Сохранить/
});

function mark(text) {
  return String(text).split('\n').map(line => {
    const hit = MARKS.find(([, pattern]) => pattern.test(line));
    return hit ? `${hit[0]} ${trText(line)}` : line;
  }).join('\n');
}

const fit = fitCell;

const LEGACY = {
  buildHome, buildProfile, openRecords, recordBar, buildSettings, renderShop, renderSeason, betPicker, mark,
  fitWidth: max => Math.min(screenEl.clientWidth - 28, max),
  fitCell: (cols, max, padding) => fit(cols, max, padding === 54 ? 40 : padding),
  setLabel: (node, text) => setLabel(node, LABEL_ICONS[text], mark(text)),
  button: (label, className, onClick) => button(mark(label), className, onClick, LABEL_ICONS[label]),
  cover: (key, emoji) => {
    if (key) return icon(GAME_ICONS[key] || 'gamepad', 'year-icon');
    const art = el('div', 'maint-art' + (emoji === '💡' ? ' idea-art' : ''));
    art.appendChild(el('span', null, emoji === '💡' ? '🙌' : emoji));
    return art;
  }
};

Object.entries(LEGACY).forEach(([name, old]) => {
  const current = window[name];
  window[name] = (...args) => (SETTINGS.ui === 'legacy' ? old : current)(...args);
});

if (SETTINGS.ui === 'legacy') {
  const art = el('div', 'splash-art', '🖥️');
  document.querySelector('.splash').replaceChildren(art, 'Подключение к серверу...');
}
})();
