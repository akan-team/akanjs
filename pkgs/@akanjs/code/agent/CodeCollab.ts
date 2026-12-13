export interface EncryptedEnvelope {
  version: 1;
  alg: "AES-256-GCM";
  iv: string;
  ciphertext: string;
}

const toBase64Url = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64url");
const fromBase64Url = (value: string): Uint8Array<ArrayBuffer> => {
  const buf = Buffer.from(value, "base64url");
  const out = new Uint8Array(new ArrayBuffer(buf.byteLength));
  out.set(buf);
  return out;
};

export class CodeCollab {
  static generateKey(): string {
    const raw = new Uint8Array(32);
    crypto.getRandomValues(raw);
    return toBase64Url(raw);
  }

  static async encrypt(plaintext: string, base64UrlKey: string): Promise<EncryptedEnvelope> {
    const keyBytes = fromBase64Url(base64UrlKey);
    const key = await crypto.subtle.importKey("raw", keyBytes, { name: "AES-GCM" }, false, ["encrypt"]);
    const iv = new Uint8Array(new ArrayBuffer(12));
    crypto.getRandomValues(iv);
    const data = new TextEncoder().encode(plaintext);
    const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, data));
    return {
      version: 1,
      alg: "AES-256-GCM",
      iv: toBase64Url(iv),
      ciphertext: toBase64Url(encrypted),
    };
  }

  static async decrypt(envelope: EncryptedEnvelope, base64UrlKey: string): Promise<string> {
    const keyBytes = fromBase64Url(base64UrlKey);
    const key = await crypto.subtle.importKey("raw", keyBytes, { name: "AES-GCM" }, false, ["decrypt"]);
    const iv = fromBase64Url(envelope.iv);
    const ciphertext = fromBase64Url(envelope.ciphertext);
    const decrypted = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext);
    return new TextDecoder().decode(decrypted);
  }

  static buildShareLink(baseUrl: string, sessionId: string, base64UrlKey: string): string {
    const clean = baseUrl.replace(/\/$/, "");
    return `${clean}/collab/${encodeURIComponent(sessionId)}#k=${encodeURIComponent(base64UrlKey)}`;
  }

  static parseShareLink(link: string): { sessionId: string; key: string } | null {
    try {
      const url = new URL(link);
      const parts = url.pathname.split("/").filter(Boolean);
      const idx = parts.lastIndexOf("collab");
      const sessionId = idx >= 0 ? parts[idx + 1] : undefined;
      const hash = url.hash.replace(/^#/, "");
      const key = new URLSearchParams(hash).get("k");
      return sessionId && key ? { sessionId: decodeURIComponent(sessionId), key } : null;
    } catch {
      return null;
    }
  }
}
