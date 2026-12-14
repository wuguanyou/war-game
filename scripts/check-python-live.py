"""Read-only account checks and disposable guest matches against a deployed server."""
import argparse
import asyncio
import json
import hashlib
from pathlib import Path
from time import monotonic
from urllib.parse import urlsplit
from uuid import uuid4

import httpx
from websockets.asyncio.client import connect


async def packet(socket, kind):
    async with asyncio.timeout(25):
        while True:
            data = json.loads(await socket.recv())
            if data.get('type') == kind:
                return data
            if data.get('type') == 'error':
                raise AssertionError(data.get('text'))


async def main(base):
    async with httpx.AsyncClient(base_url=base, timeout=40) as api:
        health = await api.get('/healthz')
        assert health.status_code == 200 and health.json().get('runtime') == 'python', health.text
        for attempt in range(24):
            account = await api.get('/api/account')
            if account.status_code == 200:
                break
            if attempt % 4 == 0:
                print('Waiting for database readiness...', flush=True)
            await asyncio.sleep(5)
        assert account.status_code == 200 and account.json()['available'], account.text
        rejected = await api.post('/api/login', json=dict(username='probe_' + uuid4().hex[:16], password=uuid4().hex),
                                  headers={'origin': base})
        assert rejected.status_code == 401, rejected.text
        page = await api.get('/')
        assert page.status_code == 200 and 'assets/game.js' in page.text and 'assets/commanders-ui.js' in page.text
        root = Path(__file__).resolve().parent.parent
        catalogue = await api.get('/api/commanders/catalog')
        assert catalogue.status_code == 200
        roster = catalogue.json()['catalog']
        assert {item['id'] for item in roster} == {'captain','scout','observer','guardian','engineer','medic'}
        denied = await api.get('/api/commanders')
        assert denied.status_code == 401
        assets = ['assets/game.js','assets/base.css','assets/command-center.css','assets/commanders-ui.js','assets/portraits.js','assets/interaction.css',
                  'assets/scenes/harbor-dawn-v1.png','assets/scenes/headquarters-day-v1.png']
        assets += [item['art'].lstrip('/') for item in roster]
        for name in assets:
            response = await api.get('/' + name, headers={'Cache-Control':'no-cache'})
            assert response.status_code == 200, name
            actual, expected = response.content, (root / name).read_bytes()
            if name.endswith(('.js', '.css')):
                actual, expected = actual.replace(b'\r\n', b'\n'), expected.replace(b'\r\n', b'\n')
            assert hashlib.sha256(actual).digest() == hashlib.sha256(expected).digest(), name
        print(f'Python health, account database/schema, protected collection, catalogue and {len(assets)} exact release assets: OK', flush=True)
    parsed = urlsplit(base)
    url = ('wss' if parsed.scheme == 'https' else 'ws') + '://' + parsed.netloc + '/'
    async with connect(url, origin=base) as host, connect(url, origin=base) as guest:
        await host.send(json.dumps(dict(type='create', name='Deployment check A', character='medic', tileDeltas=True)))
        joined = await packet(host, 'joined')
        await guest.send(json.dumps(dict(type='join', room=joined['room'], name='Deployment check B', tileDeltas=True)))
        other = await packet(guest, 'joined')
        state = await packet(host, 'state')
        assert len(state['tiles']) == 1600 and all(u['owner'] == 0 for u in state['units'])
        assert state['general']['character'] == 'captain', 'Guest PvP must not use a locked general'
        await asyncio.sleep(3.7)
        await host.send(json.dumps(dict(type='command', command=dict(action='build', building='base', x=6, y=6, auto=True))))
        async with asyncio.timeout(25):
            while True:
                update = await packet(host, 'state')
                if any(b['type'] == 'base' and not b['underConstruction'] for b in update['buildings']):
                    assert 'tileChanges' in update
                    break
        async with connect(url, origin=base) as resumed:
            await resumed.send(json.dumps(dict(type='join', room=joined['room'], token=other['token'], tileDeltas=True)))
            assert (await packet(resumed, 'joined'))['slot'] == 1
            assert len((await packet(resumed, 'state'))['tiles']) == 1600
        print('Two-player WebSocket, fog, building completion, deltas and seat reconnect: OK', flush=True)
    async with connect(url, origin=base) as solo:
        await solo.send(json.dumps(dict(type='practice', name='Deployment tutorial', character='scout', tutorial=True, tileDeltas=True)))
        await packet(solo, 'joined')
        state = await packet(solo, 'state')
        assert state['tutorial'] is True and state['general']['character'] == 'scout'
        await asyncio.sleep(3.7)
        await solo.send(json.dumps(dict(type='command', command=dict(action='build', building='base', x=6, y=6, auto=True))))
        async with asyncio.timeout(25):
            while True:
                state = await packet(solo, 'state')
                if any(b['type'] == 'base' and not b['underConstruction'] for b in state['buildings']):
                    break
        await solo.send(json.dumps(dict(type='command', command=dict(action='deployGeneral'))))
        async with asyncio.timeout(10):
            while True:
                state = await packet(solo, 'state')
                if state['general']['unitId']:
                    leader = next(u for u in state['units'] if u['id'] == state['general']['unitId'])
                    assert leader['character'] == 'scout'
                    break
        await solo.send(json.dumps(dict(type='command', command=dict(action='generalSkill', x=15, y=6))))
        async with asyncio.timeout(10):
            while True:
                state = await packet(solo, 'state')
                if state['general']['skillReadyIn'] > 0:
                    assert state['visionZones'] and any(t.get('visible') and t['x'] == 15 and t['y'] == 6 for t in state.get('tileChanges',state.get('tiles',[])))
                    break
        await solo.send(json.dumps(dict(type='command', command=dict(action='generalSkill', x=15, y=6))))
        assert '冷卻' in (await packet(solo, 'notice'))['text']
        print('AI tutorial, scout loan, general deployment, real reconnaissance effect and cooldown validation: OK', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('url')
    args = parser.parse_args()
    asyncio.run(main(args.url.rstrip('/')))
