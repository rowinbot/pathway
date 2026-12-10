import { BOARD_SIZE, BoardPosition, BoardState, HALF_BOARD } from "./board";
import {
  Card,
  CardNumber,
  cardIsJack,
  cardNumber,
  getCards,
  isEmptyCard,
  staticBoardRows,
} from "./cards";
import { TeamI, TeamPlayer, getTeamsPlayers } from "./team";

export interface Match {
  code: string;
  started: boolean;

  /**
   * Match admin. Can move players from teams and start match.
   */
  owner: MatchPlayer;
  winner: TeamI | null;

  players: MatchPlayer[];
  config: MatchConfig;

  /**
   * State of the match.
   * **Initialized** when match starts.
   */
  matchState: MatchState | null;
}

/**
 * These number of teams is pretty much static and will not change.
 * They're bound to the max number of players.
 *
 * Possible combinations:
 * - 1 * 1      (2 players)
 * - 1 * 1 * 1  (3 players)
 * - 2 * 2      (4 players)
 * - 3 * 3      (6 players)
 * - 2 * 2 * 2  (6 players)
 * - 4 * 4      (8 players)
 * - 3 * 3 * 3, (9 players)
 * - 4 * 4 * 4  (12 players)
 */

export interface MatchPlayer extends TeamPlayer {
  isOwner: boolean;

  /**
   * Whether the player is connected to the match (socket).
   */
  isConnected: boolean;
}

export interface MatchConfig {
  turnTimeLimitSeconds: number;
  maxPlayers: number;
  enableHints: boolean;
  enableRematch: boolean;
}

export interface MatchState {
  currentTurn: MatchCurrentTurn;
  boardState: BoardState;
  playerHands: Record<string, MatchPlayerHand>;
  teamSequenceCount: Record<TeamI, number>;
  cardsDeck: Card[];
}

export interface MatchCurrentTurn {
  turnStartTime: number;
  turnPlayerId: string;
}

export interface MatchPlayerHand {
  cards: Card[];
}

export interface Movement {
  playerId: string;
  row: number;
  col: number;
}

export interface MatchTeam {
  name: string;
  players: MatchPlayer[];
}

export interface NewSequenceBounds {
  startRow: number;
  endRow: number;
  startCol: number;
  endCol: number;
  sequencesCount: number;
}

// Utilities below 👇

const MATCH_CODE_REGEX = /^P-[0-9A-Z]{4}$/;

export function isValidBoardCoord(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value < BOARD_SIZE
  );
}

export const DEFAULT_ROOM_CONFIG: MatchConfig = {
  turnTimeLimitSeconds: 30,
  maxPlayers: 4,
  enableRematch: true,
  enableHints: true,
};

export const CARDS_TIL_SEQUENCE = 5;
export const MAX_CARDS_FROM_EXISTING_SEQUENCE = 1;

export const CARDS_PER_PLAYER = 7;
export const MAX_MATCH_TIME_SECONDS = 60 * 60; // 1 hour

export function isMatchCodeValid(code: string): boolean {
  return typeof code === "string" && MATCH_CODE_REGEX.test(code);
}

export function getMatchingPlayerHandCardIndexForCard(
  playerHand: MatchPlayerHand,
  matchingCard: Card
): number[] {
  let compatibleCardsIndexes: number[] = [];

  for (let i = 0; i < playerHand.cards.length; i++) {
    const card = playerHand.cards[i];

    if (card.id === matchingCard.id) {
      compatibleCardsIndexes.push(i);
    }

    if (cardIsJack(card)) compatibleCardsIndexes.push(i);
  }

  return compatibleCardsIndexes;
}

export function getCardAtPos(row: number, col: number): Card | null {
  if (!isValidBoardCoord(row) || !isValidBoardCoord(col)) return null;

  const cardAtPos = staticBoardRows[row][col];
  const isEmptyCard = typeof cardAtPos === "symbol";

  // Ignore movements to blank cards - blank corners
  if (isEmptyCard) return null;

  return cardAtPos;
}

