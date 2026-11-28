import type { DocumentCategory, ExtractedFields } from "./types";
import { isoDate, titleCase } from "./format";
import { loadPdfjs } from "./pdf";

/**
 * On-device document intelligence: PDF text extraction, local Tesseract OCR,
 * category suggestion and field extraction. Deterministic and offline — no
 * network calls and no paid APIs. Results are always suggestions until the
 * user confirms them.
 */

export interface ExtractionProgress {
  stage: "reading" | "ocr" | "analysing" | "done";
  progress: number;
  message: string;
}

const CATEGORY_KEYWORDS: Record<Exclude<DocumentCategory, "other">, string[]> = {
  receipt: ["receipt", "purchase", "cash memo", "thank you for shopping", "pos", "change due", "subtotal"],
  bill: ["electricity", "power bill", "water bill", "internet bill", "mobile bill", "broadband", "amount due", "bill date", "usage charges"],
  certificate: ["certificate", "certify", "awarded", "completion", "degree", "diploma", "marksheet", "transcript"],
  identity: ["passport", "driving licence", "driving license", "national id", "aadhaar", "social security", "date of birth", "place of birth", "identity card"],
  insurance: ["insurance", "policy", "premium", "insured", "coverage", "sum insured", "policy number"],
  invoice: ["invoice", "tax invoice", "bill to", "ship to", "purchase order", "gstin", "vat no", "invoice number"],
  contract: ["agreement", "contract", "terms and conditions", "party of the first part", "signature", "lease"],
  medical: ["prescription", "diagnosis", "patient", "clinic", "hospital", "laboratory", "blood test", "medicine"],
  tax: ["income tax", "tax return", "form 16", "assessment year", "taxable income", "filing"],
};

const FILENAME_HINTS: Array<[RegExp, DocumentCategory]> = [
  [/invoice|inv[-_]/i, "invoice"],
  [/receipt|rcpt/i, "receipt"],
  [/licen[cs]e|passport|aadhaar|id[-_]/i, "identity"],
  [/insur|policy/i, "insurance"],
  [/warrant|bill/i, "bill"],
  [/cert|degree|diploma/i, "certificate"],
  [/tax|1099|w-?2|form16/i, "tax"],
  [/medical|prescri|report|lab/i, "medical"],
  [/contract|agreement|lease/i, "contract"],
];

const MONTHS: Record<string, number> = {
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3,
  may: 4, jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7, sep: 8, sept: 8,
  september: 8, oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11,
};

const CURRENCY_CODES: Record<string, string> = {
  "$": "USD", "€": "EUR", "£": "GBP", "₹": "INR", "¥": "JPY", "a$": "AUD", "c$": "CAD",
  usd: "USD", eur: "EUR", gbp: "GBP", inr: "INR", jpy: "JPY", aud: "AUD", cad: "CAD",
  "rs.": "INR", rs: "INR",
};

function safeDate(year: number, month: number, day: number): Date | null {
  if (year < 1980 || year > 2100 || month < 0 || month > 11 || day < 1 || day > 31) return null;
  const d = new Date(year, month, day);
  if (d.getMonth() !== month || d.getDate() !== day) return null;
  return d;
}

export function extractDates(text: string): Date[] {
  const found: Date[] = [];
  const normalized = text.replace(/\b(\d{1,2})(st|nd|rd|th)\b/gi, "$1");

  for (const m of normalized.matchAll(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g)) {
    const d = safeDate(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    if (d) found.push(d);
  }
  for (const m of normalized.matchAll(/\b(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})\b/g)) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    let year = Number(m[3]);
    if (year < 100) year += year > 60 ? 1900 : 2000;
    // Ambiguous day/month: prefer day-first (the alt reading is added below).
    const d = safeDate(year, b - 1, a);
    if (d) found.push(d);
    if (a <= 12 && b <= 12 && a !== b) {
      const alt = safeDate(year, a - 1, b);
      if (alt) found.push(alt);
    }
  }
  for (const m of normalized.matchAll(/\b(\d{1,2})\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})\b/g)) {
    const month = MONTHS[m[2].toLowerCase()];
    if (month === undefined) continue;
    const d = safeDate(Number(m[3]), month, Number(m[1]));
    if (d) found.push(d);
  }
  for (const m of normalized.matchAll(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})\b/g)) {
    const month = MONTHS[m[1].toLowerCase()];
    if (month === undefined) continue;
    const d = safeDate(Number(m[3]), month, Number(m[2]));
    if (d) found.push(d);
  }

  const unique = new Map<string, Date>();
  for (const d of found) unique.set(isoDate(d), d);
  return [...unique.values()].sort((a, b) => a.getTime() - b.getTime());
}

interface AmountHit {
  cents: number;
  currency: string;
  index: number;
  context: string;
}

