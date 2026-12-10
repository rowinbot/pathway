import crypto from "crypto";
import { Match, MatchPlayer, PartyJoinStatus, Player, TeamI } from "game-logic";
import { Party, PartyNewMatchMode } from "game-logic/party";
import { generateSecureCode } from "@/utils/security";
import {
  createMatch,
  deleteMatch,
  getMatchByCode,
  getMatchPlayer,
  newMatchPlayerObj,
} from "./match.service";
import { getPlayer } from "./player.service";

const MAX_PARTIES = 5_000;
const MAX_PLAYERS_PER_MATCH = 12;
const MAX_HISTORICAL_MATCHES_PER_PARTY = 20;
const PARTY_IDLE_TTL_MS = 2 * 60 * 60 * 1000;

const codeToParty = new Map<Party["code"], Party>();
const partyLastActivity = new Map<Party["code"], number>();

export function createParty(owner: Player): Party | null {
  const now = Date.now();
  if (codeToParty.size >= MAX_PARTIES) {
    cleanupStaleParties(now);
    if (codeToParty.size >= MAX_PARTIES) {
      return null;
    }
  }

  const partyCode = generateUniquePartyCode();
  if (!partyCode) {
    return null;
  }

  const publicOwner: Player = {
    id: owner.id,
    nickname: owner.nickname,
  };

  const match = createMatch({
    ...publicOwner,
    team: TeamI.One,
    isOwner: true,
    isConnected: true,
  });

  if (!match) {
    return null;
  }

  const party: Party = {
    code: partyCode,
    matchesCodes: [match.code],
    ownerPlayerId: publicOwner.id,
    players: [publicOwner],
  };

  codeToParty.set(party.code, party);
  partyLastActivity.set(party.code, now);

  return party;
}

export function getPartyByCode(partyCode: string): Party | null {
  return codeToParty.get(partyCode) ?? null;
}

export function getPartyLastMatchCode(party: Party) {
  return party.matchesCodes[party.matchesCodes.length - 1];
}

export function getPartyLastMatch(partyCode: string): Match | null {
  const party = getPartyByCode(partyCode);
  if (!party) return null;

  return getMatchByCode(getPartyLastMatchCode(party));
}

export function getPartyActiveMatch(partyCode: string): Match | null {
  const lastMatch = getPartyLastMatch(partyCode);

  if (!lastMatch || lastMatch.winner !== null) return null;

  return lastMatch;
}

export function createNewPartyMatch(
  partyCode: string,
  owner: MatchPlayer,
  mode: PartyNewMatchMode
): Match | null {
  const party = getPartyByCode(partyCode);
  if (!party) return null;

  const activeMatchCode = getPartyLastMatchCode(party);
  const activeMatch = getMatchByCode(activeMatchCode);

  if (!activeMatch) {
    return null;
  }

  const newMatch = createMatch({ ...owner });
  if (!newMatch) {
    return null;
  }

  let nextPlayers = activeMatch.players.map((p) => ({ ...p }));

  if (mode === PartyNewMatchMode.SHUFFLE) {
    nextPlayers = shuffleMatchPlayerTeams(nextPlayers);
  }

  newMatch.players = nextPlayers;
  newMatch.config = { ...activeMatch.config };

  party.matchesCodes.push(newMatch.code);

  // Trim old match history from memory to prevent unbounded growth.
  while (party.matchesCodes.length > MAX_HISTORICAL_MATCHES_PER_PARTY) {
    const oldestCode = party.matchesCodes.shift();
    if (oldestCode) {
      deleteMatch(oldestCode);
    }
  }

  partyLastActivity.set(partyCode, Date.now());

  return newMatch;
}

export function shuffleMatchPlayerTeams(original: MatchPlayer[]) {
  const array = original.map((p) => ({ ...p }));
  let currentIndex = array.length;

  while (currentIndex > 1) {
    const randomIndex = crypto.randomInt(0, currentIndex);
    currentIndex--;

    [array[currentIndex].team, array[randomIndex].team] = [
      array[randomIndex].team,
      array[currentIndex].team,
    ];
  }

  return array;
}

export function joinParty(partyCode: string, player: Player): PartyJoinStatus {
  const party = getPartyByCode(partyCode);
  if (!party) return PartyJoinStatus.NOT_FOUND;

  const matchCode = getPartyLastMatchCode(party);
  const match = getMatchByCode(matchCode);

  if (!match) {
    return PartyJoinStatus.NOT_FOUND;
  }

  partyLastActivity.set(partyCode, Date.now());

  const matchPlayer = getMatchPlayer(matchCode, player.id);

  // Re-join
  if (matchPlayer) {
    return PartyJoinStatus.SUCCESS;
  }

  if (match.started && !matchPlayer) {
    return PartyJoinStatus.BUSY;
  }

  if (match.players.length < MAX_PLAYERS_PER_MATCH) {
    match.players.push(newMatchPlayerObj(player, match));
    return PartyJoinStatus.SUCCESS;
  }

  return PartyJoinStatus.FULL;
}

export function updatePartyPlayerConnected(
  partyCode: string,
  playerId: string,
  isConnected: boolean
) {
  const player = getPlayer(playerId);
  const party = getPartyByCode(partyCode);
  if (!player || !party) return null;

  partyLastActivity.set(partyCode, Date.now());

  party.players = party.players.filter((p) => p.id !== playerId);
  party.players.push(player);

  const activeMatchCode = getPartyLastMatchCode(party);
  const match = getMatchByCode(activeMatchCode);
  if (!match) return null;

  const matchPlayer = getMatchPlayer(activeMatchCode, playerId);

  if (!matchPlayer) return null;

  if (!match.started && !matchPlayer.isOwner && !isConnected) {
    // Remove player if match hasn't started yet and player is not the owner
    match.players = match.players.filter((p) => p.id !== playerId);
  } else {
    matchPlayer.isConnected = isConnected;
  }
}

export function cleanupStaleParties(now = Date.now()): number {
  let removed = 0;
  for (const [code, lastSeen] of partyLastActivity.entries()) {
    if (now - lastSeen > PARTY_IDLE_TTL_MS) {
      const party = codeToParty.get(code);
      if (party) {
        for (const matchCode of party.matchesCodes) {
          deleteMatch(matchCode);
        }
      }
      codeToParty.delete(code);
      partyLastActivity.delete(code);
      removed++;
    }
  }
  return removed;
}

export function resetPartyStore(): void {
  codeToParty.clear();
  partyLastActivity.clear();
}

// Utilities

function generateUniquePartyCode(): string | null {
  for (let attempt = 0; attempt < 16; attempt++) {
    const code = generateSecureCode("P", 4);
    if (!codeToParty.has(code)) {
      return code;
    }
  }
  return null;
}