export function testHandCardToPositionInBoard(
  boardState: BoardState,
  playerTeam: TeamI,
  playerHandCard: Card,
  row: number,
  col: number
): boolean {
  const cardAtPos = getCardAtPos(row, col);
  if (!cardAtPos) return false;

  const positionState = boardState[row][col];
  const isPositionFree = positionState.team === null;
  const isPartOfASequence = positionState.isPartOfASequence;
  const isPositionOccupiedByPlayerTeam = positionState.team === playerTeam;

  // If player has a card that matches the position and the position is free, pick it.
  if (cardAtPos.id === playerHandCard.id && isPositionFree) {
    return true;
  }

  // Otherwise, store the index of any joker card that matches the position to return it later.
  // But we'll still continue to loop to check for a direct card match.
  else if (
    cardNumber(playerHandCard) === CardNumber.DoubleJack &&
    isPositionFree
  ) {
    return true;
  } else if (
    cardNumber(playerHandCard) === CardNumber.SingleJack &&
    !isPositionFree &&
    !isPartOfASequence &&
    !isPositionOccupiedByPlayerTeam
  ) {
    return true;
  }

  return false;
}

export function getMatchingHandCardIndexToPositionInBoard(
  boardState: BoardState,
  playerTeam: TeamI,
  playerHand: MatchPlayerHand | null,
  row: number,
  col: number,
  ignoreJacks = false
): number | null {
  if (!playerHand) return null;

  const cardAtPos = getCardAtPos(row, col);
  if (!cardAtPos) return null;

  const compatibleCardsIndexes = getMatchingPlayerHandCardIndexForCard(
    playerHand,
    cardAtPos
  );

  if (compatibleCardsIndexes.length === 0) return null;

  // Jacks have less priority (< direct card match) for placement, so we want to check entire hand before placing a jack.
  let compatibleJackI: number | null = null;

  for (const i of compatibleCardsIndexes) {
    const playerCard = playerHand.cards[i];

    const matchesCardAtPos = testHandCardToPositionInBoard(
      boardState,
      playerTeam,
      playerCard,
      row,
      col
    );

    if (matchesCardAtPos) {
      if (cardIsJack(playerCard)) {
        if (ignoreJacks) continue;

        compatibleJackI = i;
      } else {
        return i;
      }
    }
  }

  return compatibleJackI;
}

export function getNextMatchTurnPlayerId(
  playerIds: string[],
  currentTurnPlayerId: string
) {
  const currentTurnPlayerIdI = playerIds.indexOf(currentTurnPlayerId);

  return playerIds[(currentTurnPlayerIdI + 1) % playerIds.length];
}

export function getMatchTeamsPlayers(matchPlayers: MatchPlayer[]) {
  return getTeamsPlayers(matchPlayers);
}

function secureRandomInt(maxExclusive: number): number {
  if (maxExclusive <= 1) return 0;

  if (
    typeof globalThis.crypto !== "undefined" &&
    typeof globalThis.crypto.getRandomValues === "function"
  ) {
    const maxUint32 = 0xffffffff;
    const limit = maxUint32 - ((maxUint32 + 1) % maxExclusive);
    const buffer = new Uint32Array(1);
    let value: number;
    do {
      globalThis.crypto.getRandomValues(buffer);
      value = buffer[0];
    } while (value > limit);
    return value % maxExclusive;
  }

  return Math.floor(Math.random() * maxExclusive);
}

/**
 * Fisher-Yates shuffle using CSPRNG rejection sampling for uniform card distribution.
 */
export function getCardsShuffled(): Card[] {
  const cards = getCards();

  for (let i = cards.length - 1; i > 0; i--) {
    const j = secureRandomInt(i + 1);
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }

  return cards;
}

