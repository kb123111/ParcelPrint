# GitHub Actions workflow

`build-apk.yml` builds the Capacitor Android app.

- `main` push: workflow artifact `ParcelPrint-debug-apk`
- `v*` tag push: GitHub Release asset `ParcelPrint-debug.apk`
- Manual run: workflow artifact

Repository variable `PRINT_SERVER_URL` and repository secret `PRINT_AUTH_TOKEN` must exist before a build can connect to the local server through ngrok.
