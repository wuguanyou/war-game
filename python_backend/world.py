"""Port of V5.1 world generation and grid navigation."""
from collections import deque
from itertools import count
import math

SIZE = 40
STARTS = ((6, 6), (33, 33))
DIRS = ((1, 0), (-1, 0), (0, 1), (0, -1))
AMOUNTS = {"wood": (90, 145), "stone": (100, 175), "gold": (35, 70), "food": (45, 80)}
UNIT = {
    "general": dict(name="將軍", hp=520, speed=2.65, vision=6, range=2.8, damage=18, buildingDamage=8, interval=1.2, cost={}, time=0),
    "villager": dict(name="村民", hp=90, speed=2.35, vision=4, range=.8, damage=4, interval=1.1, cost={"food":45}, time=13),
    "sword": dict(name="劍士", hp=180, speed=2.8, vision=4, range=1.25, damage=23, buildingDamage=18, interval=.9, cost={"food":55,"wood":15}, time=12),
    "archer": dict(name="弓箭手", hp=110, speed=2.65, vision=6, range=5.2, damage=17, buildingDamage=6, interval=1.15, cost={"food":45,"wood":28}, time=14),
    "pike": dict(name="長槍兵", hp=160, speed=2.55, vision=4, range=1.35, damage=20, buildingDamage=10, interval=1, cost={"food":55,"wood":20}, time=13),
    "siege": dict(name="攻城車", hp=290, speed=1.25, vision=3.5, range=3.1, damage=74, buildingDamage=90, interval=2.3, cost={"wood":70,"stone":55,"gold":20}, time=27),
}
BUILDING = {
    "base": dict(name="主基地", hp=2400, vision=7, cost={"wood":80,"stone":40}, time=8),
    "barracks": dict(name="兵營", hp=840, vision=2, cost={"wood":100,"stone":35}, time=6),
    "tower": dict(name="防禦塔", hp=620, vision=7, cost={"wood":42,"stone":58}, time=6, range=5.8, damage=18, interval=1.1),
    "wall": dict(name="城牆", hp=630, vision=1, cost={"stone":20}, time=2),
    "gate": dict(name="城門", hp=480, vision=2, cost={"wood":25,"stone":25}, time=3),
    "farm": dict(name="農場", hp=420, vision=2, cost={"wood":52}, time=4, foodRate=.19),
    "gather": dict(name="採集站", hp=500, vision=2, cost={"wood":45,"stone":18}, time=4),
}
_ids = count(1)

def rng_for(seed):
    mask = 0xffffffff
    a = seed & mask
    def rnd():
        nonlocal a
        a = (a + 0x6D2B79F5) & mask
        t = ((a ^ (a >> 15)) * (a | 1)) & mask
        t ^= (t + ((t ^ (t >> 7)) * (t | 61))) & mask
        return ((t ^ (t >> 14)) & mask) / 4294967296
    return rnd

def inside(x,y):
    return type(x) is int and type(y) is int and 0 <= x < SIZE and 0 <= y < SIZE

def idx(x,y):
    return y*SIZE+x

def xy(i):
    return i % SIZE, i // SIZE

def island(x,y):
    return ((x+.5-SIZE/2)/(SIZE/2))**4 + ((y+.5-SIZE/2)/(SIZE/2))**4 <= 1

def neighbors(i):
    x,y=xy(i)
    return [idx(x+dx,y+dy) for dx,dy in DIRS if inside(x+dx,y+dy)]

def make_unit(owner,kind,x,y):
    d=UNIT[kind]
    return dict(id=f"u{next(_ids)}",owner=owner,type=kind,x=x+.5,y=y+.5,hp=d["hp"],maxHp=d["hp"],order=None,path=[],stance="aggressive",cooldown=0,think=0,selectedBy=0)

