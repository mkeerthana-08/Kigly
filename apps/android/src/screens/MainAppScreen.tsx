import React, { useEffect, useState } from "react";
import { View, Text, TouchableOpacity, ScrollView, StyleSheet } from "react-native";
import { BRAND_THEME, type ConversationRecord, type DeviceRecord } from "../../../../packages/shared/src/index.ts";
import type { KiglyAndroidClient } from "../lib/androidClient.ts";

export interface MainAppScreenProps {
  client: KiglyAndroidClient;
  onSignedOut: () => void;
}

export function MainAppScreen({
  client,
  onSignedOut,
}: MainAppScreenProps): React.ReactElement {
  const [devices, setDevices] = useState<DeviceRecord[]>([]);
  const [conversations, setConversations] = useState<ConversationRecord[]>([]);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([client.listDevices(), client.listConversations()])
      .then(([d, c]) => {
        setDevices(d.devices);
        setConversations(c.conversations);
      })
      .catch((err) => {
        setErrorText(err instanceof Error ? err.message : "Failed to load KIGLY data.");
      });
  }, [client]);

  return (
    <ScrollView style={styles.container}>
      {errorText && <Text style={{ color: "#B42318", marginBottom: 8 }}>{errorText}</Text>}
      <Text style={styles.heading}>Connected Devices ({devices.length})</Text>
      {devices.map((d) => (
        <View key={d.id} style={styles.card}>
          <Text style={styles.title}>{d.deviceName}</Text>
          <Text style={styles.muted}>
            {d.platform} · {d.deviceStatus === "revoked" ? "Revoked" : d.isOnline ? "Online" : "Offline"}
          </Text>
        </View>
      ))}

      <Text style={styles.heading}>Conversations ({conversations.length})</Text>
      {conversations.map((c) => (
        <View key={c.id} style={styles.card}>
          <Text style={styles.title}>{c.title ?? "Conversation"}</Text>
          <Text style={styles.muted}>{c.lastMessagePreview ?? "No messages yet"}</Text>
        </View>
      ))}

      <View style={styles.card}>
        <Text style={styles.title}>Android Background Delivery Notice</Text>
        <Text style={styles.muted}>
          KIGLY uses Firebase Cloud Messaging wake pings and fetches your messages securely over
          HTTPS. Battery-saving modes, Do Not Disturb, or force-stopping KIGLY may delay alerts.
        </Text>
      </View>

      <TouchableOpacity style={styles.btn} onPress={onSignedOut}>
        <Text style={styles.btnText}>Sign out</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 18, backgroundColor: BRAND_THEME.light.warmWhite },
  heading: { fontSize: 18, fontWeight: "700", marginVertical: 10, color: BRAND_THEME.light.textPrimary },
  card: { backgroundColor: BRAND_THEME.light.surface, borderRadius: 14, padding: 14, marginBottom: 10, borderWidth: 1, borderColor: BRAND_THEME.light.border },
  title: { fontSize: 15, fontWeight: "600", color: BRAND_THEME.light.textPrimary },
  muted: { fontSize: 13, color: BRAND_THEME.light.textMuted, marginTop: 4 },
  btn: { backgroundColor: BRAND_THEME.light.blush, borderRadius: 12, padding: 12, alignItems: "center", marginVertical: 16 },
  btnText: { color: BRAND_THEME.light.textPrimary, fontWeight: "600" },
});
