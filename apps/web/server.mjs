import express from "express";
import helmet from "helmet";
import { handler as ssrHandler } from "./dist/server/entry.mjs";

const port = Number.parseInt(process.env.WEB_PORT || "8080", 10);
const host = process.env.WEB_BIND_HOST || "127.0.0.1";

function parseOrigin(rawUrl) {
  if (!rawUrl) return null;
  try {
    return new URL(rawUrl).origin;
  } catch {
    return null;
  }
}

const connectSources = ["'self'", "https://api.iconify.design"];
for (const envUrl of [
  process.env.PUBLIC_SERVER_API_URL,
  process.env.PUBLIC_SERVER_SOCKET_URL,
]) {
  const origin = parseOrigin(envUrl);
  if (origin && !connectSources.includes(origin)) {
    connectSources.push(origin);
    if (origin.startsWith("https://")) {
      const wsOrigin = origin.replace(/^https:\/\//, "wss://");
      if (!connectSources.includes(wsOrigin)) connectSources.push(wsOrigin);
    } else if (origin.startsWith("http://")) {
      const wsOrigin = origin.replace(/^http:\/\//, "ws://");
      if (!connectSources.includes(wsOrigin)) connectSources.push(wsOrigin);
    }
  }
}

const app = express();
app.disable("x-powered-by");
app.set(
  "trust proxy",
  process.env.TRUST_PROXY === "false" ? false : 1
);

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "blob:"],
        fontSrc: ["'self'", "data:"],
        connectSrc: connectSources,
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  })
);

app.get("/healthz", (_req, res) => {
  res.json({ ok: true });
});

app.use(express.static("dist/client/"));
app.use(ssrHandler);

app.use((err, _req, res, _next) => {
  console.error("[web error]", err instanceof Error ? err.message : err);
  if (!res.headersSent) {
    res.status(500).send("Internal server error");
  }
});

const server = app.listen(port, host, () => {
  console.log(`WEB running on ${host}:${port}`);
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}, shutting down web server...`);
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => {
    process.exit(1);
  }, 5000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
