import {
  declaredIterations,
  decryptJSON,
  deriveKey,
  encryptJSON,
  fromBase64,
  kdfParams,
  newSalt,
  toBase64,
  type KdfParams,
} from "./crypto";
import { isAllowedFileName, isAllowedMime } from "./files";
import type {
  Bill,
  DocumentRecord,
  Reminder,
  Settings,
  Subscription,
  VaultItem,
  Warranty,
} from "./types";

/** Portable, self-contained backup of all LifeAdmin data. */

/** Refuse a restore larger than this before it is parsed into memory (128 MiB). */
export const MAX_BACKUP_BYTES = 128 * 1024 * 1024;

export interface BackupBlob {
  id: string;
  mime: string;
  data: string;
}

export interface BackupPayload {
  documents: DocumentRecord[];
  reminders: Reminder[];
  subscriptions: Subscription[];
  bills: Bill[];
  warranties: Warranty[];
  vault: VaultItem[];
  settings: Partial<Settings>;
  blobs: BackupBlob[];
}

interface PlainEnvelope {
  format: "lifeadmin-backup";
  version: 1;
  encrypted: false;
  exportedAt: string;
  data: BackupPayload;
}

interface EncryptedEnvelope {
  format: "lifeadmin-backup";
  version: 1;
  encrypted: true;
  exportedAt: string;
  salt: string;
  /**
   * The cost this file was sealed with. Absent on backups written before it was recorded, which
   * are opened at the legacy 210,000 iterations. Declared by an untrusted file, so validated.
   */
  kdf?: KdfParams;
  payload: string;
}

export type BackupEnvelope = PlainEnvelope | EncryptedEnvelope;

export function buildPlainEnvelope(payload: BackupPayload): PlainEnvelope {
  return {
    format: "lifeadmin-backup",
    version: 1,
    encrypted: false,
    exportedAt: new Date().toISOString(),
    data: payload,
  };
}

export async function sealEnvelope(
  payload: BackupPayload,
  passphrase: string,
): Promise<EncryptedEnvelope> {
  const salt = newSalt();
  const key = await deriveKey(passphrase, salt);
  return {
    format: "lifeadmin-backup",
    version: 1,
    encrypted: true,
    exportedAt: new Date().toISOString(),
    salt,
    kdf: kdfParams(),
    payload: await encryptJSON(key, payload),
  };
}

export async function openEnvelope(
  envelope: BackupEnvelope,
  passphrase?: string,
): Promise<BackupPayload> {
  if (envelope.encrypted) {
    if (!passphrase) throw new Error("This backup is encrypted. Enter its passphrase.");
    const key = await deriveKey(passphrase, envelope.salt, declaredIterations(envelope.kdf));
    let payload: BackupPayload;
    try {
      payload = await decryptJSON<BackupPayload>(key, envelope.payload);
    } catch {
      // AES-GCM cannot tell a wrong key from a damaged file; say so plainly.
      throw new Error("This backup could not be decrypted. Check the passphrase and the file.");
    }
    return validatePayload(payload);
  }
  return validatePayload(envelope.data);
}

export function parseBackupFile(text: string): BackupEnvelope {
  if (text.length > MAX_BACKUP_BYTES) throw new Error("This backup is too large to restore.");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("This file is not a LifeAdmin backup.");
  }
  const env = parsed as Record<string, unknown> | null;
  if (!env || env.format !== "lifeadmin-backup") {
    throw new Error("This file is not a LifeAdmin backup.");
  }
  // A newer build's file is a format this build cannot read. Say that, rather than implying the file
  // or passphrase is bad, and refuse it before any record is read.
  if (typeof env.version === "number" && env.version > 1) {
    throw new Error("This backup was created by a newer version of LifeAdmin. Update the app to restore it.");
  }
  if (env.version !== 1) {
    throw new Error("Unsupported backup format or version.");
  }
  if (env.encrypted === true) {
    if (typeof env.payload !== "string" || typeof env.salt !== "string") {
      throw new Error("Backup file is incomplete.");
    }
    // Refuse an absurd declared cost here, before any key derivation can run.
    const kdf = env.kdf === undefined ? undefined : (env.kdf as KdfParams);
    if (kdf) declaredIterations(kdf);
    return {
      format: "lifeadmin-backup",
      version: 1,
      encrypted: true,
      exportedAt: String(env.exportedAt ?? ""),
      salt: env.salt,
      kdf,
      payload: env.payload,
    };
  }
  if (env.encrypted !== false) {
    throw new Error("Backup file is incomplete.");
  }
  if (!env.data || typeof env.data !== "object" || Array.isArray(env.data)) {
    throw new Error("Backup file is empty.");
  }
  return {
    format: "lifeadmin-backup",
    version: 1,
    encrypted: false,
    exportedAt: String(env.exportedAt ?? ""),
    data: env.data as BackupPayload,
  };
}

