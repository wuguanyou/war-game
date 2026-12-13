"""Authoritative match simulation for the existing web client."""
from itertools import count
from math import ceil, floor, hypot

from .world import BUILDING, UNIT, find_path, idx, inside, make_unit, neighbors, passable, search_path, update_vision, xy
from .commanders import deploy, cast, speed_factor, attack_factor, incoming_factor, has_aura, tick_support, ai_general

_building_ids = count(1)


def cell(entity):
    return idx(floor(entity["x"]), floor(entity["y"]))


def center(index):
    x, y = xy(index)
    return x + .5, y + .5


def base(g, owner):
    position = g["players"][owner]["base"]
    return g["tiles"][cell(position)]["building"] if position else None


def log(g, message, owner=-1, index=None):
    audience = [p for p in range(2) if index is None or p == owner or index in g["visible"][p]]
    g["log"].insert(0, dict(at=g["elapsed"], text=message, owner=owner, seenBy=audience))
    del g["log"][16:]


def payable(player, cost):
    return all(player["resources"][key] >= amount for key, amount in cost.items())


def pay(player, cost):
    if not payable(player, cost):
        return False
    for key, amount in cost.items():
        player["resources"][key] -= amount
    return True


def stop(unit):
    unit.update(order=None, path=[])


def move(g, unit, index, kind="move"):
    path = find_path(g, unit["x"], unit["y"], index)
    if path is None:
        return False
    unit.update(path=path, order=dict(kind=kind, tile=index) if path else None)
    return True


def distance(entity, x, y):
    return hypot(entity["x"] - x, entity["y"] - y)


def work_path(g, unit, index):
    candidates = []
    for goal in neighbors(index):
        path = find_path(g, unit["x"], unit["y"], goal, index)
        if path is not None:
            candidates.append(path or ([goal] if distance(unit, *center(goal)) > .05 else []))
    return min(candidates, key=len, default=None)


def work(g, unit, kind, index, path):
    unit.update(path=path, order=dict(kind=kind, tile=index))
    if kind == "build":
        unit["order"]["buildingId"] = g["tiles"][index]["building"]["id"]


def attack(unit, kind, target, index=None):
    unit.update(path=[], think=0, order=dict(kind="attack", targetKind=kind, targetId=target["id"],
                                            tile=index, lastTargetCell=-1))


def can_build(kind, tile):
    if tile["building"] or tile["terrain"] == "water":
        return False
    if kind == "gather":
        return tile["resource"] in ("wood", "stone", "gold")
    return tile["resource"] is None


def occupied(g, index):
    return any(cell(unit) == index for unit in g["units"])


