import { createSign } from "node:crypto";

// Server-only: Google Cloud Document AI's Form Parser — a specialist OCR + table-structure +
// key/value engine. Its output (full text, every table as an explicit row/column grid, and
// "Label: value" pairs such as Invoice No / GSTIN / DL No) is handed to the LLM as plain text, so
// the LLM's job is pure semantic mapping (which column is "Rate" vs "MRP") instead of also doing
// OCR — separating "read the pixels" from "understand the invoice" is what buys the accuracy.
//
// Talks to the REST API directly with a service-account JWT signed by node:crypto, so there's no
// heavyweight gRPC SDK in the serverless bundle.

export interface GoogleDocumentAiConfig {
  projectId: string;
  location: string; // "us" or "eu" — the region the processor was created in
  processorId: string;
  serviceAccount: ServiceAccountKey;
}

interface ServiceAccountKey {
  client_email: string;
  private_key: string;
}

export interface InvoiceLayoutExtraction {
  /** Full document text in reading order, plus a rendered grid for every detected table. */
  text: string;
  tableCount: number;
  pageCount: number;
}

/** Reads and validates the Google settings from the environment; null when not configured. */
export function getGoogleDocumentAiConfig(env: NodeJS.ProcessEnv = process.env): GoogleDocumentAiConfig | null {
  const projectId = env.GOOGLE_CLOUD_PROJECT_ID?.trim();
  const processorId = env.GOOGLE_DOCUMENT_AI_PROCESSOR_ID?.trim();
  const location = (env.GOOGLE_DOCUMENT_AI_LOCATION?.trim() || "us").toLowerCase();
  const rawKey = env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim();
  if (!projectId || !processorId || !rawKey) return null;
  return { projectId, processorId, location, serviceAccount: parseServiceAccount(rawKey) };
}

function parseServiceAccount(raw: string): ServiceAccountKey {
  // Accept the key file's JSON as-is, or base64-encoded (handy for env UIs that mangle newlines).
  const json = raw.startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8");
  let parsed: Partial<ServiceAccountKey>;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error(
      "GOOGLE_SERVICE_ACCOUNT_JSON is not valid JSON. Paste the entire downloaded key file (starting with {), or its base64.",
    );
  }
  if (!parsed.client_email || !parsed.private_key) {
    throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON is missing client_email or private_key — use the service account's JSON key file.");
  }
  // Some env editors store the key's line breaks as a literal "\n".
  return { client_email: parsed.client_email, private_key: parsed.private_key.replace(/\\n/g, "\n") };
}

// Access tokens last an hour; reuse one across requests on a warm serverless instance.
let cachedToken: { email: string; token: string; expiresAt: number } | null = null;

