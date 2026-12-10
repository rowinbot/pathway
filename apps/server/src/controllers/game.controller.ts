import {
  authenticateSocketPlayer,
  PLAYER_ID_HEADER,
  PLAYER_TOKEN_HEADER,
} from "@/helpers/player.helpers";
import {
  getMatchByCode,
  getMatchPlayer,
  movePlayerToTeam,
  nextMatchTurn,
  setMatchWinner,
  startMatch,
  testAndApplyMatchPlayerMovement,
} from "@/services/match.service";
import {
  createNewPartyMatch,
  getPartyActiveMatch,
  getPartyByCode,
  getPartyLastMatch,
  getPartyLastMatchCode,
  joinParty,
  updatePartyPlayerConnected,
} from "@/services/party.service";
import { getSingleHeaderValue } from "@/utils/misc";
import {
  getAllowedOrigins,
  isValidMovementPayload,
  isValidNewMatchMode,
  normalizePartyCode,
  sanitizeForLog,
} from "@/utils/security";
import {
  isValidTeam,
  MAX_MATCH_TIME_SECONDS,
  Match,
  Party,
  PartyJoinStatus,
  PartyNewMatchMode,
  TeamI,
  testTeamsLayout,
} from "game-logic";
import type { Server as HttpServer } from "http";
import { Server, Socket } from "socket.io";
import {
  type ClientToServerEvents,
  type ServerToClientEvents,
  type InterServerEvents,
  type SocketData,
  ClientToServerEvent,
  ServerToClientEvent,
  MatchCouldNotStartReason,
  NewMatchCouldNotStartReason,
} from "game-logic/realtime";

type AppServer = Server<
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData
>;

type AppSocket = Socket<
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData
>;

const MAX_HTTP_BUFFER_SIZE = 16 * 1024;
const SOCKET_RATE_WINDOW_MS = 10_000;
const SOCKET_MAX_EVENTS_PER_WINDOW = 40;

const matchCodeToStaleGameTimer = new Map<Match["code"], NodeJS.Timeout>();
const matchCodeToTurnTimer = new Map<Match["code"], NodeJS.Timeout>();

function extractSocketString(
  authValue: unknown,
  headerValue: string | string[] | undefined
): string | undefined {
  if (typeof authValue === "string" && authValue.length > 0) {
    return authValue;
  }
  return getSingleHeaderValue(headerValue);
}

/**
 * Sets up the game Socket.io server and the match join logic.
 */
