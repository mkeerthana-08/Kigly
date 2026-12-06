import type {
  AllowedImageMime,
  DevicePlatform,
  DeviceStatus,
  EncryptionMode,
  MessageState,
  MessageType,
  PairingStatus,
  RetentionPolicy,
} from "./constants.ts";

export interface UserProfile {
  id: string;
  username?: string;
  displayName: string;
  email: string;
  emailVerified: boolean;
  retentionPolicy: RetentionPolicy;
  readReceiptsEnabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface DeviceRecord {
  id: string;
  userId: string;
  deviceName: string;
  platform: DevicePlatform;
  deviceType: string;
  deviceStatus: DeviceStatus;
  isOnline: boolean;
  lastSeenAt: string;
  createdAt: string;
  revokedAt: string | null;
}

export interface PairingSessionSummary {
  id: string;
  status: PairingStatus;
  expiresAt: string;
  requestingDeviceName: string | null;
  requestingPlatform: DevicePlatform | null;
  createdAt: string;
}

export interface ConversationRecord {
  id: string;
  participantUserIds: string[];
  isSelfConversation: boolean;
  title: string | null;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  nextSeq: number;
  createdAt: string;
  updatedAt: string;
}

export interface ContactRecord {
  id: string;
  peerUserId: string;
  peerDisplayName: string;
  peerEmail: string;
  nickname: string | null;
  status: "pending" | "accepted" | "rejected" | "blocked";
  direction: "incoming" | "outgoing";
  createdAt: string;
  updatedAt: string;
}

export interface MessageRecord {
  id: string;
  conversationId: string;
  senderUserId: string;
  senderDeviceId: string | null;
  clientMessageId: string;
  seq: number;
  messageType: MessageType;
  encryptionMode: EncryptionMode;
  textContent: string | null;
  encryptedPayload: string | null;
  attachmentId: string | null;
  replyToMessageId: string | null;
  deliveryState: MessageState;
  createdAt: string;
  editedAt: string | null;
  deletedAt: string | null;
}

export interface DeliveryReceiptRecord {
  id: string;
  messageId: string;
  conversationId: string;
  recipientUserId: string;
  recipientDeviceId: string;
  deliveryStatus: Exclude<MessageState, "sending">;
  sentAt: string;
  deliveredAt: string | null;
  readAt: string | null;
}

export interface AttachmentRecord {
  id: string;
  ownerUserId: string;
  conversationId: string;
  originalFileName: string;
  detectedMimeType: AllowedImageMime;
  fileSize: number;
  checksum: string;
  status: "pending" | "active" | "deleted" | "rejected";
  createdAt: string;
  expiresAt: string | null;
}

export interface QuietHoursConfig {
  enabled: boolean;
  startLocalTime: string; // HH:MM (24h)
  endLocalTime: string;   // HH:MM (24h)
  timezone: string;       // IANA timezone, e.g. "Asia/Kolkata"
}

export interface NotificationPreferenceRecord {
  id: string;
  userId: string;
  deviceId: string | null;
  enabled: boolean;
  showPreview: boolean;
  soundEnabled: boolean;
  messageAlertsEnabled: boolean;
  imageAlertsEnabled: boolean;
  mutedContactUserIds: string[];
  quietHours: QuietHoursConfig;
  updatedAt: string;
}

export interface NotificationHistoryItem {
  id: string;
  userId: string;
  category: "message" | "image" | "pairing" | "security";
  title: string;
  body: string;
  conversationId: string | null;
  messageId: string | null;
  suppressedByPolicy: boolean;
  readAt: string | null;
  createdAt: string;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    retryable: boolean;
    requestId?: string;
  };
}