async function getAccessToken(key: ServiceAccountKey): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (cachedToken && cachedToken.email === key.client_email && cachedToken.expiresAt - 120 > now) {
    return cachedToken.token;
  }
  const b64url = (v: string | Buffer) => Buffer.from(v).toString("base64url");
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(
    JSON.stringify({
      iss: key.client_email,
      scope: "https://www.googleapis.com/auth/cloud-platform",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    }),
  );
  let signature: string;
  try {
    signature = createSign("RSA-SHA256").update(`${header}.${claims}`).sign(key.private_key, "base64url");
  } catch {
    throw new Error("Could not sign with the private_key in GOOGLE_SERVICE_ACCOUNT_JSON — the key looks damaged. Download a fresh JSON key.");
  }

  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${header}.${claims}.${signature}`,
    }),
  });
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error_description?: string };
  if (!res.ok || !body.access_token) {
    throw new Error(`Google sign-in failed for the service account: ${body.error_description ?? res.statusText}. Check GOOGLE_SERVICE_ACCOUNT_JSON.`);
  }
  cachedToken = { email: key.client_email, token: body.access_token, expiresAt: now + (body.expires_in ?? 3600) };
  return body.access_token;
}

// --- Document AI response shapes (only the parts used) ---------------------------------------
interface TextSegment {
  startIndex?: string | number;
  endIndex?: string | number;
}
interface Layout {
  textAnchor?: { textSegments?: TextSegment[] };
}
interface TableCell {
  layout?: Layout;
  rowSpan?: number;
  colSpan?: number;
}
interface TableRow {
  cells?: TableCell[];
}
interface Table {
  headerRows?: TableRow[];
  bodyRows?: TableRow[];
}
interface FormField {
  fieldName?: Layout;
  fieldValue?: Layout;
}
interface Page {
  tables?: Table[];
  formFields?: FormField[];
}
interface DocAiDocument {
  text?: string;
  pages?: Page[];
}

export async function analyzeInvoiceLayout(
  config: GoogleDocumentAiConfig,
  fileBuffer: Buffer,
  mimeType: string,
): Promise<InvoiceLayoutExtraction> {
  const token = await getAccessToken(config.serviceAccount);
  const url = `https://${config.location}-documentai.googleapis.com/v1/projects/${encodeURIComponent(config.projectId)}/locations/${config.location}/processors/${encodeURIComponent(config.processorId)}:process`;

  const send = (withOptions: boolean) =>
    fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        rawDocument: { content: fileBuffer.toString("base64"), mimeType },
        skipHumanReview: true,
        // Use a PDF's own text where it has one (exact characters) and OCR the rest.
        ...(withOptions ? { processOptions: { ocrConfig: { enableNativePdfParsing: true } } } : {}),
      }),
    });

  let res = await send(true);
  // Older processor versions reject ocrConfig — retry once without the optional settings.
  if (res.status === 400) res = await send(false);

  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: { message?: string; status?: string } };
    throw new Error(describeDocAiError(res.status, err.error?.message ?? res.statusText, config));
  }
  const { document } = (await res.json()) as { document?: DocAiDocument };
  const fullText = document?.text ?? "";
  const pages = document?.pages ?? [];
  const textOf = (layout?: Layout) => cleanCell(sliceText(fullText, layout));

  const tableBlocks: string[] = [];
  const fieldLines: string[] = [];
  pages.forEach((page, pageIndex) => {
    for (const table of page.tables ?? []) {
      tableBlocks.push(renderTableAsGrid(table, tableBlocks.length, pageIndex + 1, pages.length, textOf));
    }
    for (const field of page.formFields ?? []) {
      const name = textOf(field.fieldName).replace(/[:\s]+$/, "");
      const value = textOf(field.fieldValue);
      if (name || value) fieldLines.push(`${name}: ${value}`);
    }
  });

  const text = [
    "=== FULL DOCUMENT TEXT (OCR output, reading order) ===",
    fullText.trim() || "(no text detected)",
    "",
    "=== LABELLED FIELDS (key: value pairs detected on the page) ===",
    fieldLines.length > 0 ? fieldLines.join("\n") : "(none detected)",
    "",
    "=== DETECTED TABLE STRUCTURE ===",
    "Use these grids to know exactly which value belongs to which row and column — they are the",
    "authoritative row/column layout for the goods table(s). The free text above may repeat the",
    "same values without structure; prefer the grid below when the two seem to disagree.",
    "",
    tableBlocks.length > 0 ? tableBlocks.join("\n\n") : "(No tables detected.)",
  ].join("\n");

  return { text, tableCount: tableBlocks.length, pageCount: pages.length };
}

function sliceText(fullText: string, layout?: Layout): string {
  return (layout?.textAnchor?.textSegments ?? [])
    .map((s) => fullText.slice(Number(s.startIndex ?? 0), Number(s.endIndex ?? 0)))
    .join("");
}

// Some invoices stack extra info (pack, batch/expiry) as separate lines within one "Particulars"
// cell — keep those breaks visible as " / " instead of collapsing them into a run-on string.
function cleanCell(value: string): string {
  return value.replace(/\s*\n\s*/g, " / ").replace(/[ \t]+/g, " ").replace(/^ \/ | \/ $/g, "").trim();
}

function renderTableAsGrid(
  table: Table,
  index: number,
  pageNumber: number,
  pageCount: number,
  textOf: (layout?: Layout) => string,
): string {
  const rows: string[] = [];
  const header = table.headerRows ?? [];
  const body = table.bodyRows ?? [];
  let columnCount = 0;
  const render = (row: TableRow, isHeader: boolean) => {
    const cells: string[] = [];
    for (const cell of row.cells ?? []) {
      const value = textOf(cell.layout);
      cells.push(isHeader ? `[${value}]` : value);
      // A merged cell spans several columns; pad so later cells stay under their own header.
      for (let i = 1; i < (cell.colSpan ?? 1); i++) cells.push(isHeader ? "[]" : "");
    }
    columnCount = Math.max(columnCount, cells.length);
    rows.push(`Row ${rows.length}: | ${cells.join(" | ")} |`);
  };
  header.forEach((r) => render(r, true));
  body.forEach((r) => render(r, false));
  const where = pageCount > 1 ? `, page ${pageNumber}` : "";
  return [`Table ${index + 1}${where} (${rows.length} rows x ${columnCount} columns):`, ...rows].join("\n");
}

function describeDocAiError(status: number, message: string, config: GoogleDocumentAiConfig): string {
  if (status === 403) {
    return `Google Document AI refused access: ${message}. Make sure the Document AI API is enabled for project "${config.projectId}" and the service account has the "Document AI API User" role.`;
  }
  if (status === 404) {
    return `Google Document AI processor not found: ${message}. Check GOOGLE_DOCUMENT_AI_PROCESSOR_ID and GOOGLE_DOCUMENT_AI_LOCATION ("us" or "eu", wherever the processor was created).`;
  }
  if (status === 429) return "Google Document AI quota exceeded — wait a minute and try again.";
  if (status === 400 && /page/i.test(message)) {
    return `This document has too many pages for a single scan (${message}). Upload just the invoice pages.`;
  }
  return `Google Document AI could not read this document (${status}): ${message}`;
}
