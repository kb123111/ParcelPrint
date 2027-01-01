import { execFile } from "node:child_process";
import { promisify } from "node:util";
import os from "node:os";
import ipp from "ipp";

const execFileAsync = promisify(execFile);

function shellOutput(stdout) {
  return String(stdout || "").trim();
}

export async function getNetworkInfo() {
  let bridgeId = "unknown";
  let localIps = [];
  try {
    const interfaces = os.networkInterfaces();
    localIps = Object.values(interfaces).flat().filter((item) => item && !item.internal && item.family === "IPv4").map((item) => item.address);
    const route = await execFileAsync("ip", ["route", "show", "default"]);
    const match = shellOutput(route.stdout).match(/dev\s+(\S+)/);
    bridgeId = match?.[1] || localIps[0] || "unknown";
  } catch {
    localIps = Object.values(os.networkInterfaces()).flat().filter((item) => item && !item.internal && item.family === "IPv4").map((item) => item.address);
    bridgeId = localIps[0] || "unknown";
  }
  return { bridgeId, localIps };
}

function attributeValues(attrs, name) {
  const raw = attrs?.[name];
  if (raw === undefined || raw === null) return [];
  const values = Array.isArray(raw) ? raw : [raw];
  return values.map((item) => item && typeof item === "object" && "value" in item ? item.value : item).filter((value) => value !== undefined && value !== null);
}

async function getCupsOptions(queue) {
  const options = [];
  try {
    const { stdout } = await execFileAsync("lpoptions", ["-p", queue, "-l"]);
    for (const line of shellOutput(stdout).split("\n")) {
      const match = line.match(/^([^/]+)\/([^:]+):\s*(.+)$/);
      if (match) options.push({ name: match[1], label: match[2], choices: match[3].split(/\s+/).filter(Boolean) });
    }
  } catch {}
  return options;
}

export async function discoverCups() {
  const printers = [];
  try {
    const { stdout } = await execFileAsync("lpstat", ["-v"]);
    for (const line of shellOutput(stdout).split("\n")) {
      const match = line.match(/^device for ([^:]+):\s+(.+)$/);
      if (!match) continue;
      const queue = match[1];
      const uri = match[2].trim();
      const ipMatch = uri.match(/(?:ipp|http|https):\/\/([^/:]+)/i);
      const ipAddress = ipMatch?.[1] || null;
      printers.push({
        id: `cups:${queue}`,
        name: queue,
        protocol: "CUPS",
        target: queue,
        uri,
        ipAddress,
        capabilities: ["copies", "sides", "media", "print-color-mode", "duplex", "scaling"],
        options: []
      });
    }
  } catch (error) {
    if (error.code !== "ENOENT") console.warn("CUPS discovery unavailable:", error.message);
  }
  return printers;
}

async function queryIpp(uri, ip, allowIppsFallback = false) {
  const primary = await queryIppOnce(uri, ip);
  if (primary) return primary;
  if (allowIppsFallback && uri.startsWith("ipp://")) {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
    return queryIppOnce(uri.replace(/^ipp:/, "ipps:"), ip);
  }
  return null;
}

async function queryIppOnce(uri, ip) {
  return new Promise((resolve) => {
    const printer = new ipp.Printer(uri, {});
    const timeout = setTimeout(() => resolve(null), 250);
    try {
      printer.execute("Get-Printer-Attributes", {
        "operation-attributes-tag": {
          "requesting-user-name": "RemotePhotoPrint",
          "requested-attributes": ["printer-name", "printer-uri-supported", "printer-make-and-model", "document-format-supported", "sides-supported", "media-supported", "print-color-mode-supported", "printer-state", "printer-state-reasons", "marker-names", "marker-colors", "marker-types", "marker-levels", "marker-low-levels", "marker-high-levels", "printer-info", "printer-location"]
        }
      }, (error, response) => {
        clearTimeout(timeout);
        if (error) return resolve(null);
        const attrs = response?.["printer-attributes-tag"] || {};
        const names = attributeValues(attrs, "marker-names");
        const colors = attributeValues(attrs, "marker-colors");
        const types = attributeValues(attrs, "marker-types");
        const levels = attributeValues(attrs, "marker-levels");
        const lows = attributeValues(attrs, "marker-low-levels");
        const highs = attributeValues(attrs, "marker-high-levels");
        const inkLevels = levels.map((level, index) => ({ name: names[index] || `Marker ${index + 1}`, color: colors[index] || "", type: types[index] || "", level, low: lows[index], high: highs[index] }));
        const formats = attributeValues(attrs, "document-format-supported");
        resolve({
          id: `ipp:${ip}:631`,
          name: attributeValues(attrs, "printer-name")[0] || `IPP Printer ${ip}`,
          protocol: "IPP",
          target: uri,
          uri,
          ipAddress: ip,
          makeModel: attributeValues(attrs, "printer-make-and-model")[0] || "Unknown",
          printerInfo: attributeValues(attrs, "printer-info")[0] || "",
          printerLocation: attributeValues(attrs, "printer-location")[0] || "",
          printerState: attributeValues(attrs, "printer-state")[0] || "unknown",
          printerStateReasons: attributeValues(attrs, "printer-state-reasons"),
          mediaSupported: attributeValues(attrs, "media-supported"),
          sidesSupported: attributeValues(attrs, "sides-supported"),
          colorModesSupported: attributeValues(attrs, "print-color-mode-supported"),
          documentFormats: formats,
          inkLevels,
          capabilities: formats.length ? formats : ["application/pdf", "image/jpeg"]
        });
      });
    } catch {
      clearTimeout(timeout);
      resolve(null);
    }
  });
}

