"""Generals, map skills and local support effects; match state is authoritative."""
from math import hypot, floor

from .collection import ROSTER
from .world import SIZE, make_unit, idx, inside, passable, update_vision


def general(g, owner):
    return next((u for u in g['units'] if u['owner'] == owner and u['type'] == 'general'), None)


def nearby(a, b, radius=4):
    return hypot(a['x'] - b['x'], a['y'] - b['y']) <= radius


def has_aura(g, unit, character):
    leader = general(g, unit['owner'])
    return bool(leader and leader.get('character') == character and nearby(leader, unit))


def speed_factor(g, unit):
    return 1.25 if unit.get('rallyUntil', 0) > g['elapsed'] else 1


def attack_factor(g, unit):
    return (1.1 if has_aura(g, unit, 'captain') else 1) * (1.2 if unit.get('rallyUntil', 0) > g['elapsed'] else 1)


def incoming_factor(g, unit):
    return (.9 if has_aura(g, unit, 'guardian') else 1) * (.55 if unit.get('shieldUntil', 0) > g['elapsed'] else 1)


def deploy(g, owner):
    player = g['players'][owner]
    if general(g, owner):
        return '將軍已在戰場上。'
    if player.get('generalReadyAt', 0) > g['elapsed']:
        return '將軍正在休整，請等倒數結束後重新部署。'
    base = player.get('base')
    building = g['tiles'][idx(floor(base['x']), floor(base['y']))]['building'] if base else None
    if not building or building['underConstruction']:
        return '先完成主基地，即可免費部署將軍。'
    candidates = sorted(range(len(g['tiles'])), key=lambda i: hypot(i % SIZE + .5 - base['x'], i // SIZE + .5 - base['y']))
    site = next((i for i in candidates if hypot(i % SIZE - base['x'], i // SIZE - base['y']) <= 4
                 and passable(g, i) and not any(nearby(u, dict(x=i % SIZE + .5, y=i // SIZE + .5), .7) for u in g['units'])), None)
    if site is None:
        return '基地附近沒有可部署空地，請移開部隊。'
    unit = make_unit(owner, 'general', site % SIZE, site // SIZE)
    unit['character'] = player.get('character', 'captain')
    g['units'].append(unit)
    return None


def cast(g, owner, message):
    from .game import damage
    leader = general(g, owner)
    if not leader:
        return '請先部署將軍。'
    player = g['players'][owner]
    if player.get('skillReadyAt', 0) > g['elapsed']:
        return '技能仍在冷卻中。'
    x, y = message.get('x'), message.get('y')
    if not inside(x, y):
        return '請指定地圖內的目標。'
    character = leader['character']
    skill = ROSTER[character]['skill']
    target = dict(x=x + .5, y=y + .5)
    if not nearby(leader, target, skill['range']):
        return '目標超出施放距離，請先移動將軍。'
    if skill['target'] != 'any' and idx(x, y) not in g['visible'][owner]:
        return '請選擇目前可見的目標。'
    units = [u for u in g['units'] if u['owner'] == owner and nearby(u, target, skill['radius'])]
    if character in ('captain', 'guardian'):
        if not units:
            return '範圍內沒有友軍。'
        field = 'rallyUntil' if character == 'captain' else 'shieldUntil'
        for unit in units:
            unit[field] = g['elapsed'] + skill['duration']
    elif character == 'scout':
        g.setdefault('visionZones', []).append(dict(target, owner=owner, radius=skill['radius'], until=g['elapsed'] + skill['duration']))
        update_vision(g)
    elif character == 'observer':
        enemies = [u for u in g['units'] if u['owner'] != owner and idx(floor(u['x']), floor(u['y'])) in g['visible'][owner]
                   and nearby(u, target, skill['radius'])]
        if not enemies:
            return '範圍內沒有可見敵軍。'
        for unit in enemies:
            damage(g, unit, 65, None)
    elif character == 'engineer':
        targets = [t['building'] for t in g['tiles'] if t['building'] and t['building']['owner'] == owner
                   and not t['building']['underConstruction'] and nearby(t['building'], target, skill['radius'])
                   and t['building']['hp'] < t['building']['maxHp']]
        machines = [u for u in units if u['type'] in ('siege', 'general') and u['hp'] < u['maxHp']]
        if not targets and not machines:
            return '範圍內沒有需要修復的建築或機械。'
        for unit in targets + machines:
            unit['hp'] = min(unit['maxHp'], unit['hp'] + (180 if unit in targets else 80))
    elif character == 'medic':
        wounded = [u for u in units if u['hp'] < u['maxHp']]
        if not wounded:
            return '範圍內沒有受傷友軍。'
        for unit in wounded:
            unit['hp'] = min(unit['maxHp'], unit['hp'] + 90)
    player['skillReadyAt'] = g['elapsed'] + skill['cooldown']
    g['effects'].append(dict(target, kind='skill', character=character, radius=skill['radius'], owner=owner, at=g['elapsed']))
    return None


def tick_support(g, dt):
    g['visionZones'] = [z for z in g.get('visionZones', []) if z['until'] > g['elapsed']]
    for unit in g['units']:
        if has_aura(g, unit, 'medic') and g['elapsed'] - unit.get('hit', -10) >= 3:
            unit['hp'] = min(unit['maxHp'], unit['hp'] + 1.5 * dt)


def ai_general(g):
    from .game import move
    owner = 1
    leader = general(g, owner)
    if not leader:
        deploy(g, owner)
        return
    allies = [u for u in g['units'] if u['owner'] == owner and u['type'] not in ('villager', 'general')]
    if allies and not leader['path']:
        front = min(allies, key=lambda u: u['x'] + u['y'])
        if not nearby(leader, front, 2):
            move(g, leader, idx(floor(front['x']), floor(front['y'])))
    if any(u['owner'] != owner and nearby(u, leader, 7) for u in g['units']):
        cast(g, owner, dict(x=floor(leader['x']), y=floor(leader['y'])))
