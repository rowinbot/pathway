import { json, urlencoded } from "body-parser";
import express from "express";
import morgan from "morgan";
import cors from "cors";
import { partyRouter } from "./controllers/party.controller";
import { playerRouter } from "./controllers/player.controller";

export function setupApp(): Express.Application {
  const app = express();

  // Setup App defaults
  app.disable("x-powered-by");

  // Global middlewares
  app.use(morgan("dev"));
  app.use(urlencoded({ extended: true }));
  app.use(json());
  app.use(
    cors({
      origin: [
        process.env.WEB_HOST ?? "http://localhost:3000",
        "https://admin.socket.io",
      ],
    })
  );

  // Routes
  app
    .use("/party", partyRouter)
    .use("/player", playerRouter)
    .get("/healthz", (_req, res) => {
      return res.json({ ok: true });
    });

  return app;
}
