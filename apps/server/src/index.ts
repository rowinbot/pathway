import { clearAllGameTimers, createGameSocket } from "./controllers/game.controller";
import { cleanupStaleMatches } from "./services/match.service";
import { cleanupStaleParties } from "./services/party.service";
import { cleanupStalePlayers } from "./services/player.service";
import { initApp } from "./server";
import { createServer } from "http";

const CLEANUP_INTERVAL_MS = 15 * 60 * 1000;

const port = parseInt(process.env.SERVER_PORT || "3001", 10);
const host = process.env.SERVER_HOST || "127.0.0.1";

const app = initApp();
const httpServer = createServer(app);
const io = createGameSocket(httpServer);

const cleanupInterval = setInterval(() => {
  cleanupStaleParties();
  cleanupStaleMatches();
  cleanupStalePlayers();
}, CLEANUP_INTERVAL_MS);
cleanupInterval.unref();

httpServer.listen(port, host, () => {
  console.log(`api running on ${host}:${port}`);
});

let shuttingDown = false;
function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}, shutting down gracefully...`);

  clearInterval(cleanupInterval);
  clearAllGameTimers();

  io.close(() => {
    httpServer.close(() => {
      process.exit(0);
    });
  });

  setTimeout(() => {
    process.exit(1);
  }, 5000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