export function createGameSocket(httpServer: HttpServer): AppServer {
  const io: AppServer = new Server(httpServer, {
    maxHttpBufferSize: MAX_HTTP_BUFFER_SIZE,
    cors: {
      origin: getAllowedOrigins(),
      methods: ["GET", "POST"],
    },
  });

  io.use((socket, next) => {
    const auth = (socket.handshake.auth ?? {}) as Record<string, unknown>;
    const rawPartyCode = extractSocketString(
      auth.partyCode,
      socket.handshake.headers["x-party-code"]
    );
    const playerId = extractSocketString(
      auth.playerId,
      socket.handshake.headers[PLAYER_ID_HEADER]
    );
    const token = extractSocketString(
      auth.token,
      socket.handshake.headers[PLAYER_TOKEN_HEADER]
    );

    const partyCode = normalizePartyCode(rawPartyCode);
    if (!partyCode) {
      return next(new Error("Invalid party code"));
    }

    const player = authenticateSocketPlayer(playerId, token);
    if (!player) {
      return next(new Error("Unauthorized"));
    }

    socket.data.playerId = player.id;
    socket.data.matchCode = null;
    (socket.data as SocketData & { partyCode?: string }).partyCode = partyCode;
    return next();
  });

  io.on("connection", (socket) => {
    const partyCode = (socket.data as SocketData & { partyCode?: string })
      .partyCode;
    const playerId = socket.data.playerId;

    if (!partyCode || !playerId) {
      return socket.disconnect(true);
    }

    const party = getPartyByCode(partyCode);
    const match = getPartyLastMatch(partyCode);
    const player = { id: playerId, nickname: "" };

    console.log(
      `[Attempt to join] ${sanitizeForLog(playerId)} -> ${sanitizeForLog(partyCode)}`
    );

    const partyJoinStatus =
      party && match ? joinParty(partyCode, player) : PartyJoinStatus.NOT_FOUND;

    // Let the client know the match join status.
    socket.emit(ServerToClientEvent.PARTY_JOIN, partyJoinStatus);

    if (!party || !match || partyJoinStatus !== PartyJoinStatus.SUCCESS) {
      return socket.disconnect(true);
    }

    const matchPlayer = getMatchPlayer(match.code, playerId);
    if (!matchPlayer) {
      return socket.disconnect(true);
    }

    console.log(
      `[New connection] joined ${sanitizeForLog(partyCode)} as ${sanitizeForLog(playerId)}`
    );

    // Join the room for this match.
    socket.join(partyCode);

    // If match already started, send the board state (could be a re-join).
    if (match.started && match.matchState) {
      socket.emit(
        ServerToClientEvent.PARTY_STATE,
        match.matchState.boardState,
        match.matchState.playerHands[playerId],
        match.matchState.currentTurn,
        match.winner
      );
    }

    updatePartyPlayerConnected(party.code, playerId, true);

    io.to(party.code).emit(
      ServerToClientEvent.PARTY_CONFIG_UPDATED,
      match.config
    );

    io.to(party.code).emit(
      ServerToClientEvent.PARTY_PLAYERS_UPDATED,
      match.players
    );

    onPlayerConnected(party, matchPlayer.id, socket, io);
    setupClientToServerEvents(party, matchPlayer.id, socket, io);
  });

  return io;
}

export function clearAllGameTimers(): void {
  for (const timer of matchCodeToTurnTimer.values()) {
    clearTimeout(timer);
  }
  matchCodeToTurnTimer.clear();

  for (const timer of matchCodeToStaleGameTimer.values()) {
    clearTimeout(timer);
  }
  matchCodeToStaleGameTimer.clear();
}

function createSocketRateLimiter() {
  let windowStart = Date.now();
  let count = 0;

  return function allowEvent(): boolean {
    const now = Date.now();
    if (now - windowStart >= SOCKET_RATE_WINDOW_MS) {
      windowStart = now;
      count = 0;
    }
    count++;
    return count <= SOCKET_MAX_EVENTS_PER_WINDOW;
  };
}

function onPlayerConnected(
  party: Party,
  playerId: string,
  socket: AppSocket,
  io: AppServer
) {
  const matchCode = getPartyLastMatchCode(party);
  const player = getMatchPlayer(matchCode, playerId);
  if (!player) {
    socket.disconnect(true);
    return;
  }

  socket.data = {
    ...socket.data,
    matchCode,
    playerId: player.id,
  };

  socket.onAny((event) => {
    const match = getMatchByCode(getPartyLastMatchCode(party));
    if (!match || !match.started || match.winner !== null) return;

    if (event === ClientToServerEvent.MOVEMENT) {
      setupMatchStaleGameTimer(party, match, io);
    }
  });

  socket.on("disconnecting", () => {
    const match = getMatchByCode(getPartyLastMatchCode(party));
    if (!match) return;

    updatePartyPlayerConnected(party.code, player.id, false);
    io.to(party.code).emit(
      ServerToClientEvent.PARTY_PLAYERS_UPDATED,
      match.players
    );
  });
}

