import React, { useEffect, useRef, useState } from "react";
import { Capacitor, registerPlugin } from "@capacitor/core";
import mammoth from "mammoth";
import { ArrowLeft, ChevronRight, CircleAlert, Cloud, Copy, ImagePlus, LoaderCircle, Plus, Printer, RefreshCw, ScanLine, Settings2, Wifi, WifiOff } from "lucide-react";
import { drainQueue, enqueuePrint, queueCount } from "./queue.js";

const StoragePermission = registerPlugin("StoragePermission");

const defaultSettings = { pictureSize: "4x6", greyscale: false, copies: 1, orientation: "portrait", range: "all", collate: true, reverse: false, duplex: "one-sided", scaling: "fit", media: "auto", priority: "normal" };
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
  try {
    const saved = JSON.parse(localStorage.getItem("parcelprint-printers") || "[]");
    return Array.isArray(saved) ? saved.filter((printer) => !String(printer?.id || "").startsWith("mock-")) : [];
  } catch { return []; }
}

function App() {
  const [screen, setScreen] = useState("home");
  const [printers, setPrinters] = useState(loadPrinters);
  const [selected, setSelected] = useState(null);
  const [pendingFile, setPendingFile] = useState(null);
  const [mode, setMode] = useState("offline");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [queuedCount, setQueuedCount] = useState(0);
  const [queueStatus, setQueueStatus] = useState("");

  useEffect(() => {
    api("/api/health").then(() => setMode("live")).catch(() => setMode("offline"));
  }, []);

  useEffect(() => localStorage.setItem("parcelprint-printers", JSON.stringify(printers)), [printers]);
  useEffect(() => queueCount().then(setQueuedCount).catch(() => {}), []);
  useEffect(() => {
    if (mode !== "live") return;
    setQueueStatus(queuedCount ? "Sending saved prints..." : "");
    drainQueue(async (item) => {
      const form = new FormData();
      const file = new File([item.file], item.name, { type: item.type });
      form.append("photo", file);
      form.append("settings", JSON.stringify(item.settings));
      form.append("printer", JSON.stringify(item.printer));
      await api("/api/print", { method: "POST", body: form }, urlFor(item.printer));
    }).then(async () => { const count = await queueCount(); setQueuedCount(count); setQueueStatus(count ? "Waiting for server" : "Saved prints sent"); }).catch(() => setQueueStatus("Waiting for server"));
  }, [mode]);

  const queuePrint = async (file, settings, printer) => {
    await enqueuePrint(file, settings, printer);
    setQueuedCount(await queueCount());
    setQueueStatus("Waiting for server. Saved.");
  };

  const navigate = (next, printer) => { setError(""); setSelected(printer || null); setScreen(next); };
  const savePrinter = (printer) => { setPrinters((items) => [printer, ...items.filter((item) => item.id !== printer.id)]); setScreen("home"); };
  const refreshPrinter = async (printer) => {
    const data = await api("/api/printers/refresh", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(printer) }, urlFor(printer));
    setPrinters((items) => items.map((item) => item.id === data.printer.id ? data.printer : item));
    setSelected(data.printer);
    return data.printer;
  };

  return <div className="app-shell">
    <header className="topbar"><button className="brand" onClick={() => navigate("home")}>PARCEL<span>PRINT</span></button><div className="top-status"><span className={`pulse ${mode === "live" ? "live" : ""}`} />{mode === "live" ? "SERVER ONLINE" : "SERVER OFFLINE"}{queuedCount > 0 && ` · ${queuedCount} waiting`}{queueStatus && ` · ${queueStatus}`}</div></header>
    <main>
      {error && <div className="error-banner"><CircleAlert size={18} />{error}<button onClick={() => setError("")}>×</button></div>}
      {screen === "home" && <Home printers={printers} navigate={navigate} mode={mode} />}
      {screen === "discover" && <Discover savePrinter={savePrinter} mode={mode} setError={setError} busy={busy} setBusy={setBusy} />}
      {screen === "inspector" && <Inspector printer={selected} navigate={navigate} refreshPrinter={refreshPrinter} setError={setError} />}
      {screen === "upload" && <UploadScreen printer={selected} navigate={navigate} setPendingFile={setPendingFile} setError={setError} />}
      {screen === "print" && <PrintScreen printer={selected} pendingFile={pendingFile} setPendingFile={setPendingFile} navigate={navigate} setError={setError} mode={mode} queuePrint={queuePrint} />}
    </main>
  </div>;
}

