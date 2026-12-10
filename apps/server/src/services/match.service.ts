import { Match, MatchPlayer } from "@/interfaces/match";
import { generateSecureCode } from "@/utils/security";
import type {
  Movement,
  Player,
  MatchPlayerHand,
  NewSequenceBounds,
  Card,
  MatchState,
} from "game-logic";
import {
  buildBoard,
  getMatchingHandCardIndexToPositionInBoard,
  CardNumber,
  DEFAULT_ROOM_CONFIG,
  getNextMatchTurnPlayerId,
  getMatchTeamsPlayers,
  TeamI,
  CARDS_PER_PLAYER,
  getCardsShuffled,
  cardIsJack,
  staticBoardRows,
  cardNumber,
  testNewSequencesForMovement,
  updateBoardStateFromNewSequences,
  updateTeamSequencesCountFromNewSequenceBounds,
  updatePlayersPositionsBasedOnTeams,
  isValidBoardCoord,
  isValidTeam,
} from "game-logic";
import { getPlayer } from "./player.service";

const MAX_MATCHES = 10_000;
const MATCH_IDLE_TTL_MS = 2 * 60 * 60 * 1000;

const codeToMatch = new Map<Match["code"], Match>();
const matchLastActivity = new Map<Match["code"], number>();

export function createMatch(owner: MatchPlayer): Match | null {
  const now = Date.now();
  if (codeToMatch.size >= MAX_MATCHES) {
    cleanupStaleMatches(now);
    if (codeToMatch.size >= MAX_MATCHES) {
      return null;
    }
  }

  const code = generateUniqueMatchCode();
  if (!code) {
    return null;
  }

  const match: Match = {
    code,
    started: false,
    owner,
    players: [owner],
    matchState: null,
    winner: null,
    config: { ...DEFAULT_ROOM_CONFIG },
  };

  codeToMatch.set(match.code, match);
  matchLastActivity.set(match.code, now);

  return match;
}

export function setMatchWinner(matchCode: string, winner: TeamI | null) {
  const match = getMatchByCode(matchCode);
  if (!match) return;

  match.winner = winner;
  matchLastActivity.set(matchCode, Date.now());
  return match;
}

export function deleteMatch(code: string) {
  codeToMatch.delete(code);
  matchLastActivity.delete(code);
}

export function testAndApplyMatchPlayerMovement(
  matchCode: string,
  playerId: string,
  movement: Pick<Movement, "row" | "col">
): {
  isMovementValid: boolean;
  newSequences: NewSequenceBounds[];
  card: Card | null;
  nextCard: Card | null;
} {
  const invalidResult = {
    isMovementValid: false,
    newSequences: [] as NewSequenceBounds[],
    card: null,
    nextCard: null,
  };

  if (!isValidBoardCoord(movement.row) || !isValidBoardCoord(movement.col)) {
    return invalidResult;
  }

  const match = getMatchByCode(matchCode);
  const matchState = match?.matchState;

  if (!matchState || match.winner !== null) {
    return invalidResult;
  }

  const matchPlayer = getMatchPlayer(matchCode, playerId);
  if (!matchPlayer) {
    return invalidResult;
  }

  const playerHand = matchState.playerHands[playerId];
  if (!playerHand) {
    return invalidResult;
  }

  if (matchState.currentTurn.turnPlayerId !== playerId) {
    return invalidResult;
  }

  const matchingCardI = getMatchingHandCardIndexToPositionInBoard(
    matchState.boardState,
    matchPlayer.team,
    playerHand,
    movement.row,
    movement.col
  );

  if (matchingCardI === null) {
    return invalidResult;
  }

  const card = playerHand.cards[matchingCardI];

  // Remove card from player's hand
  playerHand.cards.splice(matchingCardI, 1);

  // Add another card to player's hand
  const nextCard = getNextCardInDeck(matchState);

  if (nextCard) {
    playerHand.cards.push(nextCard);
  }

  const oneEyedJack = cardNumber(card) === CardNumber.SingleJack;
  const newSequences = oneEyedJack
    ? []
    : testNewSequencesForMovement(
        matchState.boardState,
        movement.row,
        movement.col,
        matchPlayer.team
      );

  const formedANewSequence = newSequences.length > 0;

  // Add card to board
  matchState.boardState[movement.row][movement.col] = {
    team: oneEyedJack ? null : matchPlayer.team,
    isPartOfASequence: formedANewSequence,
  };

  updateBoardStateFromNewSequences(matchState.boardState, newSequences);
  updateTeamSequencesCountFromNewSequenceBounds(
    matchState.teamSequenceCount,
    matchPlayer.team,
    newSequences
  );

  matchLastActivity.set(matchCode, Date.now());

  return {
    isMovementValid: true,
    newSequences,
    card,
    nextCard,
  };
}

