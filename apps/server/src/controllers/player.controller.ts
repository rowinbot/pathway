import {
  getCurrentAuthenticatedPlayer,
  getCurrentPlayer,
} from "@/helpers/player.helpers";
import { createPlayer, updatePlayer } from "@/services/player.service";
import { validateNickname } from "@/utils/security";
import { Router, RequestHandler } from "express";

export function createPlayerRouter(
  createPlayerLimiter?: RequestHandler
): Router {
  const router = Router();

  const handleGetInfo: RequestHandler = (req, res) => {
    const existing = getCurrentAuthenticatedPlayer(req);
    if (existing) {
      return res.json(existing);
    }

    const created = createPlayer();
    if (!created) {
      return res
        .status(503)
        .json({ message: "Server is at capacity. Please try again later." });
    }

    return res.status(201).json(created);
  };

  // Gets current authenticated player info or creates a new session if unauthenticated.
  if (createPlayerLimiter) {
    router.get(
      "/info",
      (req, res, next) => {
        if (getCurrentAuthenticatedPlayer(req)) {
          return next();
        }
        return createPlayerLimiter(req, res, next);
      },
      handleGetInfo
    );
  } else {
    router.get("/info", handleGetInfo);
  }

  // Updates current authenticated player info.
  router.post("/info", (req, res) => {
    const player = getCurrentPlayer(req, res);

    if (!player) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const validNickname = validateNickname(req.body?.nickname);
    if (!validNickname) {
      return res.status(400).json({
        message:
          "Invalid nickname. Must be 3 to 24 alphanumeric or underscore characters.",
      });
    }

    const updatedPlayer = updatePlayer(player.id, { nickname: validNickname });
    if (!updatedPlayer) {
      return res.status(404).json({ message: "Player not found!" });
    }

    return res.status(201).json(updatedPlayer);
  });

  return router;
}

export const playerRouter = createPlayerRouter();