def command(g, owner, msg):
    """遊戲指令入口：檢查玩家能否操作，再呼叫建造、招募等規則。"""
    if g["ended"] or not isinstance(msg, dict):
        return
    ids = msg.get("units")
    ids = {value for value in ids[:60] if isinstance(value, str)} if isinstance(ids, list) else set()
    owned = [unit for unit in g["units"] if unit["owner"] == owner]
    selected = [unit for unit in owned if unit["id"] in ids]
    action = msg.get("action")
    if action == 'deployGeneral':
        return deploy(g, owner)
    if action == 'generalSkill':
        return cast(g, owner, msg)
    if action in ("stop", "stance"):
        for unit in selected:
            if action == "stop":
                stop(unit)
                unit["think"] = max(unit["think"], .7)
            else:
                stance = msg.get("stance")
                unit["stance"] = stance if stance in ("hold", "force") else "aggressive"
                if unit["stance"] != "aggressive":
                    stop(unit)
        return
    x, y = msg.get("x"), msg.get("y")
    if not inside(x, y):
        return
    index = idx(x, y)
    tile = g["tiles"][index]
    building = tile["building"]
    player = g["players"][owner]
    if action == "move":
        moved = [move(g, unit, index, "attackMove" if unit["stance"] == "aggressive" else "move")
                 for unit in selected]
        if selected and not any(moved):
            return "目的地被水域或建築阻擋，找不到通路。"
    elif action == "gather" and index in g["visible"][owner] and tile["resource"] and tile["amount"] > 0:
        sent = False
        for unit in selected:
            if unit["type"] != "villager":
                continue
            path = work_path(g, unit, index)
            if path is not None:
                work(g, unit, "gather", index, path)
                sent = True
        if not sent:
            return "請選取可抵達資源旁空地的村民。"
    elif action == "attack" and index in g["visible"][owner]:
        fighters = [unit for unit in selected if unit["type"] != "villager"]
        if not fighters:
            return "請先選取戰鬥單位。"
        if building and building["owner"] != owner:
            for unit in fighters:
                attack(unit, "building", building, index)
        else:
            enemy = next((unit for unit in g["units"] if unit["owner"] != owner and cell(unit) == index), None)
            if not enemy:
                return "請選擇敵方單位或建築。"
            for unit in fighters:
                attack(unit, "unit", enemy)
    elif action == "build":
        return build(g, owner, msg, index, tile, owned, selected)
    elif building and building["owner"] == owner:
        if action == "gate" and building["type"] == "gate" and not building["underConstruction"]:
            is_open = msg.get("open")
            if type(is_open) is bool:
                building["closeRequested"] = not is_open and occupied(g, index)
                if building["closeRequested"]:
                    return "已下達關門，單位離開門口後會自動關閉。"
                building["open"] = is_open
        elif action == "train":
            return train(player, building, msg.get("unit"))
        elif action == "demolish" and building["id"] == msg.get("buildingId"):
            return demolish(g, owner, tile, building)


def build(g, owner, msg, index, tile, owned, selected):
    kind = msg.get("building")
    if not isinstance(kind, str) or kind not in BUILDING:
        return
    if index not in g["visible"][owner]:
        return "只能在目前視野內施工。"
    player = g["players"][owner]
    existing = tile["building"]
    resuming = (existing and existing["owner"] == owner and existing["type"] == kind
                and existing["underConstruction"])
    headquarters = base(g, owner)
    if kind != "base" and (not headquarters or headquarters["underConstruction"]):
        return "請先建造並完成主基地，才能建造其他建築。"
    if kind == "base" and not resuming and player["hasPlacedBase"]:
        return "每位玩家只能建造一座主基地。"
    if not resuming:
        if not can_build(kind, tile):
            return "建築需放在空地；採集站必須蓋在木、石或金資源格。"
        if occupied(g, index):
            return "請先讓單位離開施工格。"
    automatic = msg.get("auto") is True
    if automatic and resuming and any((unit["order"] or {}).get("buildingId") == existing["id"] for unit in owned):
        return
    available = [unit for unit in owned if (unit["order"] or {}).get("kind") in (None, "gather")] if automatic else selected
    builders = []
    for unit in available:
        if unit["type"] == "villager":
            path = work_path(g, unit, index)
            if path is not None:
                builders.append((unit, path))
    if not builders:
        return "沒有可到場的待命或採集村民。" if automatic else "先選取能到工地旁空地的村民。"
    if automatic:
        builders = [min(builders, key=lambda item: (item[0]["order"] is not None, len(item[1])))]
    if not resuming:
        definition = BUILDING[kind]
        if not pay(player, definition["cost"]):
            return "資源不足，無法建造。"
        x, y = tile["x"], tile["y"]
        tile["building"] = dict(id=f"b{next(_building_ids)}", owner=owner, type=kind, x=x, y=y,
                                hp=ceil(definition["hp"] * .25), maxHp=definition["hp"],
                                underConstruction=True, progress=0, buildTime=definition["time"],
                                queue=[], cooldown=0)
        if kind == "gate":
            tile["building"]["open"] = False
        if kind == "base":
            player.update(base=dict(x=x, y=y), hasPlacedBase=True)
        log(g, f'{player["name"]}開始建造{definition["name"]}。', owner, index)
    for unit, path in builders:
        work(g, unit, "build", index, path)


