# Line Magic — mobile app

The native mobile client (Expo / React Native). See the design and plan docs in `docs/`:
`react-native-adoption-plan.md`, `crowdsourced-wait-times-design.md`, `mobile-framework-evaluation.md`.

Status: **Sprint 1 / Milestone M1 scaffold.** Currently a viewer only — it fetches live wait times
from the Go `wait-times-api` and renders them. No sensing yet (that's Milestone M2).

## Setup

```bash
cd apps/mobile
npm install                 # installs Expo deps + links @line-magic/shared (file: dependency)
cp .env.example .env        # then set EXPO_PUBLIC_WAIT_TIMES_API_URL to your wait-times-api URL
```

## Run

```bash
npm run web                 # opens in a browser — fastest way to preview now
npm run start               # Expo dev server (QR code)
npm run ios                 # iOS simulator (macOS only)
npm run android             # Android emulator / device
```

`npm run typecheck` runs `tsc --noEmit`.

### Which target to use

- **Web (`npm run web`)** — works today; best for quick UI checks while we're viewer-only. Runs on
  **port 3000** on purpose: `http://localhost:3000` is already in the `wait-times-api` CORS allowlist
  (`go-services/wait-times-api/types.go`), so the browser preview can call the deployed API with no
  backend change. (Don't run the Next.js dev server at the same time — it also uses 3000.) Note: CORS
  is browser-only, so the native app is never affected by this regardless of port.
- **Expo Go** — this project tracks the latest Expo SDK, so the store Expo Go app can lag a
  just-released SDK ("This project requires a newer version of Expo Go"). More importantly, Expo Go
  **cannot load the custom native modules** we need for sensing (M2), so it's a temporary tool at best.
- **Development build** — the real device path. When we start M2, use EAS (`npx eas build --profile
  development -p android|ios`) or a local build (`npx expo run:android` / `run:ios`, needs Android
  Studio / Xcode). A dev build replaces Expo Go and can load native modules.

## Notes

- This app is **not** part of the root npm install. It has its own `node_modules` and consumes
  `packages/shared` via a `file:` dependency, so the web app's Vercel build is unaffected. When the
  web app is later moved to `apps/web`, this becomes a proper npm workspace.
- `metro.config.js` watches the monorepo root so edits to `packages/shared` are picked up live.
- SDK 57 / React Native 0.86 / React 19. Uses `App.tsx` as the single entry; `expo-router` will be
  introduced when we add multiple screens.
