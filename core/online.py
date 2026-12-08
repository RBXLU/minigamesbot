"""Онлайн-партии Mini App: подбор соперника, приглашения, ходы, сроки и реванш.

Клиент раз в секунду спрашивает состояние (op "poll"), ходы проверяет сервер.
Партии живут в памяти: они короткие, а после перезапуска бота игроки просто
начнут новую. Модуль без Telegram и базы: итог партии бот получает через
on_finish и сам записывает его в статистику.
"""
import random
import secrets
import threading
import time

GAMES = ("ttt", "checkers", "rps")
SEARCH_TTL = 15         # клиент в поиске опрашивает чаще; молчит дольше — ушёл из очереди
AWAY = 35               # столько не опрашивал партию — ушёл, соперник побеждает
TURN = 60               # секунд на ход
INVITE_TTL = 600
KEEP_FINISHED = 180     # закончившаяся партия ждёт реванша
RPS_WINS = 2            # КНБ до двух побед
RPS_BEATS = {"rock": "scissors", "scissors": "paper", "paper": "rock"}
TTT_LINES = [(0, 1, 2), (3, 4, 5), (6, 7, 8), (0, 3, 6), (1, 4, 7), (2, 5, 8), (0, 4, 8), (2, 4, 6)]


# ------------------------------ шашки, русские правила ------------------------------
# Те же правила, что в webapp/app.js (CHECKERS): бить обязательно и до конца,
# простая бьёт назад, дамка дальнобойная, превращение посреди боя.

_DIRS = ((-1, -1), (-1, 1), (1, -1), (1, 1))


def _at(r, c):
    return r * 8 + c if 0 <= r < 8 and 0 <= c < 8 else -1


def checkers_start():
    board = [""] * 64
    for r in range(8):
        for c in range(8):
            if (r + c) % 2 == 1 and r < 3:
                board[r * 8 + c] = "b"
            if (r + c) % 2 == 1 and r > 4:
                board[r * 8 + c] = "w"
    return board


def _jumps(b, side, sq, king, path, taken, out):
    r, c = divmod(sq, 8)
    last_row = 0 if side == "w" else 7

    def free(i):
        return i >= 0 and (b[i] == "" or i == path[0]) and i not in taken

    def enemy(i):
        return i >= 0 and b[i] and b[i].lower() != side and i not in taken and i != path[0]

    for dr, dc in _DIRS:
        k = 1
        if king:
            while free(_at(r + dr * k, c + dc * k)):
                k += 1
        victim = _at(r + dr * k, c + dc * k)
        if not enemy(victim):
            continue
        lands = []
        j = k + 1
        while free(_at(r + dr * j, c + dc * j)):
            lands.append(_at(r + dr * j, c + dc * j))
            if not king:
                break
            j += 1
        tries = []
        for land in lands:
            crowned = king or land // 8 == last_row
            more = []
            _jumps(b, side, land, crowned, path + [land], taken + [victim], more)
            tries.append((land, crowned, more))
        going = [t for t in tries if t[2]]
        for land, crowned, more in going or tries:
            if more:
                out.extend(more)
            else:
                out.append({"path": path + [land], "taken": taken + [victim], "crown": crowned})