export function findNewSequenceFromPosition(
  boardState: BoardState,
  row: number,
  col: number,
  team: TeamI,
  getNextPos: (
    row: number,
    col: number,
    goingBackwards: boolean
  ) => [number, number]
): NewSequenceBounds | null {
  if (boardState[row][col].isPartOfASequence) return null;

  const positionsForSequence: BoardPosition[] = [{ row, col }]; // The first position is the one we're checking (the one that was just played)
  let emptyCards = 0;
  let cardsFromExistingSequence = 0;

  let [currentRow, currentCol] = getNextPos(row, col, true);

  // Going backwards
  while (
    currentRow >= 0 &&
    currentCol >= 0 &&
    currentRow < 10 &&
    currentCol < 10
  ) {
    const currentPos: BoardPosition = {
      row: currentRow,
      col: currentCol,
    };
    const stateAtPos = boardState[currentRow][currentCol];
    const cardAtPos = staticBoardRows[currentRow][currentCol];

    const { isPartOfASequence } = stateAtPos;
    const isCardAtPosEmpty = isEmptyCard(cardAtPos);
    const isOccupiedByTeam = stateAtPos.team === team;
    const couldCountForSequence = isOccupiedByTeam && !isPartOfASequence;

    if (isCardAtPosEmpty) emptyCards += 1;
    if (isOccupiedByTeam && isPartOfASequence) cardsFromExistingSequence += 1;

    // If position is filled by team or empty card (intrinsic part of sequence), mark as start of sequence
    if (couldCountForSequence) {
      positionsForSequence.unshift(currentPos);
    } else if (!isPartOfASequence || (!isOccupiedByTeam && !isCardAtPosEmpty)) {
      break;
    }

    [currentRow, currentCol] = getNextPos(currentRow, currentCol, true);
  }

  [currentRow, currentCol] = getNextPos(row, col, false);

  // Going forward
  while (
    currentRow >= 0 &&
    currentCol >= 0 &&
    currentRow < 10 &&
    currentCol < 10
  ) {
    const currentPos: BoardPosition = {
      row: currentRow,
      col: currentCol,
    };
    const stateAtPos = boardState[currentRow][currentCol];
    const cardAtPos = staticBoardRows[currentRow][currentCol];

    const { isPartOfASequence } = stateAtPos;
    const isCardAtPosEmpty = isEmptyCard(cardAtPos);
    const isOccupiedByTeam = stateAtPos.team === team;
    const couldCountForSequence = isOccupiedByTeam && !isPartOfASequence;

    if (isCardAtPosEmpty) emptyCards += 1;
    if (isOccupiedByTeam && isPartOfASequence) cardsFromExistingSequence += 1;

    if (couldCountForSequence) {
      positionsForSequence.push(currentPos);
    } else if (!isPartOfASequence || (!isOccupiedByTeam && !isCardAtPosEmpty)) {
      break;
    }

    [currentRow, currentCol] = getNextPos(currentRow, currentCol, false);
  }

  // If the existing sequence is missing one card, it used an empty card to complete it, so we need to remove one empty card (since it got used for the sequence).
  if (cardsFromExistingSequence === CARDS_TIL_SEQUENCE - 1) {
    emptyCards -= 1;
  }

  const cardsForSequence =
    positionsForSequence.length +
    (cardsFromExistingSequence ? 1 : 0) +
    emptyCards;

  // There might be more than one sequence in the same direction
  if (cardsForSequence >= 5 && positionsForSequence.length >= 3) {
    const sequencesCount = cardsForSequence >= 9 ? 2 : 1;

    const minCardsForSequence = CARDS_TIL_SEQUENCE - emptyCards;

    if (positionsForSequence.length > minCardsForSequence) {
      let sequenceIsCloserToStart: boolean;

      const startPosition = positionsForSequence[0];
      const middlePosition =
        positionsForSequence[Math.floor(positionsForSequence.length / 2)];

      if (startPosition.row !== middlePosition.row) {
        sequenceIsCloserToStart = middlePosition.row < HALF_BOARD;
      } else if (startPosition.col !== middlePosition.col) {
        sequenceIsCloserToStart = middlePosition.col < HALF_BOARD;
      } else {
        sequenceIsCloserToStart = middlePosition.row < HALF_BOARD;
      }

      if (sequenceIsCloserToStart)
        positionsForSequence.splice(
          minCardsForSequence,
          positionsForSequence.length - minCardsForSequence
        );
      else
        positionsForSequence.splice(
          0,
          positionsForSequence.length - minCardsForSequence
        );
    }

    return {
      startRow: positionsForSequence[0].row,
      startCol: positionsForSequence[0].col,
      endRow: positionsForSequence[positionsForSequence.length - 1].row,
      endCol: positionsForSequence[positionsForSequence.length - 1].col,
      sequencesCount,
    };
  }

  return null;
}

