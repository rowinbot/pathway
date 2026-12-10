import { Player } from "@/interfaces/player";
import {
  generateSecureToken,
  timingSafeTokenEqual,
  validateNickname,
} from "@/utils/security";
import {
  AuthenticatedPlayer,
  NICKNAME_MAX_LENGTH,
  NICKNAME_MIN_LENGTH,
} from "game-logic";
import { v4 as uuid } from "uuid";
import {
  uniqueNamesGenerator,
  adjectives,
  animals,
} from "unique-names-generator";

interface PlayerRecord {
  player: Player;
  token: string;
  lastSeenAt: number;
}

const MAX_PLAYERS = 50_000;
const PLAYER_IDLE_TTL_MS = 24 * 60 * 60 * 1000;

const idToPlayer = new Map<string, PlayerRecord>();

export function createPlayer(nickname?: string): AuthenticatedPlayer | null {
  const now = Date.now();

  if (idToPlayer.size >= MAX_PLAYERS) {
    cleanupStalePlayers(now);
    if (idToPlayer.size >= MAX_PLAYERS) {
      return null;
    }
  }

  const id = uuid();
  const token = generateSecureToken();
  const validatedNickname = nickname ? validateNickname(nickname) : null;

  const player: Player = {
    id,
    nickname: validatedNickname ?? getRandomName(),
  };

  idToPlayer.set(id, {
    player,
    token,
    lastSeenAt: now,
  });

  return {
    ...player,
    token,
  };
}

export function authenticatePlayer(
  id: string | undefined,
  token: string | undefined
): Player | null {
  const record = getVerifiedPlayerRecord(id, token);
  if (!record) return null;
  return { ...record.player };
}

export function getAuthenticatedPlayer(
  id: string | undefined,
  token: string | undefined
): AuthenticatedPlayer | null {
  const record = getVerifiedPlayerRecord(id, token);
  if (!record) return null;
  return {
    ...record.player,
    token: record.token,
  };
}

export function updatePlayer(
  id: string,
  newFields: { nickname: string }
): Player | null {
  const record = idToPlayer.get(id);
  if (!record) {
    return null;
  }

  const validNickname = validateNickname(newFields.nickname);
  if (!validNickname) {
    return null;
  }

  record.player = {
    ...record.player,
    nickname: validNickname,
  };
  record.lastSeenAt = Date.now();

  return { ...record.player };
}

export function playerExists(id: string): boolean {
  return idToPlayer.has(id);
}

export function getPlayer(id: string): Player | null {
  const record = idToPlayer.get(id);
  return record ? { ...record.player } : null;
}

export function cleanupStalePlayers(now = Date.now()): number {
  let removed = 0;
  for (const [id, record] of idToPlayer.entries()) {
    if (now - record.lastSeenAt > PLAYER_IDLE_TTL_MS) {
      idToPlayer.delete(id);
      removed++;
    }
  }
  return removed;
}

export function resetPlayerStore(): void {
  idToPlayer.clear();
}

function getVerifiedPlayerRecord(
  id: string | undefined,
  token: string | undefined
): PlayerRecord | null {
  if (typeof id !== "string" || typeof token !== "string") {
    return null;
  }
  if (!id || !token) {
    return null;
  }

  const record = idToPlayer.get(id);
  if (!record) {
    return null;
  }

  if (!timingSafeTokenEqual(record.token, token)) {
    return null;
  }

  record.lastSeenAt = Date.now();
  return record;
}

/**
 * Generates random names matching NICKNAME_REGEX, e.g. big_donkey
 */
const getRandomName = (): string => {
  const raw = uniqueNamesGenerator({ dictionaries: [adjectives, animals] });
  const sanitized = raw
    .replace(/[^a-zA-Z0-9_]/g, "_")
    .slice(0, NICKNAME_MAX_LENGTH);

  if (sanitized.length >= NICKNAME_MIN_LENGTH) {
    return sanitized;
  }

  return "player_" + sanitized;
};