def checkers_moves(b, side):
    caps, steps = [], []
    forward = -1 if side == "w" else 1
    last_row = 0 if side == "w" else 7
    for i, piece in enumerate(b):
        if not piece or piece.lower() != side:
            continue
        king = piece.isupper()
        before = len(caps)
        _jumps(b, side, i, king, [i], [], caps)
        for m in caps[before:]:
            m["crown"] = m["crown"] and not king
        if caps:
            continue
        r, c = divmod(i, 8)
        for dr, dc in _DIRS:
            if not king and dr != forward:
                continue
            k = 1
            while True:
                to = _at(r + dr * k, c + dc * k)
                if to < 0 or b[to]:
                    break
                steps.append({"path": [i, to], "taken": [], "crown": not king and to // 8 == last_row})
                if not king:
                    break
                k += 1
    return caps or steps


def checkers_apply(b, move):
    b = list(b)
    piece = b[move["path"][0]]
    b[move["path"][0]] = ""
    for i in move["taken"]:
        b[i] = ""
    b[move["path"][-1]] = piece.upper() if move["crown"] else piece
    return b


# ------------------------------------ партия ------------------------------------

def _ttt_winner(board):
    for a, b, c in TTT_LINES:
        if board[a] and board[a] == board[b] == board[c]:
            return board[a]
    return None


class Hub:
    def __init__(self, on_finish=None, clock=time.time):
        self.lock = threading.RLock()
        self.queue = {game: {} for game in GAMES}   # игра -> {uid: (имя, когда опрашивал)}
        self.invites = {}                           # код -> приглашение
        self.matches = {}                           # id -> партия
        self.by_user = {}                           # uid -> id его партии
        self.on_finish = on_finish
        self.clock = clock
        self._done = []                             # закончившиеся партии для on_finish

    # ---------------------------- запросы клиента ----------------------------
    def handle(self, uid, name, payload):
        op = str(payload.get("op") or "")
        with self.lock:
            mid = self.by_user.get(uid)
            if mid in self.matches:            # кто спрашивает, тот на месте
                self.matches[mid]["seen"][uid] = self.clock()
            self._sweep()
            handler = getattr(self, "_op_" + op, None)
            if handler is None:
                raise ValueError("unknown op")
            answer = handler(uid, str(name or "Игрок")[:40], payload)
            done, self._done = self._done, []
        for match in done:          # запись в базу — уже без блокировки
            if self.on_finish:
                self.on_finish(match)
        return answer

    def _op_poll(self, uid, name, payload):
        now = self.clock()
        mid = self.by_user.get(uid)
        if mid in self.matches:
            match = self.matches[mid]
            match["seen"][uid] = now
            if payload.get("version") == match["version"] and payload.get("id") == mid:
                return {"status": "same", "deadline": self._deadline(match)}
            return {"status": "match", "match": self._view(match, uid)}
        for game, waiting in self.queue.items():
            if uid in waiting:
                waiting[uid] = (name, now)
                return {"status": "search", "game": game}
        for code, invite in self.invites.items():
            if invite["uid"] == uid:
                invite["seen"] = now
                return {"status": "invite", "game": invite["game"], "code": code}
        return {"status": "idle"}

    def _op_find(self, uid, name, payload):
        game = self._game(payload)
        if self._busy(uid):
            return self._op_poll(uid, name, payload)
        now = self.clock()
        waiting = self.queue[game]
        rival = next((other for other, (_, seen) in waiting.items() if other != uid and now - seen < SEARCH_TTL), None)
        if rival is None:
            self._drop_waiting(uid)
            waiting[uid] = (name, now)
            return {"status": "search", "game": game}
        rival_name = waiting.pop(rival)[0]
        self._drop_waiting(uid)
        self._start(game, [(rival, rival_name), (uid, name)])
        return self._op_poll(uid, name, payload)

    def _op_invite(self, uid, name, payload):
        game = self._game(payload)
        if self._busy(uid):
            return self._op_poll(uid, name, payload)
        self._drop_waiting(uid)
        code = secrets.token_urlsafe(5).replace("-", "x").replace("_", "y")[:6].upper()
        self.invites[code] = {"game": game, "uid": uid, "name": name, "at": self.clock(), "seen": self.clock()}
        return {"status": "invite", "game": game, "code": code}

    def _op_join(self, uid, name, payload):
        code = str(payload.get("code") or "").strip().upper()
        invite = self.invites.get(code)
        if invite is None or self.clock() - invite["seen"] > AWAY:
            self.invites.pop(code, None)
            raise ValueError("invite expired")
        if invite["uid"] == uid:
            return self._op_poll(uid, name, payload)
        if self._busy(uid):
            raise ValueError("already playing")
        self.invites.pop(code)
        self._drop_waiting(uid)
        self._start(invite["game"], [(invite["uid"], invite["name"]), (uid, name)])
        return self._op_poll(uid, name, payload)

    def _op_cancel(self, uid, name, payload):
        self._drop_waiting(uid)
        return {"status": "idle"}

    def _op_move(self, uid, name, payload):
        match = self._my_match(uid)
        if match["result"]:
            raise ValueError("game over")
        move = payload.get("move")
        getattr(self, "_move_" + match["game"])(match, uid, move)
        match["version"] += 1
        match["moves"] += 1
        return self._op_poll(uid, name, {})

    def _op_resign(self, uid, name, payload):
        match = self._my_match(uid)
        if not match["result"]:
            self._finish(match, self._other(match, uid), "resign")
        return self._op_poll(uid, name, {})

    def _op_rematch(self, uid, name, payload):
        match = self._my_match(uid)
        if not match["result"]:
            raise ValueError("game is on")
        match["rematch"].add(uid)
        match["version"] += 1
        if len(match["rematch"]) == 2:
            players = [(p, match["names"][p]) for p in reversed(match["players"])]  # начинает другой
            self._start(match["game"], players, shuffle=False)
        return self._op_poll(uid, name, {})

    def _op_leave(self, uid, name, payload):
        """Вышел с экрана онлайна: снимаем поиск и приглашение; из закончившейся партии — совсем."""
        self._drop_waiting(uid)
        mid = self.by_user.get(uid)
        if mid in self.matches and self.matches[mid]["result"]:
            self.by_user.pop(uid, None)
        return {"status": "idle"}

    # ------------------------------- ходы по играм -------------------------------
    def _move_ttt(self, match, uid, move):
        if match["turn"] != uid:
            raise ValueError("not your turn")
        if not isinstance(move, int) or not 0 <= move < 9 or match["board"][move]:
            raise ValueError("bad move")
        mark = "X" if match["players"][0] == uid else "O"
        match["board"][move] = mark
        match["last"] = [move]
        if _ttt_winner(match["board"]):
            return self._finish(match, uid, "line")
        if all(match["board"]):
            return self._finish(match, None, "full")
        self._pass_turn(match)

    def _move_checkers(self, match, uid, move):
        if match["turn"] != uid:
            raise ValueError("not your turn")
        side = "w" if match["players"][0] == uid else "b"
        path = move.get("path") if isinstance(move, dict) else None
        legal = [m for m in checkers_moves(match["board"], side) if m["path"] == path]
        if not legal:
            raise ValueError("bad move")
        chosen = max(legal, key=lambda m: len(m["taken"]))
        match["board"] = checkers_apply(match["board"], chosen)
        match["last"] = chosen["path"]
        match["quiet"] = 0 if chosen["taken"] else match["quiet"] + 1
        rival_side = "b" if side == "w" else "w"
        if not checkers_moves(match["board"], rival_side):
            return self._finish(match, uid, "no moves")
        if match["quiet"] >= 60:
            return self._finish(match, None, "quiet")
        self._pass_turn(match)

    def _move_rps(self, match, uid, move):
        if move not in RPS_BEATS:
            raise ValueError("bad move")
        if uid in match["picks"]:
            raise ValueError("already picked")
        match["picks"][uid] = move
        if len(match["picks"]) < 2:
            return
        a, b = match["players"]
        ma, mb = match["picks"][a], match["picks"][b]
        winner = None if ma == mb else a if RPS_BEATS[ma] == mb else b
        if winner:
            match["score"][winner] += 1
        match["rounds"].append({"picks": {a: ma, b: mb}, "winner": winner})
        match["picks"] = {}
        match["turn_at"] = self.clock()
        if winner and match["score"][winner] >= RPS_WINS:
            self._finish(match, winner, "score")

    # ---------------------------------- служебное ----------------------------------
    def _game(self, payload):
        game = payload.get("game")
        if game not in GAMES:
            raise ValueError("unknown game")
        return game

    def _busy(self, uid):
        mid = self.by_user.get(uid)
        return mid in self.matches and not self.matches[mid]["result"]

    def _my_match(self, uid):
        match = self.matches.get(self.by_user.get(uid))
        if match is None:
            raise ValueError("no match")
        match["seen"][uid] = self.clock()
        return match

    def _drop_waiting(self, uid):
        for waiting in self.queue.values():
            waiting.pop(uid, None)
        for code in [c for c, inv in self.invites.items() if inv["uid"] == uid]:
            self.invites.pop(code)

    def _start(self, game, players, shuffle=True):
        if shuffle:
            random.shuffle(players)
        now = self.clock()
        ids = [p for p, _ in players]
        match = {
            "id": secrets.token_hex(6), "game": game, "players": ids, "names": dict(players),
            "turn": ids[0], "turn_at": now, "seen": {p: now for p in ids}, "version": 0, "moves": 0,
            "result": None, "rematch": set(), "last": [], "started": now,
        }
        if game == "ttt":
            match["board"] = [""] * 9
        elif game == "checkers":
            match.update(board=checkers_start(), quiet=0)
        else:
            match.update(picks={}, score={p: 0 for p in ids}, rounds=[])
        self.matches[match["id"]] = match
        for p in ids:
            old = self.by_user.get(p)
            if old in self.matches and self.matches[old]["result"]:
                self.matches[old]["next"] = match["id"]
            self.by_user[p] = match["id"]
        return match

    @staticmethod
    def _other(match, uid):
        a, b = match["players"]
        return b if uid == a else a

    def _pass_turn(self, match):
        match["turn"] = self._other(match, match["turn"])
        match["turn_at"] = self.clock()

    def _finish(self, match, winner, why):
        match["result"] = {"winner": winner, "why": why}
        match["finished"] = self.clock()
        match["version"] += 1
        self._done.append(match)

    def _deadline(self, match):
        if match["result"]:
            return 0
        return max(0, int(TURN - (self.clock() - match["turn_at"])))

    def _sweep(self):
        now = self.clock()
        for waiting in self.queue.values():
            for uid in [u for u, (_, seen) in waiting.items() if now - seen > SEARCH_TTL]:
                waiting.pop(uid)
        for code in [c for c, inv in self.invites.items() if now - inv["seen"] > AWAY or now - inv["at"] > INVITE_TTL]:
            self.invites.pop(code)
        for mid, match in list(self.matches.items()):
            if match["result"]:
                if now - match["finished"] > KEEP_FINISHED:
                    self.matches.pop(mid)
                    for p in match["players"]:
                        if self.by_user.get(p) == mid:
                            self.by_user.pop(p)
                continue
            gone = [p for p in match["players"] if now - match["seen"][p] > AWAY]
            if gone:
                self._finish(match, None if len(gone) == 2 else self._other(match, gone[0]), "left")
            elif now - match["turn_at"] > TURN:
                if match["game"] == "rps":
                    slow = [p for p in match["players"] if p not in match["picks"]]
                    self._finish(match, None if len(slow) == 2 else self._other(match, slow[0]), "timeout")
                else:
                    self._finish(match, self._other(match, match["turn"]), "timeout")

    def _view(self, match, uid):
        """Партия глазами игрока uid: свой индекс, имена, доска и итог с его стороны."""
        me = match["players"].index(uid)
        rival = match["players"][1 - me]
        view = {
            "id": match["id"], "game": match["game"], "version": match["version"], "me": me,
            "rival": match["names"][rival], "my_turn": match["turn"] == uid and not match["result"],
            "deadline": self._deadline(match), "last": match["last"], "next": match.get("next"),
            "rematch": {"me": uid in match["rematch"], "rival": rival in match["rematch"]},
        }
        if match["game"] == "rps":
            view.update(
                score=[match["score"][uid], match["score"][rival]],
                picked=uid in match["picks"], rival_picked=rival in match["picks"], my_turn=uid not in match["picks"] and not match["result"],
                rounds=[{"me": r["picks"][uid], "rival": r["picks"][rival],
                         "won": None if r["winner"] is None else r["winner"] == uid} for r in match["rounds"]],
            )
        else:
            view["board"] = match["board"]
        if match["result"]:
            winner = match["result"]["winner"]
            view["result"] = {"outcome": "draws" if winner is None else "wins" if winner == uid else "losses",
                              "why": match["result"]["why"]}
        return view
