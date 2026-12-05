import type { MessageState, PairingStatus } from "./constants.ts";

const MESSAGE_TRANSITIONS: Record<MessageState, readonly MessageState[]> = {
  sending: ["sent", "failed"],
  sent: ["delivered", "failed"],
  delivered: ["read"],
  read: [],
  failed: ["sending"],
};

const PAIRING_TRANSITIONS: Record<PairingStatus, readonly PairingStatus[]> = {
  pending_redeem: ["pending_approval", "expired"],
  pending_approval: ["approved", "rejected", "expired"],
  approved: ["used", "expired"],
  rejected: [],
  expired: [],
  used: [],
};

/**
 * Enforces valid forward-only message delivery transitions.
 * Never marks a message delivered directly from `sending` without server `sent` first,
 * and never transitions `sent` directly to `read` without `delivered` ACK.
 */
export function canTransitionMessageState(
  from: MessageState,
  to: MessageState,
): boolean {
  if (from === to) {
    return true;
  }
  return MESSAGE_TRANSITIONS[from].includes(to);
}

/**
 * Enforces single-use pairing session lifecycle transitions.
 */
export function canTransitionPairingState(
  from: PairingStatus,
  to: PairingStatus,
): boolean {
  return PAIRING_TRANSITIONS[from].includes(to);
}