function Home({ printers, navigate, mode }) {
  return <section className="page"><div className="page-heading"><div><h1>Printer Hub</h1></div><button className="primary" onClick={() => navigate("discover")}><Plus size={18} />Add Printer</button></div>
    <div className="how-it-works"><h2>How it works</h2><div className="flow-steps">
      <div><span>1</span><b>Website</b><p className="for-you">You choose a photo or document and press Print.</p><p className="technical"><strong>Technical:</strong> The browser sends a multipart POST to the ngrok HTTPS URL with the file, settings, printer target, and API key header.</p></div>
      <div><span>2</span><b>ngrok</b><p className="for-you">ngrok receives the request from the website and sends it back into this computer.</p><p className="technical"><strong>Technical:</strong> The public HTTPS tunnel forwards the request to the computer's local Express server on port 8000. Raw printer ports are never exposed.</p></div>
      <div><span>3</span><b>Computer server</b><p className="for-you">The server checks the request, prepares the file, and chooses the saved printer.</p><p className="technical"><strong>Technical:</strong> Express verifies the API key, Sharp resizes/rotates/grayscale images, LibreOffice converts Office documents to PDF, and the server reads the printer target.</p></div>
      <div><span>4</span><b>Printer</b><p className="for-you">The server sends the prepared file to the printer on your local Wi-Fi.</p><p className="technical"><strong>Technical:</strong> CUPS queues use <code>lp</code>; direct IPP uses <code>ipp://IP:631/ipp/print</code>. The server applies media, orientation, copies, duplex, color, scaling, and priority.</p></div>
      <div><span>5</span><b>Result</b><p className="for-you">The website shows Print sent successfully or a simple reason if it failed.</p><p className="technical"><strong>Technical:</strong> CUPS/IPP returns a job ID/status. The server returns JSON; the web UI converts it to simple success/error text.</p></div>
    </div></div>
    <div className="status-row"><div><Cloud size={18}/><span>Server</span><b>{mode === "live" ? "Online" : "Offline"}</b></div><div><Wifi size={18}/><span>Printers</span><b>{printers.length} saved</b></div></div>
    <div className="section-title"><h2>Connected printers</h2><span>{printers.length} devices</span></div>
    <div className="printer-grid">{printers.map((printer) => <button className="printer-card" key={printer.id} onClick={() => navigate("inspector", printer)}><div className="printer-icon"><Printer size={26}/></div><div className="card-top"><span className="protocol">{printer.protocol || "IPP"} / CUPS</span><span className="online"><span/>Online</span></div><h3>{printer.name}</h3><p>{printer.makeModel || "Photo printer"}</p><div className="detail"><span>LOCAL IP</span><b>{printer.ipAddress || printer.localIp || "—"}</b></div><div className="detail"><span>TUNNEL</span><b>{printer.tunnelUrl ? "Auto assigned" : "Pending"}</b></div><div className="card-foot"><span>{printer.bridgeId || "bridge"}</span><ChevronRight size={18}/></div></button>)}</div>
  </section>;
}

