import os
import sys
import subprocess
import pytest
import pyotp

# 入口不设应用层口令。测试进程自身也不注入访问口令。
os.environ.pop('TOTP_ACCESS_PASSWORD', None)
os.environ.pop('TOTP_ACCESS_PASSWORD_HASH', None)
os.environ.setdefault('RATE_LIMIT_DB', '/tmp/authtk_test_usage.db')

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if REPO_ROOT not in sys.path:
    sys.path.insert(0, REPO_ROOT)

import app as app_module
from app import app

FORGED_AUTHORIZATION = {'Authorization': 'Basic forged'}
SOURCE_MARKERS = (
    b'class RateLimiter',
    b'def decode_migration_payload',
    b'def generate_batch',
)


@pytest.fixture
def client():
    app.config['TESTING'] = True
    with app.test_client() as client:
        yield client


def _assert_no_auth_challenge(res, where):
    assert res.status_code != 401, where
    assert 'WWW-Authenticate' not in res.headers, where
    body = res.data.decode('utf-8', errors='ignore')
    assert 'authentication required' not in body, where


def test_routes_without_authorization_are_open(client):
    """不带 Authorization 时四个业务路由可访问，且不返回 401 / 认证挑战头。"""
    index = client.get('/')
    _assert_no_auth_challenge(index, 'GET /')
    assert index.status_code == 200
    html = index.data.decode('utf-8').lower()
    assert '<!doctype html' in html or '<html' in html

    decode = client.post('/decode', data={'uri': 'not-a-migration-uri'})
    _assert_no_auth_challenge(decode, 'POST /decode')
    assert decode.status_code == 400
    assert 'otpauth-migration://' in decode.get_json().get('error', '')

    secret = 'JBSWY3DPEHPK3PXP'
    expected = pyotp.TOTP(secret).now()
    generated = client.post('/generate', json={'secret': secret})
    _assert_no_auth_challenge(generated, 'POST /generate')
    assert generated.status_code == 200
    gen_data = generated.get_json()
    assert gen_data['code'] == expected
    assert gen_data['digits'] == 6
    assert gen_data['algorithm'] == 'SHA1'

    batch = client.post('/generate/batch', json={'items': [{'secret': secret}]})
    _assert_no_auth_challenge(batch, 'POST /generate/batch')
    assert batch.status_code == 200
    results = batch.get_json()['results']
    assert len(results) == 1
    assert results[0]['code'] == expected


def test_forged_authorization_is_ignored(client):
    """伪造 Basic 头被忽略，首页仍是 200，不当成失败登录。"""
    plain = client.get('/')
    forged = client.get('/', headers=FORGED_AUTHORIZATION)
    _assert_no_auth_challenge(forged, 'GET / forged')
    assert forged.status_code == 200
    assert forged.data == plain.data

    secret = 'JBSWY3DPEHPK3PXP'
    generated = client.post('/generate', json={'secret': secret}, headers=FORGED_AUTHORIZATION)
    _assert_no_auth_challenge(generated, 'POST /generate forged')
    assert generated.status_code == 200
    assert generated.get_json()['code'] == pyotp.TOTP(secret).now()

    decode = client.post('/decode', headers=FORGED_AUTHORIZATION)
    _assert_no_auth_challenge(decode, 'POST /decode forged')
    batch = client.post('/generate/batch', json={'items': []}, headers=FORGED_AUTHORIZATION)
    _assert_no_auth_challenge(batch, 'POST /generate/batch forged')


def test_import_without_password_exits_zero():
    """清空访问口令变量后 import app，进程退出码为 0。"""
    def run_import(env):
        env['RATE_LIMIT_DB'] = '/tmp/authtk_import_usage.db'
        return subprocess.run(
            [sys.executable, '-c', 'import app'],
            capture_output=True,
            text=True,
            env=env,
            cwd=REPO_ROOT,
        )

    unset = os.environ.copy()
    unset.pop('TOTP_ACCESS_PASSWORD', None)
    unset.pop('TOTP_ACCESS_PASSWORD_HASH', None)
    res_unset = run_import(unset)
    assert res_unset.returncode == 0, res_unset.stderr
    assert 'fail-closed' not in res_unset.stderr

    empty = os.environ.copy()
    empty['TOTP_ACCESS_PASSWORD'] = ''
    empty['TOTP_ACCESS_PASSWORD_HASH'] = ''
    res_empty = run_import(empty)
    assert res_empty.returncode == 0, res_empty.stderr
    assert 'fail-closed' not in res_empty.stderr


