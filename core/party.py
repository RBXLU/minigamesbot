"""Пати: группа из пула, которую бот на время выдаёт компании игроков.

Здесь только данные, без Telegram. Всё состояние пати лежит в ключе rooms
базы, а функции ниже меняют уже загруженный словарь: бот вызывает их внутри
одной транзакции update_state_key. Раньше каждый обработчик, поток
голосования и сторож сами читали и записывали весь словарь целиком и
затирали друг другу голоса и участников.

Сроки (конец голосования, простой, жизнь пати) хранятся в самой пати, а
не в таймерах потоков, поэтому переживают перезапуск бота.
"""
import random

TTL = 3600              # сколько живёт пати
IDLE = 900              # закрываем, если столько никто ничего не делал
VOTE_SECONDS = 60
CODE_LEN = 5
CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"   # без 0/O и 1/I: код диктуют голосом
FREE_TITLE = "Свободно"

WAITING, VOTING, PLAYING = "waiting", "voting", "playing"


def normalize(rooms):
    """Приводит ключ rooms к виду {pool, active, free_title}; старые пати переводит в новый формат."""
    rooms = rooms if isinstance(rooms, dict) else {}
    if not isinstance(rooms.get("pool"), list):
        rooms["pool"] = []
    if not isinstance(rooms.get("active"), dict):
        rooms["active"] = {}
    rooms.setdefault("free_title", FREE_TITLE)
    for code, room in list(rooms["active"].items()):
        if not isinstance(room, dict):
            rooms["active"].pop(code)
            continue
        members = room.get("members")
        if not isinstance(members, dict):
            # до переделки участники были списком id без имён
            members = {str(uid): f"id{uid}" for uid in room.get("participants") or []}
            room["members"] = members
        room.setdefault("host_id", room.get("creator_id"))
        room.setdefault("host_name", room.get("creator_name") or "")
        room.setdefault("phase", PLAYING if room.get("game") else VOTING)
        room.setdefault("votes", {})
        room.setdefault("vote_ends_at", 0)
    return rooms


def find_by_chat(rooms, chat_id):
    for code, room in rooms["active"].items():
        if room.get("chat_id") == chat_id:
            return code, room
    return None, None


def find_by_user(rooms, uid):
    """Пати, где человек хост или участник."""
    for code, room in rooms["active"].items():
        if room.get("host_id") == uid or str(uid) in room["members"]:
            return code, room
    return None, None


def free_chat(rooms):
    busy = {room.get("chat_id") for room in rooms["active"].values()}
    return next((chat_id for chat_id in rooms["pool"] if chat_id not in busy), None)


def new_code(rooms, rng=random):
    while True:
        code = "".join(rng.choice(CODE_ALPHABET) for _ in range(CODE_LEN))
        if code not in rooms["active"]:
            return code


def create(rooms, host_id, host_name, now, rng=random):
    """Новая пати в свободной группе пула; None, если свободных нет."""
    chat_id = free_chat(rooms)
    if chat_id is None:
        return None
    code = new_code(rooms, rng)
    room = {
        "code": code,
        "chat_id": chat_id,
        "host_id": host_id,
        "host_name": host_name,
        "created_at": now,
        "ends_at": now + TTL,
        "last_activity_at": now,
        # хост ещё не в группе: участником он станет, когда войдёт по ссылке
        "members": {},
        "phase": WAITING,
        "votes": {},
        "vote_ends_at": 0,
        "game": None,
        # с этого сообщения начинается переписка пати: при закрытии удалим всё от него
        "first_msg_id": 0,
    }
    rooms["active"][code] = room
    return room


def touch(room, now):
    room["last_activity_at"] = now


def add_member(room, uid, name, now):
    """True, если человек вошёл впервые. С первым игроком начинается голосование за игру."""
    key = str(uid)
    fresh = key not in room["members"]
    room["members"][key] = name
    touch(room, now)
    if room["phase"] == WAITING:
        start_vote(room, now)
    return fresh


def remove_member(room, uid, now):
    """True, если человек был участником. Ушёл хост — пати переходит к следующему игроку."""
    key = str(uid)
    room["votes"].pop(key, None)
    touch(room, now)
    was = room["members"].pop(key, None) is not None
    if room.get("host_id") == uid and room["members"]:
        heir, name = next(iter(room["members"].items()))
        room.update(host_id=int(heir), host_name=name)
    return was


def is_member(room, uid):
    return str(uid) in room["members"]


def start_vote(room, now):
    room.update(phase=VOTING, votes={}, game=None, vote_ends_at=now + VOTE_SECONDS)
    touch(room, now)


def vote(room, uid, game_key, games, now):
    """Голос за игру; False, если голосование уже кончилось или игры нет в списке."""
    if room["phase"] != VOTING or game_key not in games:
        return False
    room["votes"][str(uid)] = game_key
    touch(room, now)
    return True


def tally(room, games):
    counts = {key: 0 for key in games}
    for key in room["votes"].values():
        if key in counts:
            counts[key] += 1
    return counts


def finish_vote(room, games, now, rng=random):
    """Подводит итог: игра с большинством голосов, при равенстве или без голосов — случайная из лидеров."""
    if room["phase"] != VOTING:
        return None
    counts = tally(room, games)
    best = max(counts.values())
    game = rng.choice([key for key, count in counts.items() if count == best])
    room.update(phase=PLAYING, game=game, vote_ends_at=0)
    touch(room, now)
    return game


def due(rooms, now):
    """Что пора сделать сторожу: [(code, "expired" | "idle" | "vote")]."""
    jobs = []
    for code, room in rooms["active"].items():
        if now >= float(room.get("ends_at") or 0):
            jobs.append((code, "expired"))
        elif now - float(room.get("last_activity_at") or 0) >= IDLE:
            jobs.append((code, "idle"))
        elif room["phase"] == VOTING and now >= float(room["vote_ends_at"] or 0):
            jobs.append((code, "vote"))
    return jobs
