const SERVICE_ID = String(import.meta.env.VITE_EMAILJS_SERVICE_ID ?? '').trim();
const TEMPLATE_ID = String(import.meta.env.VITE_EMAILJS_TEMPLATE_ID ?? '').trim();
const PUBLIC_KEY = String(import.meta.env.VITE_EMAILJS_PUBLIC_KEY ?? '').trim();

export function isRecoveryEmailConfigured(): boolean {
  return Boolean(SERVICE_ID && TEMPLATE_ID && PUBLIC_KEY);
}

export async function sendRecoveryCodesEmail(
  email: string,
  name: string,
  codes: string[],
): Promise<boolean> {
  if (!isRecoveryEmailConfigured()) return false;
  try {
    const response = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        service_id: SERVICE_ID,
        template_id: TEMPLATE_ID,
        user_id: PUBLIC_KEY,
        template_params: {
          to_email: email,
          to_name: name,
          app_name: 'DeAl',
          codes: codes.join('\n'),
          message: 'Keep these one-time recovery codes private. Each code can be used once to set a new password.',
        },
      }),
    });
    return response.ok;
  } catch {
    return false;
  }
}
