import { PASSWORD_ITERATIONS } from './types';

const encoder = new TextEncoder();
const RECOVERY_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export function randomBase64(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return toBase64(bytes);
}

export function randomId(prefix: string): string {
  const id = typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : randomBase64(16).replace(/[^a-z0-9]/gi, '');
  return `${prefix}_${id}`;
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function derivePasswordHash(
  password: string,
  salt: string,
  iterations = PASSWORD_ITERATIONS,
): Promise<string> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: fromBase64(salt), iterations, hash: 'SHA-256' },
    key,
    256,
  );
  return toBase64(new Uint8Array(bits));
}

export async function hashPassword(password: string, salt = randomBase64(16), iterations = PASSWORD_ITERATIONS) {
  return { salt, iterations, passwordHash: await derivePasswordHash(password, salt, iterations) };
}

function constantTimeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

export async function verifyPasswordHash(
  password: string,
  salt: string,
  expectedHash: string,
  iterations = PASSWORD_ITERATIONS,
): Promise<boolean> {
  const derived = await derivePasswordHash(password, salt, iterations);
  return constantTimeEqual(derived, expectedHash);
}

export function normalizeRecoveryCode(code: string): string {
  return code.replace(/[^a-z0-9]/gi, '').toUpperCase();
}

export async function hashRecoveryCode(code: string, salt: string): Promise<string> {
  return sha256Hex(`${salt}:${normalizeRecoveryCode(code)}`);
}

export function generateRecoveryCodes(count = 8): string[] {
  const codes: string[] = [];
  const random = new Uint8Array(count * 8);
  crypto.getRandomValues(random);
  for (let index = 0; index < count; index += 1) {
    let code = '';
    for (let offset = 0; offset < 8; offset += 1) {
      code += RECOVERY_ALPHABET[random[index * 8 + offset] % RECOVERY_ALPHABET.length];
    }
    codes.push(`${code.slice(0, 4)}-${code.slice(4)}`);
  }
  return codes;
}

export function passwordProblem(password: string): string | null {
  if (password.length < 8) return 'Use at least 8 characters.';
  if (!/[a-z]/i.test(password)) return 'Add at least one letter.';
  if (!/\d/.test(password)) return 'Add at least one number.';
  return null;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
}
