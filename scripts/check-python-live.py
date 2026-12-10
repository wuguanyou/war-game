"""Read-only account checks and disposable guest matches against a deployed server."""
import argparse
import asyncio
import json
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
        assert page.status_code == 200 and 'new WebSocket' in page.text
        image = await api.get('/assets/cover-frontline-v2.jpg')
        assert image.status_code == 200
        print('Python health, account database/TLS, invalid login, HTML and artwork: OK', flush=True)
    parsed = urlsplit(base)
    url = ('wss' if parsed.scheme == 'https' else 'ws') + '://' + parsed.netloc + '/'
    async with connect(url, origin=base) as host, connect(url, origin=base) as guest:
        await host.send(json.dumps(dict(type='create', name='Deployment check A', tileDeltas=True)))
        joined = await packet(host, 'joined')
        await guest.send(json.dumps(dict(type='join', room=joined['room'], name='Deployment check B', tileDeltas=True)))
        other = await packet(guest, 'joined')
        state = await packet(host, 'state')
        assert len(state['tiles']) == 1600 and all(u['owner'] == 0 for u in state['units'])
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
        await solo.send(json.dumps(dict(type='practice', name='Deployment tutorial', tutorial=True)))
        await packet(solo, 'joined')
        assert (await packet(solo, 'state'))['tutorial'] is True
        print('AI tutorial room: OK', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('url')
    args = parser.parse_args()
    asyncio.run(main(args.url.rstrip('/')))
