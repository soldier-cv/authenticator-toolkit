'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const ROOT = path.join(__dirname, '..');
const secretGen = require('../static/secret-gen');

const {
    generateBase32Secret,
    encodeBase32,
    encodeQuantum,
    decodeBase32,
    indexFromRandomByte,
    UNBIASED_BYTE_LIMIT,
    SECRET_CHAR_LENGTH
} = secretGen;

const SECRET_RE = /^[A-Z2-7]{32}$/;

function restoreCrypto(descriptor) {
    Object.defineProperty(globalThis, 'crypto', descriptor);
}

test('1000 secrets are 32 unpadded A-Z2-7 characters', () => {
    for (let i = 0; i < 1000; i += 1) {
        const secret = generateBase32Secret();
        assert.equal(secret.length, 32);
        assert.equal(SECRET_RE.test(secret), true);
        assert.equal(secret.includes('='), false);
        assert.equal(secret.includes('0'), false);
        assert.equal(secret.includes('1'), false);
        assert.equal(secret.includes('8'), false);
        assert.equal(secret.includes('9'), false);
    }
});

test('1000 secrets are unique', () => {
    const seen = new Set();
    for (let i = 0; i < 1000; i += 1) {
        seen.add(generateBase32Secret());
    }
    assert.equal(seen.size, 1000);
});

test('indexFromRandomByte is uniform and does not use the biased >= 248 cutoff', () => {
    const biased = new Array(32).fill(0);
    for (let byte = 0; byte < 248; byte += 1) biased[byte % 32] += 1;
    assert.equal(biased[0], 8);
    assert.equal(biased[23], 8);
    assert.equal(biased[24], 7);
    assert.equal(biased[31], 7);
    assert.notEqual(Math.min(...biased), Math.max(...biased));

    const fair = new Array(32).fill(0);
    let rejected = 0;
    for (let byte = 0; byte < 256; byte += 1) {
        const index = indexFromRandomByte(byte);
        if (index === null) rejected += 1;
        else fair[index] += 1;
    }
    assert.equal(UNBIASED_BYTE_LIMIT, 256);
    assert.equal(rejected, 0);
    for (const count of fair) assert.equal(count, 8);
    assert.equal(indexFromRandomByte(248), 248 & 31);
    assert.equal(indexFromRandomByte(255), 255 & 31);
});

test('5-byte quantum round-trips, including bytes >= 248, and matches Python', () => {
    const samples = [
        Uint8Array.from([0, 0, 0, 0, 0]),
        Uint8Array.from([255, 255, 255, 255, 255]),
        Uint8Array.from([248, 249, 250, 251, 255]),
        Uint8Array.from([255, 248, 249, 250, 251, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14])
    ];
    for (const sample of samples) {
        const encoded = encodeBase32(sample);
        assert.equal(encoded.length, (sample.length / 5) * 8);
        assert.equal(/^[A-Z2-7]+$/.test(encoded), true);
        assert.equal(encoded.includes('='), false);
        assert.deepEqual(Array.from(decodeBase32(encoded)), Array.from(sample));
        assert.equal(encodeQuantum(sample, 0).length, 8);
    }

    const raw = samples[3];
    const encoded = encodeBase32(raw);
    const py = spawnSync('python3', [
        '-c',
        'import base64,sys; sys.stdout.write(base64.b32encode(bytes.fromhex(sys.argv[1])).decode("ascii").rstrip("="))',
        Buffer.from(raw).toString('hex')
    ], { encoding: 'utf8' });
    assert.equal(py.status, 0, py.stderr);
    assert.equal(py.stdout, encoded);
    assert.equal(decodeBase32(generateBase32Secret()).length, 20);
    assert.equal(SECRET_CHAR_LENGTH, 32);
});

test('missing or replaced crypto.getRandomValues refuses to generate', () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
    const originalFn = globalThis.crypto.getRandomValues;
    try {
        Object.defineProperty(globalThis, 'crypto', {
            configurable: true,
            writable: true,
            value: undefined
        });
        assert.throws(() => generateBase32Secret(), /refusing/);

        Object.defineProperty(globalThis, 'crypto', {
            configurable: true,
            writable: true,
            value: {}
        });
        assert.throws(() => generateBase32Secret(), /refusing/);

        restoreCrypto(descriptor);
        globalThis.crypto.getRandomValues = function weakGetRandomValues(buffer) {
            for (let i = 0; i < buffer.length; i += 1) {
                buffer[i] = Math.floor(Math.random() * 256);
            }
            return buffer;
        };
        assert.throws(() => generateBase32Secret(), /refusing/);
        assert.notEqual(globalThis.crypto.getRandomValues, originalFn);
    } finally {
        restoreCrypto(descriptor);
        if (globalThis.crypto && globalThis.crypto.getRandomValues !== originalFn) {
            globalThis.crypto.getRandomValues = originalFn;
        }
    }
    const again = generateBase32Secret();
    assert.equal(SECRET_RE.test(again), true);
});

test('require and import expose the same generator', async () => {
    const imported = await import('../static/secret-gen.js');
    const fn = imported.generateBase32Secret
        || (imported.default && imported.default.generateBase32Secret);
    assert.equal(typeof fn, 'function');
    assert.equal(fn, generateBase32Secret);
});

test('library source does not use Math.random, console, clipboard, or network', () => {
    const source = fs.readFileSync(path.join(ROOT, 'static/secret-gen.js'), 'utf8');
    assert.equal(source.includes('Math.random'), false);
    assert.equal(source.includes('console.'), false);
    assert.equal(source.includes('clipboard'), false);
    assert.equal(source.includes('fetch('), false);
    assert.equal(source.includes('http://'), false);
    assert.equal(source.includes('https://'), false);
    assert.equal(source.includes('getRandomValues'), true);
});

