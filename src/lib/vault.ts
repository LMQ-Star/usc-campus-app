import type { AppState } from '../types';

export const VAULT_PBKDF2_ITERATIONS = 210_000;
const VAULT_ALG = 'PBKDF2-SHA256+AES-256-GCM' as const;
const VAULT_AAD = new TextEncoder().encode('usc-campus-vault-v1');

export interface EncryptedVaultEnvelope {
  v: 1;
  alg: typeof VAULT_ALG;
  iter: number;
  salt: string;
  iv: string;
  ct: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function requireSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('当前运行环境缺少 WebCrypto 加密支持，请在 HTTPS 或 App 内使用');
  }
  return subtle;
}

async function deriveAesKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number,
  usages: KeyUsage[]
): Promise<CryptoKey> {
  const subtle = requireSubtle();
  const keyMaterial = await subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt.buffer as ArrayBuffer,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    usages
  );
}

/** Encrypt plaintext string with PBKDF2-SHA256 + AES-256-GCM. */
export async function encryptVaultPayload(
  plaintext: string,
  passphrase: string,
  iterations = VAULT_PBKDF2_ITERATIONS
): Promise<EncryptedVaultEnvelope> {
  if (!passphrase) {
    throw new Error('加密口令不能为空');
  }
  const subtle = requireSubtle();
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt, iterations, ['encrypt']);
  const cipherBuf = await subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: iv.buffer as ArrayBuffer,
      additionalData: VAULT_AAD.buffer as ArrayBuffer,
    },
    key,
    new TextEncoder().encode(plaintext)
  );
  return {
    v: 1,
    alg: VAULT_ALG,
    iter: iterations,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(cipherBuf)),
  };
}

/** Validate and parse an encrypted vault envelope from an object or JSON string. */
export function parseEncryptedVault(raw: unknown): EncryptedVaultEnvelope | null {
  let obj: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed.startsWith('{')) return null;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== 'object') return null;
  const candidate = obj as Record<string, unknown>;
  if (
    candidate.v !== 1 ||
    candidate.alg !== VAULT_ALG ||
    typeof candidate.iter !== 'number' ||
    !Number.isInteger(candidate.iter) ||
    candidate.iter < 100_000 ||
    candidate.iter > 2_000_000 ||
    typeof candidate.salt !== 'string' ||
    typeof candidate.iv !== 'string' ||
    typeof candidate.ct !== 'string'
  ) {
    return null;
  }
  return obj as EncryptedVaultEnvelope;
}

/** Check whether a value is a valid EncryptedVaultEnvelope (object or JSON string). */
export function isEncryptedVault(raw: unknown): boolean {
  return parseEncryptedVault(raw) !== null;
}

/** Decrypt an EncryptedVaultEnvelope using the user passphrase. */
export async function decryptVaultPayload(
  rawOrEnvelope: EncryptedVaultEnvelope | string,
  passphrase: string
): Promise<string> {
  if (!passphrase) {
    throw new Error('请输入解锁口令');
  }
  const envelope = parseEncryptedVault(rawOrEnvelope);
  if (!envelope) {
    throw new Error('加密数据格式无效或已被篡改');
  }
  const subtle = requireSubtle();
  try {
    const salt = base64ToBytes(envelope.salt);
    const iv = base64ToBytes(envelope.iv);
    const ct = base64ToBytes(envelope.ct);
    if (salt.length !== 16 || iv.length !== 12 || ct.length <= 16) {
      throw new Error('Invalid ciphertext parameters');
    }
    const key = await deriveAesKey(passphrase, salt, envelope.iter, ['decrypt']);
    const plainBuf = await subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: iv.buffer as ArrayBuffer,
        additionalData: VAULT_AAD.buffer as ArrayBuffer,
      },
      key,
      ct.buffer as ArrayBuffer
    );
    return new TextDecoder().decode(plainBuf);
  } catch {
    throw new Error('解锁口令错误或密文已损坏');
  }
}

/** Strip sensitive credentials, tokens, and phone/UID from plain JSON exports. */
export function sanitizeStateForPlainBackup(state: AppState): AppState {
  return {
    ...state,
    endpoints: {
      ...state.endpoints,
      laundryToken: '',
      librarySeatToken: '',
      proxyKey: '',
      life798: {
        ...state.endpoints.life798,
        token: '',
        uid: '',
        phone: '',
      },
    },
  };
}

/** Mask tokens, phone numbers, or UIDs before showing them in UI fields/badges. */
export function maskSecret(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 6) return '*'.repeat(trimmed.length);
  return `${trimmed.slice(0, 3)}****${trimmed.slice(-3)}`;
}
