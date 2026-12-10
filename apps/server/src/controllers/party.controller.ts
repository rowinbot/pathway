import { getCurrentPlayer } from "@/helpers/player.helpers";
import { getMatchPlayer, newMatchPlayerObj } from "@/services/match.service";
import {
  joinParty,
  createParty,
  getPartyByCode,
  getPartyActiveMatch,
} from "@/services/party.service";
import { normalizePartyCode } from "@/utils/security";
import { RequestHandler, Router } from "express";
import { PartyJoinStatus } from "game-logic";

export function createPartyRouter(
  createPartyLimiter?: RequestHandler
): Router {
  const router = Router();

  router.use((req, res, next) => {
    const player = getCurrentPlayer(req, res);

    if (!player) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    res.locals.playerId = player.id;

    next();
  });

  const handleCreateParty: RequestHandler = (req, res) => {
    const player = getCurrentPlayer(req, res);
    if (!player) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const matchPlayer = newMatchPlayerObj(player);
    const party = createParty(matchPlayer);
    if (!party) {
      return res
        .status(503)
        .json({ message: "Server is at capacity. Please try again later." });
    }

    return res.status(201).json(party);
  };

  if (createPartyLimiter) {
    router.put("/create", createPartyLimiter, handleCreateParty);
  } else {
    router.put("/create", handleCreateParty);
  }

  router.post("/join/:code", (req, res) => {
    const player = getCurrentPlayer(req, res);
    if (!player) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const code = normalizePartyCode(req.params.code);
    if (!code) {
      return res
        .status(400)
        .json({ partyJoinStatus: PartyJoinStatus.NOT_FOUND });
    }

    const party = getPartyByCode(code);
    const activeMatch = getPartyActiveMatch(code);

    if (!party || !activeMatch) {
      return res
        .status(404)
        .json({ partyJoinStatus: PartyJoinStatus.NOT_FOUND });
    }

    const playerAlreadyInParty = party.players.some((p) => p.id === player.id);

    if (activeMatch.started && !playerAlreadyInParty) {
      const matchPlayer = getMatchPlayer(code, player.id);

      if (!matchPlayer) {
        return res.status(403).json({ partyJoinStatus: PartyJoinStatus.BUSY });
      }
    }

    const joinStatus = joinParty(code, player);

    let statusCode: number;

    if (joinStatus === PartyJoinStatus.NOT_FOUND) {
      statusCode = 404;
    } else if (joinStatus === PartyJoinStatus.FULL) {
      statusCode = 409;
    } else if (joinStatus === PartyJoinStatus.BUSY) {
      statusCode = 403;
    } else {
      statusCode = 200;
    }

    return res.status(statusCode).json({
      party: joinStatus === PartyJoinStatus.SUCCESS ? party : undefined,
      partyJoinStatus: joinStatus,
    });
  });

  return router;
}

export const partyRouter = createPartyRouter();
