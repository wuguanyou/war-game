"""Safe error labels for logs: never include addresses, credentials or SQL values."""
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
