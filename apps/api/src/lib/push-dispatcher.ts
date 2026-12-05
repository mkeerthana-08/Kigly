import type { StoredDevice } from "../store/store.ts";

export interface PushWakePayload {
  type: "kigly_wake";
  event: "message_available";
  conversationId: string;
  messageId: string;
}

export interface PushDispatcherPort {
  sendWake(device: StoredDevice, pushToken: string, payload: PushWakePayload): Promise<void>;
}

export class NoopPushDispatcher implements PushDispatcherPort {
  async sendWake(): Promise<void> {
    // No-op when FCM credentials are not configured in local dev.
  }
}

export interface DispatchedPushRecord {
  deviceId: string;
  userId: string;
  pushToken: string;
  payload: PushWakePayload;
}

export class RecordingPushDispatcher implements PushDispatcherPort {
  readonly sent: DispatchedPushRecord[] = [];

  async sendWake(
    device: StoredDevice,
    pushToken: string,
    payload: PushWakePayload,
  ): Promise<void> {
    this.sent.push({
      deviceId: device.id,
      userId: device.userId,
      pushToken,
      payload,
    });
  }
}