export function nextMatchTurn(code: string) {
  const match = getMatchByCode(code);

  if (!match || !match.matchState) {
    throw new Error(`Couldn't find match with code "${code}"`);
  }

  const nextTurn = {
    turnPlayerId: getNextMatchTurnPlayerId(
      match.players.map((p) => p.id),
      match.matchState.currentTurn.turnPlayerId
    ),
    turnStartTime: Date.now(),
  };

  match.matchState.currentTurn = nextTurn;
  matchLastActivity.set(code, Date.now());

  return nextTurn;
}

export function getMatchByCode(code: string): Match | null {
  return codeToMatch.get(code) ?? null;
}

export function startMatch(matchCode: string): boolean {
  const match = getMatchByCode(matchCode);

  if (!match || match.started || match.winner !== null) {
    return false;
  }

  const cardsDeck = getCardsShuffled();
  const playerHands = {} as Record<string, MatchPlayerHand>;

  for (const player of match.players) {
    const cards: Card[] = [];

    for (let i = 0; i < CARDS_PER_PLAYER; i++) {
      const drawn = cardsDeck.pop();
      if (drawn) {
        cards.push(drawn);
      }
    }

    playerHands[player.id] = {
      cards,
    };
  }

  match.players = updatePlayersPositionsBasedOnTeams(match.players);
  match.started = true;
  match.matchState = {
    boardState: buildBoard(),
    playerHands,
    cardsDeck,
    currentTurn: {
      turnStartTime: Date.now(),
      turnPlayerId: match.players[0].id,
    },
    teamSequenceCount: {
      [TeamI.One]: 0,
      [TeamI.Two]: 0,
      [TeamI.Three]: 0,
    },
  };
  matchLastActivity.set(matchCode, Date.now());

  return true;
}

export function getMatchPlayer(matchCode: string, playerId: string) {
  const match = getMatchByCode(matchCode);

  if (!match) {
    return null;
  }

  const player = getPlayer(playerId);

  for (let i = 0; i < match.players.length; i++) {
    // Make sure that the nickname is up-to-date
    if (match.players[i].id === playerId) {
      match.players[i] = {
        ...match.players[i],
        nickname: player?.nickname ?? match.players[i].nickname,
      };

      return match.players[i];
    }
  }

  return null;
}

export function movePlayerToTeam(
  matchCode: string,
  playerId: string,
  team: TeamI
): boolean {
  if (!isValidTeam(team)) {
    return false;
  }

  const match = getMatchByCode(matchCode);

  if (!match || match.started || match.winner !== null) {
    return false;
  }

  const matchPlayer = getMatchPlayer(matchCode, playerId);

  if (!matchPlayer) {
    return false;
  }

  matchPlayer.team = team;
  matchLastActivity.set(matchCode, Date.now());
  return true;
}

export function cleanupStaleMatches(now = Date.now()): number {
  let removed = 0;
  for (const [code, lastSeen] of matchLastActivity.entries()) {
    if (now - lastSeen > MATCH_IDLE_TTL_MS) {
      codeToMatch.delete(code);
      matchLastActivity.delete(code);
      removed++;
    }
  }
  return removed;
}

export function resetMatchStore(): void {
  codeToMatch.clear();
  matchLastActivity.clear();
}

// Utilities

function generateUniqueMatchCode(): string | null {
  for (let attempt = 0; attempt < 16; attempt++) {
    const code = generateSecureCode("M", 4);
    if (!codeToMatch.has(code)) {
      return code;
    }
  }
  return null;
}

/**
 * Creates a new match player object.
 * If match is provided, it will assign the player to the team with the fewest players.
 * When match is not provided, the player is taken as the owner and assigned to `TeamI.One`.
 */
export function newMatchPlayerObj(player: Player, match?: Match): MatchPlayer {
  const matchPlayer: MatchPlayer = {
    id: player.id,
    nickname: player.nickname,
    isOwner: false,
    isConnected: false,
    team: TeamI.One,
  };

  if (!match) {
    matchPlayer.isOwner = true;
    return matchPlayer;
  }

  const teams = getMatchTeamsPlayers(match.players);

  for (let i = 0; i < teams.length; i++) {
    const team = teams[i];
    const fewestPlayersTeam = teams[matchPlayer.team];

    if (team.length < fewestPlayersTeam.length) {
      matchPlayer.team = i;
    }
  }

  return matchPlayer;
}

function getNextCardInDeck(matchState: MatchState): Card | null {
  while (matchState.cardsDeck.length > 0) {
    const nextCard = matchState.cardsDeck.pop();
    if (!nextCard) {
      return null;
    }

    if (cardIsJack(nextCard)) {
      return nextCard;
    }

    for (let row = 0; row < staticBoardRows.length; row++) {
      const rowCols = staticBoardRows[row];

      for (let col = 0; col < rowCols.length; col++) {
        const cardAtPos = rowCols[col];
        const isPositionFree = matchState.boardState[row][col].team === null;

        if (typeof cardAtPos === "symbol") continue;
        if (isPositionFree && cardAtPos.id === nextCard.id) return nextCard;
      }
    }
  }

  return null;
}
