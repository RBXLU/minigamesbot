"""Рисовалка в Mini App: комната на 2–6 игроков, у каждого своя тема, остальные угадывают.

Клиент опрашивает комнату (op "poll"). Комнаты и рисунки живут в памяти, как онлайн-партии.
Близость догадки оценивает judge (ИИ) в отдельном потоке; без него — сравнение строк.
"""
import difflib
import random
import re
import secrets
import threading
import time

MIN_PLAYERS, MAX_PLAYERS = 2, 6
DRAW_TIME = 300
GUESS_TIME, GUESS_PER_PIC = 40, 20
AWAY = 40
LOBBY_TTL = 1800
KEEP_RESULT = 600
PIC_LIMIT = 400_000
GUESS_LEN = 40
CLOSE, EXACT = 50, 85
CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
_PIC = re.compile(r"data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+")

THEMES = [
    ("кот", "cat", "кіт"), ("собака", "dog", "собака"), ("рыба", "fish", "риба"), ("птица", "bird", "птах"),
    ("слон", "elephant", "слон"), ("жираф", "giraffe", "жираф"), ("змея", "snake", "змія"), ("черепаха", "turtle", "черепаха"),
    ("улитка", "snail", "равлик"), ("паук", "spider", "павук"), ("бабочка", "butterfly", "метелик"), ("пингвин", "penguin", "пінгвін"),
    ("кролик", "rabbit", "кролик"), ("лошадь", "horse", "кінь"), ("корова", "cow", "корова"), ("свинья", "pig", "свиня"),
    ("лиса", "fox", "лисиця"), ("медведь", "bear", "ведмідь"), ("акула", "shark", "акула"), ("краб", "crab", "краб"),
    ("дом", "house", "будинок"), ("замок", "castle", "замок"), ("мост", "bridge", "міст"), ("маяк", "lighthouse", "маяк"),
    ("палатка", "tent", "намет"), ("машина", "car", "машина"), ("автобус", "bus", "автобус"), ("велосипед", "bicycle", "велосипед"),
    ("самолёт", "airplane", "літак"), ("корабль", "ship", "корабель"), ("поезд", "train", "потяг"), ("ракета", "rocket", "ракета"),
    ("вертолёт", "helicopter", "гелікоптер"), ("солнце", "sun", "сонце"), ("луна", "moon", "місяць"), ("звезда", "star", "зірка"),
    ("облако", "cloud", "хмара"), ("радуга", "rainbow", "веселка"), ("молния", "lightning", "блискавка"), ("снеговик", "snowman", "сніговик"),
    ("ёлка", "christmas tree", "ялинка"), ("дерево", "tree", "дерево"), ("цветок", "flower", "квітка"), ("кактус", "cactus", "кактус"),
    ("гриб", "mushroom", "гриб"), ("вулкан", "volcano", "вулкан"), ("гора", "mountain", "гора"), ("остров", "island", "острів"),
    ("яблоко", "apple", "яблуко"), ("банан", "banana", "банан"), ("арбуз", "watermelon", "кавун"), ("морковь", "carrot", "морква"),
    ("пицца", "pizza", "піца"), ("торт", "cake", "торт"), ("мороженое", "ice cream", "морозиво"), ("бургер", "burger", "бургер"),
    ("яйцо", "egg", "яйце"), ("чашка", "cup", "чашка"), ("очки", "glasses", "окуляри"), ("шляпа", "hat", "капелюх"),
    ("ботинок", "boot", "черевик"), ("зонт", "umbrella", "парасолька"), ("часы", "clock", "годинник"), ("ключ", "key", "ключ"),
    ("лампочка", "light bulb", "лампочка"), ("телефон", "phone", "телефон"), ("ножницы", "scissors", "ножиці"), ("книга", "book", "книга"),
    ("гитара", "guitar", "гітара"), ("барабан", "drum", "барабан"), ("мяч", "ball", "м'яч"), ("воздушный шар", "balloon", "повітряна куля"),
    ("корона", "crown", "корона"), ("меч", "sword", "меч"), ("сердце", "heart", "серце"), ("подарок", "gift", "подарунок"),
    ("робот", "robot", "робот"), ("призрак", "ghost", "привид"), ("дракон", "dragon", "дракон"), ("пират", "pirate", "пірат"),
    ("клоун", "clown", "клоун"), ("русалка", "mermaid", "русалка"), ("инопланетянин", "alien", "інопланетянин"), ("скелет", "skeleton", "скелет"),
    ("якорь", "anchor", "якір"), ("свеча", "candle", "свічка"), ("кровать", "bed", "ліжко"), ("стул", "chair", "стілець"),
]


