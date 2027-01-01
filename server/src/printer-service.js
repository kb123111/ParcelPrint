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

export async function discoverCups() {
  const printers = [];
  try {
    const { stdout } = await execFileAsync("lpstat", ["-v"]);
    for (const line of shellOutput(stdout).split("\n")) {
      const match = line.match(/^device for ([^:]+):\s+(.+)$/);
      if (!match) continue;
      const uri = match[2].trim();
      const ipMatch = uri.match(/(?:ipp|http|https):\/\/([^/:]+)/i);
      printers.push({
        id: `cups:${match[1]}`,
        name: match[1],
        protocol: "CUPS",
        target: match[1],
        uri,
        ipAddress: ipMatch?.[1] || null,
        capabilities: ["copies", "sides", "media", "print-color-mode"]
      });
    }
  } catch (error) {
    if (error.code !== "ENOENT") console.warn("CUPS discovery unavailable:", error.message);
  }
  return printers;
}

async function queryIpp(ip) {
  const uri = `ipp://${ip}:631/ipp/print`;
  return new Promise((resolve) => {
    const printer = new ipp.Printer(uri, {});
    const timeout = setTimeout(() => resolve(null), 1400);
    try {
      printer.execute("Get-Printer-Attributes", {
        "operation-attributes-tag": {
          "requesting-user-name": "RemotePhotoPrint",
          "requested-attributes": ["printer-name", "printer-uri-supported", "printer-make-and-model", "document-format-supported", "sides-supported", "media-supported", "print-color-mode-supported"]
        }
      }, (error, response) => {
        clearTimeout(timeout);
        if (error) return resolve(null);
        const attrs = response?.["printer-attributes-tag"] || {};
        resolve({
          id: `ipp:${ip}:631`,
          name: attrs["printer-name"]?.[0]?.value || `IPP Printer ${ip}`,
          protocol: "IPP",
          target: uri,
          uri,
          ipAddress: ip,
          makeModel: attrs["printer-make-and-model"]?.[0]?.value || "Unknown",
          capabilities: attrs["document-format-supported"]?.map((item) => item.value) || ["application/pdf", "image/jpeg"]
        });
      });
    } catch {
      clearTimeout(timeout);
      resolve(null);
    }
  });
}

export async function discoverIpp(subnet) {
  const networkInfo = await getNetworkInfo();
  const localIp = subnet || networkInfo.localIps[0];
  if (!localIp) return [];
  const prefix = localIp.split(".").slice(0, 3).join(".");
  const batchSize = 32;
  const found = [];
  for (let start = 1; start < 255; start += batchSize) {
    const batch = [];
    for (let host = start; host < Math.min(start + batchSize, 255); host += 1) batch.push(queryIpp(`${prefix}.${host}`));
    const results = await Promise.all(batch);
    found.push(...results.filter(Boolean));
  }
  return found;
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
  const args = ["-d", target, "-o", `media=${settings.pictureSize || "A4"}`, "-o", `orientation-requested=${settings.orientation === "landscape" ? 4 : 3}`, "-o", `print-color-mode=${settings.greyscale ? "monochrome" : "color"}`, "-n", String(settings.copies || 1), filePath];
  const { stdout, stderr } = await execFileAsync("lp", args);
  return { jobId: shellOutput(stdout) || shellOutput(stderr), protocol: "CUPS", status: "submitted" };
}

export async function printWithIpp(target, buffer, settings) {
  const printer = new ipp.Printer(target, {});
  const message = {
    "operation-attributes-tag": {
      "requesting-user-name": "RemotePhotoPrint",
      "job-name": "Remote Photo Print",
      "document-format": "image/jpeg"
    },
    "job-attributes-tag": {
      copies: Number(settings.copies || 1),
      "orientation-requested": settings.orientation === "landscape" ? 4 : 3,
      "print-color-mode": settings.greyscale ? "monochrome" : "color",
      media: settings.pictureSize || "iso_a4_210x297mm"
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
