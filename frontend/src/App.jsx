import React, { useEffect, useState } from "react";
import { ArrowLeft, ChevronRight, CircleAlert, Cloud, Copy, ImagePlus, LoaderCircle, Plus, Printer, RefreshCw, ScanLine, Settings2, Wifi, WifiOff } from "lucide-react";

const mockPrinters = [
  { id: "mock-1", name: "Studio PhotoJet", ipAddress: "192.168.1.42", protocol: "IPP", target: "ipp://192.168.1.42:631/ipp/print", bridgeId: "wlan0", tunnelUrl: "https://studio-demo.ngrok-free.app", status: "online", makeModel: "Canon PIXMA Pro-200", capabilities: ["A4", "4x6", "5x7", "Color", "Greyscale"] },
  { id: "mock-2", name: "Office CUPS", ipAddress: "192.168.1.87", protocol: "CUPS", target: "office-cups", bridgeId: "wlan0", tunnelUrl: "https://studio-demo.ngrok-free.app", status: "online", makeModel: "Epson L805", capabilities: ["A4", "4x6", "Color", "Greyscale"] }
];

const defaultSettings = { pictureSize: "4x6", greyscale: false, copies: 1, orientation: "portrait" };
const serverUrl = (import.meta.env.VITE_PRINT_SERVER_URL || "http://localhost:8000").replace(/\/$/, "");
const authToken = import.meta.env.VITE_PRINT_AUTH_TOKEN || "change-me";
let serverUrls = {};
try { serverUrls = JSON.parse(import.meta.env.VITE_PRINT_SERVER_URLS || "{}"); } catch { serverUrls = {}; }

function urlFor(printer) {
  return (serverUrls[printer?.bridgeId] || printer?.tunnelUrl || serverUrl).replace(/\/$/, "");
}

function api(path, options = {}, baseUrl = serverUrl) {
  return fetch(`${baseUrl}${path}`, { ...options, headers: { authorization: `Bearer ${authToken}`, "ngrok-skip-browser-warning": "true", ...(options.headers || {}) } }).then(async (response) => {
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
    return data;
  });
}

function loadPrinters() {
  try { return JSON.parse(localStorage.getItem("parcelprint-printers") || "null") || mockPrinters; } catch { return mockPrinters; }
}

function App() {
  const [screen, setScreen] = useState("home");
  const [printers, setPrinters] = useState(loadPrinters);
  const [selected, setSelected] = useState(null);
  const [mode, setMode] = useState("mock");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api("/api/health").then(() => setMode("live")).catch(() => setMode("mock"));
  }, []);

  useEffect(() => localStorage.setItem("parcelprint-printers", JSON.stringify(printers)), [printers]);

  const navigate = (next, printer) => { setError(""); setSelected(printer || null); setScreen(next); };
  const savePrinter = (printer) => { setPrinters((items) => [printer, ...items.filter((item) => item.id !== printer.id)]); setScreen("home"); };

  return <div className="app-shell">
    <header className="topbar"><button className="brand" onClick={() => navigate("home")}>PARCEL<span>PRINT</span></button><div className="top-status"><span className={`pulse ${mode === "live" ? "live" : ""}`} />{mode === "live" ? "LIVE SERVER" : "MOCK / OFFLINE"}</div></header>
    <main>
      {error && <div className="error-banner"><CircleAlert size={18} />{error}<button onClick={() => setError("")}>×</button></div>}
      {screen === "home" && <Home printers={printers} navigate={navigate} mode={mode} />}
      {screen === "discover" && <Discover savePrinter={savePrinter} mode={mode} setError={setError} busy={busy} setBusy={setBusy} />}
      {screen === "inspector" && <Inspector printer={selected} navigate={navigate} />}
      {screen === "print" && <PrintScreen printer={selected} navigate={navigate} setError={setError} mode={mode} />}
    </main>
  </div>;
}