export function isNotNull<T>(value: T | null): value is T {
  return value !== null;
}

export function testNewSequencesForMovement(
  boardState: BoardState,
  row: number,
  col: number,
  team: TeamI
): NewSequenceBounds[] {
  const sequences: NewSequenceBounds[] = [];

  if (boardState[row][col].isPartOfASequence) return sequences; // No new sequences if the card is already part of a sequence

  return [
    // Horizontal sequence (top to bottom)
    findNewSequenceFromPosition(
      boardState,
      row,
      col,
      team,
      (row, col, goingBackwards) => [row, col + (goingBackwards ? -1 : 1)]
    ),
    // Vertical sequence (left to right)
    findNewSequenceFromPosition(
      boardState,
      row,
      col,
      team,
      (row, col, goingBackwards) => [row + (goingBackwards ? -1 : 1), col]
    ),
    // Diagonal sequence (top-left to bottom-right)
    findNewSequenceFromPosition(
      boardState,
      row,
      col,
      team,
      (row, col, goingBackwards) => [
        row + (goingBackwards ? -1 : 1),
        col + (goingBackwards ? -1 : 1),
      ]
    ),
    // Diagonal sequence (top-right to bottom-left)
    findNewSequenceFromPosition(
      boardState,
      row,
      col,
      team,
      (row, col, goingBackwards) => [
        row + (goingBackwards ? -1 : 1),
        col + (goingBackwards ? 1 : -1),
      ]
    ),
  ].filter(isNotNull);
}

export function updateBoardStateFromNewSequences(
  boardState: BoardState,
  newSequences: NewSequenceBounds[]
) {
  for (const newSequence of newSequences) {
    let row = newSequence.startRow;
    let col = newSequence.startCol;

    while (true) {
      boardState[row][col].isPartOfASequence = true;

      if (row === newSequence.endRow && col === newSequence.endCol) break;

      if (col < newSequence.endCol) col++;
      else if (col > newSequence.endCol) col--;

      if (row < newSequence.endRow) row++;
      else if (row > newSequence.endRow) row--;
    }
  }
}

export function updateTeamSequencesCountFromNewSequenceBounds(
  teamSequenceCount: Record<TeamI, number>,
  team: TeamI,
  newSequenceBounds: NewSequenceBounds[]
) {
  for (let i = 0; i < newSequenceBounds.length; i++) {
    teamSequenceCount[team] += 1;
  }

  return teamSequenceCount;
}

export function updatePlayersPositionsBasedOnTeams(players: MatchPlayer[]) {
  const newPositions: MatchPlayer[] = [];

  const teams = getMatchTeamsPlayers(players).filter((team) => team.length > 0);

  let i = 0;

  while (newPositions.length !== players.length) {
    const team = teams[i];
    const player = team.pop();

    if (player) newPositions.push(player);
    i = (i + 1) % teams.length;
  }

  return newPositions;
}