def test_health_endpoint_unauthenticated_and_no_leak(client):
    """断言 /health 200，且响应键集合不包含敏感字段。"""
    res = client.get('/health')
    assert res.status_code == 200
    assert 'WWW-Authenticate' not in res.headers
    data = res.get_json()
    assert 'status' in data
    assert 'rate_limiter' in data

    forbidden_substrings = ['secret', 'token', 'password', 'key']

    def assert_no_sensitive_keys(node):
        if isinstance(node, dict):
            for k, v in node.items():
                k_lower = k.lower()
                for forbidden in forbidden_substrings:
                    assert forbidden not in k_lower, f"键名 '{k}' 含有敏感词 '{forbidden}'"
                assert_no_sensitive_keys(v)
        elif isinstance(node, list):
            for item in node:
                assert_no_sensitive_keys(item)

    assert_no_sensitive_keys(data)


def test_rate_limiter_functional_regression(client):
    """去掉登录后，同一 IP 打满每日限额，/decode 仍返回 429。"""
    assert app_module.rate_limiter is not None
    assert app_module.DAILY_LIMIT == int(os.environ.get('RATE_LIMIT_DAILY', 50))

    test_ip = '198.51.100.42'
    for _ in range(app_module.DAILY_LIMIT):
        app_module.rate_limiter.check_and_record(test_ip)

    res = client.post(
        '/decode',
        headers={'X-Forwarded-For': test_ip},
        data={'uri': 'otpauth-migration://offline?data=test'}
    )
    assert res.status_code == 429
    assert 'WWW-Authenticate' not in res.headers
    data = res.get_json()
    assert 'Daily limit reached' in data.get('error', '')


def test_favicon_and_path_traversal(client):
    """断言 /favicon.ico 与 /favicon.svg 仍为 200，路径穿越不返回源码。"""
    res = client.get('/favicon.ico')
    assert res.status_code == 200
    assert res.status_code != 401
    assert 'WWW-Authenticate' not in res.headers
    assert 'image' in res.content_type
    assert 'html' not in res.content_type
    assert not res.data.lstrip().lower().startswith(b'<html')
    assert not res.data.lstrip().lower().startswith(b'<!doctype')
    # ICO 头：reserved=0, type=1
    assert res.data[:4] == b'\x00\x00\x01\x00'

    svg = client.get('/favicon.svg')
    assert svg.status_code == 200
    assert svg.status_code != 401
    assert 'WWW-Authenticate' not in svg.headers
    assert svg.content_type.startswith('image/svg+xml')
    assert b'<svg' in svg.data[:200]
    assert b'<html' not in svg.data.lower()

    page = client.get('/')
    html = page.data.decode('utf-8')
    assert '<link rel="icon" type="image/svg+xml" href="/favicon.svg">' in html
    assert 'href="/favicon.ico"' in html

    probes = [
        '/favicon.ico/../../etc/passwd',
        '/favicon.svg/../../etc/passwd',
        '/static/../app.py',
        '/static/..%2fapp.py',
        '/static/%2e%2e/%2e%2e/etc/passwd',
        '/static/favicon.svg/../../../app.py',
    ]
    for path in probes:
        leaked = client.get(path)
        body = leaked.data
        assert 'WWW-Authenticate' not in leaked.headers, path
        for marker in SOURCE_MARKERS:
            assert marker not in body, path
        assert b'root:x:' not in body, path
        if leaked.status_code == 200:
            ctype = leaked.content_type or ''
            assert ctype.startswith('image/'), path
