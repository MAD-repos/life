// Web Push for the install page (copied beside the page's server, `ota-server.ts`): his iPhone's Home Screen copy of the
// page subscribes, and the server tells it when a new build is up. Privacy: what leaves the Mac is one message per new
// build to the push service his phone named in its subscription (Apple's, `web.push.apple.com`): the build number and
// how many changes it has, encrypted end to end to his phone (RFC 8291), so the service sees only when and how much.
// Off: turn notifications off on the page, or remove `push-subscriptions.json`. Standalone: Web Crypto only.

interface PushSubscriptionJson {
  endpoint: string;
  keys: { auth: string; p256dh: string };
}

interface VapidKeys {
  privateJwk: JsonWebKey;
  /** The uncompressed P-256 point, base64url: the page's `applicationServerKey`. */
  publicKey: string;
}

/** What one push asks of its service: where, which headers, which bytes. Pure data, sent by the caller. */
interface PushRequest {
  body: Uint8Array<ArrayBuffer>;
  endpoint: string;
  headers: Record<string, string>;
}

const RECORD_SIZE = 4096;
const SALT_BYTES = 16;
const KEY_BYTES = 16;
const NONCE_BYTES = 12;
const IKM_BYTES = 32;
const POINT_BYTES = 65;
const BITS_PER_BYTE = 8;
const VAPID_TTL_S = 43_200;
const PUSH_TTL_S = 86_400;
const MS_PER_S = 1000;
/** RFC 8188: the record size field's length. */
const RECORD_SIZE_BYTES = 4;
/** RFC 8188: the last record's padding delimiter. */
const LAST_RECORD = 2;

const text = new TextEncoder();

const base64UrlOf = (bytes: Uint8Array): string =>
  Buffer.from(bytes).toString("base64url");

const bytesOfBase64Url = (value: string): Uint8Array<ArrayBuffer> =>
  new Uint8Array(Buffer.from(value, "base64url"));

const concat = (...parts: Uint8Array[]): Uint8Array<ArrayBuffer> => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

const hkdf = async (
  salt: Uint8Array<ArrayBuffer>,
  ikm: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  bytes: number
): Promise<Uint8Array<ArrayBuffer>> => {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, [
    "deriveBits",
  ]);
  return new Uint8Array(
    await crypto.subtle.deriveBits(
      { hash: "SHA-256", info, name: "HKDF", salt },
      key,
      bytes * BITS_PER_BYTE
    )
  );
};

/** A new VAPID key pair, made once and kept by the server (`push-keys.json`, owner-only). */
const newVapidKeys = async (): Promise<VapidKeys> => {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"]
  );
  const raw = new Uint8Array(
    await crypto.subtle.exportKey("raw", pair.publicKey)
  );
  return {
    privateJwk: await crypto.subtle.exportKey("jwk", pair.privateKey),
    publicKey: base64UrlOf(raw),
  };
};

/** The VAPID header (RFC 8292) for one push service: a 12-hour ES256 token naming the page as its sender. */
const vapidAuthorizationOf = async (
  endpoint: string,
  keys: VapidKeys,
  subject: string,
  nowMs: number
): Promise<string> => {
  const header = base64UrlOf(
    text.encode(JSON.stringify({ alg: "ES256", typ: "JWT" }))
  );
  const claims = base64UrlOf(
    text.encode(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: Math.floor(nowMs / MS_PER_S) + VAPID_TTL_S,
        sub: subject,
      })
    )
  );
  const key = await crypto.subtle.importKey(
    "jwk",
    keys.privateJwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"]
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign(
      { hash: "SHA-256", name: "ECDSA" },
      key,
      text.encode(`${header}.${claims}`)
    )
  );
  return `vapid t=${header}.${claims}.${base64UrlOf(signature)}, k=${keys.publicKey}`;
};