const UNSAFE_KEYS = new Set(["__proto__", "constructor", "prototype"]);
/** Records are flat apart from payments/fields lists, so this is far more than the UI needs. */
const MAX_BACKUP_DEPTH = 8;

const isString = (value: unknown): boolean => typeof value === "string";
const nullableString = (value: unknown): boolean => value === null || typeof value === "string";
const isNumber = (value: unknown): boolean => typeof value === "number" && Number.isFinite(value);
const nullableNumber = (value: unknown): boolean => value === null || isNumber(value);
const isBoolean = (value: unknown): boolean => typeof value === "boolean";
const isStringArray = (value: unknown): boolean => Array.isArray(value) && value.every(isString);
/** Nested rows (bill payments, vault fields) are objects too, so check them field by field. */
const everyRow = (value: unknown, check: (row: Record<string, unknown>) => boolean): boolean =>
  Array.isArray(value) &&
  value.every((row) => Boolean(row) && typeof row === "object" && check(row as Record<string, unknown>));
const isPayments = (value: unknown): boolean =>
  everyRow(
    value,
    (row) => isString(row.id) && isString(row.paidAt) && isNumber(row.amountCents) && isString(row.note),
  );
const isVaultFields = (value: unknown): boolean =>
  everyRow(
    value,
    (row) => isString(row.id) && isString(row.label) && isString(row.value) && isBoolean(row.secret),
  );

/** Reject prototype-tampering keys at any depth: they arrive as own properties from JSON. */
function assertNoUnsafeKeys(value: unknown, depth = 0): void {
  // Deeper nesting is refused outright. Skipping it would let a crafted file hide an unsafe key
  // (or an unbounded structure) below the limit and still pass validation.
  if (depth > MAX_BACKUP_DEPTH) throw new Error("Backup is nested too deeply.");
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const entry of value) assertNoUnsafeKeys(entry, depth + 1);
    return;
  }
  for (const [key, entry] of Object.entries(value)) {
    if (UNSAFE_KEYS.has(key)) throw new Error("Backup contains an unsafe field name.");
    assertNoUnsafeKeys(entry, depth + 1);
  }
}

/* The fields the app reads and renders, per collection. A backup is untrusted input. */
const RECORD_FIELDS: Record<string, Record<string, (value: unknown) => boolean>> = {
  documents: {
    title: isString,
    category: isString,
    fileName: isString,
    mimeType: isString,
    sizeBytes: isNumber,
    blobId: nullableString,
    extractedText: isString,
    issuer: nullableString,
    issuedOn: nullableString,
    expiresOn: nullableString,
    amountCents: nullableNumber,
    currency: isString,
    notes: isString,
    tags: isStringArray,
    reviewState: isString,
    encrypted: isBoolean,
    createdAt: isString,
    updatedAt: isString,
  },
  reminders: {
    title: isString,
    notes: isString,
    dueAt: isString,
    recurrence: isString,
    intervalDays: nullableNumber,
    status: isString,
    priority: isString,
    leadDays: isNumber,
    linkType: nullableString,
    linkId: nullableString,
    snoozedUntil: nullableString,
    completedAt: nullableString,
    createdAt: isString,
    updatedAt: isString,
  },
  subscriptions: {
    service: isString,
    priceCents: isNumber,
    currency: isString,
    cycle: isString,
    nextRenewal: isString,
    status: isString,
    notes: isString,
    createdAt: isString,
    updatedAt: isString,
  },
  bills: {
    title: isString,
    provider: isString,
    category: isString,
    amountCents: isNumber,
    currency: isString,
    dueDate: isString,
    paid: isBoolean,
    paidAt: nullableString,
    recurrence: isString,
    intervalDays: nullableNumber,
    notes: isString,
    payments: isPayments,
    createdAt: isString,
    updatedAt: isString,
  },
  warranties: {
    product: isString,
    store: isString,
    purchaseDate: isString,
    priceCents: isNumber,
    currency: isString,
    warrantyMonths: isNumber,
    warrantyEnd: isString,
    serialNumber: isString,
    supportInfo: isString,
    notes: isString,
    documentId: nullableString,
    createdAt: isString,
    updatedAt: isString,
  },
  vault: {
    title: isString,
    kind: isString,
    holder: isString,
    reference: isString,
    issuer: isString,
    issuedOn: nullableString,
    expiresOn: nullableString,
    notes: isString,
    fields: isVaultFields,
    documentId: nullableString,
    createdAt: isString,
    updatedAt: isString,
  },
};

