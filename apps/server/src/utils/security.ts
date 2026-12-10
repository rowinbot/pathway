import crypto from "crypto";
import {
  isMatchCodeValid,
  isValidBoardCoord,
  isValidNickname,
  PartyNewMatchMode,
} from "game-logic";

const CODE_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const TOKEN_BYTES = 32;

export function generateSecureToken(): string {
  return crypto.randomBytes(TOKEN_BYTES).toString("hex");
}

export function timingSafeTokenEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function generateSecureCode(prefix: "P" | "M", length = 4): string {
  let code = "";
  for (let i = 0; i < length; i++) {
    code += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
  }
  return `${prefix}-${code}`;
}

export function normalizePartyCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toUpperCase();
  return isMatchCodeValid(normalized) ? normalized : null;
}

export function validateNickname(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return isValidNickname(trimmed) ? trimmed : null;
}

export function isValidMovementPayload(
  value: unknown
): value is { row: number; col: number } {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    isValidBoardCoord(candidate.row) && isValidBoardCoord(candidate.col)
  );
}

const VALID_NEW_MATCH_MODES = new Set<string>(
  Object.values(PartyNewMatchMode)
);

export function isValidNewMatchMode(
  value: unknown
): value is PartyNewMatchMode {
  return typeof value === "string" && VALID_NEW_MATCH_MODES.has(value);
}

export function sanitizeForLog(value: unknown, maxLength = 64): string {
  if (typeof value !== "string") return "<invalid>";
  return value
    .replace(/[\r\n\t\x00-\x1f\x7f]/g, "")
    .slice(0, maxLength);
}

export function getAllowedOrigins(): string[] {
  const raw = process.env.WEB_HOST?.trim();
  if (raw) {
    return raw
      .split(",")
      .map((origin) => origin.trim().replace(/\/+$/, ""))
      .filter((origin) => origin.length > 0);
  }

  if (process.env.NODE_ENV === "production") {
    console.warn(
      "[security] WEB_HOST is not configured in production; CORS will reject all browser origins."
    );
    return [];
  }

  return ["http://localhost:3000"];
}

export function parseTrustProxy(): boolean | number {
  const raw = process.env.TRUST_PROXY?.trim();
  if (!raw) {
    return process.env.NODE_ENV === "production" ? 1 : false;
  }
  if (raw === "true") return true;
  if (raw === "false") return false;
  const parsed = Number.parseInt(raw, 10);
  return Number.isNaN(parsed) || parsed < 0 ? 1 : parsed;
}