/** `message` encrypted for one subscription (RFC 8291, `aes128gcm`), with a fresh key and salt each time. */
/** A fresh local ECDH key pair's public point and the secret it shares with the phone's key (RFC 8291). */
const sharedSecretOf = async (
  phonePublic: Uint8Array<ArrayBuffer>
): Promise<{
  localPublic: Uint8Array<ArrayBuffer>;
  shared: Uint8Array<ArrayBuffer>;
}> => {
  const local = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"]
  );
  const localPublic = new Uint8Array(
    await crypto.subtle.exportKey("raw", local.publicKey)
  );
  const phoneKey = await crypto.subtle.importKey(
    "raw",
    phonePublic,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    []
  );
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "ECDH", public: phoneKey },
      local.privateKey,
      IKM_BYTES * BITS_PER_BYTE
    )
  );
  return { localPublic, shared };
};

/** `message` encrypted for one subscription (RFC 8291, `aes128gcm`), with a fresh key and salt each time. */
const encryptPushMessage = async (
  message: string,
  subscription: PushSubscriptionJson
): Promise<Uint8Array<ArrayBuffer>> => {
  const phonePublic = bytesOfBase64Url(subscription.keys.p256dh);
  const authSecret = bytesOfBase64Url(subscription.keys.auth);
  const { localPublic, shared } = await sharedSecretOf(phonePublic);
  const ikm = await hkdf(
    authSecret,
    shared,
    concat(text.encode("WebPush: info\0"), phonePublic, localPublic),
    IKM_BYTES
  );
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const cek = await hkdf(
    salt,
    ikm,
    text.encode("Content-Encoding: aes128gcm\0"),
    KEY_BYTES
  );
  const nonce = await hkdf(
    salt,
    ikm,
    text.encode("Content-Encoding: nonce\0"),
    NONCE_BYTES
  );
  const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, [
    "encrypt",
  ]);
  const sealed = new Uint8Array(
    await crypto.subtle.encrypt(
      { iv: nonce, name: "AES-GCM" },
      aes,
      concat(text.encode(message), new Uint8Array([LAST_RECORD]))
    )
  );
  const recordSize = new Uint8Array(RECORD_SIZE_BYTES);
  new DataView(recordSize.buffer).setUint32(0, RECORD_SIZE);
  return concat(
    salt,
    recordSize,
    new Uint8Array([localPublic.length]),
    localPublic,
    sealed
  );
};

/** One push's request: the encrypted message and its VAPID header, for the subscription's own service. */
const pushRequestOf = async (
  message: string,
  subscription: PushSubscriptionJson,
  keys: VapidKeys,
  subject: string,
  nowMs: number = Date.now()
): Promise<PushRequest> => ({
  body: await encryptPushMessage(message, subscription),
  endpoint: subscription.endpoint,
  headers: {
    authorization: await vapidAuthorizationOf(
      subscription.endpoint,
      keys,
      subject,
      nowMs
    ),
    "content-encoding": "aes128gcm",
    "content-type": "application/octet-stream",
    ttl: String(PUSH_TTL_S),
    urgency: "normal",
  },
});

/** Whether a subscription's keys are shaped like a browser's: an auth secret and a P-256 point. */
const hasPushKeys = (keys: unknown): boolean =>
  typeof keys === "object" &&
  keys !== null &&
  "auth" in keys &&
  typeof keys.auth === "string" &&
  "p256dh" in keys &&
  typeof keys.p256dh === "string" &&
  bytesOfBase64Url(keys.p256dh).length === POINT_BYTES;

/** The one push service a subscription may name: Apple's, the only one an iPhone's Home Screen page uses. */
const APPLE_PUSH_ORIGIN = "https://web.push.apple.com";

const isApplePushEndpoint = (endpoint: string): boolean =>
  URL.canParse(endpoint) && new URL(endpoint).origin === APPLE_PUSH_ORIGIN;

/** Whether a subscription is shaped like one an iPhone gives: an endpoint on Apple's push service and both keys. */
const isPushSubscription = (value: unknown): value is PushSubscriptionJson =>
  typeof value === "object" &&
  value !== null &&
  "endpoint" in value &&
  typeof value.endpoint === "string" &&
  isApplePushEndpoint(value.endpoint) &&
  "keys" in value &&
  hasPushKeys(value.keys);

export type { PushRequest, PushSubscriptionJson, VapidKeys };
export {
  base64UrlOf,
  bytesOfBase64Url,
  encryptPushMessage,
  isPushSubscription,
  newVapidKeys,
  pushRequestOf,
};
