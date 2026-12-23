'use strict';

// TOTP shared secret is generated in the browser.
// The server does not need to see a test key, and a generate endpoint would
// spend a rate-limit hit on something only the page uses.
// 20 bytes from crypto.getRandomValues is 160 bits. RFC 4648 packs each
// 5-byte quantum into 8 Base32 characters with no leftover bits and no '='.
// 32 divides 256, so a byte mapped with `& 31` is already uniform (each
// symbol has 8 inputs). Rejecting bytes >= 248 is not that rule: 248 is not
// a multiple of 32, and keeping only 0..247 makes symbols 24..31 less likely
// while also throwing away entropy. Those bytes stay in the key.

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const SECRET_BYTE_LENGTH = 20;
const SECRET_CHAR_LENGTH = 32;
const UNBIASED_BYTE_LIMIT = 256 - (256 % 32);

const DECODE_TABLE = new Array(128).fill(-1);
for (let i = 0; i < BASE32_ALPHABET.length; i += 1) {
    DECODE_TABLE[BASE32_ALPHABET.charCodeAt(i)] = i;
}

const csprngGetRandomValues = (typeof globalThis !== 'undefined'
    && globalThis.crypto
    && typeof globalThis.crypto.getRandomValues === 'function')
    ? globalThis.crypto.getRandomValues
    : null;

function assertLiveCsprng() {
    const live = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
    if (!csprngGetRandomValues || !live || typeof live.getRandomValues !== 'function') {
        throw new Error('crypto.getRandomValues is unavailable; refusing to generate a secret without a CSPRNG');
    }
    if (live.getRandomValues !== csprngGetRandomValues) {
        throw new Error('crypto.getRandomValues was replaced; refusing to generate a secret with a weak generator');
    }
    return live;
}

function byteAt(bytes, index) {
    const value = bytes[index];
    if (!Number.isInteger(value) || value < 0 || value > 255) {
        throw new TypeError('base32 input bytes must be integers from 0 to 255');
    }
    return value;
}

function asByteView(bytes) {
    if (bytes instanceof Uint8Array) return bytes;
    if (Array.isArray(bytes)) return Uint8Array.from(bytes, function (value, index) {
        if (!Number.isInteger(value) || value < 0 || value > 255) {
            throw new TypeError('base32 input bytes must be integers from 0 to 255 at index ' + index);
        }
        return value;
    });
    throw new TypeError('base32 input must be a Uint8Array or an array of bytes');
}

// One RFC 4648 quantum: 5 bytes <-> 8 unpadded Base32 characters.
// This is a bijection on 40-bit blocks, so it adds no modulo bias.
function encodeQuantum(bytes, offset) {
    const view = asByteView(bytes);
    const start = offset || 0;
    if (!Number.isInteger(start) || start < 0 || start + 5 > view.length) {
        throw new RangeError('encodeQuantum needs 5 bytes');
    }
    const b0 = byteAt(view, start);
    const b1 = byteAt(view, start + 1);
    const b2 = byteAt(view, start + 2);
    const b3 = byteAt(view, start + 3);
    const b4 = byteAt(view, start + 4);
    const indexes = [
        b0 >>> 3,
        ((b0 & 0x07) << 2) | (b1 >>> 6),
        (b1 >>> 1) & 0x1f,
        ((b1 & 0x01) << 4) | (b2 >>> 4),
        ((b2 & 0x0f) << 1) | (b3 >>> 7),
        (b3 >>> 2) & 0x1f,
        ((b3 & 0x03) << 3) | (b4 >>> 5),
        b4 & 0x1f
    ];
    let out = '';
    for (let i = 0; i < indexes.length; i += 1) {
        out += BASE32_ALPHABET[indexes[i]];
    }
    return out;
}

function encodeBase32(bytes) {
    const view = asByteView(bytes);
    if (view.length === 0 || view.length % 5 !== 0) {
        throw new RangeError('encodeBase32 requires a positive multiple of 5 bytes');
    }
    let out = '';
    for (let offset = 0; offset < view.length; offset += 5) {
        out += encodeQuantum(view, offset);
    }
    return out;
}

function decodeBase32(text) {
    if (typeof text !== 'string' || text.length === 0 || text.length % 8 !== 0 || !/^[A-Z2-7]+$/.test(text)) {
        throw new TypeError('base32 text must be a positive multiple of 8 characters from A-Z and 2-7');
    }
    const out = new Uint8Array((text.length / 8) * 5);
    let pos = 0;
    for (let i = 0; i < text.length; i += 8) {
        const n = [];
        for (let j = 0; j < 8; j += 1) {
            const value = DECODE_TABLE[text.charCodeAt(i + j)];
            if (value < 0) throw new TypeError('invalid base32 character');
            n.push(value);
        }
        out[pos++] = (n[0] << 3) | (n[1] >>> 2);
        out[pos++] = ((n[1] & 0x03) << 6) | (n[2] << 1) | (n[3] >>> 4);
        out[pos++] = ((n[3] & 0x0f) << 4) | (n[4] >>> 1);
        out[pos++] = ((n[4] & 0x01) << 7) | (n[5] << 2) | (n[6] >>> 3);
        out[pos++] = ((n[6] & 0x07) << 5) | n[7];
    }
    return out;
}

// Pure mapper used to prove the alphabet sampling is flat.
// Returns null only when `byte >= UNBIASED_BYTE_LIMIT` (256), which a real
// octet never reaches. Callers that need another byte must draw again
// from crypto.getRandomValues.
function indexFromRandomByte(byte) {
    if (!Number.isInteger(byte) || byte < 0 || byte > 255) {
        throw new TypeError('byte must be an integer from 0 to 255');
    }
    if (byte >= UNBIASED_BYTE_LIMIT) return null;
    return byte & 31;
}

function generateBase32Secret() {
    const live = assertLiveCsprng();
    const bytes = new Uint8Array(SECRET_BYTE_LENGTH);
    const filled = live.getRandomValues(bytes);
    if (filled !== bytes || bytes.length !== SECRET_BYTE_LENGTH) {
        throw new Error('crypto.getRandomValues did not fill a 20-byte buffer; refusing to generate a secret');
    }
    const secret = encodeBase32(bytes);
    if (secret.length !== SECRET_CHAR_LENGTH || !/^[A-Z2-7]+$/.test(secret)) {
        throw new Error('encoder did not produce a 32-character unpadded base32 secret');
    }
    return secret;
}

const api = {
    BASE32_ALPHABET: BASE32_ALPHABET,
    SECRET_BYTE_LENGTH: SECRET_BYTE_LENGTH,
    SECRET_CHAR_LENGTH: SECRET_CHAR_LENGTH,
    UNBIASED_BYTE_LIMIT: UNBIASED_BYTE_LIMIT,
    generateBase32Secret: generateBase32Secret,
    encodeBase32: encodeBase32,
    encodeQuantum: encodeQuantum,
    decodeBase32: decodeBase32,
    indexFromRandomByte: indexFromRandomByte
};

if (typeof module === 'object' && module && module.exports) {
    module.exports = api;
}

if (typeof globalThis !== 'undefined') {
    globalThis.generateBase32Secret = generateBase32Secret;
}