def _norm(text):
    return " ".join(re.sub(r"[^a-zа-яіїєґ0-9' ]", " ", str(text).lower().replace("ё", "е")).split())


def _stem(word):
    return word[:-1] if len(word) > 4 else word


def similarity(guess, variants):
    """0–100: насколько догадка похожа на тему хоть на одном языке."""
    words = [_stem(w) for w in _norm(guess).split()]
    if not words:
        return 0
    best = 0.0
    for variant in variants:
        theme = [_stem(w) for w in _norm(variant).split()]
        if theme == words or (len(theme) == 1 and theme[0] in words):
            return 100
        best = max(best, difflib.SequenceMatcher(None, " ".join(words), " ".join(theme)).ratio())
    return round(best * 100)


class Hub:
    def __init__(self, on_finish=None, judge=None, clock=time.time):
        self.lock = threading.RLock()
        self.rooms = {}             # код -> комната
        self.by_user = {}           # uid -> код
        self.on_finish = on_finish
        self.judge = judge
        self.clock = clock
        self._done = []

    def handle(self, uid, name, lang, payload):
        op = str(payload.get("op") or "")
        handler = getattr(self, "_op_" + op, None)
        if handler is None:
            raise ValueError("unknown op")
        with self.lock:
            room = self._room_of(uid)
            if room:
                room["seen"][uid] = self.clock()
                room["langs"][uid] = lang
            self._sweep()
            answer = handler(uid, str(name or "Игрок")[:40], lang, payload)
            done, self._done = self._done, []
        for room in done:
            self._judge_later(room)
        return answer

    # ------------------------------- запросы -------------------------------
    def _op_poll(self, uid, name, lang, payload):
        room = self._room_of(uid)
        if room is None:
            return {"status": "idle"}
        if payload.get("version") == room["version"] and payload.get("code") == room["code"]:
            return {"status": "same", "deadline": self._deadline(room)}
        return {"status": "room", "room": self._view(room, uid, payload.get("have"))}

    def _op_create(self, uid, name, lang, payload):
        if self._room_of(uid) is None:
            code = "".join(secrets.choice(CODE_CHARS) for _ in range(5))
            self.rooms[code] = {"code": code, "host": uid, "players": [], "names": {}, "seats": {}, "langs": {},
                                "seen": {}, "phase": "lobby", "version": 0, "phase_at": self.clock(), "round": ""}
            self._seat(self.rooms[code], uid, name, lang)
        return self._op_poll(uid, name, lang, {})

    def _op_join(self, uid, name, lang, payload):
        room = self.rooms.get(str(payload.get("code") or "").strip().upper())
        if room is None:
            raise ValueError("room not found")
        mine = self._room_of(uid)
        if mine is not room:
            if mine is not None:
                self._leave(mine, uid)
            if room["phase"] not in ("lobby", "result"):
                raise ValueError("game is on")
            if len(room["players"]) >= MAX_PLAYERS:
                raise ValueError("room full")
            self._seat(room, uid, name, lang)
        return self._op_poll(uid, name, lang, {})

    def _op_start(self, uid, name, lang, payload):
        room = self._my_room(uid)
        if room["host"] != uid or room["phase"] not in ("lobby", "result"):
            raise ValueError("not host")
        if len(room["players"]) < MIN_PLAYERS:
            raise ValueError("need players")
        themes = random.sample(range(len(THEMES)), len(room["players"]))
        room.update(themes=dict(zip(room["players"], themes)), pics={}, guesses={}, results=None,
                    artists=list(room["players"]), round=secrets.token_hex(4))
        self._phase(room, "draw")
        return self._op_poll(uid, name, lang, {})

    def _op_draw(self, uid, name, lang, payload):
        room = self._my_room(uid)
        pic = str(payload.get("pic") or "")
        if room["phase"] != "draw" or uid in room["pics"]:
            raise ValueError("too late")
        if len(pic) > PIC_LIMIT or not _PIC.fullmatch(pic):
            raise ValueError("bad picture")
        room["pics"][uid] = pic
        room["version"] += 1
        self._advance(room)
        return self._op_poll(uid, name, lang, {})

    def _op_guess(self, uid, name, lang, payload):
        room = self._my_room(uid)
        if room["phase"] != "guess" or uid in room["guesses"]:
            raise ValueError("too late")
        raw = payload.get("guesses") if isinstance(payload.get("guesses"), dict) else {}
        seats = {room["seats"][a]: a for a in room["pics"] if a != uid}
        room["guesses"][uid] = {seats[int(k)]: str(v).strip()[:GUESS_LEN] for k, v in raw.items()
                                if str(k).isdigit() and int(k) in seats and str(v).strip()}
        room["version"] += 1
        self._advance(room)
        return self._op_poll(uid, name, lang, {})

    def _op_leave(self, uid, name, lang, payload):
        room = self._room_of(uid)
        if room:
            self._leave(room, uid)
        return {"status": "idle"}

    # ------------------------------- служебное -------------------------------
    def _room_of(self, uid):
        return self.rooms.get(self.by_user.get(uid))

    def _my_room(self, uid):
        room = self._room_of(uid)
        if room is None:
            raise ValueError("no room")
        return room

    def _seat(self, room, uid, name, lang):
        room["players"].append(uid)
        room["names"][uid] = name
        room["seats"][uid] = max(room["seats"].values(), default=-1) + 1
        room["langs"][uid] = lang
        room["seen"][uid] = self.clock()
        room["version"] += 1
        self.by_user[uid] = room["code"]

    def _leave(self, room, uid):
        room["players"].remove(uid)
        self.by_user.pop(uid, None)
        room["version"] += 1
        if not room["players"]:
            self.rooms.pop(room["code"], None)
            return
        if room["host"] == uid:
            room["host"] = room["players"][0]
        if room["phase"] == "draw":
            room["pics"].pop(uid, None)
        if room["phase"] in ("draw", "guess"):
            self._advance(room)

    def _phase(self, room, phase):
        room["phase"] = phase
        room["phase_at"] = self.clock()
        room["version"] += 1

    def _guessers(self, room):
        return [p for p in room["players"] if any(a != p for a in room["pics"])]

    def _advance(self, room):
        """Все успели — не ждём конца таймера."""
        if room["phase"] == "draw" and (len(room["players"]) < MIN_PLAYERS or all(p in room["pics"] for p in room["players"])):
            self._end_draw(room)
        elif room["phase"] == "guess" and all(p in room["guesses"] for p in self._guessers(room)):
            self._phase(room, "judge")
            self._done.append(room)

    def _end_draw(self, room):
        if len(room["pics"]) and self._guessers(room):
            self._phase(room, "guess")
        else:
            self._phase(room, "judge")
            self._done.append(room)

    def _limit(self, room):
        return {"draw": DRAW_TIME, "guess": GUESS_TIME + GUESS_PER_PIC * len(room.get("pics", {}))}.get(room["phase"])

    def _deadline(self, room):
        limit = self._limit(room)
        return max(0, int(limit - (self.clock() - room["phase_at"]))) if limit else 0

    def _sweep(self):
        now = self.clock()
        for room in list(self.rooms.values()):
            for uid in [p for p in room["players"] if now - room["seen"][p] > AWAY]:
                self._leave(room, uid)
            if room["code"] not in self.rooms:
                continue
            idle = now - room["phase_at"]
            if (room["phase"] == "lobby" and idle > LOBBY_TTL) or (room["phase"] == "result" and idle > KEEP_RESULT):
                for uid in room["players"]:
                    self.by_user.pop(uid, None)
                self.rooms.pop(room["code"])
            elif self._limit(room) and idle > self._limit(room):
                if room["phase"] == "draw":
                    self._end_draw(room)
                else:
                    self._phase(room, "judge")
                    self._done.append(room)

    # ------------------------------- итоги -------------------------------
    def _judge_later(self, room):
        items = [(artist, THEMES[room["themes"][artist]],
                  [(p, g[artist]) for p, g in room["guesses"].items() if artist in g]) for artist in room["pics"]]
        threading.Thread(target=self._score, args=(room, room["round"], items), daemon=True).start()

    def _score(self, room, round_id, items):
        ai = None
        if self.judge and any(guesses for _, _, guesses in items):
            try:
                ai = self.judge([(theme, [text for _, text in guesses]) for _, theme, guesses in items])
            except Exception:
                ai = None
        points = {}
        results = []
        for n, (artist, theme, guesses) in enumerate(items):
            rated = []
            for k, (p, text) in enumerate(guesses):
                score = similarity(text, theme)
                if ai:
                    score = max(score, ai[n][k])
                rated.append({"uid": p, "text": text, "score": score})
            best = max((g["score"] for g in rated), default=0)
            for g in rated:
                g["point"] = best >= CLOSE and g["score"] == best
                points[g["uid"]] = points.get(g["uid"], 0) + g["point"]
            guessed = best >= EXACT
            points[artist] = points.get(artist, 0) + guessed
            results.append({"artist": artist, "theme": theme, "guesses": rated, "guessed": guessed})
        with self.lock:
            if self.rooms.get(room["code"]) is not room or room["round"] != round_id or room["phase"] != "judge":
                return
            room["results"] = results
            room["points"] = {p: points.get(p, 0) for p in room["artists"]}
            self._phase(room, "result")
        if self.on_finish:
            self.on_finish(room)

    def _view(self, room, uid, have):
        phase = room["phase"]
        lang_i = {"ru": 0, "en": 1, "uk": 2}.get(room["langs"].get(uid), 0)
        done = room.get("pics", {}) if phase == "draw" else room.get("guesses", {}) if phase == "guess" else {}
        view = {
            "code": room["code"], "phase": phase, "version": room["version"], "round": room["round"],
            "host": room["host"] == uid, "deadline": self._deadline(room), "me": room["seats"][uid],
            "players": [{"seat": room["seats"][p], "name": room["names"][p], "host": p == room["host"], "done": p in done,
                         "points": (room.get("points") or {}).get(p) if phase == "result" else None} for p in room["players"]],
        }
        if phase == "draw":
            view.update(theme=THEMES[room["themes"][uid]][lang_i], drawn=uid in room["pics"])
        if phase == "guess":
            view["guessed"] = uid in room["guesses"] or uid not in self._guessers(room)
        if phase in ("guess", "judge", "result") and have != room["round"]:
            view["pics"] = {room["seats"][a]: pic for a, pic in room["pics"].items()}
        if phase == "result":
            view["results"] = [{
                "seat": room["seats"][r["artist"]], "name": room["names"][r["artist"]],
                "theme": r["theme"][lang_i], "guessed": r["guessed"],
                "guesses": [{"name": room["names"][g["uid"]], "text": g["text"], "score": g["score"],
                             "point": g["point"], "me": g["uid"] == uid} for g in r["guesses"]],
            } for r in room["results"]]
            view["scores"] = sorted(([room["names"][p], n, p == uid] for p, n in room["points"].items()),
                                    key=lambda s: -s[1])
        return view