export async function enrichCupsPrinter(printer) {
  const options = await getCupsOptions(printer.target || printer.name);
  const ippDetails = printer.ipAddress ? await queryIpp(printer.uri, printer.ipAddress, true) : null;
  const { id: _ippId, protocol: _ippProtocol, target: _ippTarget, uri: _ippUri, ipAddress: _ippIp, name: _ippName, ...details } = ippDetails || {};
  return { ...printer, options, ...details };
}

export async function refreshIppPrinter(printer) {
  return queryIpp(printer.target, printer.ipAddress || "", false);
}

export async function discoverIpp(subnet) {
  const networkInfo = await getNetworkInfo();
  const localIp = subnet || networkInfo.localIps[0];
  if (!localIp) return [];
  const prefix = localIp.split(".").slice(0, 3).join(".");
  const batch = [];
  for (let host = 1; host < 255; host += 1) {
    const ip = `${prefix}.${host}`;
    batch.push(queryIpp(`ipp://${ip}:631/ipp/print`, ip));
  }
  const results = await Promise.all(batch);
  return results.filter(Boolean);
}

export async function discoverPrinters(subnet) {
  const [cups, ippPrinters] = await Promise.all([discoverCups(), discoverIpp(subnet)]);
  const merged = [...cups, ...ippPrinters];
  const unique = new Map();
  merged.forEach((printer) => {
    const key = printer.ipAddress || printer.id;
    if (!unique.has(key)) unique.set(key, printer);
  });
  return [...unique.values()];
}

export async function printWithCups(target, filePath, settings) {
  const duplex = settings.duplex === "long-edge" ? "two-sided-long-edge" : settings.duplex === "short-edge" ? "two-sided-short-edge" : "one-sided";
  const scaling = settings.scaling === "none" ? "none" : settings.scaling === "fill" ? "fill" : "fit";
  const priority = settings.priority === "urgent" ? 100 : settings.priority === "high" ? 75 : settings.priority === "low" ? 25 : 50;
  const args = ["-d", target, "-q", String(priority), "-o", `media=${settings.media && settings.media !== "auto" ? settings.media : settings.pictureSize || "A4"}`, "-o", `orientation-requested=${settings.orientation === "landscape" ? 4 : 3}`, "-o", `print-color-mode=${settings.greyscale ? "monochrome" : "color"}`, "-o", `sides=${duplex}`, "-o", `fit-to-page=${scaling === "fit" ? "true" : "false"}`, "-o", `collate=${settings.collate ? "true" : "false"}`, "-o", `outputorder=${settings.reverse ? "reverse" : "normal"}`, "-n", String(settings.copies || 1)];
  if (settings.range === "pages" && settings.pages) args.push("-P", settings.pages);
  args.push(filePath);
  const { stdout, stderr } = await execFileAsync("lp", args);
  return { jobId: shellOutput(stdout) || shellOutput(stderr), protocol: "CUPS", status: "submitted" };
}

export async function printWithIpp(target, buffer, settings, documentFormat = "image/jpeg") {
  const printer = new ipp.Printer(target, {});
  const message = {
    "operation-attributes-tag": {
      "requesting-user-name": "RemotePhotoPrint",
      "job-name": "Remote Print",
      "document-format": documentFormat
    },
    "job-attributes-tag": {
      copies: Number(settings.copies || 1),
      "orientation-requested": settings.orientation === "landscape" ? 4 : 3,
      "print-color-mode": settings.greyscale ? "monochrome" : "color",
      "job-priority": settings.priority === "urgent" ? 100 : settings.priority === "high" ? 75 : settings.priority === "low" ? 25 : 50,
      sides: settings.duplex === "long-edge" ? "two-sided-long-edge" : settings.duplex === "short-edge" ? "two-sided-short-edge" : "one-sided",
      media: settings.media && settings.media !== "auto" ? settings.media : settings.pictureSize || "iso_a4_210x297mm"
    },
    data: buffer
  };
  return new Promise((resolve, reject) => {
    try {
      printer.execute("Print-Job", message, (error, response) => {
        if (error) return reject(error);
        const jobId = response?.["operation-attributes-tag"]?.["job-id"]?.[0]?.value || response?.["job-attributes-tag"]?.["job-id"]?.[0]?.value;
        resolve({ jobId: jobId || "ipp-job", protocol: "IPP", status: "submitted" });
      });
    } catch (error) {
      reject(error);
    }
  });
}
