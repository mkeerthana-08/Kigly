import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { ApiConfig } from "./config.ts";
import { generateId } from "./lib/crypto.ts";
import { applySecurityHeaders, HttpError, sendError, sendJson } from "./lib/http.ts";
import { tryServeStaticWeb } from "./lib/static-web.ts";
import type { Logger } from "./lib/logger.ts";
import { NoopPushDispatcher, type PushDispatcherPort } from "./lib/push-dispatcher.ts";
import { SlidingWindowRateLimiter } from "./lib/rate-limiter.ts";
import { RealtimeHub } from "./realtime/ws-hub.ts";
import {
  handleForgotPassword,
  handleLogin,
  handleLogout,
  handleRefresh,
  handleRegister,
  handleResetPassword,
  handleVerifyEmail,
} from "./routes/auth.ts";
import {
  handleChangePassword,
  handleDeleteAccount,
  handleExportAccountData,
  handleGetActivity,
  handleGetMe,
  handleLogoutAll,
  handleUpdatePreferences,
} from "./routes/account.ts";
import {
  handleAcceptContact,
  handleBlockContact,
  handleCreateContactInvite,
  handleListContacts,
  handleRedeemContactInvite,
  handleRejectContact,
  handleRemoveContact,
  handleUpdateContactNickname,
} from "./routes/contacts.ts";
import {
  handleCompleteUpload,
  handleDeleteAttachment,
  handleDownloadAuthorisation,
  handleDownloadBlob,
  handleUploadAuthorisation,
  handleUploadBlob,
} from "./routes/attachments.ts";
import { PrivateObjectStorage, type ObjectStoragePort } from "./storage/object-storage.ts";
import {
  handleClearPushToken,
  handleDeviceHeartbeat,
  handleListDevices,
  handleRegisterPushToken,
  handleRenameDevice,
  handleRevokeDevice,
} from "./routes/devices.ts";
import {
  handleAckDelivered,
  handleCreateConversation,
  handleDeleteMessage,
  handleListConversations,
  handleListMessages,
  handleListPendingMessages,
  handleMarkRead,
  handleSendMessage,
} from "./routes/messages.ts";
import {
  handleApprovePairing,
  handleClaimPairing,
  handleCreatePairing,
  handleListPendingPairings,
  handleRedeemPairing,
  handleRejectPairing,
} from "./routes/pairing.ts";
import {
  handleGetNotificationSettings,
  handleGetVapidPublicKey,
  handleListNotificationHistory,
  handleListNotificationTargets,
  handleMarkAllNotificationsRead,
  handleSendCustomNotification,
  handleSendTestNotification,
  handleSubscribeWebPush,
  handleUnsubscribeWebPush,
  handleUpdateNotificationSettings,
} from "./routes/settings.ts";
import type { KiglyStore } from "./store/store.ts";

export interface AppDependencies {
  config: ApiConfig;
  store: KiglyStore;
  logger: Logger;
  objectStorage?: ObjectStoragePort;
  pushDispatcher?: PushDispatcherPort;
  limiter?: SlidingWindowRateLimiter;
  now?: () => number;
}

export interface KiglyAppInstance {
  server: Server;
  hub: RealtimeHub;
}