function Home({ printers, navigate, mode }) {
  return <section className="page"><div className="page-heading"><div><p className="eyebrow">REMOTE PRINT HUB</p><h1>Printer Hub</h1><p>Local print servers, connected by tunnel.</p></div><button className="primary" onClick={() => navigate("discover")}><Plus size={18} />Add Printer</button></div>
    <div className="status-row"><div><Cloud size={18}/><span>Tunnel connectivity</span><b>{mode === "live" ? "Connected" : "Fallback mode"}</b></div><div><Wifi size={18}/><span>Network mapping</span><b>Auto by bridge</b></div></div>
    <div className="section-title"><h2>Connected printers</h2><span>{printers.length} devices</span></div>
    <div className="printer-grid">{printers.map((printer) => <button className="printer-card" key={printer.id} onClick={() => navigate("inspector", printer)}><div className="printer-icon"><Printer size={26}/></div><div className="card-top"><span className="protocol">{printer.protocol || "IPP"} / CUPS</span><span className="online"><span/>Online</span></div><h3>{printer.name}</h3><p>{printer.makeModel || "Photo printer"}</p><div className="detail"><span>LOCAL IP</span><b>{printer.ipAddress || printer.localIp || "—"}</b></div><div className="detail"><span>TUNNEL</span><b>{printer.tunnelUrl ? "Auto assigned" : "Pending"}</b></div><div className="card-foot"><span>{printer.bridgeId || "bridge"}</span><ChevronRight size={18}/></div></button>)}</div>
  </section>;
}

function Discover({ savePrinter, mode, setError, busy, setBusy }) {
  const [found, setFound] = useState([]);
  const [scanning, setScanning] = useState(false);
  const scan = async () => { setScanning(true); setError(""); try { if (mode === "live") { const data = await api("/api/printers/discover", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({}) }); setFound(data.printers || []); } else setFound(mockPrinters); } catch (error) { setError(`Real discovery failed: ${error.message}`); setFound([]); } finally { setScanning(false); } };
  useEffect(() => { scan(); }, []);
  const connect = async (printer) => { setBusy(true); setError(""); try { if (mode === "live") { const data = await api("/api/printers/save", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(printer) }); savePrinter(data.printer); } else { savePrinter({ ...printer, id: `${printer.id}-${Date.now()}`, tunnelUrl: "https://demo.ngrok-free.app", bridgeId: "wlan0", status: "online" }); } } catch (error) { setError(error.message); } finally { setBusy(false); } };
  return <section className="page narrow"><div className="page-heading"><div><p className="eyebrow">NETWORK DISCOVERY</p><h1>Add & Discover</h1><p>Scan the local Wi-Fi for IPP and CUPS devices.</p></div><button className="secondary" onClick={scan} disabled={scanning}><RefreshCw size={18} className={scanning ? "spin" : ""}/>Rescan</button></div><div className="scan-panel"><ScanLine size={38}/><div><h3>{scanning ? "Scanning local network..." : "Discovery complete"}</h3><p>IPP port 631 · CUPS queues · local IP extraction</p></div></div><div className="discover-list">{found.map((printer) => <div className="discover-row" key={printer.id}><div className="printer-icon small"><Printer size={20}/></div><div><h3>{printer.name}</h3><p>{printer.ipAddress || "CUPS queue"} · {printer.protocol}</p></div><button className="secondary" onClick={() => connect(printer)} disabled={busy}>{busy ? <LoaderCircle className="spin"/> : "Connect"}</button></div>)}{!scanning && found.length === 0 && mode === "live" && <div className="empty"><Printer size={24}/><p>No real printers found. Confirm CUPS queues or IPP port 631 access, then rescan.</p></div>}</div></section>;
}

