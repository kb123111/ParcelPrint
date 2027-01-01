# ParcelPrint Remote Photo Hub

A greenfield full-stack remote photo printing app: React/Vite frontend, Express local print server, CUPS/IPP discovery and printing, auth, persisted network-to-ngrok mappings, and mock/offline fallback.

## Folder structure

```text
ParcelPrint/
├── package.json                 # npm workspaces + dev/build scripts
├── server/
│   ├── .env.example
│   ├── package.json
│   ├── data/                    # created at runtime; persisted printer-store.json
│   └── src/
│       ├── index.js             # HTTP API, auth, upload, print endpoints
│       ├── printer-service.js   # CUPS/IPP discovery + print forwarding
│       └── store.js             # network tunnel + printer persistence
└── frontend/
    ├── .env.example
    ├── index.html
    ├── vite.config.js
    └── src/
        ├── main.jsx
        ├── App.jsx              # four screens + live/mock mode
        └── styles.css           # futuristic dark UI
```

## Requirements

- Node.js 20+
- CUPS tools (`lp`, `lpstat`, `lpinfo`) on the print server computer
- A printer reachable over the local Wi-Fi network
- ngrok account/auth token for a public HTTPS tunnel
- Optional direct IPP support via the `ipp` npm package

For the most reliable production behavior, use CUPS queues. Direct IPP is supported for printers exposing `ipp://IP:631/ipp/print`, but printer vendors differ in required IPP attributes.

## Install and run

```bash
cd /home/kacper/Downloads/ParcelPrint
npm install
cp server/.env.example server/.env
cp frontend/.env.example frontend/.env
# edit both .env files
npm run dev
```

The frontend runs on `http://localhost:5173`. The server runs on `http://localhost:8000` by default.

## Environment variables

### server/.env

```dotenv
PORT=8000
PRINT_SERVER_TOKEN=replace-with-a-long-random-token
CORS_ORIGIN=*
NGROK_URL=https://your-tunnel.ngrok-free.app
# Optional: ngrok agent API, used when NGROK_URL is unset
NGROK_API_URL=http://127.0.0.1:4040/api/tunnels
```

`PRINT_SERVER_TOKEN` must match `VITE_PRINT_AUTH_TOKEN`. Use a long random value. The API accepts `Authorization: Bearer ...` or `X-Print-Token`.

### frontend/.env

```dotenv
VITE_PRINT_SERVER_URL=http://localhost:8000
VITE_PRINT_AUTH_TOKEN=replace-with-the-same-long-random-token
# Optional network bridge -> tunnel map. This is configuration, not a URL per printer.
VITE_PRINT_SERVER_URLS={"wlan0":"https://network-a.ngrok-free.app"}
```

For a remote device, set `VITE_PRINT_SERVER_URL` to the active server's ngrok HTTPS URL. `VITE_PRINT_SERVER_URLS` can map a bridge identifier to a tunnel URL for multiple configured networks. The UI uses the printer's saved tunnel URL for print submissions when available.

## ngrok setup

On the computer connected to the printer's Wi-Fi:

```bash
ngrok config add-authtoken YOUR_NGROK_AUTHTOKEN
ngrok http 8000
```

Copy the HTTPS forwarding URL into `server/.env` as `NGROK_URL`, or leave it unset and set `NGROK_API_URL` so the server reads the current public URL from the ngrok agent API. Restart the server after editing `.env`.

The server does not expose raw printer port 9100 or IPP port 631 to the internet. It exposes only HTTP port 8000 through ngrok. The server forwards print jobs to CUPS or IPP on the local network.

## Automatic network/tunnel assignment rule

The server detects a bridge/interface identifier and persists `networkTunnels[bridgeId]` in `server/data/printer-store.json`.

- A printer on the same detected bridge reuses the bridge's existing tunnel URL.
- A new bridge gets/assigns the current server tunnel URL when no mapping exists.
- Saved printers carry `bridgeId` and `tunnelUrl`, so the UI does not ask for a URL per printer.
- A separate Wi-Fi network requires a separate local print server instance on that network and a separate ngrok tunnel. A single server cannot reach a printer on another Wi-Fi network, and ngrok cannot create a tunnel on a remote computer by itself.

For multiple networks, run one local server + ngrok tunnel on each network. Configure the frontend's network bridge -> tunnel map (`VITE_PRINT_SERVER_URLS`) or deploy a central registry that returns the tunnel URL for a bridge. The included app intentionally does not invent a central registry, because that would require an additional public hosted service.

## API

All endpoints except `/api/health` require auth.

- `GET /api/health` - public health check
- `GET /api/network` - detected bridge, local IPs, assigned tunnel
- `GET /api/printers` - persisted printers
- `POST /api/printers/discover` - CUPS + IPP scan; optional `{ "subnet": "192.168.1.42" }`
- `POST /api/printers/save` - save printer and assign/reuse bridge tunnel
- `POST /api/print` - multipart upload with `photo`, `settings`, and `printer`

Print settings JSON:

```json
{"pictureSize":"4x6","greyscale":false,"copies":1,"orientation":"portrait"}
```

The server rotates/resizes the photo, applies greyscale, and forwards a JPEG to CUPS or direct IPP. CUPS receives media, orientation, color mode, and copies options. Direct IPP receives job attributes where supported.

## UI behavior

- Home: printer hub, tunnel status, add printer, saved printer cards
- Add & Discover: live CUPS/IPP scan or mock discovery fallback
- Inspector: details, capabilities, tunnel, recent jobs, upload/print
- Upload & Print: photo picker, size, color/grayscale, copies, orientation, submit status

When the server is offline or before a real printer is connected, the UI enters mock mode with sample printers and simulated discovery/print results. Live failures appear in the error banner.

## Security notes

- Change the default token before exposing the tunnel.
- Restrict `CORS_ORIGIN` to your frontend origin in production.
- Keep `NGROK_URL` private in the server `.env`.
- Use HTTPS ngrok URLs only.
- The server currently trusts the auth token and does not implement per-user accounts. Add a hosted identity provider if this is a multi-user public service.
