"""Safe error labels and redacted connection diagnostics."""
import os
import re
from urllib.parse import unquote, urlsplit


def redacted_connection_error(error):
    message = str(error)
    url = os.getenv('DATABASE_URL', '')
    secrets = [os.getenv('PGPASSWORD'), os.getenv('MYSQL_PASSWORD'), url]
    try:
        secrets.append(unquote(urlsplit(url).password or ''))
    except ValueError:
        pass
    for secret in secrets:
        if secret:
            message = message.replace(secret, '<redacted>')
    message = re.sub(r'\w+://\S+', '<connection>', message)
    message = re.sub(r'"[^"\n]*"', '"<redacted>"', message)
    message = re.sub(r'password\s*=\s*\S+', 'password=<redacted>', message, flags=re.I)
    return message[:600]

def database_error_kind(error):
    state = getattr(error, 'sqlstate', None)
    if state:
        return state
    message = str(error).lower()
    for words, label in (
        (('certificate', 'sslrootcert'), 'TLS_CERTIFICATE'),
        (('password', 'authentication'), 'AUTHENTICATION'),
        (('unsupported startup parameter',), 'STARTUP_PARAMETER'),
        (('timeout', 'timed out'), 'CONNECTION_TIMEOUT'),
        (('resolve', 'name or service'), 'DNS'),
    ):
        if any(word in message for word in words):
            return label
    return 'UNKNOWN'
