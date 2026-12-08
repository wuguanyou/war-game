from python_backend.world import start_game, find_path, idx, update_vision, passable

def test_opening():
    g=start_game(42)
    assert len(g["tiles"])==1600
    assert len(g["units"])==8
    assert all(p["base"] is None for p in g["players"])
    assert g["players"][0]["resources"]==dict(food=170,wood=225,stone=130,gold=35)

def test_seed():
    assert start_game(7)["tiles"]==start_game(7)["tiles"]

def test_route():
    g=start_game(42)
    path=find_path(g,6.5,6.5,idx(33,33))
    assert path is not None and path[-1]==idx(33,33)
    assert all(passable(g,i) for i in path)

def test_vision():
    g=start_game(42)
    update_vision(g)
    assert idx(6,6) in g["visible"][0]
    assert idx(33,33) not in g["visible"][0]
