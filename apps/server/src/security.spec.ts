import { createServer, Server as HttpServer } from "http";
import { AddressInfo } from "net";
import { io as ioClient, Socket as ClientSocket } from "socket.io-client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AuthenticatedPlayer,
  Party,
  PartyJoinStatus,
  PartyNewMatchMode,
  TeamI,
} from "game-logic";
import {
  ClientToServerEvent,
  MatchCouldNotStartReason,
  ServerToClientEvent,
} from "game-logic/realtime";
import { clearAllGameTimers, createGameSocket } from "./controllers/game.controller";
import { initApp } from "./server";
import { resetMatchStore, setMatchWinner } from "./services/match.service";
import {
  getPartyActiveMatch,
  getPartyLastMatch,
  resetPartyStore,
} from "./services/party.service";
import { resetPlayerStore } from "./services/player.service";

interface TestServer {
  baseUrl: string;
  close: () => Promise<void>;
}

async function startTestServer(
  options: Parameters<typeof initApp>[0] = { disableRateLimit: true }
): Promise<TestServer> {
  const app = initApp(options);
  const httpServer: HttpServer = createServer(app);
  const io = createGameSocket(httpServer);

  await new Promise<void>((resolve) => {
    httpServer.listen(0, "127.0.0.1", () => resolve());
  });

  const { port } = httpServer.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${port}`,
    async close() {
      clearAllGameTimers();
      await new Promise<void>((resolve) => io.close(() => resolve()));
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    },
  };
}

async function createSession(baseUrl: string): Promise<AuthenticatedPlayer> {
  const res = await fetch(`${baseUrl}/player/info`);
  expect(res.status).toBe(201);
  return (await res.json()) as AuthenticatedPlayer;
}

function connectSocket(
  baseUrl: string,
  auth: { playerId: string; token: string; partyCode: string }
): ClientSocket {
  return ioClient(baseUrl, {
    autoConnect: true,
    reconnection: false,
    transports: ["websocket"],
    auth,
  });
}

describe("Pathway server security hardening", () => {
  const prevNodeEnv = process.env.NODE_ENV;
  const prevWebHost = process.env.WEB_HOST;

  beforeEach(() => {
    process.env.NODE_ENV = "test";
    process.env.WEB_HOST = "https://pathway.rowinbot.com";
    resetPartyStore();
    resetMatchStore();
    resetPlayerStore();
    clearAllGameTimers();
  });

  afterEach(() => {
    process.env.NODE_ENV = prevNodeEnv;
    process.env.WEB_HOST = prevWebHost;
    clearAllGameTimers();
  });

  it("sets strict security headers and omits X-Powered-By", async () => {
    const server = await startTestServer();
    try {
      const res = await fetch(`${server.baseUrl}/healthz`);
      expect(res.status).toBe(200);
      expect(res.headers.get("x-powered-by")).toBeNull();
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("x-frame-options")).toBe("SAMEORIGIN");
      expect(res.headers.get("content-security-policy")).toContain(
        "default-src 'none'"
      );
    } finally {
      await server.close();
    }
  });

  it("blocks untrusted CORS origins including admin.socket.io and allows WEB_HOST", async () => {
    const server = await startTestServer();
    try {
      const adminRes = await fetch(`${server.baseUrl}/healthz`, {
        headers: { Origin: "https://admin.socket.io" },
      });
      expect(adminRes.headers.get("access-control-allow-origin")).toBeNull();

      const evilRes = await fetch(`${server.baseUrl}/healthz`, {
        headers: { Origin: "https://evil.example" },
      });
      expect(evilRes.headers.get("access-control-allow-origin")).toBeNull();

      const okRes = await fetch(`${server.baseUrl}/healthz`, {
        headers: { Origin: "https://pathway.rowinbot.com" },
      });
      expect(okRes.headers.get("access-control-allow-origin")).toBe(
        "https://pathway.rowinbot.com"
      );
      expect(
        okRes.headers.get("access-control-allow-credentials")
      ).toBeNull();
    } finally {
      await server.close();
    }
  });

  it("prevents IDOR impersonation via public player ID and never leaks tokens in party responses", async () => {
    const server = await startTestServer();
    try {
      const victim = await createSession(server.baseUrl);
      const attacker = await createSession(server.baseUrl);

      expect(victim.token).toMatch(/^[a-f0-9]{64}$/);

      // Victim creates party
      const createRes = await fetch(`${server.baseUrl}/party/create`, {
        method: "PUT",
        headers: {
          "x-player-id": victim.id,
          "x-player-token": victim.token,
        },
      });
      expect(createRes.status).toBe(201);
      const party = (await createRes.json()) as Party;

      // Token must NEVER appear in party payload
      expect(JSON.stringify(party)).not.toContain(victim.token);

      // Attacker tries to rename victim using victim's public ID + attacker's token
      const spoofRename = await fetch(`${server.baseUrl}/player/info`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-player-id": victim.id,
          "x-player-token": attacker.token,
        },
        body: JSON.stringify({ nickname: "pwned_user" }),
      });
      expect(spoofRename.status).toBe(401);

      // Attacker tries to join using only victim's public ID (no token)
      const spoofJoin = await fetch(
        `${server.baseUrl}/party/join/${party.code}`,
        {
          method: "POST",
          headers: {
            "x-player-id": victim.id,
          },
        }
      );
      expect(spoofJoin.status).toBe(401);

      // Attacker tries to connect over Socket.IO impersonating victim
      const spoofSocket = connectSocket(server.baseUrl, {
        playerId: victim.id,
        token: attacker.token,
        partyCode: party.code,
      });

      const connectErr = await new Promise<Error>((resolve) => {
        spoofSocket.on("connect_error", resolve);
      });
      expect(connectErr.message).toBe("Unauthorized");
      spoofSocket.disconnect();
    } finally {
      await server.close();
    }
  });

  it("rejects prototype pollution keys and invalid inputs without leaking stack traces", async () => {
    const server = await startTestServer();
    try {
      const player = await createSession(server.baseUrl);

      for (const dangerousKey of ["constructor", "__proto__", "toString"]) {
        const res = await fetch(`${server.baseUrl}/player/info`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-player-id": dangerousKey,
            "x-player-token": dangerousKey,
          },
          body: JSON.stringify({ nickname: "valid_name" }),
        });
        expect(res.status).toBe(401);

        const joinRes = await fetch(
          `${server.baseUrl}/party/join/${dangerousKey}`,
          {
            method: "POST",
            headers: {
              "x-player-id": player.id,
              "x-player-token": player.token,
            },
          }
        );
        expect(joinRes.status).toBe(400);
      }

      // Invalid nicknames rejected
      for (const badNick of ["<script>alert(1)</script>", "ab", "a".repeat(50), 12345, null]) {
        const res = await fetch(`${server.baseUrl}/player/info`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-player-id": player.id,
            "x-player-token": player.token,
          },
          body: JSON.stringify({ nickname: badNick }),
        });
        expect(res.status).toBe(400);
      }

      // Malformed JSON returns clean 400 JSON with no stack trace
      const badJsonRes = await fetch(`${server.baseUrl}/player/info`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-player-id": player.id,
          "x-player-token": player.token,
        },
        body: "{not-valid-json",
      });
      expect(badJsonRes.status).toBe(400);
      const badJsonBody = await badJsonRes.text();
      expect(badJsonBody).not.toContain("SyntaxError");
      expect(badJsonBody).not.toContain("at ");
    } finally {
      await server.close();
    }
  });

  it("enforces rate limiting on session creation", async () => {
    const server = await startTestServer({
      disableRateLimit: false,
      globalRateLimitMax: 100,
      createPlayerRateLimitMax: 3,
      createPartyRateLimitMax: 10,
    });
    try {
      for (let i = 0; i < 3; i++) {
        const res = await fetch(`${server.baseUrl}/player/info`);
        expect(res.status).toBe(201);
      }
      const blocked = await fetch(`${server.baseUrl}/player/info`);
      expect(blocked.status).toBe(429);
    } finally {
      await server.close();
    }
  });

  it("hardens Socket.IO gameplay events against crashes, cheating, and mid-game exploits", async () => {
    const server = await startTestServer();
    let ownerSocket: ClientSocket | null = null;
    let guestSocket: ClientSocket | null = null;

    try {
      const owner = await createSession(server.baseUrl);
      const guest = await createSession(server.baseUrl);

      const createRes = await fetch(`${server.baseUrl}/party/create`, {
        method: "PUT",
        headers: {
          "x-player-id": owner.id,
          "x-player-token": owner.token,
        },
      });
      const party = (await createRes.json()) as Party;

      ownerSocket = connectSocket(server.baseUrl, {
        playerId: owner.id,
        token: owner.token,
        partyCode: party.code,
      });
      await new Promise<void>((resolve) => {
        ownerSocket!.on(ServerToClientEvent.PARTY_JOIN, (status) => {
          expect(status).toBe(PartyJoinStatus.SUCCESS);
          resolve();
        });
      });

      guestSocket = connectSocket(server.baseUrl, {
        playerId: guest.id,
        token: guest.token,
        partyCode: party.code,
      });
      await new Promise<void>((resolve) => {
        guestSocket!.on(ServerToClientEvent.PARTY_JOIN, (status) => {
          expect(status).toBe(PartyJoinStatus.SUCCESS);
          resolve();
        });
      });

      // Invalid team number does not crash server
      guestSocket.emit(
        ClientToServerEvent.MOVE_PLAYER_TO_TEAM,
        guest.id,
        999 as TeamI
      );

      // Move guest to Team Two validly
      guestSocket.emit(
        ClientToServerEvent.MOVE_PLAYER_TO_TEAM,
        guest.id,
        TeamI.Two
      );
      await new Promise((r) => setTimeout(r, 50));

      // Non-owner cannot start match
      const guestStart = await new Promise<[boolean, string | null]>(
        (resolve) => {
          guestSocket!.emit(
            ClientToServerEvent.START_GAME,
            (ok: boolean, reason: string | null) => resolve([ok, reason])
          );
        }
      );
      expect(guestStart).toEqual([false, MatchCouldNotStartReason.notOwner]);

      // Owner starts match
      const ownerStart = await new Promise<[boolean, string | null]>(
        (resolve) => {
          ownerSocket!.emit(
            ClientToServerEvent.START_GAME,
            (ok: boolean, reason: string | null) => resolve([ok, reason])
          );
        }
      );
      expect(ownerStart).toEqual([true, null]);

      // Second START_GAME mid-match is rejected
      const secondStart = await new Promise<[boolean, string | null]>(
        (resolve) => {
          ownerSocket!.emit(
            ClientToServerEvent.START_GAME,
            (ok: boolean, reason: string | null) => resolve([ok, reason])
          );
        }
      );
      expect(secondStart[0]).toBe(false);

      // Mid-game team switch is ignored
      guestSocket.emit(
        ClientToServerEvent.MOVE_PLAYER_TO_TEAM,
        guest.id,
        TeamI.One
      );
      await new Promise((r) => setTimeout(r, 50));
      const runningMatch = getPartyActiveMatch(party.code);
      expect(runningMatch?.players.find((p) => p.id === guest.id)?.team).toBe(
        TeamI.Two
      );

      // Out-of-bounds MOVEMENT and missing callbacks do NOT crash server
      const badMove = await new Promise<{ success: boolean }>((resolve) => {
        ownerSocket!.emit(
          ClientToServerEvent.MOVEMENT,
          { playerId: owner.id, row: -1, col: 99 },
          resolve
        );
      });
      expect(badMove.success).toBe(false);

      // Emit without callback (previously crashed Node process)
      ownerSocket.emit(ClientToServerEvent.MOVEMENT, {
        playerId: owner.id,
        row: 100,
        col: -5,
      } as never);
      ownerSocket.emit(ClientToServerEvent.START_GAME as never);
      ownerSocket.emit(
        ClientToServerEvent.NEW_MATCH,
        "invalid-mode" as PartyNewMatchMode
      );

      // Server is still alive and healthy
      const healthRes = await fetch(`${server.baseUrl}/healthz`);
      expect(healthRes.status).toBe(200);

      // Regression: TeamI.One (0) winning properly marks match inactive
      const lastMatch = getPartyLastMatch(party.code)!;
      setMatchWinner(lastMatch.code, TeamI.One);
      expect(getPartyActiveMatch(party.code)).toBeNull();
    } finally {
      ownerSocket?.disconnect();
      guestSocket?.disconnect();
      await server.close();
    }
  });
});