function setupClientToServerEvents(
  party: Party,
  currentPlayerId: string,
  socket: AppSocket,
  io: AppServer
) {
  const allowEvent = createSocketRateLimiter();

  socket.on(ClientToServerEvent.MOVEMENT, (movement, callback) => {
    const safeCallback =
      typeof callback === "function" ? callback : () => undefined;

    if (!allowEvent()) {
      safeCallback({ success: false, card: null, nextCard: null });
      return;
    }

    if (!isValidMovementPayload(movement)) {
      safeCallback({ success: false, card: null, nextCard: null });
      return;
    }

    const match = getPartyActiveMatch(party.code);

    if (!match) {
      safeCallback({
        success: false,
        card: null,
        nextCard: null,
      });
      return;
    }

    const currentPlayer = getMatchPlayer(match.code, currentPlayerId);
    if (!currentPlayer) {
      safeCallback({
        success: false,
        card: null,
        nextCard: null,
      });
      return;
    }

    const { isMovementValid, newSequences, card, nextCard } =
      testAndApplyMatchPlayerMovement(match.code, currentPlayer.id, {
        row: movement.row,
        col: movement.col,
      });

    if (isMovementValid && card) {
      setupMatchTurnTimer(party, match, io);
      const nextTurn = nextMatchTurn(match.code);

      io.to(party.code).emit(
        ServerToClientEvent.PLAYER_MOVEMENT,
        {
          playerId: currentPlayer.id,
          row: movement.row,
          col: movement.col,
          newSequences,
          card,
          team: currentPlayer.team,
        },
        nextTurn
      );
    }

    safeCallback({
      success: isMovementValid,
      card,
      nextCard,
    });

    // After notifying the client, check if the game is over.
    if (
      match.matchState &&
      newSequences.length > 0 &&
      match.matchState.teamSequenceCount[currentPlayer.team] >= 2
    ) {
      cleanupMatch(party, match, io, currentPlayer.team);
    }
  });

  socket.on(ClientToServerEvent.START_GAME, async (callback) => {
    const safeCallback =
      typeof callback === "function" ? callback : () => undefined;

    if (!allowEvent()) {
      return safeCallback(false, null);
    }

    const match = getPartyActiveMatch(party.code);
    if (!match || match.started) {
      return safeCallback(false, null);
    }

    if (currentPlayerId !== match.owner.id) {
      return safeCallback(false, MatchCouldNotStartReason.notOwner);
    }

    const matchHasValidTeams = testTeamsLayout(match.players);
    if (!matchHasValidTeams) {
      return safeCallback(false, MatchCouldNotStartReason.invalidLayout);
    }

    const started = startMatch(match.code);
    if (!started || !match.matchState) {
      return safeCallback(false, null);
    }

    setupMatchTurnTimer(party, match, io);
    setupMatchStaleGameTimer(party, match, io);

    const matchState = match.matchState;
    const sockets = await io.in(party.code).fetchSockets();

    sockets.forEach((neighbouringSocket) => {
      neighbouringSocket.emit(
        ServerToClientEvent.PARTY_STATE,
        matchState.boardState,
        matchState.playerHands[neighbouringSocket.data.playerId],
        matchState.currentTurn,
        match.winner
      );
    });

    safeCallback(true, null);
  });

  socket.on(ClientToServerEvent.NEW_MATCH, async (mode, callback) => {
    const safeCallback =
      typeof callback === "function" ? callback : () => undefined;

    if (!allowEvent() || !isValidNewMatchMode(mode)) {
      return safeCallback(false, null);
    }

    const oldMatch = getPartyLastMatch(party.code);
    if (!oldMatch || oldMatch.winner === null) {
      return safeCallback(false, null);
    }

    const currentPlayer = getMatchPlayer(oldMatch.code, currentPlayerId);
    if (!currentPlayer || currentPlayerId !== oldMatch.owner.id) {
      return safeCallback(false, NewMatchCouldNotStartReason.notOwner);
    }

    if (mode === PartyNewMatchMode.FAST_REMATCH) {
      const matchHasValidTeams = testTeamsLayout(oldMatch.players);
      if (!matchHasValidTeams) {
        return safeCallback(false, NewMatchCouldNotStartReason.invalidLayout);
      }
    }

    const match = createNewPartyMatch(party.code, currentPlayer, mode);
    if (!match) {
      return safeCallback(false, null);
    }

    io.to(party.code).emit(ServerToClientEvent.PARTY_NEW_MATCH, mode);

    io.to(party.code).emit(
      ServerToClientEvent.PARTY_CONFIG_UPDATED,
      match.config
    );

    io.to(party.code).emit(
      ServerToClientEvent.PARTY_PLAYERS_UPDATED,
      match.players
    );

    if (mode === PartyNewMatchMode.FAST_REMATCH) {
      const started = startMatch(match.code);
      if (!started || !match.matchState) {
        return safeCallback(false, null);
      }

      setupMatchTurnTimer(party, match, io);
      setupMatchStaleGameTimer(party, match, io);

      const matchState = match.matchState;
      const sockets = await io.in(party.code).fetchSockets();

      sockets.forEach((neighbouringSocket) => {
        neighbouringSocket.emit(
          ServerToClientEvent.PARTY_STATE,
          matchState.boardState,
          matchState.playerHands[neighbouringSocket.data.playerId],
          matchState.currentTurn,
          match.winner
        );
      });
    }

    safeCallback(true, null);
  });

  socket.on(ClientToServerEvent.MOVE_PLAYER_TO_TEAM, (playerId, team) => {
    if (!allowEvent()) return;
    if (typeof playerId !== "string" || !isValidTeam(team)) return;

    const match = getPartyActiveMatch(party.code);
    if (!match || match.started) {
      return;
    }

    const currentPlayer = getMatchPlayer(match.code, currentPlayerId);
    if (!currentPlayer) return;
    if (!currentPlayer.isOwner && playerId !== currentPlayer.id) return;

    const moved = movePlayerToTeam(match.code, playerId, team);
    if (!moved) return;

    io.to(party.code).emit(
      ServerToClientEvent.PARTY_PLAYERS_UPDATED,
      match.players
    );
  });
}

