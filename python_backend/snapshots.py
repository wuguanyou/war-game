"""Per-player snapshots and fog-of-war filtering."""
from .game import base, cell
from .world import SIZE, UNIT, island, xy

UNEXPLORED = [dict(x=x, y=y, unseen=True, terrain=None if island(x, y) else "water")
              for x, y in map(xy, range(SIZE * SIZE))]
BUILDING_FIELDS = ("id", "type", "open", "owner", "hp", "maxHp", "underConstruction", "progress", "buildTime")
UNIT_FIELDS = ("id", "owner", "type", "x", "y", "hp", "maxHp", "stance", "work", "workResource", "strike", "hit", 'character', 'rallyUntil', 'shieldUntil')
BUILDING_DPS = {kind: round(unit["buildingDamage"] / unit["interval"] * 10) / 10
                for kind, unit in UNIT.items() if "buildingDamage" in unit}


def public_building(building):
    result = {key: building[key] for key in BUILDING_FIELDS if key in building}
    return dict(result, closeRequested=bool(building.get("closeRequested")))


def serialize(g, owner, previous=None):
    visible, memories = g["visible"][owner], g["memories"][owner]
    for index in visible:
        tile = g["tiles"][index]
        building = tile["building"]
        memories[index] = {key: tile[key] for key in ("x", "y", "terrain", "resource", "amount")}
        memories[index]["building"] = public_building(building) if building else None
    tiles = []
    for index, memory in enumerate(memories):
        tile = dict(memory, visible=index in visible, remembered=index not in visible) if memory else UNEXPLORED[index]
        if previous is None or tile != previous[index]:
            tiles.append(tile)
        if previous is not None:
            previous[index] = tile
    units = []
    for unit in g["units"]:
        own = unit["owner"] == owner
        if own or cell(unit) in visible:
            data = {key: unit[key] for key in UNIT_FIELDS if key in unit}
            order = unit["order"]
            units.append(dict(data, moving=bool(unit["path"]), facing=unit.get("workFacing"),
                              order=dict(kind=order["kind"], target=order.get("tile")) if own and order else None))
    effects = [effect for effect in g["effects"]
               if (effect["owner"] == owner or (effect["kind"] != "income" and cell(effect) in visible))
               and ("tx" not in effect or cell(dict(x=effect["tx"], y=effect["ty"])) in visible)]
    buildings = [dict(public_building(building), x=building["x"], y=building["y"], queue=building["queue"])
                 for tile in g["tiles"] if (building := tile["building"]) and building["owner"] == owner]
    own_base, enemy_base = base(g, owner), base(g, 1 - owner)
    enemy_position = g["players"][1 - owner]["base"]
    enemy_seen = bool(enemy_position and cell(enemy_position) in visible)
    logs = [dict(at=entry["at"], text=entry["text"]) for entry in g["log"]
            if owner in entry["seenBy"] or entry["owner"] < 0][:10]
    result = dict(type="state", size=SIZE, room=g["roomId"], tutorial=g["tutorial"], slot=owner,
                  elapsed=g["elapsed"], started=True, ended=g["ended"], winner=g["winner"],
                  historySaved=g.get("historySaved", False), units=units, effects=effects, buildings=buildings,
                  buildingDps=BUILDING_DPS, resources=g["players"][owner]["resources"],
                  ownBaseHp=own_base["hp"] if own_base else 0, enemyBaseVisible=enemy_seen,
                  enemyBaseHp=enemy_base["hp"] if enemy_seen and enemy_base else None,
                  ownName=g["players"][owner]["name"], enemyName=g["players"][1 - owner]["name"],
                  logs=logs, playerCount=2)
    result["tiles" if previous is None else "tileChanges"] = tiles
    player = g['players'][owner]
    result['medalsEarned'] = g.get('medalsEarned', [0, 0])[owner]
    result['general'] = dict(character=player.get('character', 'captain'),
                             readyIn=max(0, player.get('generalReadyAt', 0) - g['elapsed']),
                             skillReadyIn=max(0, player.get('skillReadyAt', 0) - g['elapsed']),
                             unitId=next((u['id'] for u in g['units'] if u['owner'] == owner and u['type'] == 'general'), None))
    result['visionZones'] = [z for z in g.get('visionZones', []) if z['owner'] == owner and z['until'] > g['elapsed']]
    return result
