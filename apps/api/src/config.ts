import { existsSync } from "node:fs";
import { resolve } from "node:path";

export type NodeEnv = "development" | "test" | "production";

export interface ApiConfig {
  nodeEnv: NodeEnv;
  port: number;
  host: string;
  webOrigin: string;
  webDistDir?: string | null;
  jwtAccessSecret: string;
  jwtAccessTtlSeconds: number;
  refreshTokenTtlDays: number;
  dataFilePath: string;
  blobDirPath: string;
  logLevel: "debug" | "info" | "warn" | "error";
}

function parsePositiveInt(raw: string | undefined, fallback: number, name: string): number {
  if (raw === undefined || raw.trim() === "") {
    return fallback;
  }
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`Invalid configuration: ${name} must be a positive integer (got "${raw}").`);
  }
  return n;
}

/**
 * Parses and validates runtime environment configuration once at startup.
 * Fails closed in production if weak or missing secrets are supplied.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const rawEnv = env.NODE_ENV ?? "development";
  if (rawEnv !== "development" && rawEnv !== "test" && rawEnv !== "production") {
    throw new Error(`Invalid NODE_ENV "${rawEnv}". Expected development | test | production.`);
  }

  const port = parsePositiveInt(env.PORT ?? env.API_PORT, 4000, "PORT");
  const defaultHost = env.PORT || rawEnv === "production" ? "0.0.0.0" : "127.0.0.1";
  const defaultWebDist = resolve("apps/web/dist");
  const webDistDir =
    env.WEB_DIST_DIR !== undefined
      ? env.WEB_DIST_DIR.trim() || null
      : rawEnv !== "test" && existsSync(resolve(defaultWebDist, "index.html"))
        ? defaultWebDist
        : null;
  const jwtAccessTtlSeconds = parsePositiveInt(
    env.JWT_ACCESS_TTL_SECONDS,
    900,
    "JWT_ACCESS_TTL_SECONDS",
  );
  const refreshTokenTtlDays = parsePositiveInt(
    env.REFRESH_TOKEN_TTL_DAYS,
    30,
    "REFRESH_TOKEN_TTL_DAYS",
  );

  const secret =
    env.JWT_ACCESS_SECRET ??
    (rawEnv === "production" ? "" : "kigly-dev-access-secret-change-in-production-32bytes");

  if (secret.length < 32) {
    throw new Error(
      "Invalid configuration: JWT_ACCESS_SECRET must be at least 32 characters.",
    );
  }
  if (rawEnv === "production" && secret.includes("change-in-production")) {
    throw new Error("Refusing to start in production with placeholder JWT_ACCESS_SECRET.");
  }

  const rawLevel = env.LOG_LEVEL ?? "info";
  const logLevel =
    rawLevel === "debug" || rawLevel === "info" || rawLevel === "warn" || rawLevel === "error"
      ? rawLevel
      : "info";

  return {
    nodeEnv: rawEnv,
    port,
    host: env.API_HOST ?? defaultHost,
    webOrigin:
      env.WEB_ORIGIN ?? env.PUBLIC_URL ?? env.RENDER_EXTERNAL_URL ?? "http://localhost:5173",
    webDistDir,
    jwtAccessSecret: secret,
    jwtAccessTtlSeconds,
    refreshTokenTtlDays,
    dataFilePath: env.KIGLY_DATA_FILE ?? ".kigly-data/db.json",
    blobDirPath: env.KIGLY_BLOB_DIR ?? ".kigly-data/blobs",
    logLevel,
  };
}
