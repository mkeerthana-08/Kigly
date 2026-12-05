import type { DeviceRecord, UserProfile } from "../../../../packages/shared/src/index.ts";

export interface StoredAndroidSession {
  accessToken: string;
  refreshToken: string;
  expiresInSeconds: number;
  user: UserProfile;
  device?: DeviceRecord;
}

export interface SecureTokenStorage {
  saveSession(session: StoredAndroidSession): Promise<void>;
  loadSession(): Promise<StoredAndroidSession | null>;
  clearSession(): Promise<void>;
}

const SESSION_KEY = "kigly.android.session.v1";

/**
 * In-memory implementation for deterministic Node/unit testing.
 */
export class InMemoryTokenStorage implements SecureTokenStorage {
  private session: StoredAndroidSession | null = null;

  async saveSession(session: StoredAndroidSession): Promise<void> {
    this.session = session;
  }

  async loadSession(): Promise<StoredAndroidSession | null> {
    return this.session;
  }

  async clearSession(): Promise<void> {
    this.session = null;
  }
}

/**
 * React Native EncryptedSharedPreferences / Keystore storage adapter.
 */
export class EncryptedStorageAdapter implements SecureTokenStorage {
  async saveSession(session: StoredAndroidSession): Promise<void> {
    const EncryptedStorage = (await import("react-native-encrypted-storage")).default;
    await EncryptedStorage.setItem(SESSION_KEY, JSON.stringify(session));
  }

  async loadSession(): Promise<StoredAndroidSession | null> {
    const EncryptedStorage = (await import("react-native-encrypted-storage")).default;
    const raw = await EncryptedStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as StoredAndroidSession;
    } catch {
      return null;
    }
  }

  async clearSession(): Promise<void> {
    const EncryptedStorage = (await import("react-native-encrypted-storage")).default;
    await EncryptedStorage.removeItem(SESSION_KEY);
  }
}