export function createAppWithHub(deps: AppDependencies): KiglyAppInstance {
  const limiter = deps.limiter ?? new SlidingWindowRateLimiter();
  const objectStorage = deps.objectStorage ?? new PrivateObjectStorage(null);
  const pushDispatcher = deps.pushDispatcher ?? new NoopPushDispatcher();
  const hub = new RealtimeHub(deps.config, deps.store, deps.logger, deps.now ?? Date.now);
  const routeDeps = {
    config: deps.config,
    store: deps.store,
    objectStorage,
    pushDispatcher,
    limiter,
    logger: deps.logger,
    hub,
    ...(deps.now ? { now: deps.now } : {}),
  };

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const requestId = generateId();
    const reqOrigin = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
    applySecurityHeaders(res, deps.config.webOrigin, reqOrigin);
    res.setHeader("X-Request-Id", requestId);

    if (req.method === "OPTIONS") {
      res.statusCode = 204;
      res.end();
      return;
    }

    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    const method = req.method ?? "GET";
    const routeKey = `${method} ${url.pathname}`;

    try {
      switch (routeKey) {
        case "GET /health/live":
          sendJson(res, 200, { status: "live", service: "kigly-api" });
          return;
        case "GET /health/ready":
          sendJson(res, 200, { status: "ready", service: "kigly-api" });
          return;
        case "POST /api/auth/register":
          await handleRegister(req, res, routeDeps);
          return;
        case "POST /api/auth/verify-email":
          await handleVerifyEmail(req, res, routeDeps);
          return;
        case "POST /api/auth/login":
          await handleLogin(req, res, routeDeps);
          return;
        case "POST /api/auth/refresh":
          await handleRefresh(req, res, routeDeps);
          return;
        case "POST /api/auth/logout":
          await handleLogout(req, res, routeDeps);
          return;
        case "POST /api/auth/forgot-password":
          await handleForgotPassword(req, res, routeDeps);
          return;
        case "POST /api/auth/reset-password":
          await handleResetPassword(req, res, routeDeps);
          return;
        case "GET /api/account/me":
          await handleGetMe(req, res, routeDeps);
          return;
        case "PATCH /api/account/password":
          await handleChangePassword(req, res, routeDeps);
          return;
        case "POST /api/account/logout-all":
          await handleLogoutAll(req, res, routeDeps);
          return;
        case "GET /api/account/activity":
          await handleGetActivity(req, res, routeDeps);
          return;
        case "PATCH /api/account/preferences":
          await handleUpdatePreferences(req, res, routeDeps);
          return;
        case "GET /api/account/export":
          await handleExportAccountData(req, res, routeDeps);
          return;
        case "DELETE /api/account":
          await handleDeleteAccount(req, res, routeDeps);
          return;
        case "GET /api/settings/notifications":
          await handleGetNotificationSettings(req, res, url, routeDeps);
          return;
        case "PATCH /api/settings/notifications":
          await handleUpdateNotificationSettings(req, res, routeDeps);
          return;
        case "GET /api/notifications/history":
          await handleListNotificationHistory(req, res, routeDeps);
          return;
        case "POST /api/notifications/read-all":
          await handleMarkAllNotificationsRead(req, res, routeDeps);
          return;
        case "POST /api/notifications/test":
          await handleSendTestNotification(req, res, routeDeps);
          return;
        case "POST /api/notifications/send":
          await handleSendCustomNotification(req, res, routeDeps);
          return;
        case "GET /api/notifications/targets":
          await handleListNotificationTargets(req, res, routeDeps);
          return;
        case "GET /api/push/vapid-public-key":
          await handleGetVapidPublicKey(req, res, routeDeps);
          return;
        case "POST /api/push/subscribe":
          await handleSubscribeWebPush(req, res, routeDeps);
          return;
        case "DELETE /api/push/subscribe":
          await handleUnsubscribeWebPush(req, res, routeDeps);
          return;
        case "POST /api/pairing/create":
          await handleCreatePairing(req, res, routeDeps);
          return;
        case "GET /api/pairing/pending":
          await handleListPendingPairings(req, res, routeDeps);
          return;
        case "POST /api/pairing/redeem":
          await handleRedeemPairing(req, res, routeDeps);
          return;
        case "POST /api/pairing/approve":
          await handleApprovePairing(req, res, routeDeps);
          return;
        case "POST /api/pairing/reject":
          await handleRejectPairing(req, res, routeDeps);
          return;
        case "POST /api/pairing/claim":
          await handleClaimPairing(req, res, routeDeps);
          return;
        case "GET /api/devices":
          await handleListDevices(req, res, routeDeps);
          return;
        case "POST /api/devices/heartbeat":
          await handleDeviceHeartbeat(req, res, routeDeps);
          return;
        case "POST /api/devices/push-token":
          await handleRegisterPushToken(req, res, routeDeps);
          return;
        case "DELETE /api/devices/push-token":
          await handleClearPushToken(req, res, routeDeps);
          return;
        case "POST /api/contacts/invite":
          await handleCreateContactInvite(req, res, routeDeps);
          return;
        case "POST /api/contacts/redeem":
          await handleRedeemContactInvite(req, res, routeDeps);
          return;
        case "GET /api/contacts":
          await handleListContacts(req, res, routeDeps);
          return;
        case "GET /api/conversations":
          await handleListConversations(req, res, routeDeps);
          return;
        case "POST /api/conversations":
          await handleCreateConversation(req, res, routeDeps);
          return;
        case "POST /api/messages":
          await handleSendMessage(req, res, routeDeps);
          return;
        case "GET /api/messages/pending":
          await handleListPendingMessages(req, res, routeDeps);
          return;
        case "POST /api/attachments/upload-authorisation":
          await handleUploadAuthorisation(req, res, routeDeps);
          return;
        case "POST /api/attachments/complete":
          await handleCompleteUpload(req, res, routeDeps);
          return;
        default: {
          // Parameterized routes (segment-split avoids regex backtracking and false-positive exec alerts)
          const segments = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
          if (segments[0] === "api" && segments[1] === "devices" && segments.length === 3) {
            const deviceId = segments[2]!;
            if (method === "PATCH") {
              await handleRenameDevice(req, res, deviceId, routeDeps);
              return;
            }
            if (method === "DELETE") {
              await handleRevokeDevice(req, res, deviceId, routeDeps);
              return;
            }
          }

          if (segments[0] === "api" && segments[1] === "contacts" && segments[2]) {
            const contactId = segments[2];
            const action = segments[3];
            if (segments.length === 4 && method === "POST" && action === "accept") {
              await handleAcceptContact(req, res, contactId, routeDeps);
              return;
            }
            if (segments.length === 4 && method === "POST" && action === "reject") {
              await handleRejectContact(req, res, contactId, routeDeps);
              return;
            }
            if (segments.length === 4 && method === "POST" && action === "block") {
              await handleBlockContact(req, res, contactId, routeDeps);
              return;
            }
            if (segments.length === 3 && method === "PATCH") {
              await handleUpdateContactNickname(req, res, contactId, routeDeps);
              return;
            }
            if (segments.length === 3 && method === "DELETE") {
              await handleRemoveContact(req, res, contactId, routeDeps);
              return;
            }
          }

          if (
            segments[0] === "api" &&
            segments[1] === "conversations" &&
            segments[2] &&
            segments[3] === "messages" &&
            segments.length === 4 &&
            method === "GET"
          ) {
            await handleListMessages(req, res, segments[2], url, routeDeps);
            return;
          }

          if (segments[0] === "api" && segments[1] === "messages" && segments[2]) {
            const messageId = segments[2];
            const action = segments[3];
            if (segments.length === 4 && method === "POST" && action === "ack-delivered") {
              await handleAckDelivered(req, res, messageId, routeDeps);
              return;
            }
            if (segments.length === 4 && method === "PATCH" && action === "read") {
              await handleMarkRead(req, res, messageId, routeDeps);
              return;
            }
            if (segments.length === 3 && method === "DELETE") {
              await handleDeleteMessage(req, res, messageId, routeDeps);
              return;
            }
          }

          if (segments[0] === "api" && segments[1] === "attachments") {
            if (segments[2] === "upload" && segments[3] && segments.length === 4 && method === "PUT") {
              await handleUploadBlob(req, res, segments[3], routeDeps);
              return;
            }
            if (segments[2] === "download" && segments[3] && segments.length === 4 && method === "GET") {
              await handleDownloadBlob(req, res, segments[3], url, routeDeps);
              return;
            }
            if (
              segments[2] &&
              segments[3] === "download-authorisation" &&
              segments.length === 4 &&
              method === "GET"
            ) {
              await handleDownloadAuthorisation(req, res, segments[2], routeDeps);
              return;
            }
            if (segments[2] && segments.length === 3 && method === "DELETE") {
              await handleDeleteAttachment(req, res, segments[2], routeDeps);
              return;
            }
          }

          if (
            deps.config.webDistDir &&
            (await tryServeStaticWeb(deps.config.webDistDir, url.pathname, method, res))
          ) {
            return;
          }

          sendError(res, 404, "NOT_FOUND", `Route ${routeKey} not found.`, requestId);
        }
      }
    } catch (err) {
      if (err instanceof HttpError) {
        sendError(res, err.status, err.code, err.message, requestId, err.retryable);
        return;
      }
      deps.logger.error("unhandled request error", {
        requestId,
        routeKey,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
      sendError(res, 500, "INTERNAL_ERROR", "An unexpected error occurred.", requestId, true);
    }
  });

  hub.attach(server);
  server.on("close", () => hub.closeAll());
  return { server, hub };
}

export function createApp(deps: AppDependencies): Server {
  return createAppWithHub(deps).server;
}
