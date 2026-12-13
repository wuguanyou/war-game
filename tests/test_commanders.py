"""End-to-end unlock persistence and authoritative map abilities."""
from copy import deepcopy
from concurrent.futures import ThreadPoolExecutor
from time import time
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from test_python_accounts import db
from python_backend.accounts import record_match
from python_backend.collection import collection, CollectionError
from python_backend.commanders import general, deploy, cast, attack_factor, incoming_factor, has_aura
from python_backend.game import command, damage, tick, base
from python_backend.main import app
from python_backend.protocol import Client, Rooms
from python_backend.snapshots import serialize
from python_backend.world import start_game, update_vision, idx, make_unit


def battlefield(character='captain'):
    g = start_game(42)
    g.update(roomId='TEST', tutorial=False)
    for p, point in enumerate(((6, 6), (33, 33))):
        update_vision(g)
        assert command(g, p, dict(action='build', building='base', x=point[0], y=point[1], auto=True)) is None
        b = base(g, p)
        b.update(underConstruction=False, hp=b['maxHp'])
        g['players'][p]['character'] = character if p == 0 else 'captain'
    assert deploy(g, 0) is None
    update_vision(g)
    return g, general(g, 0)


def test_unlock_select_persist_rewards_and_identity(db):
    with TestClient(app) as web:
        app.state.database = app.state.rooms.database = db
        assert web.get('/api/commanders/catalog').status_code == 200
        assert web.get('/api/commanders').status_code == 401
        assert web.post('/api/register', json=dict(username='leader_test', password='test-password')).status_code == 200
        account = web.get('/api/account').json()['user']['id']
        roster = web.get('/api/commanders').json()
        assert roster['owned'] == ['captain'] and roster['medals'] == 90
        assert web.post('/api/commanders/select', json={'character':'guardian'}).status_code == 403
        assert web.post('/api/commanders/unlock', json={'character':'medic'}).status_code == 409
        assert web.post('/api/commanders/unlock', json={'character':['scout']}).status_code == 400
        assert web.post('/api/commanders/unlock', json={'character':'scout'}, headers={'origin':'https://other.invalid'}).status_code == 403
        assert web.get('/api/commanders/unlock').status_code == 405
        first = web.post('/api/commanders/unlock', json={'character':'scout'}).json()
        assert first['medals'] == 30
        assert web.post('/api/commanders/unlock', json={'character':'scout'}).status_code == 409
        assert web.post('/api/commanders/select', json={'character':'scout'}).json()['selected'] == 'scout'
        assert collection(db, account)['selected'] == 'scout'
        match = str(uuid4())
        for _ in range(2):
            record_match(db, match, True, 0, 75, int(time()*1000), [(account, 'leader'), (None, 'AI')])
        assert web.get('/api/commanders').json()['medals'] == 55
        record_match(db, str(uuid4()), True, 0, 12, int(time()*1000), [(account,'leader'),(None,'AI')])
        assert collection(db, account)['medals'] == 55
        with web.websocket_connect('/') as socket:
            socket.send_json(dict(type='practice', character='medic'))
            for _ in range(20):
                packet = socket.receive_json()
                if packet['type'] == 'state':
                    assert packet['general']['character'] == 'captain'  # Forged locked selection rejected.
                    break
            else:
                pytest.fail('No match state')
        # Unlocking cannot race into two charges or duplicated ownership.
        record_match(db, str(uuid4()), False, 0, 80, int(time()*1000), [(account,'leader'),(None,'AI')])
        def unlock():
            try:
                return collection(db, account, 'unlock', 'guardian')['medals']
            except CollectionError as exc:
                return exc.status
        with ThreadPoolExecutor(max_workers=2) as pool:
            assert sorted(pool.map(lambda _: unlock(), range(2))) == [5, 409]
        assert collection(db, account)['owned'].count('guardian') == 1