def train(player, building, kind):
    if kind == 'general':
        return '將軍只能由指揮面板部署，每方限一位。'
    if not isinstance(kind, str) or kind not in UNIT:
        return
    if building["underConstruction"]:
        return "請等建築完工後再訓練。"
    required = "base" if kind == "villager" else "barracks"
    if building["type"] != required:
        return "村民只能在主基地訓練。" if required == "base" else "作戰單位需在兵營訓練。"
    if len(building["queue"]) >= 5:
        return "生產佇列已滿。"
    definition = UNIT[kind]
    if not pay(player, definition["cost"]):
        return "資源不足，無法生產。"
    building["queue"].append(dict(unit=kind, remaining=definition["time"]))


def demolish(g, owner, tile, building):
    kind = building["type"]
    unfinished = building["underConstruction"]
    if kind == "base" and not unfinished:
        return "已完工的主基地不能拆除，請保護你的據點。"
    player = g["players"][owner]
    for key, amount in BUILDING[kind]["cost"].items():
        player["resources"][key] += floor(amount * (1 if unfinished else .5))
    for entry in building["queue"]:
        for key, amount in UNIT[entry["unit"]]["cost"].items():
            player["resources"][key] += amount
    for unit in g["units"]:
        order = unit["order"] or {}
        if building["id"] in (order.get("buildingId"), order.get("targetId")):
            stop(unit)
    tile["building"] = None
    if kind == "base":
        player.update(base=None, hasPlacedBase=False)
    action = "取消施工" if unfinished else "拆除"
    log(g, f'{player["name"]}{action}{BUILDING[kind]["name"]}，已退還資源。', owner, cell(tile))


def advance(g, unit, dt):
    path = unit["path"]
    if not path:
        return
    order = unit["order"] or {}
    kind = order.get("kind")
    if not passable(g, path[0]):
        if kind in ("move", "attackMove"):
            if not move(g, unit, order["tile"], kind):
                stop(unit)
        elif kind in ("gather", "build"):
            tile = g["tiles"][order["tile"]]
            valid = kind == "gather" or (tile["building"] or {}).get("id") == order["buildingId"]
            path = work_path(g, unit, order["tile"]) if valid else None
            if path is None:
                stop(unit)
            else:
                work(g, unit, kind, order["tile"], path)
        else:
            unit["path"] = []
    budget = UNIT[unit["type"]]["speed"] * speed_factor(g, unit) * dt
    path = unit["path"]
    while budget > 0 and path and passable(g, path[0]):
        x, y = center(path[0])
        length = distance(unit, x, y)
        if length <= budget:
            unit.update(x=x, y=y)
            budget -= length
            path.pop(0)
        else:
            unit["x"] += (x - unit["x"]) * budget / length
            unit["y"] += (y - unit["y"]) * budget / length
            break
    if not path and kind in ("move", "attackMove"):
        stop(unit)


def facing(dx):
    return (1 if dx > 0 else -1) if dx else None


def income(g, owner, resource, amount, x, y):
    g["players"][owner]["resources"][resource] += amount
    key = (owner, resource, floor(x / 4), floor(y / 4))
    bucket = g.setdefault("incomeBuckets", {}).setdefault(key, dict(
        owner=owner, resource=resource, amount=0, x=x, y=y, lastAt=g["elapsed"]))
    bucket["amount"] += amount