test('new secret clears #totpResult, totpTimer, and does not keep refreshing', async () => {
    const html = fs.readFileSync(path.join(ROOT, 'templates/index.html'), 'utf8');
    assert.match(html, /id="genSecretBtn"/);
    assert.match(html, /class="btn btn-outline"/);
    assert.match(html, />一键生成</);
    assert.match(html, /src="\/static\/secret-gen\.js"/);
    assert.match(html, /function clearStaleTotp\(/);
    assert.match(html, /function fillGeneratedSecret\(/);

    const inlineMatch = html.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(inlineMatch, 'inline page script missing');
    const inline = inlineMatch[1];
    assert.equal(inline.includes('function clearStaleTotp'), true);
    assert.equal(inline.includes('clearInterval(totpTimer)'), true);
    assert.equal(inline.includes('totpTimer = null'), true);
    assert.equal(inline.includes('currentTOTPParams = null'), true);
    assert.equal(inline.includes("result.style.display = 'none'"), true);
    assert.match(inline, /fillGeneratedSecret[\s\S]*generateBase32Secret\(/);
    const filler = inline.slice(inline.indexOf('function fillGeneratedSecret'));
    const fillerBody = filler.slice(0, filler.indexOf('async function generateTOTP'));
    assert.equal(fillerBody.includes('console.'), false);
    assert.equal(fillerBody.includes('clipboard'), false);
    assert.equal(fillerBody.includes('Math.random'), false);

    const elements = new Map();
    function makeEl(id) {
        const classNames = new Set(id === 'qrModal' ? ['active'] : []);
        const el = {
            id,
            value: '',
            textContent: '',
            innerHTML: id === 'qrDisplay' ? 'old-qr' : '',
            disabled: false,
            style: { display: '' },
            classList: {
                add(name) { classNames.add(name); },
                remove(name) { classNames.delete(name); },
                contains(name) { return classNames.has(name); }
            },
            addEventListener() {},
            removeEventListener() {},
            setAttribute() {},
            getAttribute() { return null; }
        };
        elements.set(id, el);
        return el;
    }
    elements.set('qrModal', makeEl('qrModal'));
    elements.set('qrDisplay', makeEl('qrDisplay'));

    const logs = [];
    const copied = [];
    const cleared = [];
    const timers = [];
    const alerts = [];
    let fetches = 0;
    const sandbox = {
        console: { log(...args) { logs.push(args.map(String).join(' ')); } },
        alert(message) { alerts.push(String(message)); },
        clearInterval(id) { cleared.push(id); },
        setInterval(fn) {
            const id = timers.length + 1;
            timers.push({ id, fn });
            return id;
        },
        fetch: async () => {
            fetches += 1;
            return {
                json: async () => ({
                    code: '111111',
                    algorithm: 'SHA1',
                    digits: 6,
                    period: 30,
                    remaining_seconds: 1
                })
            };
        },
        navigator: {
            clipboard: { writeText: async (text) => { copied.push(text); } }
        },
        document: {
            addEventListener() {},
            getElementById(id) {
                if (!elements.has(id)) makeEl(id);
                return elements.get(id);
            },
            querySelector() { return null; },
            querySelectorAll() { return []; }
        },
        generateBase32Secret
    };

    vm.runInNewContext(inline, sandbox, { filename: 'index-inline.js' });
    assert.equal(typeof sandbox.fillGeneratedSecret, 'function');
    assert.equal(typeof sandbox.clearStaleTotp, 'function');

    sandbox.document.getElementById('genSecret').value = 'AAAAAAAAAAAAAAAA';
    await sandbox.generateTOTP();
    assert.equal(fetches, 1);
    assert.equal(sandbox.document.getElementById('totpResult').style.display, 'block');
    assert.equal(sandbox.document.getElementById('totpCode').textContent, '111111');
    assert.equal(timers.length, 1);

    sandbox.fillGeneratedSecret();
    const generated = sandbox.document.getElementById('genSecret').value;
    assert.equal(SECRET_RE.test(generated), true);
    assert.equal(sandbox.document.getElementById('totpResult').style.display, 'none');
    assert.equal(sandbox.document.getElementById('totpCode').textContent, '');
    assert.equal(sandbox.document.getElementById('qrModal').classList.contains('active'), false);
    assert.equal(sandbox.document.getElementById('qrDisplay').innerHTML, '');
    assert.equal(sandbox.document.getElementById('genSecretHint').textContent, '已生成新密钥。旧动态码已清除，不再自动刷新。');
    assert.ok(cleared.includes(timers[0].id));
    assert.equal(copied.length, 0);
    assert.equal(logs.some((line) => line.includes(generated)), false);
    assert.equal(alerts.some((line) => line.includes(generated)), false);

    timers[0].fn();
    await sandbox.regenerateTOTP();
    assert.equal(fetches, 1);
    assert.equal(sandbox.document.getElementById('totpCode').textContent, '');

    const previous = sandbox.document.getElementById('genSecret').value;
    sandbox.document.getElementById('totpResult').style.display = 'block';
    sandbox.document.getElementById('totpCode').textContent = '111111';
    sandbox.generateBase32Secret = () => {
        throw new Error('weak generator');
    };
    sandbox.fillGeneratedSecret();
    assert.equal(sandbox.document.getElementById('genSecret').value, previous);
    assert.equal(sandbox.document.getElementById('totpResult').style.display, 'block');
    assert.equal(sandbox.document.getElementById('totpCode').textContent, '111111');
    assert.equal(alerts.length, 1);
    assert.match(alerts[0], /拒绝生成/);
    assert.equal(alerts[0].includes(previous), false);
});
