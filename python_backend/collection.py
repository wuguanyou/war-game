"""Persistent unlocks. Every mutation locks the account row in one transaction."""
import json
from pathlib import Path

CATALOG = json.loads((Path(__file__).resolve().parent.parent / 'assets/commanders/catalog.json').read_text(encoding='utf-8'))
ROSTER = {item['id']: item for item in CATALOG}
STARTING_MEDALS = 90


class CollectionError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def locked_collection(tx, user_id):
    tx.one('SELECT id FROM game_accounts WHERE id=%s FOR UPDATE', (user_id,))
    row = tx.one('SELECT medals,selected,owned FROM game_collections WHERE account_id=%s', (user_id,))
    if not row:
        row = dict(medals=STARTING_MEDALS, selected='captain', owned='["captain"]')
        tx.execute('INSERT INTO game_collections (account_id,medals,selected,owned) VALUES (%s,%s,%s,%s)',
                   (user_id, row['medals'], row['selected'], row['owned']))
    return dict(medals=row['medals'], selected=row['selected'], owned=json.loads(row['owned']))


def collection(db, user_id, action=None, character=None):
    with db.transaction() as tx:
        state = locked_collection(tx, user_id)
        if action:
            if not isinstance(character, str) or character not in ROSTER:
                raise CollectionError('找不到這位將軍。')
            if action == 'unlock':
                if character in state['owned']:
                    raise CollectionError('這位將軍已加入隊伍。', 409)
                cost = ROSTER[character]['cost']
                if state['medals'] < cost:
                    raise CollectionError('軍功不足，完成對局可獲得軍功。', 409)
                state['medals'] -= cost
                state['owned'].append(character)
            elif action == 'select':
                if character not in state['owned']:
                    raise CollectionError('請先解鎖這位將軍。', 403)
                state['selected'] = character
            else:
                raise CollectionError('不支援的隊伍操作。')
            tx.execute('UPDATE game_collections SET medals=%s,selected=%s,owned=%s WHERE account_id=%s',
                       (state['medals'], state['selected'], json.dumps(state['owned']), user_id))
        return dict(state, catalog=CATALOG, guest=False)


def reward_match(tx, user_id, match_id, won, ai, elapsed):
    # The caller only enters here after inserting a unique match. Retries do not award twice.
    if elapsed < 60:
        return 0
    state = locked_collection(tx, user_id)
    reward = (25 if won else 15) if ai else (40 if won else 25)
    tx.execute('UPDATE game_collections SET medals=%s WHERE account_id=%s', (state['medals'] + reward, user_id))
    tx.execute('INSERT INTO game_collection_rewards (match_id,account_id,medals) VALUES (%s,%s,%s)',
               (match_id, user_id, reward))
    return reward
