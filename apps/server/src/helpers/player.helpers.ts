import {
  authenticatePlayer,
  getAuthenticatedPlayer,
  getPlayer,
} from "@/services/player.service";
import { getSingleHeaderValue } from "@/utils/misc";
import { Request, Response } from "express";
import { AuthenticatedPlayer, Player } from "game-logic";

export const PLAYER_ID_HEADER = "x-player-id";
export const PLAYER_TOKEN_HEADER = "x-player-token";

export function getCurrentPlayer(req: Request, res: Response): Player | null {
  if (typeof res.locals.playerId === "string") {
    return getPlayer(res.locals.playerId);
  }

  const playerId = getSingleHeaderValue(req.header(PLAYER_ID_HEADER));
  const token = getSingleHeaderValue(req.header(PLAYER_TOKEN_HEADER));

  return authenticatePlayer(playerId, token);
}

export function getCurrentAuthenticatedPlayer(
  req: Request
): AuthenticatedPlayer | null {
  const playerId = getSingleHeaderValue(req.header(PLAYER_ID_HEADER));
  const token = getSingleHeaderValue(req.header(PLAYER_TOKEN_HEADER));

  return getAuthenticatedPlayer(playerId, token);
}

export function authenticateSocketPlayer(
  playerId: string | undefined,
  token: string | undefined
): Player | null {
  return authenticatePlayer(playerId, token);
}
