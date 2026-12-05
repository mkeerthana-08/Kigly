# KIGLY Android Client (React Native + FCM)

Mobile client for KIGLY ("A little care, wherever you are.") built with React Native, TypeScript, Android Keystore-backed `EncryptedStorage`, and minimal-payload Firebase Cloud Messaging (FCM) wake events.

## Privacy & Background Model
- **Minimal-payload FCM wake:** Push payloads contain only `{ type: "kigly_wake", conversationId, messageId }` — never message text or image URLs. The app wakes, authenticates over HTTPS, fetches pending items, acknowledges delivery (`POST /api/messages/:id/ack-delivered`), and shows a local notification respecting Android permissions and Do Not Disturb.
- **No hidden/abusive workarounds:** Follows Android battery optimization rules; force-stopping the app pauses background wakes until launched again.
- **Least-privilege permissions:** Requests only `INTERNET`, `POST_NOTIFICATIONS` (Android 13+), and optional `CAMERA` for QR pairing.

## Running on Android (Requires Android SDK + Firebase Config)
1. Install Android Studio / Android SDK (or `android` CLI) and connect a physical device or emulator (`adb devices`).
2. Add your `google-services.json` into `apps/android/android/app/`.
3. Install dependencies in an online shell (`npm install`) and run:
   ```powershell
   npm run android --workspace=@kigly/android
   ```

## Running Client Logic & Live-API Tests (Works Offline Today)
```powershell
node --test apps/android/test/*.test.ts
```
