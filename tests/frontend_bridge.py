"""Test-only stdio transport to the real ASGI HTTP/WebSocket app; no network or production DB."""
import json
import os
import sys
from threading import Lock, Thread

from fastapi.testclient import TestClient

for key in ('DATABASE_URL', 'MYSQL_HOST', 'MYSQL_DATABASE', 'MYSQL_USER'):
    os.environ.pop(key, None)
from python_backend.main import app

output_lock = Lock()
sockets = {}
workers = []


def output(value):
    with output_lock:
        print(json.dumps(value, ensure_ascii=True), flush=True)


def socket_worker(client, socket_id):
    try:
        with client.websocket_connect('/') as socket:
            sockets[socket_id] = socket
            output(dict(op='open', id=socket_id))
            while True:
                output(dict(op='message', id=socket_id, data=socket.receive_json()))
    except Exception as exc:
        print(f'Test socket closed: {type(exc).__name__}', file=sys.stderr, flush=True)
    finally:
        sockets.pop(socket_id, None)
        output(dict(op='close', id=socket_id))


with TestClient(app) as client:
    output(dict(op='ready'))
    for line in sys.stdin:
        message = json.loads(line)
        op, request_id = message['op'], message.get('id')
        if op == 'stop':
            break
        if op == 'http':
            response = client.request(message.get('method', 'GET'), message['path'], json=message.get('body'))
            output(dict(op='http', id=request_id, status=response.status_code, data=response.json()))
        elif op == 'open':
            worker = Thread(target=socket_worker, args=(client,request_id), daemon=True)
            workers.append(worker)
            worker.start()
        elif op == 'send' and request_id in sockets:
            sockets[request_id].send_json(message['data'])
        elif op == 'close' and request_id in sockets:
            sockets[request_id].close()
    for socket in list(sockets.values()):
        socket.close()
    for worker in workers:
        worker.join(timeout=3)
