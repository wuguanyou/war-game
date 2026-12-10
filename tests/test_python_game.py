from copy import deepcopy

from python_backend.game import attack, base, cell, command, tick
from python_backend.protocol import serialize
from python_backend.world import UNIT, make_unit, start_game, update_vision


def game():
    result = start_game(42)
    result.update(roomId="TEST", tutorial=False)
    update_vision(result)
    return result


def advance(game, seconds):
    for _ in range(seconds * 10):
        tick(game)


def test_opening_build_train_gather_and_cancel():
    match = game()
    player = match["players"][0]
    villagers = [unit["id"] for unit in match["units"] if unit["owner"] == 0]
    command(match, 0, dict(action="build", building="base", x=7, y=6, auto=True))
    assert base(match, 0) is None
    build = dict(action="build", building="base", x=6, y=6, units=villagers)
    command(match, 0, build)
    headquarters = base(match, 0)
    command(match, 0, build)
    assert player["resources"]["wood"] == 145
    assert player["resources"]["stone"] == 90
    command(match, 1, dict(action="demolish", x=6, y=6, buildingId=headquarters["id"]))
    assert base(match, 0) is headquarters
    command(match, 0, dict(action="demolish", x=6, y=6, buildingId=headquarters["id"]))
    assert base(match, 0) is None
    assert player["resources"]["wood"] == 225
    command(match, 0, build)
    advance(match, 9)
    assert not base(match, 0)["underConstruction"]
    command(match, 0, dict(action="train", unit="villager", x=6, y=6))
    assert player["resources"]["food"] == 125
    command(match, 0, dict(action="gather", x=9, y=4, units=villagers))
    advance(match, 16)
    assert sum(unit["owner"] == 0 for unit in match["units"]) == 5
    assert player["resources"]["wood"] > 145


def test_ai_opens_and_recruits():
    match = game()
    match["ai"] = True
    advance(match, 45)
    assert not base(match, 1)["underConstruction"]
    assert any(unit["owner"] == 1 and unit["type"] == "sword" for unit in match["units"])
    assert not match["ended"]


def test_archers_can_shoot_across_a_wall_and_last_loss_ends_game():
    match = game()
    archer = make_unit(0, "archer", 5, 6)
    enemy = make_unit(1, "villager", 8, 6)
    match["units"] = [archer, enemy]
    match["tiles"][cell(dict(x=6, y=6))]["building"] = dict(
        id="wall", x=6, y=6, type="wall", owner=1, underConstruction=False, queue=[])
    attack(archer, "unit", enemy)
    tick(match)
    assert enemy["hp"] == enemy["maxHp"] - UNIT["archer"]["damage"]
    advance(match, 10)
    assert match["ended"] and match["winner"] == 0


def test_fog_remembers_old_building_and_deltas_do_not_expose_hidden_changes():
    match = game()
    hidden_unit = next(unit for unit in match["units"] if unit["owner"] == 1)
    assert hidden_unit["id"] not in {unit["id"] for unit in serialize(match, 0)["units"]}
    tile = match["tiles"][cell(hidden_unit)]
    tile["building"] = dict(id="enemy", type="tower", owner=1, hp=620)
    match["visible"][0].add(cell(tile))
    baseline = deepcopy(serialize(match, 0)["tiles"])
    match["visible"][0].remove(cell(tile))
    tile["building"]["hp"] = 300
    delta = serialize(match, 0, baseline)["tileChanges"]
    assert len(delta) == 1
    assert delta[0]["remembered"] and delta[0]["building"]["hp"] == 620
    assert serialize(match, 0, baseline)["tileChanges"] == []
