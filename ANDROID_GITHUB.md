# Android APK and GitHub Actions

The Android app is a Capacitor wrapper around the existing React/Vite UI. It is a native Android APK, not a hosted web app.

## Build hosting

- Every push to `main` builds `ParcelPrint-debug.apk` and uploads it as a GitHub Actions workflow artifact.
- Every tag matching `v*` builds the APK and attaches it to a GitHub Release.
- GitHub Actions artifacts expire. GitHub Releases are the durable download location.
- A tag release is created with `gh release create`, using `GITHUB_TOKEN` from Actions.

## Repository settings

The public repository needs:

- Repository variable `PRINT_SERVER_URL` = `https://semester-camping-suitably.ngrok-free.dev`
- Repository secret `PRINT_AUTH_TOKEN` = the same token configured in `server/.env`

The workflow sets `VITE_PRINT_SERVER_URL` and `VITE_PRINT_AUTH_TOKEN` at frontend build time. The APK therefore points to the ngrok URL and sends the matching auth header.

## Server

The print server remains on this computer on port 8000. ngrok forwards the public HTTPS URL to it. The APK accesses the server through ngrok; it does not expose printer ports 9100 or 631 directly.

The current free ngrok URL is ephemeral. If the ngrok agent restarts and the URL changes, rebuild the APK with the new `PRINT_SERVER_URL` variable or reserve a static ngrok domain. A static domain is required for a permanent APK URL without rebuilding.

## Local Android build

```bash
cd /home/kacper/Downloads/ParcelPrint
npm run android:build -w frontend
```

Local Android builds require Android SDK/Gradle tooling. GitHub Actions provides the Android SDK and Java 21.

## APK installation

A debug APK is installable on Android after enabling "Install unknown apps" for the browser/file manager. Debug APKs are not Play Store signed. For Play Store distribution, create a release keystore and add a signed release workflow.

## Security

The auth token is compiled into the APK and can be extracted by a determined user. This is suitable for a personal/local app, but not a public multi-user service. A public service should use per-user OAuth/OIDC and short-lived access tokens instead.
