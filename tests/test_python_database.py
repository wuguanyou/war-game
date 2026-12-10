from pathlib import Path

from python_backend.database import Database
from python_backend.diagnostics import redacted_connection_error


def test_pooler_connection_keeps_tls_verification_without_startup_options(monkeypatch):
    import psycopg
    monkeypatch.setenv('DATABASE_URL', 'postgresql://player@pooler.example/game')
    monkeypatch.setenv('PG_SSL_CA', 'test-ca\\nsecond-line')
    monkeypatch.delenv('PG_SSL', raising=False)
    captured = {}
    def connect(dsn, **kwargs):
        captured.update(kwargs)
        assert Path(kwargs['sslrootcert']).read_text() == 'test-ca\nsecond-line'
        return 'connection'
    monkeypatch.setattr(psycopg, 'connect', connect)
    assert Database().connect() == 'connection'
    assert captured['sslmode'] == 'verify-full'
    assert 'options' not in captured


def test_connection_diagnostic_removes_passwords_and_url(monkeypatch):
    monkeypatch.setenv('PGPASSWORD', 'private-password')
    monkeypatch.setenv('DATABASE_URL', 'postgresql://player:url-secret@host/game')
    error = RuntimeError('connection "host" failed private-password url-secret postgresql://player:url-secret@host/game')
    result = redacted_connection_error(error)
    assert 'private-password' not in result and 'url-secret' not in result
    assert 'postgresql://' not in result and '"host"' not in result
