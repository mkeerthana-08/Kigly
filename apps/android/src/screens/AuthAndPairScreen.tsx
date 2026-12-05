import React, { useState } from "react";
import { View, Text, TextInput, TouchableOpacity, StyleSheet } from "react-native";
import { APP_NAME, APP_TAGLINE, BRAND_THEME } from "../../../../packages/shared/src/index.ts";
import type { KiglyAndroidClient } from "../lib/androidClient.ts";

export interface AuthAndPairScreenProps {
  client: KiglyAndroidClient;
  onPaired: () => void;
}

export function AuthAndPairScreen({
  client,
  onPaired,
}: AuthAndPairScreenProps): React.ReactElement {
  const [mode, setMode] = useState<"pair" | "login">("pair");
  const [codeOrQr, setCodeOrQr] = useState("");
  const [deviceName, setDeviceName] = useState("My Android Phone");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [statusText, setStatusText] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  async function handlePair(): Promise<void> {
    setErrorText(null);
    setStatusText("Submitting pairing code...");
    try {
      const redeemed = await client.redeemPairing(codeOrQr, deviceName);
      setStatusText("Waiting for approval on your paired device...");
      const deadline = Date.now() + 125_000;
      while (Date.now() < deadline) {
        const claimed = await client.claimPairing(redeemed.pairingSessionId, redeemed.claimSecret);
        if (claimed.status === "used") {
          onPaired();
          return;
        }
        await new Promise((r) => setTimeout(r, 1500));
      }
      setErrorText("Pairing request expired.");
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : "Pairing failed.");
    } finally {
      setStatusText(null);
    }
  }

  async function handleLogin(): Promise<void> {
    setErrorText(null);
    try {
      await client.login(email, password);
      onPaired();
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : "Sign in failed.");
    }
  }

  return (
    <View style={styles.container}>
      <Text style={styles.title}>{APP_NAME}</Text>
      <Text style={styles.subtitle}>{APP_TAGLINE}</Text>

      {errorText && <Text style={styles.error}>{errorText}</Text>}
      {statusText && <Text style={styles.status}>{statusText}</Text>}

      {mode === "pair" ? (
        <View style={styles.card}>
          <Text style={styles.heading}>Connect this Android phone</Text>
          <TextInput
            style={styles.input}
            placeholder="6-digit code or kigly://pair?code=..."
            value={codeOrQr}
            onChangeText={setCodeOrQr}
          />
          <TextInput
            style={styles.input}
            placeholder="Device name"
            value={deviceName}
            onChangeText={setDeviceName}
          />
          <TouchableOpacity style={styles.btn} onPress={handlePair}>
            <Text style={styles.btnText}>Pair Device</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => setMode("login")}>
            <Text style={styles.link}>Or sign in with email</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View style={styles.card}>
          <Text style={styles.heading}>Sign in</Text>
          <TextInput
            style={styles.input}
            placeholder="Email"
            autoCapitalize="none"
            value={email}
            onChangeText={setEmail}
          />
          <TextInput
            style={styles.input}
            placeholder="Password"
            secureTextEntry
            value={password}
            onChangeText={setPassword}
          />
          <TouchableOpacity style={styles.btn} onPress={handleLogin}>
            <Text style={styles.btnText}>Sign in</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => setMode("pair")}>
            <Text style={styles.link}>Pair with 6-digit code instead</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 20, justifyContent: "center", backgroundColor: BRAND_THEME.light.warmWhite },
  title: { fontSize: 28, fontWeight: "700", color: BRAND_THEME.light.textPrimary },
  subtitle: { fontSize: 14, color: BRAND_THEME.light.textMuted, marginBottom: 20 },
  card: { backgroundColor: BRAND_THEME.light.surface, borderRadius: 16, padding: 18, borderWidth: 1, borderColor: BRAND_THEME.light.border },
  heading: { fontSize: 18, fontWeight: "600", marginBottom: 12, color: BRAND_THEME.light.textPrimary },
  input: { borderWidth: 1, borderColor: BRAND_THEME.light.border, borderRadius: 10, padding: 10, marginBottom: 12 },
  btn: { backgroundColor: BRAND_THEME.light.lavender, borderRadius: 12, padding: 12, alignItems: "center" },
  btnText: { color: "#FFFFFF", fontWeight: "600" },
  link: { marginTop: 14, color: BRAND_THEME.light.textMuted, textAlign: "center" },
  error: { color: "#B42318", marginBottom: 10 },
  status: { color: BRAND_THEME.light.textPrimary, marginBottom: 10 },
});
