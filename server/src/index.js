import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import multer from "multer";
import sharp from "sharp";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { copyFile, mkdir, readFile, rm, unlink } from "node:fs/promises";
import { assignTunnel, listPrinters, readStore, savePrinter } from "./store.js";
import { discoverPrinters, enrichCupsPrinter, getNetworkInfo, printWithCups, printWithIpp, refreshIppPrinter } from "./printer-service.js";

const app = express();
const upload = multer({ dest: tmpdir(), limits: { fileSize: 100 * 1024 * 1024 } });
const port = Number(process.env.PORT || 8000);
const authToken = process.env.PRINT_SERVER_TOKEN;
if (!authToken || authToken.length < 64) throw new Error("PRINT_SERVER_TOKEN must be at least 64 characters");
const execFileAsync = promisify(execFile);

async function convertDocumentToPdf(inputPath, originalName) {
  const conversionDir = path.join(tmpdir(), `parcelprint-${randomUUID()}`);
  await mkdir(conversionDir, { recursive: true });
  const extension = path.extname(originalName || "").toLowerCase() || ".bin";
  const sourcePath = path.join(conversionDir, `source${extension}`);
  const pdfPath = path.join(conversionDir, "source.pdf");
  await copyFile(inputPath, sourcePath);
  await execFileAsync("soffice", ["--headless", "--convert-to", "pdf", "--outdir", conversionDir, sourcePath], { timeout: 120000 });
  await readFile(pdfPath);
  return { pdfPath, conversionDir };
}

async function resolveNgrokUrl() {
  if (process.env.NGROK_URL) return process.env.NGROK_URL;
  const apiUrl = process.env.NGROK_API_URL || "http://127.0.0.1:4040/api/tunnels";
  try {
    const response = await fetch(apiUrl);
    if (!response.ok) throw new Error(`ngrok API returned ${response.status}`);
    const data = await response.json();
    return data.tunnels?.find((tunnel) => tunnel.proto === "https")?.public_url || data.tunnels?.[0]?.public_url || null;
  } catch {
    return null;
  }
}

app.set("trust proxy", 1);
app.use(helmet({ crossOriginResourcePolicy: false }));
const allowedOrigins = new Set((process.env.CORS_ORIGIN || "http://localhost:5173").split(",").map((origin) => origin.trim()).filter(Boolean));
app.use(cors({ origin: (origin, callback) => callback(null, !origin || allowedOrigins.has(origin)), credentials: false }));
app.use(express.json({ limit: "2mb" }));
app.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 120, standardHeaders: "draft-8", legacyHeaders: false }));
const printLimit = rateLimit({ windowMs: 60 * 1000, limit: 10, standardHeaders: "draft-8", legacyHeaders: false });