def flush_income(g):
    next_at = g.setdefault("incomeNext", [0, 0])
    elapsed = g["elapsed"]
    buckets = g.get("incomeBuckets", {})
    for key, bucket in list(buckets.items()):
        owner = bucket["owner"]
        if bucket["amount"] >= 1 and elapsed - bucket["lastAt"] >= 3 and elapsed >= next_at[owner]:
            amount = floor(bucket["amount"])
            bucket["amount"] -= amount
            bucket["lastAt"] = elapsed
            next_at[owner] = elapsed + .8
            effect = {key: bucket[key] for key in ("owner", "resource", "x", "y")}
            g["effects"].append(dict(effect, kind="income", amount=amount, at=elapsed))
        if bucket["amount"] < 1 and elapsed - bucket["lastAt"] > 30:
            del buckets[key]


def perform_work(g, unit, order, dt):
    index = order["tile"]
    tile = g["tiles"][index]
    building = tile["building"]
    gathering = order["kind"] == "gather"
    if gathering:
        if not tile["resource"] or tile["amount"] <= 0:
            stop(unit)
            return
    elif not building or building["id"] != order["buildingId"] or not building["underConstruction"]:
        stop(unit)
        return
    x, y = center(index)
    if unit["path"] or distance(unit, x, y) > 1.1:
        return
    owner = unit["owner"]
    unit.update(work=order["kind"], workFacing=facing(x - unit["x"]))
    if gathering:
        station = any(b and b["owner"] == owner and b["type"] == "gather" and not b["underConstruction"]
                      for b in (g["tiles"][i]["building"] for i in [index, *neighbors(index)]))
        gatherers = sum(u["owner"] == owner and (u["order"] or {}).get("kind") == "gather"
                        and u["order"]["tile"] == index for u in g["units"])
        amount = min(tile["amount"], .78 * (1.55 if station else 1) * (1.2 if has_aura(g, unit, 'engineer') else 1) * dt / (1 + max(0, gatherers - 1) * .45))
        tile["amount"] -= amount
        unit["workResource"] = tile["resource"]
        income(g, owner, tile["resource"], amount, x, y)
    else:
        building["progress"] += dt * (1.2 if has_aura(g, unit, 'engineer') else 1)
        if building["progress"] >= building["buildTime"]:
            building.update(underConstruction=False, hp=building["maxHp"])
            stop(unit)
            log(g, f'{g["players"][owner]["name"]}完成{BUILDING[building["type"]]["name"]}。', owner, index)


def line_of_sight(g, start, end, over_walls=False):
    x, y = map(floor, start)
    tx, ty = map(floor, end)
    dx, dy = abs(tx - x), abs(ty - y)
    sx, sy = (1 if x < tx else -1), (1 if y < ty else -1)
    error = dx - dy
    while (x, y) != (tx, ty):
        twice = 2 * error
        if twice > -dy:
            error -= dy
            x += sx
        if twice < dx:
            error += dx
            y += sy
        if (x, y) == (tx, ty):
            break
        building = g["tiles"][idx(x, y)]["building"]
        if building and not (over_walls and building["type"] in ("wall", "gate")):
            if building["type"] != "gate" or building["underConstruction"] or not building["open"]:
                return False
    return True


def position(unit):
    return unit["x"], unit["y"]


def resume(g, unit):
    destination = (unit["order"] or {}).get("resumeMove")
    if destination is None or not move(g, unit, destination, "attackMove"):
        stop(unit)


def damage(g, unit, amount, direction):
    unit["hp"] -= amount * incoming_factor(g, unit)
    unit["hit"] = g["elapsed"]
    if unit["hp"] <= 0:
        if unit['type'] == 'general':
            g['players'][unit['owner']]['generalReadyAt'] = g['elapsed'] + 40
        effect = {key: unit[key] for key in ("owner", "type", "x", "y")}
        g["effects"].append(dict(effect, kind="defeat", facing=direction, at=g["elapsed"]))
        g["units"].remove(unit)
        for attacker in g["units"]:
            if (attacker["order"] or {}).get("targetId") == unit["id"]:
                resume(g, attacker)