export function validatePayload(payload: BackupPayload): BackupPayload {
  if (!payload || typeof payload !== "object") throw new Error("Backup data is incomplete.");
  assertNoUnsafeKeys(payload);

  // Every record needs a usable id and the field types the UI reads: a malformed entry would
  // otherwise be written to storage and break rendering or shadow local rows.
  for (const [name, schema] of Object.entries(RECORD_FIELDS)) {
    const rows: unknown = payload[name as keyof BackupPayload];
    if (!Array.isArray(rows)) throw new Error("Backup data is incomplete.");
    const ids = new Set<string>();
    for (const row of rows as unknown[]) {
      if (!row || typeof row !== "object") throw new Error("Backup contains an unreadable record.");
      const record = row as Record<string, unknown>;
      if (!isString(record.id) || !record.id) throw new Error("Backup contains an unreadable record.");
      // Ids only need to be unique inside one collection: each collection is its own store, so
      // a repeated id would make the second row silently overwrite the first on restore.
      const id = record.id as string;
      if (ids.has(id)) throw new Error("Backup contains a duplicate record id.");
      ids.add(id);
      for (const [field, check] of Object.entries(schema)) {
        if (!check(record[field])) throw new Error("Backup contains an unreadable record.");
      }
    }
  }

  if (!Array.isArray(payload.blobs)) throw new Error("Backup data is incomplete.");
  const blobIds = new Set<string>();
  for (const blob of payload.blobs) {
    if (!blob || !isString(blob.id) || !isString(blob.mime) || !isString(blob.data)) {
      throw new Error("Backup contains an unreadable attached file.");
    }
    // Attachments are renderable content: apply the upload allowlist so a backup cannot carry a
    // web page or script where an image or PDF belongs.
    if (!isAllowedMime(blob.mime)) throw new Error("Backup contains an unsupported attachment type.");
    if (blobIds.has(blob.id)) throw new Error("Backup contains a duplicate record id.");
    blobIds.add(blob.id);
  }

  // Settings are read after the records are written, so check the two the import uses up front.
  const settings = payload.settings as Record<string, unknown> | undefined;
  if (
    !settings ||
    typeof settings !== "object" ||
    Array.isArray(settings) ||
    !isString(settings.currency) ||
    (settings.displayName !== undefined && !isString(settings.displayName))
  ) {
    throw new Error("Backup settings are unreadable.");
  }

  // A document may only point at an attachment the same backup carries, and both its declared
  // type and its file name must pass the same allowlist as a normal upload.
  for (const doc of payload.documents) {
    if (!isAllowedMime(doc.mimeType)) {
      throw new Error("Backup contains an unsupported attachment type.");
    }
    if (doc.blobId !== null && doc.blobId !== undefined && !blobIds.has(doc.blobId)) {
      throw new Error("Backup refers to an attached file that is missing.");
    }
    if (doc.blobId && !isAllowedFileName(doc.fileName)) {
      throw new Error("Backup contains an unsupported attachment type.");
    }
  }
  return payload;
}

/**
 * Referential integrity for document links. A warranty or vault item may carry a `documentId`;
 * it must resolve to a real document. In replace mode the target has to be in the payload (the
 * device is cleared first), while in merge mode it may also point at a document already on the
 * device. Throws with a readable message on a dangling link.
 */
export function validateDocumentLinks(
  payload: BackupPayload,
  mode: "merge" | "replace",
  existingDocumentIds: Set<string>,
): void {
  // Replace clears the device, so only documents in the payload survive; merge can also keep a
  // link that already resolves against a document on this device.
  const known = new Set(payload.documents.map((doc) => doc.id));
  if (mode === "merge") for (const id of existingDocumentIds) known.add(id);
  const dangling = [...payload.warranties, ...payload.vault].some(
    (record) => record.documentId && !known.has(record.documentId),
  );
  if (dangling) throw new Error("Backup refers to a document that is missing.");
}

export async function blobToBase64(blob: Blob): Promise<string> {
  return toBase64(new Uint8Array(await blob.arrayBuffer()));
}

export function base64ToBlob(data: string, mime: string): Blob {
  const bytes = fromBase64(data);
  return new Blob([bytes], { type: mime || "application/octet-stream" });
}

export function backupFileName(): string {
  return `lifeadmin-backup-${new Date().toISOString().slice(0, 10)}.json`;
}