function safeTokenMatches(value) {
  if (!value || typeof value !== "string") return false;
  const provided = Buffer.from(value);
  const expected = Buffer.from(authToken);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

app.use((request, response, next) => {
  if (request.path === "/api/health") return next();
  const bearer = request.headers.authorization?.startsWith("Bearer ") ? request.headers.authorization.slice(7) : "";
  const provided = bearer || request.headers["x-print-token"];
  if (!safeTokenMatches(provided)) return response.status(401).json({ error: "Unauthorized" });
  next();
});

app.get("/api/health", (_request, response) => response.json({ ok: true, service: "remote-photo-print" }));

app.get("/api/network", async (_request, response) => {
  const network = await getNetworkInfo();
  const store = await readStore();
  response.json({ ...network, tunnelUrl: store.networkTunnels[network.bridgeId] || process.env.NGROK_URL || null });
});

app.get("/api/printers", async (_request, response) => response.json({ printers: await listPrinters() }));

app.post("/api/preview", upload.single("file"), async (request, response) => {
  let conversionDir;
  try {
    if (!request.file) return response.status(400).json({ error: "File is required" });
    const converted = await convertDocumentToPdf(request.file.path, request.file.originalname);
    conversionDir = converted.conversionDir;
    const buffer = await readFile(converted.pdfPath);
    response.setHeader("Content-Type", "application/pdf");
    response.setHeader("Cache-Control", "no-store");
    response.send(buffer);
  } catch (error) {
    response.status(500).json({ error: "This file cannot be previewed" });
  } finally {
    if (request.file) await unlink(request.file.path).catch(() => {});
    if (conversionDir) await rm(conversionDir, { recursive: true, force: true }).catch(() => {});
  }
});

app.post("/api/printers/discover", async (request, response) => {
  try {
    const printers = await discoverPrinters(request.body?.subnet);
    response.json({ printers });
  } catch (error) {
    response.status(500).json({ error: error.message });
  }
});

app.post("/api/printers/refresh", async (request, response) => {
  try {
    const refreshed = request.body.protocol === "CUPS" ? await enrichCupsPrinter(request.body) : await refreshIppPrinter(request.body);
    response.json({ printer: { ...request.body, ...refreshed } });
  } catch (error) {
    response.status(500).json({ error: "Printer details could not be refreshed" });
  }
});

app.post("/api/printers/save", async (request, response) => {
  try {
    const network = await getNetworkInfo();
    const tunnelUrl = await assignTunnel(network.bridgeId, await resolveNgrokUrl() || `http://localhost:${port}`);
    const requestPrinter = request.body.protocol === "CUPS" ? await enrichCupsPrinter(request.body) : request.body;
    const printer = await savePrinter({
      ...requestPrinter,
      id: request.body.id || randomUUID(),
      bridgeId: network.bridgeId,
      tunnelUrl,
      localIp: request.body.ipAddress || request.body.localIp,
      savedAt: new Date().toISOString()
    });
    response.json({ printer });
  } catch (error) {
    response.status(500).json({ error: error.message });
  }
});

app.post("/api/print", printLimit, upload.single("photo"), async (request, response) => {
  let tempPath;
  let conversionDir;
  try {
    if (!request.file) return response.status(400).json({ error: "Photo file is required" });
    const settings = JSON.parse(request.body.settings || "{}");
    const mime = request.file.mimetype || "application/octet-stream";
    const isImage = mime.startsWith("image/");
    const isPdf = mime === "application/pdf" || path.extname(request.file.originalname || "").toLowerCase() === ".pdf";
    let buffer;
    let documentFormat = isPdf ? "application/pdf" : mime;
    let convertedPdf;
    if (isImage) {
      const sizeMap = { "2x3": [1200, 1800], "3x5": [1200, 2000], "3.5x5": [1400, 2000], "4x6": [1800, 1200], "5x7": [2100, 3000], "8x10": [2400, 3000], "11x17": [3300, 5100], "13x19": [3900, 5700], "16x20": [4800, 6000], "20x30": [6000, 9000], "A0": [9933, 14043], "A1": [7016, 9933], "A2": [4961, 7016], "A3": [3508, 4961], "A4": [2480, 3508], "A5": [1748, 2480], "A6": [1240, 1748], "B4": [2953, 4169], "B5": [2079, 2953], "Letter": [2550, 3300], "Legal": [2550, 4200], "Tabloid": [3300, 5100], "Ledger": [5100, 3300], "Executive": [2175, 3150] };
      const [width, height] = sizeMap[settings.pictureSize] || [2480, 3508];
      const pipeline = sharp(request.file.path).rotate().resize(width, height, { fit: "inside", withoutEnlargement: false });
      if (settings.greyscale) pipeline.grayscale();
      buffer = await pipeline.jpeg({ quality: 92 }).toBuffer();
      documentFormat = "image/jpeg";
    } else {
      buffer = await readFile(request.file.path);
      if (!isPdf) {
        try {
          convertedPdf = await convertDocumentToPdf(request.file.path, request.file.originalname);
          conversionDir = convertedPdf.conversionDir;
          buffer = await readFile(convertedPdf.pdfPath);
          documentFormat = "application/pdf";
        } catch {
          convertedPdf = null;
        }
      }
    }
    const printer = request.body.printer ? JSON.parse(request.body.printer) : null;
    if (!printer?.target) return response.status(400).json({ error: "Printer target is required" });
    let result;
    if (printer.protocol === "CUPS") {
      tempPath = isImage ? path.join(tmpdir(), `${randomUUID()}.jpg`) : convertedPdf?.pdfPath || request.file.path;
      if (isImage) await sharp(buffer).toFile(tempPath);
      result = await printWithCups(printer.target, tempPath, settings);
    } else {
      if (!isImage && !isPdf && !convertedPdf) throw new Error("Direct IPP cannot print this format. Use a CUPS queue with a matching filter.");
      result = await printWithIpp(printer.target, buffer, settings, documentFormat);
    }
    response.json({ ok: true, ...result });
  } catch (error) {
    response.status(500).json({ error: error.message || "Print job failed" });
  } finally {
    if (request.file) await unlink(request.file.path).catch(() => {});
    if (tempPath && tempPath !== request.file?.path) await unlink(tempPath).catch(() => {});
    if (conversionDir) await rm(conversionDir, { recursive: true, force: true }).catch(() => {});
  }
});

app.listen(port, "0.0.0.0", () => console.log(`Print server listening on http://0.0.0.0:${port}`));
