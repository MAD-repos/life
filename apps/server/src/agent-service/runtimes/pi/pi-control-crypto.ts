import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
} from "node:crypto";
import { sameSecret } from "../../../core/hash";
import type { SendFacts } from "../send-guard";

// Authenticated, diskless in-band control framing between `pi-main-tools.ts` (host) and `pi-extension.ts` (child):
// AES-256-GCM for host -> child grant payloads and HMAC-SHA256 for child -> host acknowledgements, keyed by a
// per-process 256-bit secret stripped from `process.env` and Bash children.

type PiControlPayload =
  | {
      agentToolConnection: { key: string; url: string };
      facts: SendFacts;
      nonce: string;
      op: "attach";
      reads?: { key: string; url: string };
    }
  | {
      nonce: string;
      op: "clear";
    };

interface PiControlAckBody {
  error?: string;
  nonce: string;
  ok: boolean;
  servers: string[];
}

interface PiControlAck extends PiControlAckBody {
  hmac: string;
  type: "life_control_ack";
}

const IV_BYTES = 12;
const KEY_BYTES = 32;
const SEALED_PARTS = 3;
const TAG_BYTES = 16;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

const isEndpoint = (v: unknown): v is { key: string; url: string } =>
  isRecord(v) && typeof v.key === "string" && typeof v.url === "string";

const isSendFacts = (v: unknown): v is SendFacts =>
  isRecord(v) &&
  Array.isArray(v.ownAddresses) &&
  v.ownAddresses.every((a) => typeof a === "string");

const keyBufferOf = (keyHex: string): Buffer => {
  const buf = Buffer.from(keyHex, "hex");
  if (buf.length !== KEY_BYTES) {
    throw new Error("Invalid Pi control key length");
  }
  return buf;
};

const canonicalAckOf = (body: PiControlAckBody): string =>
  JSON.stringify({
    error: body.error ?? "",
    nonce: body.nonce,
    ok: body.ok,
    servers: body.servers,
  });

/** Encrypts and authenticates a host -> child control payload with AES-256-GCM (command name as AAD). */
const sealControlPayload = (
  keyHex: string,
  cmd: string,
  payload: PiControlPayload
): string => {
  const key = keyBufferOf(keyHex);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(cmd, "utf8"));
  const ct = Buffer.concat([
    cipher.update(JSON.stringify(payload), "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${ct.toString("base64url")}.${tag.toString("base64url")}`;
};

const parseControlPayload = (parsed: unknown): PiControlPayload | undefined => {
  if (!isRecord(parsed) || typeof parsed.nonce !== "string") {
    return undefined;
  }
  if (parsed.nonce.length === 0) {
    return undefined;
  }
  if (parsed.op === "clear") {
    return { nonce: parsed.nonce, op: "clear" };
  }
  if (
    parsed.op === "attach" &&
    isEndpoint(parsed.agentToolConnection) &&
    isSendFacts(parsed.facts)
  ) {
    const reads = isEndpoint(parsed.reads) ? parsed.reads : undefined;
    return {
      agentToolConnection: parsed.agentToolConnection,
      facts: parsed.facts,
      nonce: parsed.nonce,
      op: "attach",
      ...(reads === undefined ? {} : { reads }),
    };
  }
  return undefined;
};

/** Decrypts and verifies a host -> child control payload; returns undefined on any format or auth failure. */
const openControlPayload = (
  keyHex: string,
  cmd: string,
  sealed: string
): PiControlPayload | undefined => {
  try {
    const parts = sealed.trim().split(".");
    if (parts.length !== SEALED_PARTS) {
      return undefined;
    }
    const [ivPart, ctPart, tagPart] = parts;
    const iv = Buffer.from(ivPart ?? "", "base64url");
    const ct = Buffer.from(ctPart ?? "", "base64url");
    const tag = Buffer.from(tagPart ?? "", "base64url");
    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
      return undefined;
    }
    const decipher = createDecipheriv("aes-256-gcm", keyBufferOf(keyHex), iv);
    decipher.setAAD(Buffer.from(cmd, "utf8"));
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([
      decipher.update(ct),
      decipher.final(),
    ]).toString("utf8");
    return parseControlPayload(JSON.parse(plain));
  } catch {
    return undefined;
  }
};

/** Signs a child -> host control acknowledgement with HMAC-SHA256. */
const signControlAck = (
  keyHex: string,
  body: PiControlAckBody
): PiControlAck => {
  const hmac = createHmac("sha256", keyBufferOf(keyHex))
    .update(canonicalAckOf(body))
    .digest("hex");
  return { ...body, hmac, type: "life_control_ack" };
};

const isStringArray = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((s) => typeof s === "string");

/** Verifies an incoming `life_control_ack` line with constant-time HMAC comparison. */
const verifyControlAck = (
  keyHex: string,
  raw: unknown
): PiControlAck | undefined => {
  if (!isRecord(raw) || raw.type !== "life_control_ack") {
    return undefined;
  }
  const { error, hmac, nonce, ok, servers } = raw;
  if (
    typeof nonce !== "string" ||
    typeof ok !== "boolean" ||
    !isStringArray(servers) ||
    typeof hmac !== "string" ||
    (error !== undefined && typeof error !== "string")
  ) {
    return undefined;
  }
  try {
    const body: PiControlAckBody = {
      ...(error === undefined ? {} : { error }),
      nonce,
      ok,
      servers,
    };
    const expected = createHmac("sha256", keyBufferOf(keyHex))
      .update(canonicalAckOf(body))
      .digest("hex");
    if (sameSecret(hmac, expected)) {
      return { ...body, hmac, type: "life_control_ack" };
    }
    return undefined;
  } catch {
    return undefined;
  }
};

export type { PiControlAck, PiControlAckBody, PiControlPayload };
export {
  openControlPayload,
  sealControlPayload,
  signControlAck,
  verifyControlAck,
};
