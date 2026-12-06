import {
  ALLOWED_IMAGE_MIMES,
  DEVICE_PLATFORMS,
  LIMITS,
  type AllowedImageMime,
  type DevicePlatform,
} from "./constants.ts";

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string; message: string };

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_REGEX = /^[a-z0-9](?:[a-z0-9._-]{1,30}[a-z0-9])?$/;
const PAIRING_CODE_REGEX = /^\d{6}$/;

export function validateUsername(raw: unknown): ValidationResult<string> {
  if (typeof raw !== "string") {
    return { ok: false, code: "INVALID_USERNAME", message: "Username must be a string." };
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized.length < 3 || normalized.length > 32 || !USERNAME_REGEX.test(normalized)) {
    return {
      ok: false,
      code: "INVALID_USERNAME",
      message: "Username must be 3–32 characters using letters, numbers, '.', '_', or '-'.",
    };
  }
  return { ok: true, value: normalized };
}

export function validateEmail(raw: unknown): ValidationResult<string> {
  if (typeof raw !== "string") {
    return { ok: false, code: "INVALID_EMAIL", message: "Email must be a string." };
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized.length < 5 || normalized.length > 254 || !EMAIL_REGEX.test(normalized)) {
    return { ok: false, code: "INVALID_EMAIL", message: "Enter a valid email address." };
  }
  return { ok: true, value: normalized };
}

export function validatePassword(raw: unknown): ValidationResult<string> {
  if (typeof raw !== "string") {
    return { ok: false, code: "INVALID_PASSWORD", message: "Password must be a string." };
  }
  if (raw.length < LIMITS.minPasswordLength) {
    return {
      ok: false,
      code: "PASSWORD_TOO_SHORT",
      message: `Password must be at least ${LIMITS.minPasswordLength} characters.`,
    };
  }
  if (raw.length > LIMITS.maxPasswordLength) {
    return {
      ok: false,
      code: "PASSWORD_TOO_LONG",
      message: `Password must be at most ${LIMITS.maxPasswordLength} characters.`,
    };
  }
  return { ok: true, value: raw };
}

export function validateDeviceName(raw: unknown): ValidationResult<string> {
  if (typeof raw !== "string") {
    return { ok: false, code: "INVALID_DEVICE_NAME", message: "Device name must be a string." };
  }
  const trimmed = raw.trim();
  if (trimmed.length < 1 || trimmed.length > LIMITS.maxDeviceNameLength) {
    return {
      ok: false,
      code: "INVALID_DEVICE_NAME",
      message: `Device name must be 1–${LIMITS.maxDeviceNameLength} characters.`,
    };
  }
  return { ok: true, value: trimmed };
}

export function validatePlatform(raw: unknown): ValidationResult<DevicePlatform> {
  if (typeof raw !== "string" || !DEVICE_PLATFORMS.includes(raw as DevicePlatform)) {
    return {
      ok: false,
      code: "INVALID_PLATFORM",
      message: `Platform must be one of: ${DEVICE_PLATFORMS.join(", ")}.`,
    };
  }
  return { ok: true, value: raw as DevicePlatform };
}

export function validatePairingCode(raw: unknown): ValidationResult<string> {
  if (typeof raw !== "string") {
    return { ok: false, code: "INVALID_PAIRING_CODE", message: "Pairing code must be a string." };
  }
  const cleaned = raw.replace(/\s+/g, "");
  if (!PAIRING_CODE_REGEX.test(cleaned)) {
    return {
      ok: false,
      code: "INVALID_PAIRING_CODE",
      message: "Pairing code must be a 6-digit number.",
    };
  }
  return { ok: true, value: cleaned };
}

export function validateMessageText(raw: unknown): ValidationResult<string> {
  if (typeof raw !== "string") {
    return { ok: false, code: "INVALID_MESSAGE", message: "Message text must be a string." };
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: false, code: "EMPTY_MESSAGE", message: "Message cannot be empty." };
  }
  if (trimmed.length > LIMITS.maxMessageLength) {
    return {
      ok: false,
      code: "MESSAGE_TOO_LONG",
      message: `Message exceeds ${LIMITS.maxMessageLength} characters.`,
    };
  }
  return { ok: true, value: trimmed };
}

export function isAllowedDeclaredImageMime(
  mime: unknown,
): mime is AllowedImageMime {
  return (
    typeof mime === "string" &&
    ALLOWED_IMAGE_MIMES.includes(mime as AllowedImageMime)
  );
}

/**
 * Inspects file magic bytes instead of trusting file extensions or Content-Type headers.
 * Supports JPEG (FF D8 FF), PNG (89 50 4E 47 0D 0A 1A 0A), and WebP (RIFF....WEBP).
 */
export function detectImageMimeFromBytes(bytes: Uint8Array): AllowedImageMime | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x45 && // E
    bytes[10] === 0x42 && // B
    bytes[11] === 0x50 // P
  ) {
    return "image/webp";
  }
  return null;
}
