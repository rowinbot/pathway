export interface Player {
  id: string;
  nickname: string;
}

/**
 * Private player session payload returned only to the owning client.
 * Never broadcast `token` to other players or include it in party/match state.
 */
export interface AuthenticatedPlayer extends Player {
  token: string;
}

export const NICKNAME_MIN_LENGTH = 3;
export const NICKNAME_MAX_LENGTH = 24;
export const NICKNAME_REGEX = /^[a-zA-Z0-9_]{3,24}$/;

export function isValidNickname(value: unknown): value is string {
  return typeof value === "string" && NICKNAME_REGEX.test(value);
}