def combat(g, unit, definition):
    if unit['type'] == 'archer' and has_aura(g, unit, 'observer'):
        definition = dict(definition, range=definition['range'] + .5)
    owner = unit["owner"]
    order = unit["order"] or {}
    seen = g["visible"][owner]
    archer = unit["type"] == "archer"
    target = None
    target_tile = None
    if order.get("kind") == "attack":
        if order["targetKind"] == "unit":
            target = next((enemy for enemy in g["units"] if enemy["id"] == order["targetId"]
                           and enemy["owner"] != owner and cell(enemy) in seen), None)
        else:
            tile = g["tiles"][order["tile"]]
            if (tile["building"] or {}).get("id") == order["targetId"]:
                target, target_tile = tile["building"], tile
        if target is None:
            resume(g, unit)
            return
    elif (unit["stance"] != "force" and unit["type"] != "villager" and unit["think"] <= 0
          and order.get("kind") in (None, "attackMove")):
        unit["think"] = .35
        hold = unit["stance"] == "hold"
        limit = definition["range"] if hold else min(definition["vision"], 4.5)
        target = min((enemy for enemy in g["units"] if enemy["owner"] != owner and cell(enemy) in seen
                      and distance(unit, *position(enemy)) <= limit
                      and (not hold or line_of_sight(g, position(unit), position(enemy), archer))),
                     key=lambda enemy: distance(unit, *position(enemy)), default=None)
        if target:
            attack(unit, "unit", target)
            unit["order"].update(resumeMove=order.get("tile"), holdTarget=hold)
            order = unit["order"]
    if target is None:
        return
    target_index = cell(target)
    end = center(target_index) if target_tile else position(target)
    length = distance(unit, *end)
    reach = definition["range"]
    if order.get("holdTarget") and length > reach:
        stop(unit)
        return
    if length > reach or not line_of_sight(g, position(unit), end, archer):
        if order["lastTargetCell"] == target_index and (unit["path"] or order.get("retryPathAt", 0) > g["elapsed"]):
            return

        def in_range(index):
            x, y = center(index)
            return (passable(g, index) and (target_tile is None or index != target_index)
                    and hypot(x - end[0], y - end[1]) <= reach and line_of_sight(g, (x, y), end, archer))

        path = search_path(g, *position(unit), in_range)
        order.update(lastTargetCell=target_index, retryPathAt=g["elapsed"] + .5 if path is None else 0)
        unit["path"] = [] if path is None else (path or [cell(unit)])
        return
    unit["path"] = []
    if unit["cooldown"] > 0:
        return
    direction = facing(end[0] - unit["x"])
    unit.update(cooldown=definition["interval"], strike=dict(at=g["elapsed"], facing=direction))
    kind = {"archer": "arrow", "siege": "shell"}.get(unit["type"], "impact")
    g["effects"].append(dict(kind=kind, owner=owner, x=unit["x"], y=unit["y"],
                             tx=end[0], ty=end[1], at=g["elapsed"]))
    if target_tile:
        bonus = 1.35 if target["type"] == "tower" and unit["type"] == "siege" else 1
        target["hp"] -= definition["buildingDamage"] * bonus * attack_factor(g, unit)
        if target["hp"] <= 0:
            target_tile["building"] = None
            for actor in g["units"]:
                if (actor["order"] or {}).get("targetId") == target["id"]:
                    stop(actor)
            log(g, f'{g["players"][owner]["name"]}摧毀{BUILDING[target["type"]]["name"]}。', owner, target_index)
    else:
        amount = definition["damage"]
        amount *= {("pike", "siege"): 1.9, ("sword", "archer"): 1.25}.get((unit["type"], target["type"]), 1)
        if target["type"] == "siege" and unit["type"] != "siege":
            amount *= 1.2
        damage(g, target, amount * attack_factor(g, unit), -direction if direction else None)