function Discover({ savePrinter, mode, setError, busy, setBusy }) {
  const [found, setFound] = useState([]);
  const [scanning, setScanning] = useState(false);
  const scan = async () => { setScanning(true); setError(""); try { if (mode !== "live") throw new Error("Local print server is offline"); const data = await api("/api/printers/discover", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({}) }); setFound(data.printers || []); } catch (error) { setError(`Discovery failed: ${error.message}`); setFound([]); } finally { setScanning(false); } };
  useEffect(() => { if (mode === "live") scan(); }, [mode]);
  const connect = async (printer) => { setBusy(true); setError(""); try { if (mode !== "live") throw new Error("Local print server is offline"); const data = await api("/api/printers/save", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(printer) }); savePrinter(data.printer); } catch (error) { setError(error.message); } finally { setBusy(false); } };
  return <section className="page narrow"><div className="page-heading"><div><p className="eyebrow">NETWORK DISCOVERY</p><h1>Add & Discover</h1><p>Scan the local Wi-Fi for IPP and CUPS devices.</p></div><button className="secondary" onClick={scan} disabled={scanning}><RefreshCw size={18} className={scanning ? "spin" : ""}/>Rescan</button></div><div className="scan-panel"><ScanLine size={38}/><div><h3>{scanning ? "Scanning local network..." : "Discovery complete"}</h3><p>IPP port 631 · CUPS queues · local IP extraction</p></div></div><div className="discover-list">{found.map((printer) => <div className="discover-row" key={printer.id}><div className="printer-icon small"><Printer size={20}/></div><div><h3>{printer.name}</h3><p>{printer.ipAddress || "CUPS queue"} · {printer.protocol}</p></div><button className="secondary" onClick={() => connect(printer)} disabled={busy}>{busy ? <LoaderCircle className="spin"/> : "Connect"}</button></div>)}{!scanning && found.length === 0 && mode === "live" && <div className="empty"><Printer size={24}/><p>No real printers found. Confirm CUPS queues or IPP port 631 access, then rescan.</p></div>}</div></section>;
}

function Inspector({ printer, navigate, refreshPrinter, setError }) {
  const [refreshing, setRefreshing] = useState(false);
  if (!printer) return null;
  const refresh = async () => { setRefreshing(true); setError(""); try { await refreshPrinter(printer); } catch (error) { setError("Ink levels could not be refreshed."); } finally { setRefreshing(false); } };
  return <section className="page"><button className="back" onClick={() => navigate("home")}><ArrowLeft size={18}/>Printer Hub</button><div className="inspector-head"><div className="printer-icon large"><Printer size={34}/></div><div><p className="eyebrow">PRINTER INSPECTOR</p><h1>{printer.name}</h1><p>{printer.makeModel || "Photo printer"}</p></div><button className="primary" onClick={() => navigate("upload", printer)}><ImagePlus size={18}/>Upload & Print</button></div><div className="info-grid"><Info label="LOCAL IP" value={printer.ipAddress || printer.localIp || "—"}/><Info label="PROTOCOL" value={`${printer.protocol || "IPP"} / CUPS`}/><Info label="BRIDGE" value={printer.bridgeId || "wlan0"}/><Info label="TUNNEL" value={printer.tunnelUrl ? "Auto assigned" : "Pending"}/></div>{printer.printerState && <div className="panel state-panel"><h2>Printer state</h2><b>{printer.printerState}</b>{printer.printerStateReasons?.length > 0 && <p>{printer.printerStateReasons.join(", ")}</p>}</div>}{printer.inkLevels?.length > 0 && <div className="panel ink-panel"><h2>Ink / marker levels</h2><button className="secondary refresh-button" onClick={refresh} disabled={refreshing}>{refreshing ? <LoaderCircle className="spin"/> : <RefreshCw size={16}/>} Refresh levels</button>{printer.inkLevels.map((ink, index) => <div className="ink-row" key={`${ink.name}-${index}`}><span>{ink.name}{ink.color ? ` · ${ink.color}` : ""}</span><b>{ink.level}%</b><div><i style={{ width: `${Math.max(0, Math.min(100, ink.level))}%` }}/></div></div>)}</div>}{printer.options?.length > 0 && <div className="panel options-panel"><h2>CUPS queue options</h2>{printer.options.map((option) => <div className="option-row" key={option.name}><span>{option.label}</span><b>{option.choices.join(" · ")}</b></div>)}</div>}<div className="two-col"><div className="panel"><h2>Supported options</h2><div className="chips">{(printer.capabilities || ["A4", "4x6", "5x7", "Color", "Greyscale"]).map((item) => <span key={item}>{item}</span>)}</div></div><div className="panel"><h2>Recent print jobs</h2><div className="empty"><Copy size={24}/><p>No print jobs yet. Upload a photo to start.</p></div></div></div></section>;
}

