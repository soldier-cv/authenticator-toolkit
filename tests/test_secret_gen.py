import os
import re
import subprocess
import sys

import pyotp
import pytest

os.environ.pop('TOTP_ACCESS_PASSWORD', None)
os.environ.pop('TOTP_ACCESS_PASSWORD_HASH', None)
os.environ.setdefault('RATE_LIMIT_DB', '/tmp/authtk_test_usage.db')

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
if REPO_ROOT not in sys.path:
    sys.path.insert(0, REPO_ROOT)

from app import app


@pytest.fixture
def client():
    app.config['TESTING'] = True
    with app.test_client() as test_client:
        yield test_client


def _node_secret():
    result = subprocess.run(
        ['node', '-e', 'process.stdout.write(require("./static/secret-gen").generateBase32Secret())'],
        cwd=REPO_ROOT,
        capture_output=True,
        check=False,
    )
    assert result.returncode == 0, result.stderr.decode('utf-8', errors='replace')
    # Keep the secret out of the assertion text when the process itself fails.
    secret = result.stdout.decode('ascii')
    assert re.fullmatch(r'[A-Z2-7]{32}', secret)
    assert '=' not in secret
    return secret


def test_index_serves_secret_generator(client):
    page = client.get('/')
    assert page.status_code == 200
    html = page.get_data(as_text=True)
    assert 'id="genSecretBtn"' in html
    assert '一键生成' in html
    assert 'src="/static/secret-gen.js"' in html
    assert 'fillGeneratedSecret()' in html

    script = client.get('/static/secret-gen.js')
    assert script.status_code == 200
    body = script.get_data(as_text=True)
    assert 'getRandomValues' in body
    assert 'Math.random' not in body
    assert 'function generateBase32Secret' in body


def test_generated_secret_matches_pyotp(client):
    secret = _node_secret()
    response = client.post('/generate', json={'secret': secret})
    assert response.status_code == 200
    payload = response.get_json()
    assert payload['code'] == pyotp.TOTP(secret).now()
    assert 'error' not in payload
    assert payload['digits'] == 6
    assert payload['algorithm'] == 'SHA1'


def test_encoder_keeps_bytes_at_or_above_248():
    raw = bytes([255, 248, 249, 250, 251, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14])
    expected = __import__('base64').b32encode(raw).decode('ascii').rstrip('=')
    result = subprocess.run(
        [
            'node', '-e',
            'const m=require("./static/secret-gen");'
            'const hex=process.argv[1];'
            'process.stdout.write(m.encodeBase32(Uint8Array.from(Buffer.from(hex,"hex"))));',
            raw.hex(),
        ],
        cwd=REPO_ROOT,
        capture_output=True,
        check=False,
    )
    assert result.returncode == 0, result.stderr.decode('utf-8', errors='replace')
    assert result.stdout.decode('ascii') == expected
    assert '=' not in expected
    assert len(expected) == 32
