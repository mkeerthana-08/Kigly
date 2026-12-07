import React, { useEffect, useRef, useState } from "react";
import { LIMITS, isAllowedDeclaredImageMime } from "../../../../packages/shared/src/index.ts";
import {
  ApiClientError,
  type ConversationWithTitle,
  type KiglyApiClient,
  type NotificationTargetsResponse,
} from "../lib/api.ts";

export interface SharePanelProps {
  api: KiglyApiClient;
  onShared?: () => void;
}

function formatDeviceOptionLabel(label: string, platform: string, isOnline: boolean): string {
  const kind = platform === "android" ? "Phone" : platform === "windows" ? "Laptop / PC" : "Web";
  return `${label} (${kind}${isOnline ? " · Online" : ""})`;
}

export function SharePanel({ api, onShared }: SharePanelProps): React.ReactElement {
  const [conversations, setConversations] = useState<ConversationWithTitle[]>([]);
  const [targets, setTargets] = useState<NotificationTargetsResponse>({
    devices: [],
    pushTargets: [],
    contacts: [],
  });
  const [selectedTarget, setSelectedTarget] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [caption, setCaption] = useState("");
  const [progressText, setProgressText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const localEndpoint = api.getLocalPushEndpoint();
  const otherDevices = targets.devices.filter((d) => !d.isSelfDevice);
  const otherPushTargets = targets.pushTargets.filter((p) => p.endpoint !== localEndpoint);
  const peerConversations = conversations.filter((c) => !c.isSelfConversation);

  useEffect(() => {
    Promise.all([
      api.listConversations(),
      api.listNotificationTargets().catch(() => ({ devices: [], pushTargets: [], contacts: [] })),
    ])
      .then(([convRes, targetRes]) => {
        setConversations(convRes.conversations);
        setTargets(targetRes);
        const firstOtherDevice = targetRes.devices.find((d) => !d.isSelfDevice);
        const firstOtherPush = targetRes.pushTargets.find((p) => p.endpoint !== localEndpoint);
        const firstPeerConv = convRes.conversations.find((c) => !c.isSelfConversation);
        if (firstOtherDevice) {
          setSelectedTarget(`device:${firstOtherDevice.id}`);
        } else if (firstOtherPush) {
          setSelectedTarget(`push:${firstOtherPush.id}`);
        } else if (firstPeerConv) {
          setSelectedTarget(`conv:${firstPeerConv.id}`);
        } else if (convRes.conversations.some((c) => c.isSelfConversation)) {
          setSelectedTarget("self-all");
        }
      })
      .catch((err) => {
        setError(err instanceof ApiClientError ? err.message : "Could not load recipients.");
      });
  }, [api, localEndpoint]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>): void {
    setError(null);
    setNotice(null);
    const chosen = e.target.files?.[0] ?? null;
    if (!chosen) {
      setFile(null);
      setPreviewUrl(null);
      return;
    }
    if (!isAllowedDeclaredImageMime(chosen.type)) {
      setError("Only JPEG, PNG, and WebP images are supported.");
      return;
    }
    if (chosen.size > LIMITS.maxImageBytes) {
      setError("Image exceeds the 10 MiB size limit.");
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(chosen);
    setPreviewUrl(URL.createObjectURL(chosen));
  }

  async function handleSendImage(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    if (!file || !selectedTarget) return;
    setError(null);
    setNotice(null);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      let conversationId = "";
      let targetDeviceId: string | undefined;
      let targetSubscriptionId: string | undefined;

      if (selectedTarget.startsWith("conv:")) {
        conversationId = selectedTarget.slice("conv:".length);
      } else {
        const selfConv = conversations.find((c) => c.isSelfConversation);
        if (selfConv) {
          conversationId = selfConv.id;
        } else {
          const created = await api.createConversation();
          conversationId = created.conversation.id;
        }
        if (selectedTarget.startsWith("device:")) {
          targetDeviceId = selectedTarget.slice("device:".length);
        } else if (selectedTarget.startsWith("push:")) {
          targetSubscriptionId = selectedTarget.slice("push:".length);
        }
      }

      setProgressText("Requesting upload authorization...");
      const auth = await api.requestUploadAuthorisation({
        conversationId,
        fileName: file.name,
        mimeType: file.type,
        fileSize: file.size,
      });

      setProgressText("Uploading image to private storage...");
      await api.uploadAttachmentBytes(auth.uploadUrl, file, file.type, controller.signal);

      setProgressText("Verifying image & delivering...");
      const clientMessageId =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `${Date.now()}-${Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("")}`;

      await api.completeAttachmentUpload({
        attachmentId: auth.attachmentId,
        clientMessageId,
        ...(caption.trim() ? { caption: caption.trim() } : {}),
        ...(targetDeviceId ? { targetDeviceId } : {}),
        ...(targetSubscriptionId ? { targetSubscriptionId } : {}),
      });

      setProgressText(null);
      setNotice("Image shared privately!");
      setFile(null);
      setPreviewUrl(null);
      setCaption("");
      onShared?.();
    } catch (err) {
      setProgressText(null);
      if (err instanceof DOMException && err.name === "AbortError") {
        setNotice("Upload cancelled.");
      } else {
        setError(err instanceof ApiClientError ? err.message : "Image upload failed.");
      }
    } finally {
      abortRef.current = null;
    }
  }

  function handleCancel(): void {
    abortRef.current?.abort();
  }

  return (
    <div className="kigly-card">
      <h1 style={{ marginTop: 0 }}>Share a Private Image</h1>
      <p style={{ color: "var(--text-muted)" }}>
        Supported formats: JPEG, PNG, WebP (up to 10 MiB). Images are stored privately and shared
        via short-lived authorized links. Deleting an image removes it from KIGLY, though it cannot
        remove copies already saved locally by a recipient.
      </p>

      {error && <div role="alert" className="kigly-banner kigly-banner-error">{error}</div>}
      {notice && <div role="status" className="kigly-banner kigly-banner-success">{notice}</div>}

      <form onSubmit={handleSendImage}>
        <label className="kigly-field">
          <span>Recipient / Device</span>
          <select
            className="kigly-input"
            value={selectedTarget}
            onChange={(e) => setSelectedTarget(e.target.value)}
            required
          >
            <option value="">Select connected device or contact...</option>
            {otherDevices.map((d) => (
              <option key={d.key} value={d.key}>
                {formatDeviceOptionLabel(d.label, d.platform, d.isOnline)}
              </option>
            ))}
            {otherPushTargets.map((p) => (
              <option key={p.key} value={p.key}>
                {p.label} (Web Push)
              </option>
            ))}
            {peerConversations.map((c) => (
              <option key={c.id} value={`conv:${c.id}`}>
                {c.displayTitle}
              </option>
            ))}
            <option value="self-all">My Devices (all other connected devices)</option>
          </select>
        </label>

        <label className="kigly-field">
          <span>Choose image</span>
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={handleFileSelect}
          />
        </label>

        {previewUrl && (
          <div style={{ marginBottom: 14 }}>
            <img
              src={previewUrl}
              alt="Selected image preview"
              style={{ maxWidth: "100%", maxHeight: 280, borderRadius: 12 }}
            />
          </div>
        )}

        <label className="kigly-field">
          <span>Optional note</span>
          <input
            className="kigly-input"
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            placeholder="Add a caring note..."
            maxLength={500}
          />
        </label>

        {progressText && (
          <div className="kigly-banner" style={{ background: "var(--lavender-soft)" }}>
            {progressText}{" "}
            <button
              type="button"
              className="kigly-btn kigly-btn-secondary"
              onClick={handleCancel}
            >
              Cancel upload
            </button>
          </div>
        )}

        <button className="kigly-btn" type="submit" disabled={!file || !selectedTarget || Boolean(progressText)}>
          Send Image
        </button>
      </form>
    </div>
  );
}