def start_game(seed,names=("指揮官 A","指揮官 B")):
    rnd=rng_for(seed)
    tiles=[None]*(SIZE*SIZE)
    for y in range(SIZE):
        for x in range(SIZE//2):
            safe=any(abs(x-sx)<=3 and abs(y-sy)<=3 for sx,sy in STARTS)
            terrain="grass" if island(x,y) else "water"
            resource=None
            amount=0
            if terrain=="grass" and not safe and y!=SIZE//2:
                r=rnd()
                if r<.095: terrain="water"
                elif r<.22: terrain,resource="forest","wood"
                elif r<.30: terrain,resource="stone","stone"
                elif r<.325: terrain,resource="gold","gold"
                elif r<.36: terrain,resource="berry","food"
            if resource:
                lo,hi=AMOUNTS[resource]
                amount=lo+int(rnd()*(hi-lo+1))
            for xx,yy in ((x,y),(SIZE-1-x,SIZE-1-y)):
                tiles[idx(xx,yy)]=dict(x=xx,y=yy,terrain=terrain,resource=resource,amount=amount,building=None,variation=int(rnd()*4))
    def clear(x,y):
        tiles[idx(x,y)].update(terrain="grass",resource=None,amount=0)
    for n in range(6,34):
        for x,y in ((n,n),(n+1,n),(n,n+1)): clear(x,y)
    for sx,sy in STARTS:
        for y in range(sy-3,sy+4):
            for x in range(sx-3,sx+4): clear(x,y)
    for dx,dy,terrain,resource in ((3,-2,"forest","wood"),(4,2,"stone","stone"),(5,-1,"berry","food"),(5,2,"forest","wood")):
        lo,hi=AMOUNTS[resource]
        amount=lo+int(rnd()*(hi-lo+1))
        for p,(sx,sy) in enumerate(STARTS):
            direction=1 if p==0 else -1
            tiles[idx(sx+direction*dx,sy+direction*dy)].update(terrain=terrain,resource=resource,amount=amount)
    players=[]
    units=[]
    for p,(sx,sy) in enumerate(STARTS):
        players.append(dict(name=names[p],resources=dict(food=170,wood=225,stone=130,gold=35),start=dict(x=sx,y=sy),base=None,hasPlacedBase=False,connected=True))
        d=1 if p==0 else -1
        for dx,dy in ((d,0),(d,-d),(d,d),(-d,0)):
            units.append(make_unit(p,"villager",sx+dx,sy+dy))
    return dict(seed=seed,tiles=tiles,players=players,units=units,elapsed=0,tick=0,ended=False,winner=-1,memories=[[None]*(SIZE*SIZE) for _ in range(2)],visible=[set(),set()],ai=False,aiThink=0,log=[],effects=[])

def passable(g,i):
    if not 0<=i<SIZE*SIZE: return False
    t=g["tiles"][i]
    b=t["building"]
    return t["terrain"]!="water" and not (t["resource"] and t["amount"]>0) and (not b or (b["type"]=="gate" and not b["underConstruction"] and b.get("open",False)))

def search_path(g,x,y,goal,blocked=-1):
    x,y=math.floor(x),math.floor(y)
    if not inside(x,y): return None
    start=idx(x,y)
    prev={start:None}
    queue=deque([start])
    while queue:
        i=queue.popleft()
        if goal(i):
            path=[]
            while i!=start:
                path.append(i)
                i=prev[i]
            return path[::-1]
        for n in neighbors(i):
            if n not in prev and n!=blocked and passable(g,n):
                prev[n]=i
                queue.append(n)
    return None

def find_path(g,x,y,goal,blocked=-1):
    if goal==blocked or not passable(g,goal): return None
    return search_path(g,x,y,lambda i:i==goal,blocked)

def update_vision(g):
    from .commanders import has_aura
    for p in range(2):
        seen=set()
        sources=[(u["x"],u["y"],(8 if u.get('character') == 'scout' else UNIT[u["type"]]["vision"])
                  + (2 if has_aura(g, u, 'scout') and u['type'] != 'general' else 0)) for u in g["units"] if u["owner"]==p]
        sources += [(t["x"]+.5,t["y"]+.5,BUILDING[t["building"]["type"]]["vision"]) for t in g["tiles"] if t["building"] and t["building"]["owner"]==p]
        sources += [(z['x'], z['y'], z['radius']) for z in g.get('visionZones', []) if z['owner'] == p and z['until'] > g['elapsed']]
        for x,y,r in sources:
            for yy in range(max(0,math.floor(y-r)),min(SIZE-1,math.floor(y+r))+1):
                for xx in range(max(0,math.floor(x-r)),min(SIZE-1,math.floor(x+r))+1):
                    if math.hypot(xx+.5-x,yy+.5-y)<=r: seen.add(idx(xx,yy))
        g["visible"][p]=seen
