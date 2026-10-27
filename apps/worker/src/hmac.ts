const encoder = new TextEncoder();

function toHex(bytes: ArrayBuffer, length: number): string {
  return [...new Uint8Array(bytes)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, length);
}

/** HMAC-SHA-256 of `message` under `secret`, as lower-case hex, cut to `length` characters (max 64). */
export async function hmacHex(secret: string, message: string, length = 64): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return toHex(await crypto.subtle.sign('HMAC', key, encoder.encode(message)), length);
}

/** Plain SHA-256 as lower-case hex, cut to `length` characters (max 64). */
export async function sha256Hex(message: string, length = 64): Promise<string> {
  return toHex(await crypto.subtle.digest('SHA-256', encoder.encode(message)), length);
}
