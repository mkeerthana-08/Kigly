import React, { useEffect, useMemo, useState } from "react";
import { SafeAreaView } from "react-native";
import { KiglyAndroidClient } from "./lib/androidClient.ts";
import { AuthAndPairScreen } from "./screens/AuthAndPairScreen.tsx";
import { MainAppScreen } from "./screens/MainAppScreen.tsx";
import { EncryptedStorageAdapter } from "./storage/secureStorage.ts";

const DEFAULT_API_URL = "http://10.0.2.2:4000";

export function App(): React.ReactElement {
  const storage = useMemo(() => new EncryptedStorageAdapter(), []);
  const client = useMemo(() => new KiglyAndroidClient(DEFAULT_API_URL, storage), [storage]);
  const [ready, setReady] = useState(false);
  const [hasSession, setHasSession] = useState(false);

  useEffect(() => {
    storage.loadSession().then((s) => {
      setHasSession(s !== null);
      setReady(true);
    });
  }, [storage]);

  if (!ready) {
    return <SafeAreaView />;
  }

  return (
    <SafeAreaView style={{ flex: 1 }}>
      {hasSession ? (
        <MainAppScreen
          client={client}
          onSignedOut={() => {
            void storage.clearSession().then(() => setHasSession(false));
          }}
        />
      ) : (
        <AuthAndPairScreen client={client} onPaired={() => setHasSession(true)} />
      )}
    </SafeAreaView>
  );
}