export function extractAmounts(text: string): AmountHit[] {
  const hits: AmountHit[] = [];
  const patterns: Array<[RegExp, "prefix" | "suffix"]> = [
    [/(USD|EUR|GBP|INR|JPY|AUD|CAD|Rs\.?)\s*([\d][\d,]*(?:\.\d{1,2})?)/gi, "prefix"],
    [/([$€£₹¥])\s*([\d][\d,]*(?:\.\d{1,2})?)/g, "prefix"],
    [/([\d][\d,]*(?:\.\d{1,2})?)\s*(USD|EUR|GBP|INR|JPY|AUD|CAD)\b/gi, "suffix"],
  ];
  for (const [re, order] of patterns) {
    for (const m of text.matchAll(re)) {
      const token = (order === "prefix" ? m[1] : m[2]).toLowerCase();
      const numberText = order === "prefix" ? m[2] : m[1];
      const value = Number.parseFloat(numberText.replace(/,/g, ""));
      if (!Number.isFinite(value) || value <= 0 || value > 100_000_000) continue;
      const context = text.slice(Math.max(0, (m.index ?? 0) - 48), (m.index ?? 0) + 48).toLowerCase();
      hits.push({ cents: Math.round(value * 100), currency: CURRENCY_CODES[token] ?? "USD", index: m.index ?? 0, context });
    }
  }
  const seen = new Set<string>();
  return hits.filter((h) => {
    const key = `${h.cents}-${h.index}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function detectIssuer(text: string): string | null {
  const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const corporate = /\b(ltd|limited|inc|llc|corp|corporation|company|bank|insurance|university|college|hospital|clinic|pvt|private|gmbh|plc|services|utilities|authority|board)\b/i;
  for (const line of lines.slice(0, 14)) {
    if (line.length > 3 && line.length < 64 && corporate.test(line) && !/invoice|receipt|statement|date/i.test(line)) {
      return titleCase(line.replace(/[,:;]$/, ""));
    }
  }
  const m = text.match(/\bissued\s+by[:\s]+([A-Za-z0-9&.'\- ]{3,60})/i);
  if (m) return titleCase(m[1].trim());
  for (const line of lines.slice(0, 5)) {
    if (/^[A-Z][A-Za-z&.'\- ]{5,48}$/.test(line) && !/\d{3}/.test(line)) return titleCase(line);
  }
  return null;
}

function contextDate(text: string, keywords: string[]): Date | null {
  const lower = text.toLowerCase();
  for (const keyword of keywords) {
    const idx = lower.indexOf(keyword);
    if (idx === -1) continue;
    const windowText = text.slice(Math.max(0, idx - 40), idx + 140);
    const dates = extractDates(windowText);
    if (dates.length) return dates[0];
  }
  return null;
}

export interface AnalysisResult {
  category: DocumentCategory;
  titleSuggestion: string;
  fields: ExtractedFields;
  extractedText: string;
}

export function analyzeDocument(text: string, fileName: string): AnalysisResult {
  const cleanText = text.replace(/\u0000/g, "").trim();
  const lower = cleanText.toLowerCase();
  const signals: string[] = [];
  const scores = new Map<DocumentCategory, number>();

  for (const [category, keywords] of Object.entries(CATEGORY_KEYWORDS) as Array<[DocumentCategory, string[]]>) {
    let score = 0;
    for (const keyword of keywords) {
      if (lower.includes(keyword)) score += keyword.includes(" ") ? 2.5 : 1.5;
    }
    if (score > 0) scores.set(category, score);
  }
  for (const [pattern, category] of FILENAME_HINTS) {
    if (pattern.test(fileName)) {
      scores.set(category, (scores.get(category) ?? 0) + 3);
      signals.push(`Filename suggests ${category}`);
    }
  }

  const sorted = [...scores.entries()].sort((a, b) => b[1] - a[1]);
  const category: DocumentCategory = sorted[0]?.[0] ?? "other";
  if (sorted[0] && sorted[0][1] > 0) signals.push(`Text pattern matches ${category}`);

  const dates = extractDates(cleanText);
  const amounts = extractAmounts(cleanText);
  const issuer = detectIssuer(cleanText);

  const expiry = contextDate(cleanText, [
    "expires", "expiry", "expiration", "valid until", "valid till", "valid thru",
    "renewal date", "renew on", "due date", "warranty until", "good through",
  ]);
  const issuedOn = contextDate(cleanText, [
    "issue date", "issued on", "date of issue", "bill date", "invoice date",
    "purchase date", "date of purchase", "statement date", "receipt date",
  ]);

  const totalHit =
    amounts.find((a) => /grand total|total amount|amount due|total payable|balance due/.test(a.context)) ??
    [...amounts].sort((a, b) => b.cents - a.cents)[0];
  const currency = totalHit?.currency ?? "USD";

  const confidenceParts = [
    cleanText.length > 80,
    Boolean(issuer),
    dates.length > 0,
    Boolean(totalHit),
    category !== "other",
  ].filter(Boolean).length;

  if (issuer) signals.push(`Issuer: ${issuer}`);
  if (dates.length) signals.push(`${dates.length} date${dates.length === 1 ? "" : "s"} found`);
  if (totalHit) signals.push("Amount detected");

  const fallbackTitle = titleCase(fileName.replace(/\.[a-z0-9]{2,5}$/i, "").replace(/[-_]+/g, " "));
  const firstLine = cleanText.split(/\n/).map((l) => l.trim()).find((l) => l.length > 4 && l.length < 70);
  const genericName = /^(scan|scanned|img|image|photo|picture|doc|document|file|ocr|untitled|new|receipt|invoice)\b/i.test(
    fallbackTitle,
  );
  const titleSuggestion = genericName && issuer
    ? `${issuer}${category !== "other" ? ` ${category}` : ""}`
    : fallbackTitle && fallbackTitle.length > 2
      ? fallbackTitle
      : firstLine
        ? titleCase(firstLine)
        : "Untitled document";

  const confidence = Math.min(0.95, 0.3 + confidenceParts * 0.13);

  return {
    category,
    titleSuggestion,
    extractedText: cleanText.slice(0, 200_000),
    fields: {
      issuer,
      issuedOn: issuedOn ? isoDate(issuedOn) : dates[0] ? isoDate(dates[0]) : null,
      expiresOn: expiry ? isoDate(expiry) : null,
      amountCents: totalHit?.cents ?? null,
      currency,
      dates: dates.map(isoDate),
      amounts: amounts.map((a) => a.cents),
      confidence,
      signals,
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Text extraction                                                             */
/* -------------------------------------------------------------------------- */

async function ocrImage(
  source: Blob,
  language: string,
  onProgress: (p: number) => void,
): Promise<string> {
  const { createWorker } = await import("tesseract.js");
  const base = new URL(import.meta.env.BASE_URL, window.location.origin).href;
  const worker = await createWorker(language || "eng", 1, {
    workerPath: `${base}ocr/worker.min.js`,
    corePath: `${base}ocr`,
    langPath: `${base}ocr`,
    logger: (m: { status: string; progress: number }) => {
      if (m.status === "recognizing text") onProgress(m.progress);
    },
  });
  try {
    const { data } = await worker.recognize(source);
    return data.text ?? "";
  } finally {
    await worker.terminate();
  }
}

async function pdfToText(
  file: File,
  onProgress: (p: number) => void,
): Promise<string> {
  const pdfjs = await loadPdfjs();
  const data = new Uint8Array(await file.arrayBuffer());
  const task = pdfjs.getDocument({ data });
  const doc = await task.promise;
  const pages = Math.min(doc.numPages, 25);
  let text = "";
  for (let i = 1; i <= pages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const pageText = content.items
      .map((item) => ("str" in item ? item.str : ""))
      .join(" ")
      .replace(/\s+/g, " ");
    text += `${pageText}\n`;
    onProgress((i / pages) * 0.8);
    page.cleanup();
  }
  await task.destroy();
  return text.trim();
}

export async function extractDocumentText(
  file: File,
  language: string,
  onProgress: (p: ExtractionProgress) => void,
): Promise<string> {
  const type = file.type;
  onProgress({ stage: "reading", progress: 0.05, message: "Reading file" });

  if (type === "application/pdf" || /\.pdf$/i.test(file.name)) {
    const text = await pdfToText(file, (p) =>
      onProgress({ stage: "reading", progress: p, message: "Extracting PDF text" }),
    );
    if (text.replace(/\s/g, "").length >= 40) {
      onProgress({ stage: "done", progress: 1, message: "Text extracted" });
      return text;
    }
    onProgress({ stage: "ocr", progress: 0.2, message: "Scanned PDF — running OCR" });
    return scanPdfPages(file, language, onProgress);
  }

  if (type.startsWith("image/")) {
    onProgress({ stage: "ocr", progress: 0.1, message: "Running OCR on image" });
    const text = await ocrImage(file, language, (p) =>
      onProgress({ stage: "ocr", progress: 0.1 + p * 0.85, message: "Recognising text" }),
    );
    onProgress({ stage: "done", progress: 1, message: "OCR complete" });
    return text;
  }

  if (type.startsWith("text/") || /\.(txt|md|csv)$/i.test(file.name)) {
    const text = await file.text();
    onProgress({ stage: "done", progress: 1, message: "Text read" });
    return text;
  }

  onProgress({ stage: "done", progress: 1, message: "No text layer for this file type" });
  return "";
}

async function scanPdfPages(
  file: File,
  language: string,
  onProgress: (p: ExtractionProgress) => void,
): Promise<string> {
  const pdfjs = await loadPdfjs();
  const data = new Uint8Array(await file.arrayBuffer());
  const task = pdfjs.getDocument({ data });
  const doc = await task.promise;
  const pages = Math.min(doc.numPages, 5);
  let text = "";
  for (let i = 1; i <= pages; i++) {
    const page = await doc.getPage(i);
    const viewport = page.getViewport({ scale: 2 });
    const canvas = document.createElement("canvas");
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) continue;
    await page.render({ canvas, canvasContext: ctx, viewport }).promise;
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    page.cleanup();
    if (!blob) continue;
    const pageText = await ocrImage(blob, language, (p) =>
      onProgress({
        stage: "ocr",
        progress: 0.2 + ((i - 1 + p) / pages) * 0.75,
        message: `OCR page ${i} of ${pages}`,
      }),
    );
    text += `${pageText}\n`;
  }
  await task.destroy();
  return text.trim();
}
