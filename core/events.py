"""Сезонные события: окна дат и правила начисления.

Модуль ничего не знает про Telegram и базу — только считает, поэтому его
можно проверить без бота. Даты читаются из окружения при каждом вызове:
.env загружается позже импорта, а менять окно ивента без правки кода удобно.
"""
import os
import random
from datetime import date

HALLOWEEN = "halloween"
ANNIVERSARY = "anniversary"
SEASON = "season"
NEWYEAR = "newyear"
NEWYEAR_SHOP = "newyear_shop"
YEAR_RESULTS = "year_results"
TEMP_GAMES = ("petrik",)

_DEFAULT_WINDOWS = {
    # Последний день включительно.
    HALLOWEEN: ("2026-10-25", "2026-11-02"),
    ANNIVERSARY: ("2026-11-13", "2026-11-19"),
    SEASON: ("2026-11-13", "2027-01-31"),
    # Адвент-календарь: 25 ячеек, последняя — 1 января
    NEWYEAR: ("2026-12-08", "2027-01-01"),
    # Лавка и обмен ёлочек работают ещё неделю: успеть потратить накопленное
    NEWYEAR_SHOP: ("2026-12-08", "2027-01-07"),
    YEAR_RESULTS: ("2026-12-23", "2027-01-10"),
    "petrik": ("2026-12-23", "2027-01-06"),
}

# Общая цель ивента: порог тыкв и награда каждому, кто внёс хоть одну.
# За неделю ивента 30 000 не собрать — финальная цель 10 000.
HALLOWEEN_GOALS = (
    (2500, {"coins": 1000}),
    (5000, {"coins": 2000}),
    (10000, {"coins": 5000, "items": ["frame_full_moon", "avatar_full_moon"]}),
)


def _env_int(name, default):
    try:
        return int(os.getenv(name, "") or default)
    except ValueError:
        return default


def _env_float(name, default):
    try:
        return float(os.getenv(name, "") or default)
    except ValueError:
        return default


def event_window(name):
    """(первый день, последний день) события."""
    start_default, end_default = _DEFAULT_WINDOWS[name]
    prefix = name.upper()
    start = os.getenv(f"{prefix}_START", "").strip() or start_default
    end = os.getenv(f"{prefix}_END", "").strip() or end_default
    return date.fromisoformat(start), date.fromisoformat(end)


def _forced():
    return {x.strip() for x in os.getenv("EVENT_FORCE", "").split(",") if x.strip()}


def is_event_active(name, today=None):
    """EVENT_FORCE=halloween включает событие вне его дат — для проверки."""
    if name in _forced():
        return True
    start, end = event_window(name)
    return start <= (today or date.today()) <= end


def is_event_finished(name, today=None):
    if name in _forced():
        return False
    return (today or date.today()) > event_window(name)[1]


def days_left(name, today=None):
    """Сколько дней осталось, считая сегодняшний."""
    return max(0, (event_window(name)[1] - (today or date.today())).days + 1)


def pumpkins_per_play():
    return _env_int("PUMPKINS_PER_PLAY", 1)


def pumpkins_per_win():
    return _env_int("PUMPKINS_PER_WIN", 2)


def pumpkins_daily_game_cap():
    """Потолок тыкв за партии в день: монетка и слоты дают партию на каждое нажатие."""
    return _env_int("PUMPKINS_DAILY_GAME_CAP", 60)


def hunt_chance():
    return _env_float("PUMPKIN_HUNT_CHANCE", 0.04)


def hunt_cooldown():
    return _env_int("PUMPKIN_HUNT_COOLDOWN", 20 * 60)


def hunt_reward(rng=random):
    return rng.randint(_env_int("PUMPKIN_HUNT_MIN", 3), _env_int("PUMPKIN_HUNT_MAX", 7))


def halloween_goal():
    return HALLOWEEN_GOALS[-1][0]


def new_bucket():
    return {
        "pumpkins": 0,       # на руках, тратятся в лавке
        "earned": 0,         # всего добыто — по нему рейтинг
        "day": "",
        "day_games": 0,      # добыто за партии сегодня (для потолка)
        "caught": 0,         # поймано на охоте
        "claimed_goals": [],
    }