function setupMatchTurnTimer(party: Party, match: Match, io: AppServer) {
  const existing = matchCodeToTurnTimer.get(match.code);
  if (existing) {
    clearTimeout(existing);
    matchCodeToTurnTimer.delete(match.code);
  }

  const timer = setTimeout(() => {
    if (match.winner !== null || !match.matchState) {
      matchCodeToTurnTimer.delete(match.code);
      return;
    }

    const nextTurn = nextMatchTurn(match.code);
    io.to(party.code).emit(ServerToClientEvent.TURN_TIMEOUT, nextTurn);
    setupMatchTurnTimer(party, match, io);
  }, match.config.turnTimeLimitSeconds * 1000);

  timer.unref();
  matchCodeToTurnTimer.set(match.code, timer);
}

function setupMatchStaleGameTimer(party: Party, match: Match, io: AppServer) {
  const existing = matchCodeToStaleGameTimer.get(match.code);
  if (existing) {
    clearTimeout(existing);
    matchCodeToStaleGameTimer.delete(match.code);
  }

  const timer = setTimeout(
    () => cleanupMatch(party, match, io),
    MAX_MATCH_TIME_SECONDS * 1000
  );

  timer.unref();
  matchCodeToStaleGameTimer.set(match.code, timer);
}

function cleanupMatch(
  party: Party,
  match: Match,
  io: AppServer,
  winner: TeamI | null = null
) {
  setMatchWinner(match.code, winner);
  io.to(party.code).emit(ServerToClientEvent.MATCH_FINISHED, winner);

  const turnTimer = matchCodeToTurnTimer.get(match.code);
  if (turnTimer) {
    clearTimeout(turnTimer);
    matchCodeToTurnTimer.delete(match.code);
  }

  const staleTimer = matchCodeToStaleGameTimer.get(match.code);
  if (staleTimer) {
    clearTimeout(staleTimer);
    matchCodeToStaleGameTimer.delete(match.code);
  }
}
