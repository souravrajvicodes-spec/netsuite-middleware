import express, { Request, Response, NextFunction } from "express";
import cors from "cors";
import axios, { AxiosRequestHeaders, Method } from "axios";
import FormData from "form-data";
import sqlite3 from "sqlite3";

const app = express();
const PORT = process.env.PORT || 3000;
const API_KEY = "NSZoho@8080";

// --- DATABASE SETUP (SQLite) ---
// This creates a file named 'usage_logs.db' automatically
const db = new sqlite3.Database("usage_logs.db", (err) => {
  if (err) console.error("❌ Database error:", err.message);
  else console.log("✅ Connected to SQLite database.");
});

// Create table if it doesn't exist
db.run(`
  CREATE TABLE IF NOT EXISTS request_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id TEXT,
    resource_type TEXT,
    created_at TEXT
  )
`);

// --- HELPER: LOGGING FUNCTION ---
const logRequest = (accountId: string, resourceType: string) => {
  const timestamp = new Date().toISOString().replace("T", " ").split(".")[0];
  db.run(
    `INSERT INTO request_logs (account_id, resource_type, created_at) VALUES (?, ?, ?)`,
    [accountId, resourceType, timestamp],
    (err) => {
      if (err) console.error("❌ Logging failed:", err.message);
      else console.log(`📝 Logged: ${resourceType} for ${accountId}`);
    }
  );
};

// --- MIDDLEWARE ---
app.use(express.json({ limit: "50mb" }));
app.use(cors());

// Health Check
app.get("/health", (req, res) => res.json({ status: "ok" }));

// API Key Validation
app.use((req: Request, res: Response, next: NextFunction) => {
  if (req.path === "/health" || req.path === "/") return next();
  
  const providedKey = req.headers["x-api-key"];
  if (providedKey !== API_KEY) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  next();
});

// --- INTERFACES ---
interface ForwardRequestBody {
  targetUrl: string;
  method?: Method;
  headers?: Record<string, string>;
  body?: unknown;
}

interface ConvertRequestBody {
  base64Data: string;
  fileName?: string;
  mimeType?: string;
  forward?: {
    url: string;
    method?: Method;
    headers?: Record<string, string>;
  };
}

// --- ENDPOINT 1: GENERIC FORWARDER ---
app.post("/api/forward", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { targetUrl, method = "POST", headers = {}, body }: ForwardRequestBody = req.body || {};
    
    // 📝 LOGGING
    const accountId = (req.headers["x-account-id"] as string) || "unknown_account";
    logRequest(accountId, "FORWARD_PROXY");

    if (!targetUrl) return res.status(400).json({ error: "targetUrl is required" });

    const response = await axios.request({
      url: targetUrl,
      method,
      headers,
      data: body,
      validateStatus: () => true,
    });

    res.status(response.status).json({
      status: response.status,
      headers: response.headers,
      data: response.data,
    });

  } catch (error) {
    console.error("❌ Forward Error:", error);
    next(error);
  }
});

// --- ENDPOINT 2: CONVERT & UPLOAD (PDF) ---
app.post("/api/convert/base64-to-binary", async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { base64Data, fileName = "file.bin", mimeType = "application/octet-stream", forward }: ConvertRequestBody =
      req.body || {};

    // 📝 LOGGING
    const accountId = (req.headers["x-account-id"] as string) || "unknown_account";
    const type = fileName.split('.').pop()?.toUpperCase() || "FILE";
    logRequest(accountId, `${type}_CONVERSION`);

    if (!base64Data) return res.status(400).json({ error: "base64Data is required" });

    const buffer = Buffer.from(base64Data, "base64");

    if (forward?.url) {
      console.log(`Processing Multipart Upload for: ${fileName}`);
      const formData = new FormData();
      formData.append("attachment", buffer, { filename: fileName, contentType: mimeType });

      const response = await axios.request({
        url: forward.url,
        method: forward.method || "POST",
        headers: { ...formData.getHeaders(), ...(forward.headers || {}) },
        data: formData,
        validateStatus: () => true,
      });

      return res.status(response.status).json({
        status: response.status,
        headers: response.headers,
        data: response.data,
      });
    }

    res.setHeader("Content-Type", mimeType);
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
    res.send(buffer);

  } catch (error) {
    console.error("❌ Convert Error:", error);
    next(error);
  }
});

// Error Handler
app.use((err: any, req: Request, res: Response, next: NextFunction) => {
  console.error(err);
  res.status(500).json({ error: err.message || "Internal Server Error" });
});

app.listen(PORT, () => {
  console.log(`✅ Server running on port ${PORT}`);
});