def spawn(g, tile, kind):
    def free(index):
        return passable(g, index) and not any(distance(unit, *center(index)) < .7
                                               or unit["path"][-1:] == [index] for unit in g["units"])

    site = cell(tile)
    exits = [index for index in neighbors(site) if free(index)]
    if not exits:
        return False
    exit_index, rally = exits[0], None
    for index in exits:
        rally = next((goal for goal in neighbors(index) if goal != site and free(goal)), None)
        if rally is not None:
            exit_index = index
            break
    unit = make_unit(tile["building"]["owner"], kind, *xy(exit_index))
    if rally is not None:
        move(g, unit, rally)
    g["units"].append(unit)
    return True


def tick_buildings(g, dt):
    for tile in g["tiles"]:
        b = tile["building"]
        if not b:
            continue
        if b["type"] == "gate" and b.get("closeRequested") and not occupied(g, cell(tile)):
            b.update(open=False, closeRequested=False)
        if b["underConstruction"]:
            builders = any(u["owner"] == b["owner"] and (u["order"] or {}).get("buildingId") == b["id"]
                           for u in g["units"])
            if not builders:
                b["progress"] = max(0, b["progress"] - dt * .2)
            continue
        if b["type"] == "farm":
            income(g, b["owner"], "food", BUILDING["farm"]["foodRate"] * dt, tile["x"] + .5, tile["y"] + .5)
        if b["queue"]:
            first = b["queue"][0]
            first["remaining"] = max(0, first["remaining"] - dt)
            if first["remaining"] <= .000001:
                first["remaining"] = 0
                if spawn(g, tile, first["unit"]):
                    b["queue"].pop(0)
        if b["type"] == "tower":
            b["cooldown"] = max(0, b["cooldown"] - dt)
            if b["cooldown"] > 0:
                continue
            point = center(cell(tile))
            enemy = min((u for u in g["units"] if u["owner"] != b["owner"] and cell(u) in g["visible"][b["owner"]]
                         and distance(u, *point) <= BUILDING["tower"]["range"]
                         and line_of_sight(g, point, position(u))), key=lambda u: u["hp"], default=None)
            if enemy:
                g["effects"].append(dict(kind="tower", owner=b["owner"], x=point[0], y=point[1],
                                         tx=enemy["x"], ty=enemy["y"], at=g["elapsed"]))
                damage(g, enemy, BUILDING["tower"]["damage"], facing(point[0] - enemy["x"]))
                b["cooldown"] = BUILDING["tower"]["interval"]


def cleanup(g):
    g["units"] = [u for u in g["units"] if u["hp"] > 0]
    defeated = []
    for owner, player in enumerate(g["players"]):
        headquarters = base(g, owner)
        lost = (not headquarters or headquarters["hp"] <= 0) if player["hasPlacedBase"] else not any(
            u["owner"] == owner and u['type'] != 'general' for u in g["units"])
        if lost:
            defeated.append(owner)
    if defeated:
        g.update(ended=True, winner=-1 if len(defeated) == 2 else 1 - defeated[0])
        log(g, "雙方失去據點與建造能力，戰局平手。" if g["winner"] < 0 else
            f'{g["players"][g["winner"]]["name"]}擊敗對手，獲得勝利！')


