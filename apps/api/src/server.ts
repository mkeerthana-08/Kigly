import { createApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import { createLogger } from "./lib/logger.ts";
import { PrivateObjectStorage } from "./storage/object-storage.ts";
import { KiglyStore } from "./store/store.ts";

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger(config.logLevel);
  const store = new KiglyStore(config.dataFilePath);
  await store.init();
  const objectStorage = new PrivateObjectStorage(config.blobDirPath);

  const server = createApp({ config, store, objectStorage, logger });

  await new Promise<void>((resolve) => {
    server.listen(config.port, config.host, () => {
      logger.info("KIGLY API listening", {
        host: config.host,
        port: config.port,
        env: config.nodeEnv,
      });
      resolve();
    });
  });

  const shutdown = (signal: string) => {
    logger.info("shutdown signal received", { signal });
    server.close((err) => {
      if (err) {
        logger.error("error during shutdown", { errorMessage: err.message });
        process.exit(1);
      }
      process.exit(0);
    });
    server.closeIdleConnections?.();
    setTimeout(() => {
      server.closeAllConnections?.();
      process.exit(1);
    }, 5000).unref();
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((err) => {
  process.stderr.write(`Fatal startup error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
