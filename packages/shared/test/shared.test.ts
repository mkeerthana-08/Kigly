import test from "node:test";
import assert from "node:assert/strict";
import {
  LIMITS,
  SOCKET_EVENTS,
  canTransitionMessageState,
  canTransitionPairingState,
  detectImageMimeFromBytes,
  validateDeviceName,
  validateEmail,
  validateMessageText,
  validatePairingCode,
  validatePassword,
  validatePlatform,
} from "../src/index.ts";

test("validateEmail normalizes valid emails and rejects invalid ones", () => {
  const ok = validateEmail("  Alex@Example.COM ");
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.value, "alex@example.com");

  assert.equal(validateEmail("not-an-email").ok, false);
  assert.equal(validateEmail(123).ok, false);
});

test("validatePassword enforces length bounds", () => {
  assert.equal(validatePassword("short").ok, false);
  assert.equal(validatePassword("correct-horse-battery").ok, true);
  assert.equal(validatePassword("a".repeat(LIMITS.maxPasswordLength + 1)).ok, false);
});

test("validatePairingCode accepts 6 digits (with optional spaces) and rejects bad inputs", () => {
  const res = validatePairingCode("729 481");
  assert.equal(res.ok, true);
  if (res.ok) assert.equal(res.value, "729481");

  assert.equal(validatePairingCode("12345").ok, false);
  assert.equal(validatePairingCode("abcdef").ok, false);
});

test("validateDeviceName, validatePlatform, and validateMessageText enforce boundaries", () => {
  assert.equal(validateDeviceName("My Windows Laptop").ok, true);
  assert.equal(validateDeviceName("   ").ok, false);

  assert.equal(validatePlatform("windows-agent").ok, true);
  assert.equal(validatePlatform("smart-fridge").ok, false);

  assert.equal(validateMessageText("Hello!").ok, true);
  assert.equal(validateMessageText("   ").ok, false);
  assert.equal(validateMessageText("x".repeat(LIMITS.maxMessageLength + 1)).ok, false);
});

test("canTransitionMessageState enforces delivery state machine invariants", () => {
  assert.equal(canTransitionMessageState("sending", "sent"), true);
  assert.equal(canTransitionMessageState("sent", "delivered"), true);
  assert.equal(canTransitionMessageState("delivered", "read"), true);
  assert.equal(canTransitionMessageState("sending", "failed"), true);
  assert.equal(canTransitionMessageState("failed", "sending"), true);

  // Must not skip delivered or regress backwards
  assert.equal(canTransitionMessageState("sent", "read"), false);
  assert.equal(canTransitionMessageState("delivered", "sent"), false);
  assert.equal(canTransitionMessageState("read", "delivered"), false);
});

test("canTransitionPairingState enforces single-use pairing lifecycle", () => {
  assert.equal(canTransitionPairingState("pending_redeem", "pending_approval"), true);
  assert.equal(canTransitionPairingState("pending_approval", "approved"), true);
  assert.equal(canTransitionPairingState("approved", "used"), true);

  // Used or rejected sessions cannot be reused
  assert.equal(canTransitionPairingState("used", "approved"), false);
  assert.equal(canTransitionPairingState("rejected", "approved"), false);
});

test("detectImageMimeFromBytes identifies JPEG/PNG/WebP and rejects spoofed executables", () => {
  assert.equal(
    detectImageMimeFromBytes(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00])),
    "image/jpeg",
  );
  assert.equal(
    detectImageMimeFromBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    "image/png",
  );
  assert.equal(
    detectImageMimeFromBytes(
      new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]),
    ),
    "image/webp",
  );
  // Spoofed Windows PE executable ("MZ...")
  assert.equal(
    detectImageMimeFromBytes(new Uint8Array([0x4d, 0x5a, 0x90, 0x00])),
    null,
  );
  assert.equal(detectImageMimeFromBytes(new Uint8Array([])), null);
});

test("SOCKET_EVENTS contains all expected blueprint events", () => {
  assert.equal(SOCKET_EVENTS.deviceRevoked, "device:revoked");
  assert.equal(SOCKET_EVENTS.messageNew, "message:new");
  assert.equal(SOCKET_EVENTS.pairingRequested, "pairing:requested");
});