def credit(bucket, amount, source, today=None):
    """Начисляет тыквы в ведро игрока, соблюдая дневной потолок для партий.

    Возвращает, сколько реально начислено.
    """
    amount = max(0, int(amount))
    if not amount:
        return 0
    for key, value in new_bucket().items():
        bucket.setdefault(key, value)
    day = (today or date.today()).isoformat()
    if bucket.get("day") != day:
        bucket["day"] = day
        bucket["day_games"] = 0
    if source == "game":
        room = max(0, pumpkins_daily_game_cap() - int(bucket.get("day_games", 0)))
        amount = min(amount, room)
        bucket["day_games"] = int(bucket.get("day_games", 0)) + amount
    if source == "hunt" and amount:
        bucket["caught"] = int(bucket.get("caught", 0)) + 1
    bucket["pumpkins"] = int(bucket.get("pumpkins", 0)) + amount
    bucket["earned"] = int(bucket.get("earned", 0)) + amount
    return amount


def spend(bucket, price):
    """Списывает тыквы; False, если не хватает."""
    price = int(price)
    if int(bucket.get("pumpkins", 0)) < price:
        return False
    bucket["pumpkins"] = int(bucket.get("pumpkins", 0)) - price
    return True


def claimable_goals(total, bucket):
    """Пороги общей цели, которые достигнуты и ещё не забраны этим игроком."""
    if int(bucket.get("earned", 0)) <= 0:
        return []
    claimed = set(bucket.get("claimed_goals", []))
    return [need for need, _ in HALLOWEEN_GOALS if total >= need and need not in claimed]


def goal_reward(need):
    return dict(next(reward for threshold, reward in HALLOWEEN_GOALS if threshold == need))


def progress_bar(value, target, width=10):
    target = max(int(target or 1), 1)
    value = max(int(value or 0), 0)
    filled = min(width, int(width * min(value, target) / target))
    return "▓" * filled + "░" * (width - filled)


# ---------------------------------------------------------------------------
# Сезонный пропуск: уровни за XP, награда на каждом уровне.
# ---------------------------------------------------------------------------
SEASON_ID = "s1"
SEASON_MAX_LEVEL = 20
SEASON_TITLE = "💎 Ветеран 1-го сезона"
SEASON_REWARDS = {
    5: {"coins": 100, "item": "avatar_cake"},
    10: {"coins": 150, "item": "theme_anniversary"},
    15: {"coins": 200, "item": "victory_party"},
    20: {"coins": 500, "item": "avatar_crown", "title": SEASON_TITLE},
}


def season_xp_per_level():
    return max(1, _env_int("SEASON_XP_PER_LEVEL", 150))


def season_xp_per_play():
    return _env_int("SEASON_XP_PER_PLAY", 5)


def season_xp_per_win():
    return _env_int("SEASON_XP_PER_WIN", 10)


def season_daily_game_xp_cap():
    return _env_int("SEASON_DAILY_GAME_XP_CAP", 250)


def season_reward(level):
    return dict(SEASON_REWARDS.get(level, {"coins": 50}))


def new_season_bucket():
    return {"xp": 0, "day": "", "day_xp": 0, "claimed": []}


