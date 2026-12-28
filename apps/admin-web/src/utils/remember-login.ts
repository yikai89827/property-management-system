const DATA_KEY = 'pms_login_remember';
const SECRET_KEY = 'pms_login_remember_key';

export interface RememberedLogin {
  username: string;
  password: string;
}

interface StoredPayload {
  v: 1;
  alg: 'AES-GCM' | 'SHA256-CTR';
  iv: string;
  data: string;
  mac?: string;
}

function bytesToB64(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function b64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function rotr(n: number, x: number): number {
  return (x >>> n) | (x << (32 - n));
}

/** 纯 JS SHA-256，HTTP 环境下没有 SubtleCrypto 时使用 */
function sha256(message: Uint8Array): Uint8Array {
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const bitLen = message.length * 8;
  const paddedLen = ((message.length + 9 + 63) >> 6) << 6;
  const padded = new Uint8Array(paddedLen);
  padded.set(message);
  padded[message.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(7, w[i - 15]) ^ rotr(18, w[i - 15]) ^ (w[i - 15] >>> 3);
      const s1 = rotr(17, w[i - 2]) ^ rotr(19, w[i - 2]) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

function xorWithKeystream(key: Uint8Array, iv: Uint8Array, input: Uint8Array): Uint8Array {
  const out = new Uint8Array(input.length);
  let offset = 0;
  let counter = 0;
  while (offset < input.length) {
    const block = sha256(concatBytes(key, iv, new Uint8Array([
      (counter >>> 24) & 0xff,
      (counter >>> 16) & 0xff,
      (counter >>> 8) & 0xff,
      counter & 0xff,
    ])));
    const n = Math.min(32, input.length - offset);
    for (let i = 0; i < n; i++) out[offset + i] = input[offset + i] ^ block[i];
    offset += n;
    counter += 1;
  }
  return out;
}

function getOrCreateSecret(): Uint8Array {
  const existing = localStorage.getItem(SECRET_KEY);
  if (existing) {
    try {
      const bytes = b64ToBytes(existing);
      if (bytes.length === 32) return bytes;
    } catch {
      // 密钥损坏时重新生成
    }
  }
  const secret = randomBytes(32);
  localStorage.setItem(SECRET_KEY, bytesToB64(secret));
  return secret;
}

async function encryptAesGcm(secret: Uint8Array, plain: Uint8Array): Promise<StoredPayload> {
  const iv = randomBytes(12);
  const key = await crypto.subtle.importKey('raw', secret, 'AES-GCM', false, ['encrypt']);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain));
  return { v: 1, alg: 'AES-GCM', iv: bytesToB64(iv), data: bytesToB64(cipher) };
}

async function decryptAesGcm(secret: Uint8Array, stored: StoredPayload): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', secret, 'AES-GCM', false, ['decrypt']);
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64ToBytes(stored.iv) },
    key,
    b64ToBytes(stored.data),
  );
  return new Uint8Array(plain);
}

function encryptFallback(secret: Uint8Array, plain: Uint8Array): StoredPayload {
  const iv = randomBytes(16);
  const cipher = xorWithKeystream(secret, iv, plain);
  const mac = sha256(concatBytes(secret, iv, cipher));
  return {
    v: 1,
    alg: 'SHA256-CTR',
    iv: bytesToB64(iv),
    data: bytesToB64(cipher),
    mac: bytesToB64(mac),
  };
}

function decryptFallback(secret: Uint8Array, stored: StoredPayload): Uint8Array {
  if (!stored.mac) throw new Error('missing mac');
  const iv = b64ToBytes(stored.iv);
  const cipher = b64ToBytes(stored.data);
  const expected = sha256(concatBytes(secret, iv, cipher));
  if (!timingSafeEqual(expected, b64ToBytes(stored.mac))) throw new Error('mac mismatch');
  return xorWithKeystream(secret, iv, cipher);
}

function parsePayload(raw: string): StoredPayload | null {
  try {
    const parsed = JSON.parse(raw) as StoredPayload;
    if (parsed?.v !== 1 || !parsed.iv || !parsed.data) return null;
    if (parsed.alg !== 'AES-GCM' && parsed.alg !== 'SHA256-CTR') return null;
    return parsed;
  } catch {
    return null;
  }
}

function parseCredentials(plain: Uint8Array): RememberedLogin | null {
  try {
    const parsed = JSON.parse(new TextDecoder().decode(plain)) as { u?: unknown; p?: unknown };
    if (typeof parsed.u !== 'string' || typeof parsed.p !== 'string') return null;
    if (!parsed.u || !parsed.p) return null;
    return { username: parsed.u, password: parsed.p };
  } catch {
    return null;
  }
}

export function clearRememberedLogin() {
  localStorage.removeItem(DATA_KEY);
  localStorage.removeItem(SECRET_KEY);
}

export async function saveRememberedLogin(username: string, password: string) {
  const secret = getOrCreateSecret();
  const plain = new TextEncoder().encode(JSON.stringify({ u: username, p: password }));
  const stored = crypto.subtle
    ? await encryptAesGcm(secret, plain)
    : encryptFallback(secret, plain);
  localStorage.setItem(DATA_KEY, JSON.stringify(stored));
}

export async function loadRememberedLogin(): Promise<RememberedLogin | null> {
  const raw = localStorage.getItem(DATA_KEY);
  const secretRaw = localStorage.getItem(SECRET_KEY);
  if (!raw || !secretRaw) return null;
  const stored = parsePayload(raw);
  if (!stored) {
    clearRememberedLogin();
    return null;
  }
  try {
    const secret = b64ToBytes(secretRaw);
    if (secret.length !== 32) throw new Error('bad key');
    let plain: Uint8Array;
    if (stored.alg === 'AES-GCM') {
      if (!crypto.subtle) throw new Error('subtle unavailable');
      plain = await decryptAesGcm(secret, stored);
    } else {
      plain = decryptFallback(secret, stored);
    }
    const credentials = parseCredentials(plain);
    if (!credentials) throw new Error('bad payload');
    return credentials;
  } catch {
    clearRememberedLogin();
    return null;
  }
}
