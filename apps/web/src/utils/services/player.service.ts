import type { AuthenticatedPlayer, Player } from "game-logic";
import { ClientAPI, setClientDefaultHeader } from "@/utils/api";

const PLAYER_ID_LOCAL_STORAGE_KEY = "playerId";
const PLAYER_TOKEN_LOCAL_STORAGE_KEY = "playerToken";

export function getPlayerToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(PLAYER_TOKEN_LOCAL_STORAGE_KEY);
}

/**
 * Loads the player information from the server or creates a new authenticated session.
 */
export async function loadPlayer(): Promise<Player> {
  const { status, data } = await ClientAPI.get<AuthenticatedPlayer>(
    `/player/info`,
    {
      headers: {
        "x-player-id": localStorage.getItem(PLAYER_ID_LOCAL_STORAGE_KEY),
        "x-player-token": localStorage.getItem(PLAYER_TOKEN_LOCAL_STORAGE_KEY),
      },
    }
  );

  if (status !== 200 && status !== 201) {
    throw new Error("Failed to load player");
  }

  const { token, ...player } = data;

  localStorage.setItem(PLAYER_ID_LOCAL_STORAGE_KEY, player.id);
  localStorage.setItem(PLAYER_TOKEN_LOCAL_STORAGE_KEY, token);
  setClientDefaultHeader("x-player-id", player.id);
  setClientDefaultHeader("x-player-token", token);

  return player;
}

export async function updatePlayerInfo(
  partialPlayer: Partial<Omit<Player, "id">>
): Promise<Player> {
  const { status, data } = await ClientAPI.post<Player>(
    `/player/info`,
    partialPlayer,
    {
      headers: {
        "x-player-id": localStorage.getItem(PLAYER_ID_LOCAL_STORAGE_KEY),
        "x-player-token": localStorage.getItem(PLAYER_TOKEN_LOCAL_STORAGE_KEY),
      },
    }
  );

  if (status !== 201) {
    throw new Error("Failed to update player info");
  }

  return data;
}