function Info({ label, value }) { return <div className="info"><span>{label}</span><b>{value}</b></div>; }

function UploadScreen({ printer, navigate, setPendingFile, setError }) {
  const inputRef = useRef(null);
  const choose = async (accept) => {
    if (Capacitor.getPlatform() === "android") await StoragePermission.requestStorage().catch(() => {});
    if (inputRef.current) { inputRef.current.accept = accept; inputRef.current.click(); }
  };
  const selected = (event) => {
    const file = event.target.files?.[0];
    if (!file) return setError("Choose a file first.");
    setPendingFile(file);
    navigate("print", printer);
  };
  return <section className="upload-page"><button className="back" onClick={() => navigate("inspector", printer)}><ArrowLeft size={18}/>Printer Inspector</button><div className="upload-panel"><h1>Choose a file</h1><p>{printer?.name}</p><div className="upload-actions"><button onClick={() => choose("image/*")}><ImagePlus size={28}/>Photo</button><button onClick={() => choose("*/*")}><Copy size={28}/>Document / Any File</button></div><input ref={inputRef} className="hidden-file" type="file" accept="*/*" onChange={selected}/></div></section>;
}

function PrintScreen({ printer, pendingFile, setPendingFile, navigate, setError, mode, queuePrint }) {
  const [settings, setSettings] = useState(defaultSettings);
  const file = pendingFile;
  const [submitting, setSubmitting] = useState(false);
  const [statusText, setStatusText] = useState("");
  const [activeTab, setActiveTab] = useState("General");
  const [previewUrl, setPreviewUrl] = useState("");
  const [previewKind, setPreviewKind] = useState("file");
  const [previewText, setPreviewText] = useState("");
  const [previewMode, setPreviewMode] = useState("page");
  const [pdfText, setPdfText] = useState("");
  const fileInputRef = useRef(null);
  useEffect(() => {
    let cancelled = false;
    let objectUrl = "";
    setPreviewUrl(""); setPreviewText(""); setPdfText(""); setPreviewKind("file"); setPreviewMode("page");
    if (!file) return;
    const extension = (file.name || "").split(".").pop()?.toLowerCase() || "";
    const textExtensions = ["txt", "csv", "json", "xml", "html", "htm", "md", "rtf"];
    const extractPdfText = async (blob) => {
      const pdfjs = await import("pdfjs-dist");
      const worker = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
      const pdf = await pdfjs.getDocument({ data: await blob.arrayBuffer() }).promise;
      const pages = [];
      for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
        const page = await pdf.getPage(pageNumber);
        const content = await page.getTextContent();
        pages.push(content.items.map((item) => item.str).join(" "));
      }
      return pages.join("\n\n");
    };
    const run = async () => {
      if (file.type?.startsWith("image/")) {
        objectUrl = URL.createObjectURL(file); setPreviewUrl(objectUrl); setPreviewKind("image");
      } else if (file.type === "application/pdf" || extension === "pdf") {
        objectUrl = URL.createObjectURL(file); setPreviewUrl(objectUrl); setPreviewKind("pdf");
        const text = await extractPdfText(file); if (!cancelled) setPdfText(text || "No text found");
      } else if (extension === "docx") {
        const result = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
        if (!cancelled) { setPreviewText(result.value || "No text found"); setPreviewKind("text"); }
      } else if (textExtensions.includes(extension)) {
        let text = await file.text();
        if (["html", "htm"].includes(extension)) text = new DOMParser().parseFromString(text, "text/html").body.textContent || "";
        if (!cancelled) { setPreviewText(text || "No text found"); setPreviewKind("text"); }
      } else {
        const form = new FormData(); form.append("file", file);
        const response = await fetch(`${urlFor(printer)}/api/preview`, { method: "POST", headers: { authorization: `Bearer ${authToken}`, "ngrok-skip-browser-warning": "true" }, body: form });
        if (!response.ok) throw new Error("Preview unavailable");
        const blob = await response.blob(); objectUrl = URL.createObjectURL(blob);
        const text = await extractPdfText(blob);
        if (!cancelled) { setPreviewUrl(objectUrl); setPreviewKind("pdf"); setPdfText(text || "No text found"); }
      }
    };
    run().catch(() => { if (!cancelled) { setPreviewText("Preview unavailable while server is offline."); setPreviewKind("text"); } });
    return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [file, printer]);
  const update = (key, value) => setSettings((current) => ({ ...current, [key]: value }));
  const chooseFile = async (accept) => {
    if (Capacitor.getPlatform() === "android") {
      await StoragePermission.requestStorage().catch(() => {});
    }
    if (fileInputRef.current) {
      fileInputRef.current.accept = accept;
      fileInputRef.current.click();
    }
  };
  const submit = async () => {
    if (!file) return setError("Choose a file first.");
    setSubmitting(true); setError(""); setStatusText("Preparing your file...");
    try {
      if (mode !== "live") {
        await queuePrint(file, settings, printer);
        setStatusText("Waiting for server. Saved.");
        return;
      }
      setStatusText("Sending to printer...");
      const form = new FormData();
      form.append("photo", file);
      form.append("settings", JSON.stringify(settings));
      form.append("printer", JSON.stringify(printer));
      await api("/api/print", { method: "POST", body: form }, urlFor(printer));
      setStatusText("Print sent successfully");
    } catch (error) {
      const networkError = error instanceof TypeError || /failed|network|fetch/i.test(error.message || "");
      if (networkError) {
        await queuePrint(file, settings, printer);
        setStatusText("Waiting for server. Saved.");
      } else {
        setStatusText("Print failed");
        setError("The printer could not print this file.");
      }
    } finally { setSubmitting(false); }
  };
  const tabs = ["General", "Page Setup", "Job", "Colour", "Advanced"];
  const sizeRatios = { "2x3": 2 / 3, "3x5": 0.6, "3.5x5": 0.7, "4x6": 2 / 3, "5x7": 5 / 7, "8x10": 0.8, "11x17": 11 / 17, "13x19": 13 / 19, "16x20": 0.8, "20x30": 2 / 3, "A0": 841 / 1189, "A1": 594 / 841, "A2": 420 / 594, "A3": 297 / 420, "A4": 210 / 297, "A5": 148 / 210, "A6": 105 / 148, "B4": 250 / 353, "B5": 176 / 250, "Letter": 8.5 / 11, "Legal": 8.5 / 14, "Tabloid": 11 / 17, "Ledger": 17 / 11, "Executive": 7.25 / 10.5 };
  const mediaKey = settings.media && settings.media !== "auto" ? settings.media : settings.pictureSize;
  const matchedSize = mediaKey.match(/(2x3|3x5|3\.5x5|4x6|5x7|8x10|11x17|13x19|16x20|20x30|A0|A1|A2|A3|A4|A5|A6|B4|B5|Letter|Legal|Tabloid|Ledger|Executive)/i)?.[0] || "";
  const mediaSize = matchedSize ? (matchedSize.toLowerCase() === "letter" ? "Letter" : matchedSize.toLowerCase() === "legal" ? "Legal" : matchedSize.toLowerCase() === "tabloid" ? "Tabloid" : matchedSize.toLowerCase() === "ledger" ? "Ledger" : matchedSize.toLowerCase() === "executive" ? "Executive" : matchedSize.toUpperCase()) : settings.pictureSize;
  const ratio = sizeRatios[mediaSize] || sizeRatios[settings.pictureSize] || 2 / 3;
  const previewRatio = settings.orientation === "landscape" ? 1 / ratio : ratio;
  const previewScale = settings.scaling === "fill" ? "cover" : settings.scaling === "none" ? "none" : "contain";
  const previewStyle = settings.scaling === "none" ? { filter: settings.greyscale ? "grayscale(1)" : "none", width: "auto", height: "auto", maxWidth: "100%", maxHeight: "100%" } : { filter: settings.greyscale ? "grayscale(1)" : "none", objectFit: previewScale, width: "100%", height: "100%" };
  return <section className="print-dialog-page">
    <div className="print-dialog">
      <div className="dialog-head"><div><span>Print</span><b>{printer?.name}</b></div><div className="dialog-actions"><button className="dialog-cancel" onClick={() => navigate("inspector", printer)}>Cancel</button><button className="dialog-print" onClick={submit} disabled={submitting}>{submitting ? <LoaderCircle className="spin"/> : <Printer size={18}/>} Print</button></div></div>
      <div className="dialog-tabs">{tabs.map((tab) => <button key={tab} className={activeTab === tab ? "active" : ""} onClick={() => setActiveTab(tab)}>{tab}</button>)}</div>
      <div className="dialog-body">
        <div className="preview-pane"><div className="preview-tools">{previewKind === "pdf" && pdfText && <div className="preview-toggle"><button className={previewMode === "page" ? "active" : ""} onClick={() => setPreviewMode("page")}>Page</button><button className={previewMode === "text" ? "active" : ""} onClick={() => setPreviewMode("text")}>Text</button></div>}</div><div className="preview-page" style={{ aspectRatio: `${previewRatio}` }}>{previewKind === "image" ? <img src={previewUrl} alt="Preview" style={previewStyle}/> : previewKind === "pdf" && previewMode === "page" ? <iframe src={previewUrl} title="Document preview"/> : previewKind === "pdf" && previewMode === "text" ? <div className="text-preview">{pdfText}</div> : previewKind === "text" ? <div className="text-preview">{previewText}</div> : <div className="file-preview"><Copy size={38}/><b>{file?.name || "No file"}</b></div>}</div><button className="preview-print" onClick={submit} disabled={submitting}>{submitting ? <LoaderCircle className="spin"/> : <Printer size={18}/>} Print preview</button></div>
        <div className="dialog-settings">
        {activeTab === "General" && <div className="dialog-grid"><label>Printer<select value={printer?.id || ""} readOnly><option value={printer?.id || ""}>{printer?.name}</option></select></label><label>Range<select value={settings.range} onChange={(event) => update("range", event.target.value)}><option value="all">All Pages</option><option value="current">Current Page</option><option value="pages">Pages</option></select></label>{settings.range === "pages" && <label>Pages<input value={settings.pages || ""} onChange={(event) => update("pages", event.target.value)} placeholder="1-3,5"/></label>}<label>Copies<input type="number" min="1" max="99" value={settings.copies} onChange={(event) => update("copies", Number(event.target.value))}/></label></div>}
        {activeTab === "Page Setup" && <div className="dialog-grid"><label>Media<select value={settings.media} onChange={(event) => update("media", event.target.value)}><option value="auto">Auto</option><option value="2x3">2 x 3</option><option value="3x5">3 x 5</option><option value="3.5x5">3.5 x 5</option><option value="4x6">4 x 6</option><option value="5x7">5 x 7</option><option value="8x10">8 x 10</option><option value="11x17">11 x 17</option><option value="13x19">13 x 19</option><option value="16x20">16 x 20</option><option value="20x30">20 x 30</option><option value="A0">A0</option><option value="A1">A1</option><option value="A2">A2</option><option value="A3">A3</option><option value="A4">A4</option><option value="A5">A5</option><option value="A6">A6</option><option value="B4">B4</option><option value="B5">B5</option><option value="Letter">Letter</option><option value="Legal">Legal</option><option value="Tabloid">Tabloid</option><option value="Ledger">Ledger</option><option value="Executive">Executive</option>{(printer?.mediaSupported || []).map((item) => <option key={item} value={item}>{item}</option>)}</select></label><label>Picture size<select value={settings.pictureSize} onChange={(event) => update("pictureSize", event.target.value)}><option value="2x3">2 x 3</option><option value="3x5">3 x 5</option><option value="3.5x5">3.5 x 5</option><option value="4x6">4 x 6</option><option value="5x7">5 x 7</option><option value="8x10">8 x 10</option><option value="11x17">11 x 17</option><option value="13x19">13 x 19</option><option value="16x20">16 x 20</option><option value="20x30">20 x 30</option><option value="A0">A0</option><option value="A1">A1</option><option value="A2">A2</option><option value="A3">A3</option><option value="A4">A4</option><option value="A5">A5</option><option value="A6">A6</option><option value="B4">B4</option><option value="B5">B5</option><option value="Letter">Letter</option><option value="Legal">Legal</option><option value="Tabloid">Tabloid</option><option value="Ledger">Ledger</option><option value="Executive">Executive</option></select></label><label>Orientation<div className="segmented"><button className={settings.orientation === "portrait" ? "active" : ""} onClick={() => update("orientation", "portrait")}>Portrait</button><button className={settings.orientation === "landscape" ? "active" : ""} onClick={() => update("orientation", "landscape")}>Landscape</button></div></label><label>Scaling<select value={settings.scaling} onChange={(event) => update("scaling", event.target.value)}><option value="fit">Fit</option><option value="fill">Fill</option><option value="none">Actual size</option></select></label></div>}
        {activeTab === "Job" && <div className="dialog-grid"><label>Duplex<select value={settings.duplex} onChange={(event) => update("duplex", event.target.value)}><option value="one-sided">One-sided</option><option value="long-edge">Two-sided long edge</option><option value="short-edge">Two-sided short edge</option></select></label><label>Priority<select value={settings.priority} onChange={(event) => update("priority", event.target.value)}><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option><option value="urgent">Urgent</option></select></label><label><span>Collate</span><input type="checkbox" checked={settings.collate} onChange={(event) => update("collate", event.target.checked)}/></label><label><span>Reverse pages</span><input type="checkbox" checked={settings.reverse} onChange={(event) => update("reverse", event.target.checked)}/></label></div>}
        {activeTab === "Colour" && <div className="dialog-grid"><label>Colour<div className="segmented"><button className={!settings.greyscale ? "active" : ""} onClick={() => update("greyscale", false)}>Colour</button><button className={settings.greyscale ? "active" : ""} onClick={() => update("greyscale", true)}>Greyscale</button></div></label></div>}
        {activeTab === "Advanced" && <div className="dialog-grid"><div className="file-actions"><button onClick={() => chooseFile("image/*")}>Replace Photo</button><button onClick={() => chooseFile("*/*")}>Replace Document / File</button></div><input ref={fileInputRef} className="hidden-file" type="file" accept="*/*" onChange={(event) => setPendingFile(event.target.files?.[0] || null)}/><div className="file-name">{file ? file.name : ""}</div></div>}
        </div>
      </div>
      {statusText && <div className={`status-banner ${statusText.includes("failed") ? "failed" : ""}`}><b>{statusText}</b></div>}
    </div>
  </section>;
}

export default App;