@pytest.mark.parametrize('character', ['captain','scout','observer','guardian','engineer','medic'])
def test_each_active_skill_has_real_effect_and_cooldown(character):
    g, leader = battlefield(character)
    x, y = int(leader['x']), int(leader['y'])
    ally = make_unit(0, 'sword', x, y)
    ally['hp'] = 40
    g['units'].append(ally)
    enemy = make_unit(1, 'sword', x+1, y)
    g['units'].append(enemy)
    headquarters = base(g, 0)
    headquarters['hp'] -= 200
    update_vision(g)
    result = cast(g, 0, dict(x=x, y=y))
    assert result is None
    assert g['players'][0]['skillReadyAt'] > g['elapsed']
    before = deepcopy(g)
    assert cast(g, 0, dict(x=x, y=y))
    assert g == before  # Rejected casts cannot apply twice or spend anything.
    if character == 'captain':
        assert ally['rallyUntil'] == 8 and attack_factor(g, ally) == pytest.approx(1.32)
    elif character == 'scout':
        assert g['visionZones'][0]['until'] == 10
    elif character == 'observer':
        assert enemy['hp'] == 115 and ally['hp'] == 40
    elif character == 'guardian':
        assert incoming_factor(g, ally) == pytest.approx(.495)
    elif character == 'engineer':
        assert headquarters['hp'] == headquarters['maxHp'] - 20
    else:
        assert ally['hp'] == 130


def test_validation_retreat_redeployment_and_fog():
    g, leader = battlefield('scout')
    assert deploy(g, 0)  # One general per player.
    queue = deepcopy(base(g,0)['queue'])
    assert command(g,0,dict(action='train',unit='general',x=6,y=6))
    assert base(g,0)['queue'] == queue  # A forged training packet cannot spawn free extra generals.
    for message in (dict(x=True,y=5),dict(x=3.5,y=5),dict(x=-1,y=5),dict(x=39,y=39)):
        assert command(g, 0, dict(action='generalSkill', **message))
        assert 'skillReadyAt' not in g['players'][0]
    target = dict(x=15,y=6)
    assert idx(15,6) not in g['visible'][0]
    assert cast(g, 0, target) is None
    assert idx(15,6) in g['visible'][0]
    own = serialize(g,0)
    assert own['general']['unitId'] == leader['id'] and own['visionZones']
    assert not serialize(g,1)['visionZones']
    damage(g,leader,10000,None)
    assert general(g,0) is None and deploy(g,0)
    g['elapsed'] = 11
    update_vision(g)
    assert idx(15,6) not in g['visible'][0]
    g['elapsed'] = 40
    assert deploy(g,0) is None
    assert general(g,0)['hp'] == 520
    assert g['players'][0]['skillReadyAt'] == 35


def test_support_is_local_expires_and_does_not_keep_defeated_player_alive():
    g, leader = battlefield('medic')
    ally = make_unit(0,'sword',int(leader['x']),int(leader['y']))
    ally.update(hp=70,hit=-5)
    g['units'].append(ally)
    tick(g)
    assert ally['hp'] == pytest.approx(70.15)
    ally['x'], ally['y'] = 20.5, 20.5
    assert not has_aura(g,ally,'medic')
    tick(g)
    assert ally['hp'] == pytest.approx(70.15)
    leader['shieldUntil'] = g['elapsed'] + 1
    assert incoming_factor(g,leader) == .55
    g['elapsed'] += 2
    assert incoming_factor(g,leader) == 1
    g['tiles'][idx(6,6)]['building'] = None
    tick(g)
    assert g['ended'] and g['winner'] == 1


def test_guest_loans_only_work_in_practice():
    rooms = Rooms(None)
    practice, pvp = Client(None), Client(None)
    rooms.join(practice, dict(type='practice', character='medic'))
    assert practice.room.game['players'][0]['character'] == 'medic'
    rooms.join(pvp, dict(type='create', character='medic'))
    assert pvp.room.profiles[0]['character'] == 'captain'