function Inspector({ printer, navigate }) {
  if (!printer) return null;
  return <section className="page"><button className="back" onClick={() => navigate("home")}><ArrowLeft size={18}/>Printer Hub</button><div className="inspector-head"><div className="printer-icon large"><Printer size={34}/></div><div><p className="eyebrow">PRINTER INSPECTOR</p><h1>{printer.name}</h1><p>{printer.makeModel || "Photo printer"}</p></div><button className="primary" onClick={() => navigate("print", printer)}><ImagePlus size={18}/>Upload & Print</button></div><div className="info-grid"><Info label="LOCAL IP" value={printer.ipAddress || printer.localIp || "—"}/><Info label="PROTOCOL" value={`${printer.protocol || "IPP"} / CUPS`}/><Info label="BRIDGE" value={printer.bridgeId || "wlan0"}/><Info label="TUNNEL" value={printer.tunnelUrl ? "Auto assigned" : "Pending"}/></div><div className="two-col"><div className="panel"><h2>Supported options</h2><div className="chips">{(printer.capabilities || ["A4", "4x6", "5x7", "Color", "Greyscale"]).map((item) => <span key={item}>{item}</span>)}</div></div><div className="panel"><h2>Recent print jobs</h2><div className="empty"><Copy size={24}/><p>No print jobs yet. Upload a photo to start.</p></div></div></div></section>;
}

function Info({ label, value }) { return <div className="info"><span>{label}</span><b>{value}</b></div>; }

function PrintScreen({ printer, navigate, setError, mode }) {
  const [settings, setSettings] = useState(defaultSettings);
  const [file, setFile] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState(null);
  const submit = async () => { if (!file) return setError("Choose a photo first."); setSubmitting(true); setError(""); setResult(null); try { if (mode === "live") { const form = new FormData(); form.append("photo", file); form.append("settings", JSON.stringify(settings)); form.append("printer", JSON.stringify(printer)); const data = await api("/api/print", { method: "POST", body: form }, urlFor(printer)); setResult(data); } else setResult({ ok: true, jobId: `mock-${Date.now()}`, status: "submitted", protocol: "MOCK" }); } catch (error) { setError(error.message); } finally { setSubmitting(false); } };
  return <section className="page narrow"><button className="back" onClick={() => navigate("inspector", printer)}><ArrowLeft size={18}/>Printer Inspector</button><div className="page-heading"><div><p className="eyebrow">UPLOAD & PRINT</p><h1>{printer?.name}</h1><p>Photo settings are applied on the local print server.</p></div></div><label className="dropzone"><input type="file" accept="image/*" onChange={(event) => setFile(event.target.files?.[0] || null)}/><ImagePlus size={34}/><b>{file ? file.name : "Choose a photo"}</b><span>JPEG, PNG or HEIC · max 25 MB</span></label><div className="settings"><label>Picture size<select value={settings.pictureSize} onChange={(event) => setSettings({...settings, pictureSize: event.target.value})}><option>4x6</option><option>5x7</option><option>A4</option></select></label><label>Copies<input type="number" min="1" max="20" value={settings.copies} onChange={(event) => setSettings({...settings, copies: Number(event.target.value)})}/></label><label>Orientation<div className="segmented"><button className={settings.orientation === "portrait" ? "active" : ""} onClick={() => setSettings({...settings, orientation: "portrait"})}>Portrait</button><button className={settings.orientation === "landscape" ? "active" : ""} onClick={() => setSettings({...settings, orientation: "landscape"})}>Landscape</button></div></label><label>Color mode<div className="segmented"><button className={!settings.greyscale ? "active" : ""} onClick={() => setSettings({...settings, greyscale: false})}>Color</button><button className={settings.greyscale ? "active" : ""} onClick={() => setSettings({...settings, greyscale: true})}>Greyscale</button></div></label></div><button className="primary print-button" onClick={submit} disabled={submitting}>{submitting ? <LoaderCircle className="spin"/> : <Printer size={18}/>} {submitting ? "Sending..." : "Send to local server"}</button>{result && <div className="success"><Wifi size={20}/><div><b>Print job submitted</b><p>{result.protocol} · {result.jobId} · {result.status}</p></div></div>}</section>;
}

export default App;