def season_level(xp):
    return min(SEASON_MAX_LEVEL, max(0, int(xp)) // season_xp_per_level())


def season_progress(xp):
    """(уровень, XP внутри текущего уровня, XP на уровень); на максимуме — полный бар."""
    per = season_xp_per_level()
    level = season_level(xp)
    if level >= SEASON_MAX_LEVEL:
        return level, per, per
    return level, max(0, int(xp)) - level * per, per


def add_season_xp(bucket, amount, source, today=None):
    amount = max(0, int(amount))
    for key, value in new_season_bucket().items():
        bucket.setdefault(key, value)
    day = (today or date.today()).isoformat()
    if bucket.get("day") != day:
        bucket["day"] = day
        bucket["day_xp"] = 0
    if source == "game":
        amount = min(amount, max(0, season_daily_game_xp_cap() - int(bucket.get("day_xp", 0))))
        bucket["day_xp"] = int(bucket.get("day_xp", 0)) + amount
    bucket["xp"] = int(bucket.get("xp", 0)) + amount
    return amount


def claimable_levels(bucket):
    claimed = set(bucket.get("claimed", []))
    return [lvl for lvl in range(1, season_level(bucket.get("xp", 0)) + 1) if lvl not in claimed]


# Подарок на день рождения бота.
BIRTHDAY_GIFT = {"coins": 300, "item": "frame_anniversary"}


# ---------------------------------------------------------------------------
# Новый год: адвент-календарь и ёлочки 🎄
# Ёлочки — валюта ивента: падают из календаря, за победы и квесты, тратятся
# в новогодней лавке или меняются на монеты. Ячейка открывается только в свой
# день: пропущенная остаётся закрытой, поэтому в календарь хочется заходить.
# ---------------------------------------------------------------------------
ADVENT_DAYS = 25
ADVENT_TITLE = "🎄 Хранитель календаря 2027"
ADVENT_TITLE_CELLS = 20            # столько ячеек из 25 — и титул ваш
TREES_PER_COINS = 10               # обмен пачками: 10 🎄 → 40 🪙
COINS_PER_PACK = 40
# Что лежит в ячейках: (вес, вид, от, до). Предмет — редкий: только из календаря
ADVENT_LOOT = (
    (30, "coins", 100, 300),
    (24, "xp", 100, 200),
    (30, "trees", 30, 80),
    (5, "coins", 500, 500),
    (6, "trees", 150, 150),
    (5, "item", 0, 0),
)
ADVENT_ITEMS = ("avatar_gift", "avatar_star")
ADVENT_FINAL = {"coins": 1000, "trees": 200, "item": "frame_garland"}     # 25-я ячейка, 1 января


def trees_per_win():
    return _env_int("TREES_PER_WIN", 1)


def trees_daily_game_cap():
    return _env_int("TREES_DAILY_GAME_CAP", 15)


def advent_day(today=None):
    """Номер сегодняшней ячейки 1..25; 0 — календарь закрыт."""
    if not is_event_active(NEWYEAR, today):
        return 0
    start, _ = event_window(NEWYEAR)
    day = ((today or date.today()) - start).days + 1
    if NEWYEAR in _forced() and not 1 <= day <= ADVENT_DAYS:
        day = 1 + (today or date.today()).toordinal() % ADVENT_DAYS     # проверка вне дат
    return day if 1 <= day <= ADVENT_DAYS else 0


def advent_date(day):
    return event_window(NEWYEAR)[0].toordinal() + day - 1


def roll_advent(day, owned=(), rng=random):
    """Награда ячейки: {"coins"|"xp"|"trees": n} или {"item": id}. Последняя ячейка — большой подарок."""
    if day == ADVENT_DAYS:
        return dict(ADVENT_FINAL)
    loot = [row for row in ADVENT_LOOT if row[1] != "item" or set(ADVENT_ITEMS) - set(owned)]
    weight, kind, low, high = rng.choices(loot, weights=[row[0] for row in loot])[0]
    if kind == "item":
        return {"item": rng.choice(sorted(set(ADVENT_ITEMS) - set(owned)))}
    step = 10 if high - low >= 50 else 1
    return {kind: rng.randrange(low, high + 1, step)}


def new_newyear_bucket():
    return {
        "trees": 0,          # на руках
        "earned": 0,         # всего добыто
        "opened": {},        # номер ячейки -> что выпало
        "day": "",
        "day_games": 0,      # ёлочки за партии сегодня (для потолка)
    }


def newyear_bucket_fill(bucket):
    for key, value in new_newyear_bucket().items():
        bucket.setdefault(key, value)
    if not isinstance(bucket.get("opened"), dict):
        bucket["opened"] = {}
    return bucket


def credit_trees(bucket, amount, source, today=None):
    """Начисляет ёлочки; за партии — не больше дневного потолка. Возвращает, сколько начислено."""
    newyear_bucket_fill(bucket)
    amount = max(0, int(amount))
    day = (today or date.today()).isoformat()
    if bucket["day"] != day:
        bucket["day"], bucket["day_games"] = day, 0
    if source == "game":
        amount = min(amount, max(0, trees_daily_game_cap() - int(bucket["day_games"])))
        bucket["day_games"] = int(bucket["day_games"]) + amount
    bucket["trees"] = int(bucket["trees"]) + amount
    bucket["earned"] = int(bucket["earned"]) + amount
    return amount


def spend_trees(bucket, price):
    newyear_bucket_fill(bucket)
    if int(bucket["trees"]) < int(price):
        return False
    bucket["trees"] = int(bucket["trees"]) - int(price)
    return True


def exchange_trees(bucket, packs):
    """Меняет packs пачек ёлочек на монеты; возвращает монеты или 0, если ёлочек не хватает."""
    packs = int(packs)
    if packs <= 0 or not spend_trees(bucket, packs * TREES_PER_COINS):
        return 0
    return packs * COINS_PER_PACK

