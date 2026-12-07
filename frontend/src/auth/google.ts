import type { GooglePayload } from './types';

interface GoogleCredentialResponse {
  credential?: string;
  select_by?: string;
}

interface GoogleIdentityApi {
  initialize(options: {
    client_id: string;
    callback: (response: GoogleCredentialResponse) => void;
    ux_mode?: 'popup' | 'redirect';
    auto_select?: boolean;
    cancel_on_tap_outside?: boolean;
  }): void;
  renderButton(parent: HTMLElement, options: Record<string, unknown>): void;
  disableAutoSelect?(): void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: GoogleIdentityApi;
      };
    };
  }
}

export const GOOGLE_CLIENT_ID = String(import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '').trim();

export function isGoogleConfigured(): boolean {
  return GOOGLE_CLIENT_ID.length > 0;
}

let scriptPromise: Promise<void> | null = null;

export function loadGoogleIdentity(): Promise<void> {
  if (window.google?.accounts?.id) return Promise.resolve();
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-deal-google]');
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Google sign-in could not load.')), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.dataset.dealGoogle = 'true';
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Google sign-in could not load. Check your connection and try again.'));
    document.head.appendChild(script);
  });
  return scriptPromise;
}

function base64UrlDecode(value: string): string {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padding = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  const binary = atob(normalized + padding);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new TextDecoder().decode(bytes);
}

export function decodeGoogleCredential(credential: string): GooglePayload & { aud?: string; exp?: number } {
  const parts = credential.split('.');
  if (parts.length !== 3) throw new Error('Google returned an unreadable sign-in token.');
  const payload = JSON.parse(base64UrlDecode(parts[1])) as GooglePayload & { aud?: string; exp?: number };
  if (!payload.sub || !payload.email) throw new Error('Google did not share an email address.');
  if (payload.exp && payload.exp * 1000 < Date.now()) throw new Error('The Google sign-in token expired. Try again.');
  if (GOOGLE_CLIENT_ID && payload.aud && payload.aud !== GOOGLE_CLIENT_ID) {
    throw new Error('This Google token belongs to a different app.');
  }
  return payload;
}

export async function renderGoogleButton(
  container: HTMLElement,
  onCredential: (credential: string) => void,
): Promise<boolean> {
  if (!isGoogleConfigured()) return false;
  await loadGoogleIdentity();
  const api = window.google?.accounts?.id;
  if (!api) return false;
  api.initialize({
    client_id: GOOGLE_CLIENT_ID,
    ux_mode: 'popup',
    cancel_on_tap_outside: true,
    callback: (response) => {
      if (response.credential) onCredential(response.credential);
    },
  });
  api.renderButton(container, {
    type: 'standard',
    theme: 'outline',
    size: 'large',
    shape: 'pill',
    text: 'continue_with',
    logo_alignment: 'left',
    width: 320,
  });
  return true;
}
