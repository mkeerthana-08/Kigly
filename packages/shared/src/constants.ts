/**
 * Core KIGLY constants, limits, real-time event names, and brand palette.
 * Single source of truth shared across API, Web, and client validators.
 */

export const APP_NAME = "KIGLY" as const;
export const APP_TAGLINE = "A little care, wherever you are." as const;

export const DEVICE_PLATFORMS = ["web", "windows-agent", "android"] as const;
export type DevicePlatform = (typeof DEVICE_PLATFORMS)[number];

export const DEVICE_STATUSES = ["active", "revoked"] as const;
export type DeviceStatus = (typeof DEVICE_STATUSES)[number];

export const PAIRING_STATUSES = [
  "pending_redeem",
  "pending_approval",
  "approved",
  "rejected",
  "expired",
  "used",
] as const;
export type PairingStatus = (typeof PAIRING_STATUSES)[number];

export const MESSAGE_TYPES = ["text", "image"] as const;
export type MessageType = (typeof MESSAGE_TYPES)[number];

export const MESSAGE_STATES = [
  "sending",
  "sent",
  "delivered",
  "read",
  "failed",
] as const;
export type MessageState = (typeof MESSAGE_STATES)[number];

export const RETENTION_POLICIES = ["30d", "90d", "manual"] as const;
export type RetentionPolicy = (typeof RETENTION_POLICIES)[number];

export const ENCRYPTION_MODES = ["transport-acl", "e2ee-v1"] as const;
export type EncryptionMode = (typeof ENCRYPTION_MODES)[number];

export const ALLOWED_IMAGE_MIMES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;
export type AllowedImageMime = (typeof ALLOWED_IMAGE_MIMES)[number];

export const LIMITS = {
  maxImageBytes: 10 * 1024 * 1024, // 10 MiB per blueprint Section 4.5
  maxMessageLength: 4000,
  maxDeviceNameLength: 64,
  maxDisplayNameLength: 64,
  minPasswordLength: 10,
  maxPasswordLength: 128,
  pairingCodeDigits: 6,
  pairingCodeTtlSeconds: 120,
  signedDownloadTtlSeconds: 120,
} as const;

/**
 * Real-time Socket.IO event names matching Blueprint Section 9.
 */
export const SOCKET_EVENTS = {
  deviceOnline: "device:online",
  deviceOffline: "device:offline",
  messageNew: "message:new",
  messageDelivered: "message:delivered",
  messageRead: "message:read",
  messageDeleted: "message:deleted",
  attachmentAvailable: "attachment:available",
  pairingRequested: "pairing:requested",
  pairingApproved: "pairing:approved",
  deviceRevoked: "device:revoked",
  contactRequested: "contact:requested",
  notificationsUpdated: "settings:notifications_updated",
  notificationAlert: "notification:alert",
} as const;

export const BRAND_THEME = {
  light: {
    lavender: "#B8A9E8",
    lavenderSoft: "#EFEAFD",
    blush: "#F5C6D6",
    blushSoft: "#FDF1F5",
    warmWhite: "#FAF8F5",
    surface: "#FFFFFF",
    textPrimary: "#231F2E",
    textMuted: "#5F5870",
    border: "#E6E0F0",
  },
  dark: {
    lavender: "#9F8CE0",
    lavenderSoft: "#2A2438",
    blush: "#D98FA8",
    blushSoft: "#38242D",
    warmWhite: "#16141C",
    surface: "#1F1C28",
    textPrimary: "#F6F3FA",
    textMuted: "#B7AFC7",
    border: "#342E44",
  },
} as const;