def ai_play(g):
    owner = 1
    player = g["players"][owner]
    villagers = [u for u in g["units"] if u["owner"] == owner and u["type"] == "villager"]
    soldiers = [u for u in g["units"] if u["owner"] == owner and u["type"] != "villager"]
    headquarters = base(g, owner)
    available = [u for u in villagers if (u["order"] or {}).get("kind") in (None, "gather")]

    def construct(kind, tile, builders):
        command(g, owner, dict(action="build", building=kind, x=tile["x"], y=tile["y"],
                               units=[u["id"] for u in builders]))

    if not headquarters:
        if available and payable(player, BUILDING["base"]["cost"]):
            sites = sorted((t for t in g["tiles"] if can_build("base", t) and cell(t) in g["visible"][owner]),
                           key=lambda t: distance(t, player["start"]["x"], player["start"]["y"]))
            for tile in sites:
                construct("base", tile, available[:1])
                if base(g, owner):
                    break
        return
    if headquarters["underConstruction"]:
        if available:
            construct("base", headquarters, available)
        return
    for villager in villagers:
        if villager["order"]:
            continue
        resources = sorted((t for t in g["tiles"] if t["resource"] and t["amount"] > 3
                            and cell(t) in g["visible"][owner]),
                           key=lambda t: abs(t["x"] - villager["x"]) + abs(t["y"] - villager["y"]))
        for tile in resources:
            path = work_path(g, villager, cell(tile))
            if path is not None:
                work(g, villager, "gather", cell(tile), path)
                break
    barracks = next((t for t in g["tiles"] if (t["building"] or {}).get("type") == "barracks"
                     and t["building"]["owner"] == owner), None)
    if not barracks and payable(player, BUILDING["barracks"]["cost"]):
        available = [u for u in villagers if (u["order"] or {}).get("kind") in (None, "gather")]
        if available:
            for tile in g["tiles"]:
                if (abs(tile["x"] - headquarters["x"]) <= 2 and abs(tile["y"] - headquarters["y"]) <= 2
                        and cell(tile) in g["visible"][owner] and can_build("barracks", tile)):
                    construct("barracks", tile, available[:1])
                    if tile["building"]:
                        break
    b = barracks["building"] if barracks else None
    if b and not b["underConstruction"] and len(b["queue"]) < 3:
        kind = next((kind for kind in ("sword", "archer") if payable(player, UNIT[kind]["cost"])), None)
        if kind:
            train(player, b, kind)
    if (len(headquarters["queue"]) < 2 and player["resources"]["food"] >= 100
            and len(soldiers) + (len(b["queue"]) if b else 0) >= 4):
        train(player, headquarters, "villager")
    if g["elapsed"] < (300 if g.get("tutorial") else 75):
        return
    idle = [u for u in soldiers if not u["order"]]
    enemy = next((t for t in g["tiles"] if (t["building"] or {}).get("owner") == 0
                  and cell(t) in g["visible"][owner]), None)
    if enemy:
        for unit in idle:
            attack(unit, "building", enemy["building"], cell(enemy))
    elif idle and len(soldiers) >= 4:
        start = g["players"][0]["start"]
        targets = sorted((t for t in g["tiles"] if passable(g, cell(t)) and not g["memories"][owner][cell(t)]),
                         key=lambda t: distance(t, start["x"], start["y"]))
        for unit in idle:
            for tile in targets:
                if move(g, unit, cell(tile), "attackMove"):
                    break


def tick(g, dt=.1):
    """推進一次對局時間：移動 → 工作／戰鬥 → 建築 → 收入 → 勝敗 → AI。"""
    if g["ended"]:
        return
    g["elapsed"] += dt
    g["tick"] += 1
    g["effects"] = [e for e in g["effects"] if g["elapsed"] - e["at"] < (1.2 if e["kind"] == "income" else 1.5 if e['kind'] == 'skill' else .8)]
    tick_support(g, dt)
    for unit in g["units"]:
        advance(g, unit, dt)
    update_vision(g)
    for unit in list(g["units"]):
        if unit not in g["units"]:
            continue
        unit["cooldown"] = max(0, unit["cooldown"] - dt)
        unit["think"] = max(0, unit["think"] - dt)
        unit.pop("work", None)
        unit.pop("workResource", None)
        unit.pop("workFacing", None)
        order = unit["order"] or {}
        if order.get("kind") in ("gather", "build"):
            perform_work(g, unit, order, dt)
        else:
            combat(g, unit, UNIT[unit["type"]])
    tick_buildings(g, dt)
    flush_income(g)
    cleanup(g)
    if g.get("ai") and not g["ended"]:
        g["aiThink"] += dt
        if g["aiThink"] > 1.25:
            g["aiThink"] = 0
            ai_play(g)
            ai_general(g)
