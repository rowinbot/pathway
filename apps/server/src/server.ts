import express, { Express, NextFunction, Request, Response } from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import morgan from "morgan";
import cors from "cors";
import { createPartyRouter } from "./controllers/party.controller";
import { createPlayerRouter } from "./controllers/player.controller";
import { PLAYER_ID_HEADER, PLAYER_TOKEN_HEADER } from "./helpers/player.helpers";
import { getAllowedOrigins, parseTrustProxy } from "./utils/security";

export interface InitAppOptions {
  disableRateLimit?: boolean;
  globalRateLimitMax?: number;
  createPlayerRateLimitMax?: number;
  createPartyRateLimitMax?: number;
}

export const initApp = (options: InitAppOptions = {}): Express => {
  const app = express();
  const isProd = process.env.NODE_ENV === "production";
  const allowedOrigins = getAllowedOrigins();

  app.disable("x-powered-by");
  app.set("trust proxy", parseTrustProxy());

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'none'"],
          frameAncestors: ["'none'"],
        },
      },
      crossOriginEmbedderPolicy: false,
    })
  );

  if (process.env.NODE_ENV !== "test") {
    app.use(morgan(isProd ? "combined" : "dev"));
  }

  app.use(
    cors({
      origin(origin, callback) {
        // Allow non-browser / same-origin requests with no Origin header.
        if (!origin) {
          return callback(null, true);
        }
        if (allowedOrigins.includes(origin)) {
          return callback(null, true);
        }
        return callback(null, false);
      },
      methods: ["GET", "POST", "PUT", "OPTIONS"],
      allowedHeaders: ["Content-Type", PLAYER_ID_HEADER, PLAYER_TOKEN_HEADER],
      credentials: false,
      maxAge: 600,
    })
  );

  app.use(express.urlencoded({ extended: false, limit: "16kb" }));
  app.use(express.json({ limit: "16kb" }));

  app.get("/healthz", (_req, res) => {
    return res.json({ ok: true });
  });

  if (!options.disableRateLimit) {
    const globalLimiter = rateLimit({
      windowMs: 60 * 1000,
      limit: options.globalRateLimitMax ?? 120,
      standardHeaders: "draft-7",
      legacyHeaders: false,
      message: { message: "Too many requests, please try again later." },
    });
    app.use(globalLimiter);
  }

  const createPlayerLimiter = options.disableRateLimit
    ? undefined
    : rateLimit({
        windowMs: 60 * 1000,
        limit: options.createPlayerRateLimitMax ?? 20,
        standardHeaders: "draft-7",
        legacyHeaders: false,
        message: { message: "Too many new sessions created. Try again later." },
      });

  const createPartyLimiter = options.disableRateLimit
    ? undefined
    : rateLimit({
        windowMs: 60 * 1000,
        limit: options.createPartyRateLimitMax ?? 15,
        standardHeaders: "draft-7",
        legacyHeaders: false,
        message: { message: "Too many parties created. Try again later." },
      });

  app
    .use("/party", createPartyRouter(createPartyLimiter))
    .use("/player", createPlayerRouter(createPlayerLimiter));

  app.use((_req, res) => {
    return res.status(404).json({ message: "Not found" });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const errStatus =
      typeof err === "object" && err !== null && "status" in err
        ? (err as { status?: unknown }).status
        : undefined;

    if (err instanceof SyntaxError && errStatus === 400) {
      return res.status(400).json({ message: "Invalid JSON payload" });
    }

    const status = typeof errStatus === "number" ? errStatus : 500;

    if (status >= 500 && process.env.NODE_ENV !== "test") {
      console.error("[server error]", err instanceof Error ? err.message : err);
    }

    return res.status(status >= 400 && status < 600 ? status : 500).json({
      message: status >= 500 ? "Internal server error" : "Bad request",
    });
  });

  return app;
};
