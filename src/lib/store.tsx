import { useSyncExternalStore } from "react";
import {
  clearAll,
  deleteRecord,
  getRecord,
  kvGet,
  kvSet,
  putRecord,
  readAll,
  storageEstimate,
  writeTx,
  type StoredBlob,
  type StoreName,
} from "./db";
import {
  createVerifier,
  decryptBlob,
  decryptJSON,
  deriveKey,
  encryptBlob,
  encryptJSON,
  isNewerVaultFormat,
  iterationsFor,
  kdfParams,
  KDF_ITERATIONS,
  KDF_VERSION,
  LEGACY_KDF_ITERATIONS,
  newSalt,
  normalizeSecurityMeta,
  verifyKey,
} from "./crypto";
import {
  base64ToBlob,
  blobToBase64,
  buildPlainEnvelope,
  openEnvelope,
  parseBackupFile,
  sealEnvelope,
  validateDocumentLinks,
  type BackupPayload,
} from "./archive";
import { addDays, nextOccurrenceAfter, stepDate, uid } from "./format";
import { getAuditLog } from "./audit-log";
import { backupOverdue, ReminderTimer } from "./sync";
import { amountCandidateKey, findAmountCandidates, type AmountCandidate, type AmountCorrection } from "./amounts";
import { buildDemoData } from "./demo";
import { isAllowedUpload, MAX_UPLOAD_BYTES } from "./files";
import type {
  Bill,
  BillPayment,
  Collections,
  DocumentRecord,
  ID,
  Reminder,
  SecurityMeta,
  Settings,
  StoredVaultItem,
  Subscription,
  VaultItem,
  Warranty,
} from "./types";

export interface Toast {
  id: ID;
  message: string;
  tone: "success" | "error" | "info";
}

export interface Snapshot {
  ready: boolean;
  loadError: string | null;
  documents: DocumentRecord[];
  reminders: Reminder[];
  subscriptions: Subscription[];
  bills: Bill[];
  warranties: Warranty[];
  vault: VaultItem[];
  settings: Settings;
  toasts: Toast[];
  encryptionEnabled: boolean;
  paidTier: boolean;
  vaultUnlocked: boolean;
  /** Encryption was enabled but plaintext rows or attachments are still on disk. */
  migrationIncomplete: boolean;
  /** Amounts that a pre-fix decimal entry could have inflated (suggestions only). */
  amountCandidates: AmountCandidate[];
  /** Amount review rows the user confirmed are correct as stored. */
  dismissedAmounts: string[];
  storage: { usage: number; quota: number };
}

const DEFAULT_SETTINGS: Settings = {
  onboarded: false,
  displayName: "",
  theme: "system",
  currency: "USD",
  notificationsEnabled: false,
  reminderLeadDays: 7,
  ocrLanguage: "eng",
  autoScanOnUpload: true,
  encryptionEnabled: false,
  paidTier: false,
  backupReminderInterval: "manual",
  lockTimeoutMinutes: 15,
  lastBackupAt: null,
};

type ListName = keyof Collections;

class LifeAdminStore {
  private data: {
    documents: DocumentRecord[];
    reminders: Reminder[];
    subscriptions: Subscription[];
    bills: Bill[];
    warranties: Warranty[];
    vault: VaultItem[];
  } = {
    documents: [],
    reminders: [],
    subscriptions: [],
    bills: [],
    warranties: [],
    vault: [],
  };

  private settings: Settings = { ...DEFAULT_SETTINGS };
  private storedVault: StoredVaultItem[] = [];
  private security: SecurityMeta = { salt: null, verifier: null };
  /** Set when the stored vault record was written by a build with a newer format. */
  private securityTooNew = false;
  private key: CryptoKey | null = null;
  /** The pre-upgrade key, kept only while a KDF upgrade has rows left to move. */
  private previousKey: CryptoKey | null = null;
  private migrationIncomplete = false;
  private dismissedAmounts: string[] = [];
  private toasts: Toast[] = [];
  private ready = false;
  private loadError: string | null = null;
  private storage = { usage: 0, quota: 0 };
  private reminderTimer = new ReminderTimer();
  /** Set while the current overdue episode has been audit-logged, so ticks do not spam the log. */
  private reminderOverdueLogged = false;
  private listeners = new Set<() => void>();
  private snapshot: Snapshot;

  constructor() {
    this.snapshot = this.makeSnapshot();
    void this.init();
  }

  private makeSnapshot(): Snapshot {
    return {
      ready: this.ready,
      loadError: this.loadError,
      documents: [...this.data.documents],
      reminders: [...this.data.reminders],
      subscriptions: [...this.data.subscriptions],
      bills: [...this.data.bills],
      warranties: [...this.data.warranties],
      vault: [...this.data.vault],
      settings: this.settings,
      toasts: [...this.toasts],
      encryptionEnabled: Boolean(this.security.salt),
      paidTier: this.settings.paidTier,
      vaultUnlocked: Boolean(this.key),
      migrationIncomplete: this.migrationIncomplete,
      amountCandidates: findAmountCandidates(this.data),
      dismissedAmounts: [...this.dismissedAmounts],
      storage: this.storage,
    };
  }

  private emit(): void {
    this.snapshot = this.makeSnapshot();
    for (const listener of this.listeners) listener();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): Snapshot => this.snapshot;

  async init(): Promise<void> {
    try {
      const [documents, reminders, subscriptions, bills, warranties, storedVault, settings, security, dismissedAmounts] =
        await Promise.all([
          readAll<DocumentRecord>("documents"),
          readAll<Reminder>("reminders"),
          readAll<Subscription>("subscriptions"),
          readAll<Bill>("bills"),
          readAll<Warranty>("warranties"),
          readAll<StoredVaultItem>("vault"),
          kvGet<Partial<Settings>>("settings", {}),
          kvGet<SecurityMeta>("security", { salt: null, verifier: null }),
          kvGet<string[]>("amountReviewKept", []),
        ]);
      this.data = { documents, reminders, subscriptions, bills, warranties, vault: [] };
      this.storedVault = storedVault;
      this.settings = { ...DEFAULT_SETTINGS, ...settings };
      this.security = normalizeSecurityMeta(security);
      this.securityTooNew = isNewerVaultFormat(security);
      this.dismissedAmounts = Array.isArray(dismissedAmounts) ? dismissedAmounts : [];
      // Plaintext vault rows are usable immediately only while no passphrase exists. After an
      // interrupted migration they stay on disk until unlock() re-encrypts them.
      this.data.vault = security.salt
        ? []
        : storedVault
            .filter((row) => !row.encrypted && row.item)
            .map((row) => row.item as VaultItem);
      // Reported in the UI until an unlock finishes the re-encryption, across reloads.
      this.migrationIncomplete =
        Boolean(security.salt) &&
        (Boolean(security.upgradingFrom) ||
          storedVault.some((row) => !row.encrypted && row.item) ||
          documents.some((doc) => doc.blobId && !doc.encrypted));
      this.storage = await storageEstimate();
      this.applyReminderSchedule();
      this.ready = true;
    } catch (error) {
      this.loadError =
        error instanceof Error ? error.message : "Could not open local storage on this device.";
      this.ready = true;
    }
    this.emit();
  }

  toast(message: string, tone: Toast["tone"] = "success"): void {
    const toast: Toast = { id: uid(), message, tone };
    this.toasts = [...this.toasts, toast];
    this.emit();
    window.setTimeout(() => this.dismissToast(toast.id), 4200);
  }

  dismissToast(id: ID): void {
    this.toasts = this.toasts.filter((t) => t.id !== id);
    this.emit();
  }

  /* ----------------------------- Documents ------------------------------ */

  async saveDocument(input: DocumentRecord, file?: File | null): Promise<DocumentRecord> {
    if (file && !isAllowedUpload(file)) {
      throw new Error("Only PDF, image and text files can be added.");
    }
    if (file && file.size > MAX_UPLOAD_BYTES) {
      throw new Error("Files must be 25 MB or smaller.");
    }
    let blobId = input.blobId;
    let encrypted = input.encrypted;
    if (file) {
      const stored = await this.storeBlob(file);
      blobId = stored.id;
      encrypted = stored.encrypted;
    }
    const record: DocumentRecord = {
      ...input,
      blobId,
      encrypted,
      updatedAt: new Date().toISOString(),
    };
    if (file && input.blobId && input.blobId !== blobId) {
      await deleteRecord("blobs", input.blobId).catch(() => undefined);
    }
    this.data.documents = this.upsert("documents", record);
    await putRecord("documents", record);
    this.emit();
    return record;
  }

  async deleteDocument(id: ID): Promise<void> {
    const doc = this.data.documents.find((d) => d.id === id);
    this.data.documents = this.data.documents.filter((d) => d.id !== id);
    await deleteRecord("documents", id);
    if (doc?.blobId) await deleteRecord("blobs", doc.blobId).catch(() => undefined);
    this.emit();
  }

  async readBlob(id: ID): Promise<Blob | null> {
    const row = await getRecord<StoredBlob>("blobs", id);
    if (!row) return null;
    if (!row.encrypted) return row.blob;
    if (!this.key) throw new Error("Unlock the vault to open this encrypted file.");
    return decryptBlob(this.key, row.blob, row.mime);
  }

  private async storeBlob(file: Blob): Promise<{ id: ID; encrypted: boolean }> {
    const id = uid();
    if (this.key) {
      const packed = await encryptBlob(this.key, file);
      const row: StoredBlob = {
        id,
        blob: packed,
        encrypted: true,
        mime: file.type || "application/octet-stream",
        createdAt: new Date().toISOString(),
      };
      await putRecord("blobs", row);
      return { id, encrypted: true };
    }
    const row: StoredBlob = {
      id,
      blob: file,
      encrypted: false,
      mime: file.type || "application/octet-stream",
      createdAt: new Date().toISOString(),
    };
    await putRecord("blobs", row);
    return { id, encrypted: false };
  }

  /* ----------------------------- Reminders ------------------------------ */

  async saveReminder(input: Reminder): Promise<void> {
    const record = { ...input, updatedAt: new Date().toISOString() };
    this.data.reminders = this.upsert("reminders", record);
    await putRecord("reminders", record);
    this.emit();
  }

  async completeReminder(id: ID): Promise<void> {
    const reminder = this.data.reminders.find((r) => r.id === id);
    if (!reminder) return;
    const now = new Date();
    if (reminder.status === "done") {
      const record: Reminder = {
        ...reminder,
        status: "pending",
        completedAt: null,
        updatedAt: now.toISOString(),
      };
      this.data.reminders = this.upsert("reminders", record);
      await putRecord("reminders", record);
      this.emit();
      return;
    }
    const recurring = reminder.recurrence !== "none" || Boolean(reminder.intervalDays);
    if (recurring) {
      const next = nextOccurrenceAfter(reminder, now);
      const record: Reminder = {
        ...reminder,
        dueAt: next.toISOString(),
        snoozedUntil: null,
        status: "pending",
        completedAt: null,
        updatedAt: now.toISOString(),
      };
      this.data.reminders = this.upsert("reminders", record);
      await putRecord("reminders", record);
      this.toast(`Done. Next reminder set for ${next.toLocaleDateString(undefined, { day: "numeric", month: "short" })}.`);
    } else {
      const record: Reminder = {
        ...reminder,
        status: "done",
        completedAt: now.toISOString(),
        snoozedUntil: null,
        updatedAt: now.toISOString(),
      };
      this.data.reminders = this.upsert("reminders", record);
      await putRecord("reminders", record);
      this.toast("Reminder completed.");
    }
    this.emit();
  }

  async snoozeReminder(id: ID, until: Date): Promise<void> {
    const reminder = this.data.reminders.find((r) => r.id === id);
    if (!reminder) return;
    const record: Reminder = {
      ...reminder,
      snoozedUntil: until.toISOString(),
      updatedAt: new Date().toISOString(),
    };
    this.data.reminders = this.upsert("reminders", record);
    await putRecord("reminders", record);
    this.toast("Reminder snoozed.");
    this.emit();
  }

  async deleteReminder(id: ID): Promise<void> {
    this.data.reminders = this.data.reminders.filter((r) => r.id !== id);
    await deleteRecord("reminders", id);
    this.emit();
  }

  /* --------------------------- Subscriptions ---------------------------- */

  async saveSubscription(input: Subscription): Promise<void> {
    const record = { ...input, updatedAt: new Date().toISOString() };
    this.data.subscriptions = this.upsert("subscriptions", record);
    await putRecord("subscriptions", record);
    this.emit();
  }

  async deleteSubscription(id: ID): Promise<void> {
    this.data.subscriptions = this.data.subscriptions.filter((s) => s.id !== id);
    await deleteRecord("subscriptions", id);
    this.emit();
  }

  /* -------------------------------- Bills ------------------------------- */

  async saveBill(input: Bill): Promise<void> {
    const record = { ...input, updatedAt: new Date().toISOString() };
    this.data.bills = this.upsert("bills", record);
    await putRecord("bills", record);
    this.emit();
  }

  /** Recording a payment never moves money — it only updates your own records. */
  async markBillPaid(id: ID): Promise<void> {
    const bill = this.data.bills.find((b) => b.id === id);
    if (!bill) return;
    const now = new Date();
    const payment: BillPayment = {
      id: uid(),
      paidAt: now.toISOString(),
      amountCents: bill.amountCents,
      note: "",
    };
    const recurring = bill.recurrence !== "none" || Boolean(bill.intervalDays);
    let record: Bill;
    if (recurring) {
      const interval = bill.intervalDays;
      const next = interval
        ? addDays(new Date(bill.dueDate), interval)
        : stepDate(new Date(bill.dueDate), bill.recurrence);
      record = {
        ...bill,
        dueDate: next.toISOString(),
        paid: false,
        paidAt: null,
        payments: [...bill.payments, payment],
        updatedAt: now.toISOString(),
      };
      this.toast("Payment recorded. Next due date scheduled.");
    } else {
      record = {
        ...bill,
        paid: true,
        paidAt: now.toISOString(),
        payments: [...bill.payments, payment],
        updatedAt: now.toISOString(),
      };
      this.toast("Bill marked as paid.");
    }
    this.data.bills = this.upsert("bills", record);
    await putRecord("bills", record);
    this.emit();
  }

  async markBillUnpaid(id: ID): Promise<void> {
    const bill = this.data.bills.find((b) => b.id === id);
    if (!bill) return;
    const last = bill.payments[bill.payments.length - 1];
    const record: Bill = {
      ...bill,
      paid: false,
      paidAt: null,
      payments: last ? bill.payments.slice(0, -1) : bill.payments,
      updatedAt: new Date().toISOString(),
    };
    this.data.bills = this.upsert("bills", record);
    await putRecord("bills", record);
    this.toast("Payment entry removed.");
    this.emit();
  }

  async deleteBill(id: ID): Promise<void> {
    this.data.bills = this.data.bills.filter((b) => b.id !== id);
    await deleteRecord("bills", id);
    this.emit();
  }

  /* ------------------------------ Warranties ---------------------------- */

  async saveWarranty(input: Warranty): Promise<void> {
    const record = { ...input, updatedAt: new Date().toISOString() };
    this.data.warranties = this.upsert("warranties", record);
    await putRecord("warranties", record);
    this.emit();
  }

  async deleteWarranty(id: ID): Promise<void> {
    this.data.warranties = this.data.warranties.filter((w) => w.id !== id);
    await deleteRecord("warranties", id);
    this.emit();
  }

  /* -------------------------------- Vault ------------------------------- */

  async saveVaultItem(item: VaultItem): Promise<void> {
    const now = new Date().toISOString();
    const record: VaultItem = { ...item, updatedAt: now };
    const stored: StoredVaultItem = this.key
      ? {
          id: record.id,
          encrypted: true,
          ciphertext: await encryptJSON(this.key, record),
          item: null,
          createdAt: record.createdAt,
          updatedAt: now,
        }
      : {
          id: record.id,
          encrypted: false,
          ciphertext: null,
          item: record,
          createdAt: record.createdAt,
          updatedAt: now,
        };
    this.storedVault = [...this.storedVault.filter((v) => v.id !== record.id), stored];
    this.data.vault = this.upsert("vault", record);
    await putRecord("vault", stored);
    this.emit();
  }

  async deleteVaultItem(id: ID): Promise<void> {
    this.data.vault = this.data.vault.filter((v) => v.id !== id);
    this.storedVault = this.storedVault.filter((v) => v.id !== id);
    await deleteRecord("vault", id);
    this.emit();
  }

  /* ------------------------------ Security ------------------------------ */

  async unlock(passphrase: string): Promise<void> {
    if (!this.security.salt || !this.security.verifier) {
      throw new Error("No vault passphrase has been set up yet.");
    }
    // The passphrase would be reported as wrong for a reason unrelated to it, so say what is true.
    if (this.securityTooNew) {
      throw new Error("This vault was sealed by a newer version of LifeAdmin. Update the app to open it.");
    }
    // Open with the cost this vault recorded. Records written before the KDF was versioned carry
    // no metadata and were sealed at 210k. An upgrade interrupted after its new security record
    // was written still needs the previous key, which `upgradingFrom` retains.
    const previous = this.security.upgradingFrom;
    const [key, previousKey] = await Promise.all([
      deriveKey(passphrase, this.security.salt, iterationsFor(this.security)),
      previous
        ? deriveKey(
            passphrase,
            previous.salt,
            previous.iterations > 0 ? previous.iterations : LEGACY_KDF_ITERATIONS,
          )
        : Promise.resolve(null),
    ]);
    if (!(await verifyKey(key, this.security.verifier))) {
      throw new Error("That passphrase does not match.");
    }
    this.key = key;
    this.previousKey = previousKey;

    // The salt is stored before the migration re-encrypts anything, so an interruption at the
    // wrong moment leaves plaintext rows behind. Finish that work as soon as the key is known,
    // but never let a storage failure keep the passphrase out of the vault: whatever could not
    // be re-encrypted stays plaintext on disk and is retried on the next unlock.
    try {
      await this.finishMigration(key);
    } catch {
      this.migrationIncomplete = true;
      this.toast(
        "Vault unlocked, but some items could not be re-encrypted. Unlock again to retry.",
        "error",
      );
    }

    // Raise the derivation cost when this vault predates the versioned KDF. Unlock is the only
    // moment the passphrase is available, and a failure here must not keep the vault shut.
    try {
      await this.upgradeKdf(passphrase);
    } catch {
      this.migrationIncomplete = true;
      this.toast(
        "Vault unlocked, but it could not be re-encrypted with stronger settings yet. Unlock again to retry.",
        "error",
      );
    }

    const unlocked: VaultItem[] = [];
    for (const row of this.storedVault) {
      if (row.encrypted && row.ciphertext) {
        try {
          unlocked.push(await this.openItem(row.ciphertext));
        } catch {
          this.toast("One vault item could not be decrypted.", "error");
        }
      } else if (row.item) {
        unlocked.push(row.item);
      }
    }
    this.data.vault = unlocked;
    this.emit();
  }

  lock(): void {
    if (!this.key) return;
    this.key = null;
    this.previousKey = null;
    this.data.vault = [];
    this.emit();
  }

  /**
   * Re-encrypt rows and attachments left plaintext by an interrupted enable-encryption run.
   * Each successful write is reflected in memory immediately, so throwing part-way leaves the
   * store consistent with what is actually on disk and the rest is retried on the next unlock.
   */
  private async finishMigration(key: CryptoKey): Promise<void> {
    const now = new Date().toISOString();
    for (const row of this.storedVault) {
      if (row.encrypted || !row.item) continue;
      const ciphertext = await encryptJSON(key, row.item);
      await putRecord("vault", { ...row, encrypted: true, ciphertext, item: null, updatedAt: now });
      row.encrypted = true;
      row.ciphertext = ciphertext;
      row.item = null;
      row.updatedAt = now;
    }

    const staleDocuments = this.data.documents.filter((doc) => doc.blobId && !doc.encrypted);
    if (staleDocuments.length) {
      const blobs = await readAll<StoredBlob>("blobs");
      for (const row of blobs) {
        if (row.encrypted) continue;
        await putRecord("blobs", { ...row, blob: await encryptBlob(key, row.blob), encrypted: true });
      }
      this.data.documents = this.data.documents.map((doc) =>
        doc.blobId ? { ...doc, encrypted: true } : doc,
      );
      for (const doc of this.data.documents) await putRecord("documents", doc);
    }

    this.migrationIncomplete = false;
  }

  /**
   * Decrypt with the active key, falling back to the key of an interrupted upgrade. AES-GCM
   * authentication rejects a wrong key with a throw, so the fallback is unambiguous.
   */
  private async openItem(ciphertext: string): Promise<VaultItem> {
    if (!this.key) throw new Error("Unlock the vault first.");
    try {
      return await decryptJSON<VaultItem>(this.key, ciphertext);
    } catch (error) {
      if (!this.previousKey) throw error;
      return decryptJSON<VaultItem>(this.previousKey, ciphertext);
    }
  }

  private async openBlob(row: StoredBlob): Promise<Blob> {
    if (!this.key) throw new Error("Unlock the vault first.");
    try {
      return await decryptBlob(this.key, row.blob, row.mime);
    } catch (error) {
      if (!this.previousKey) throw error;
      return decryptBlob(this.previousKey, row.blob, row.mime);
    }
  }

  /**
   * Re-seal the vault at the current KDF cost. The new security record is written first and keeps
   * `upgradingFrom`, so rows already written under the new key are openable and the old key stays
   * recorded until the last row has moved. An interruption is finished by the next unlock.
   */
  private async upgradeKdf(passphrase: string): Promise<void> {
    if (!this.security.salt || !this.security.verifier) return;
    const current = iterationsFor(this.security);
    // `upgradingFrom` means a previous run was interrupted: the active key is already the new one,
    // so the work has to be finished even though the recorded cost is the target.
    const resuming = Boolean(this.security.upgradingFrom);
    if (current >= KDF_ITERATIONS && !resuming) return;

    if (!resuming) {
      const previous = { salt: this.security.salt, verifier: this.security.verifier, iterations: current };
      const salt = newSalt();
      const [previousKey, key] = await Promise.all([
        deriveKey(passphrase, previous.salt, previous.iterations),
        deriveKey(passphrase, salt, KDF_ITERATIONS),
      ]);
      this.security = {
        salt,
        verifier: await createVerifier(key),
        version: KDF_VERSION,
        kdf: kdfParams(),
        upgradingFrom: previous,
      };
      await kvSet("security", this.security);
      this.key = key;
      this.previousKey = previousKey;
    }

    // The active key is the new one; `previousKey` (derived by unlock) opens anything left behind.
    if (!this.key) return;
    const key = this.key;
    const now = new Date().toISOString();
    for (const row of this.storedVault) {
      if (!row.encrypted || !row.ciphertext) continue;
      try {
        await decryptJSON<VaultItem>(key, row.ciphertext);
        continue; // already sealed with the active key
      } catch {
        const item = await this.openItem(row.ciphertext);
        const ciphertext = await encryptJSON(key, item);
        await putRecord("vault", { ...row, ciphertext, updatedAt: now });
        row.ciphertext = ciphertext;
        row.updatedAt = now;
      }
    }

    const blobs = await readAll<StoredBlob>("blobs");
    for (const row of blobs) {
      if (!row.encrypted) continue;
      try {
        await decryptBlob(key, row.blob, row.mime);
      } catch {
        const plain = await this.openBlob(row);
        await putRecord("blobs", { ...row, blob: await encryptBlob(key, plain), encrypted: true });
      }
    }

    this.security = {
      salt: this.security.salt,
      verifier: this.security.verifier,
      version: KDF_VERSION,
      kdf: kdfParams(iterationsFor(this.security)),
      upgradingFrom: null,
    };
    await kvSet("security", this.security);
    this.previousKey = null;
    if (!resuming) this.toast("Vault re-encrypted with stronger settings.");
  }

  async enableEncryption(passphrase: string): Promise<void> {
    if (!this.settings.paidTier) throw new Error("Zero-knowledge encryption requires a Pro subscription. Switch it on in Settings → Plan.");
    if (passphrase.length < 8) throw new Error("Use at least 8 characters.");
    const salt = newSalt();
    const key = await deriveKey(passphrase, salt);
    const verifier = await createVerifier(key);
    this.key = key;
    this.previousKey = null;
    this.security = { salt, verifier, version: KDF_VERSION, kdf: kdfParams(), upgradingFrom: null };

    // Persist the salt and verifier before re-encrypting anything. If the migration
    // is interrupted, the passphrase must still be able to open the rows it wrote.
    await kvSet("security", this.security);
    await this.saveSettings({ encryptionEnabled: true });

    // Migrate existing plaintext records and attachments into the vault. If this fails part-way,
    // the salt is already stored, so the UI must say that the migration is unfinished.
    try {
      const now = new Date().toISOString();
      const migrated: StoredVaultItem[] = [];
      for (const item of this.data.vault) {
        migrated.push({
          id: item.id,
          encrypted: true,
          ciphertext: await encryptJSON(key, item),
          item: null,
          createdAt: item.createdAt,
          updatedAt: now,
        });
      }
      this.storedVault = migrated;
      for (const row of migrated) await putRecord("vault", row);

      const blobs = await readAll<StoredBlob>("blobs");
      for (const row of blobs) {
        if (row.encrypted) continue;
        const packed = await encryptBlob(key, row.blob);
        await putRecord("blobs", { ...row, blob: packed, encrypted: true });
      }
      if (blobs.some((b) => !b.encrypted)) {
        const docs = this.data.documents.map((d) =>
          d.blobId ? { ...d, encrypted: true } : d,
        );
        this.data.documents = docs;
        for (const doc of docs) await putRecord("documents", doc);
      }
      this.migrationIncomplete = false;
    } catch (error) {
      this.migrationIncomplete = true;
      this.emit();
      throw error;
    }

    getAuditLog().record("encryption", "enabled");
    this.toast("Vault encryption is on. Keep your passphrase safe — it cannot be recovered.");
    this.emit();
  }

  async disableEncryption(passphrase: string): Promise<void> {
    if (this.securityTooNew) {
      throw new Error("This vault was sealed by a newer version of LifeAdmin. Update the app to open it.");
    }
    if (!this.security.salt || !this.security.verifier) return;
    const key = await deriveKey(passphrase, this.security.salt, iterationsFor(this.security));
    if (!(await verifyKey(key, this.security.verifier))) {
      throw new Error("That passphrase does not match.");
    }
    // Remove encryption without losing rows an interrupted upgrade left under the old key. This
    // path takes the passphrase, so it works even while the vault is locked.
    const previous = this.security.upgradingFrom;
    const previousKey = previous
      ? await deriveKey(passphrase, previous.salt, previous.iterations || LEGACY_KDF_ITERATIONS)
      : null;
    const openItem = async (ciphertext: string): Promise<VaultItem> => {
      try {
        return await decryptJSON<VaultItem>(key, ciphertext);
      } catch (error) {
        if (!previousKey) throw error;
        return decryptJSON<VaultItem>(previousKey, ciphertext);
      }
    };
    const openStoredBlob = async (row: StoredBlob): Promise<Blob> => {
      try {
        return await decryptBlob(key, row.blob, row.mime);
      } catch (error) {
        if (!previousKey) throw error;
        return decryptBlob(previousKey, row.blob, row.mime);
      }
    };
    const now = new Date().toISOString();
    const plain: StoredVaultItem[] = [];
    for (const row of this.storedVault) {
      const item = row.encrypted && row.ciphertext
        ? await openItem(row.ciphertext)
        : row.item;
      if (!item) continue;
      plain.push({
        id: item.id,
        encrypted: false,
        ciphertext: null,
        item,
        createdAt: item.createdAt,
        updatedAt: now,
      });
    }
    this.storedVault = plain;
    this.data.vault = plain.map((row) => row.item as VaultItem);
    for (const row of plain) await putRecord("vault", row);

    const blobs = await readAll<StoredBlob>("blobs");
    for (const row of blobs) {
      if (!row.encrypted) continue;
      const plainBlob = await openStoredBlob(row);
      await putRecord("blobs", { ...row, blob: plainBlob, encrypted: false });
    }
    const docs = this.data.documents.map((d) => (d.blobId ? { ...d, encrypted: false } : d));
    this.data.documents = docs;
    for (const doc of docs) await putRecord("documents", doc);

    this.key = null;
    this.previousKey = null;
    this.security = { salt: null, verifier: null };
    this.migrationIncomplete = false;
    await kvSet("security", this.security);
    await this.saveSettings({ encryptionEnabled: false });
    getAuditLog().record("encryption", "disabled");
    this.toast("Encryption removed. Files on this device are no longer encrypted at rest.");
    this.emit();
  }

  /**
   * Re-key the vault in place. `disableEncryption` + `enableEncryption` would write
   * every record and attachment to disk as plaintext in between, so this derives the
   * new key and re-encrypts the existing ciphertext instead.
   */
  async changePassphrase(current: string, next: string): Promise<void> {
    if (next.length < 8) throw new Error("Use at least 8 characters.");
    if (this.securityTooNew) {
      throw new Error("This vault was sealed by a newer version of LifeAdmin. Update the app to open it.");
    }
    if (!this.security.salt || !this.security.verifier) {
      throw new Error("Encryption is not enabled.");
    }
    const oldKey = await deriveKey(current, this.security.salt, iterationsFor(this.security));
    if (!(await verifyKey(oldKey, this.security.verifier))) {
      throw new Error("That passphrase does not match.");
    }
    const salt = newSalt();
    const key = await deriveKey(next, salt, KDF_ITERATIONS);
    const verifier = await createVerifier(key);

    // Prepare the vault rows first: a corrupt or unreadable record must fail the
    // whole operation before any key material changes.
    const rows: StoredVaultItem[] = [];
    for (const row of this.storedVault) {
      if (!row.encrypted || !row.ciphertext) {
        if (row.item) rows.push(row);
        continue;
      }
      const item = await this.openItem(row.ciphertext);
      rows.push({
        id: row.id,
        encrypted: true,
        ciphertext: await encryptJSON(key, item),
        item: null,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      });
    }

    this.security = { salt, verifier, version: KDF_VERSION, kdf: kdfParams(), upgradingFrom: null };
    await kvSet("security", this.security);
    for (const row of rows) await putRecord("vault", row);
    this.storedVault = rows;

    // Attachments are re-keyed one at a time to keep memory flat; the old key is
    // still in hand until the loop finishes.
    const blobs = await readAll<StoredBlob>("blobs");
    let failed = 0;
    for (const row of blobs) {
      if (!row.encrypted) continue;
      try {
        const plain = await this.openBlob(row);
        await putRecord("blobs", { ...row, blob: await encryptBlob(key, plain), encrypted: true });
      } catch {
        failed++;
      }
    }

    this.key = key;
    // A file whose old ciphertext could not be re-keyed stays readable for this session.
    this.previousKey = failed ? oldKey : null;
    this.emit();
    if (failed) {
      throw new Error(
        `Passphrase changed, but ${failed} encrypted file(s) could not be re-keyed and may need to be re-attached.`,
      );
    }
    this.toast("Passphrase changed. Encrypted records were re-keyed.");
  }

  /* ------------------------------- Settings ----------------------------- */

  async saveSettings(patch: Partial<Settings>): Promise<void> {
    const scheduleChanged = "backupReminderInterval" in patch || "paidTier" in patch;
    this.settings = { ...this.settings, ...patch };
    await kvSet("settings", this.settings);
    if (scheduleChanged) this.applyReminderSchedule();
    this.emit();
  }

  /** (Re)start the local backup-reminder timer. It never transfers data. */
  private applyReminderSchedule(): void {
    this.reminderTimer.start(this.settings.backupReminderInterval, this.settings.paidTier, () => this.checkBackupReminder());
  }

  /** Whether the last exported backup is stale; overdue checks are audit-logged. */
  checkBackupReminder(): boolean {
    const due = backupOverdue(this.settings.lastBackupAt, this.settings.backupReminderInterval, Date.now());
    if (!due) {
      this.reminderOverdueLogged = false;
    } else if (!this.reminderOverdueLogged) {
      // One entry per overdue episode, not one per timer tick.
      this.reminderOverdueLogged = true;
      getAuditLog().record("settings", "backup-overdue", { detail: this.settings.backupReminderInterval });
    }
    return due;
  }

  /** Manual "check now" from Settings. */
  checkBackupNow(): void {
    const due = this.checkBackupReminder();
    this.toast(
      due ? "Your last backup is overdue. Export an encrypted backup." : "Your latest backup is recent enough.",
      due ? "info" : "success",
    );
  }

  /** Upgrade to paid tier (Pro/Team/Enterprise). Enables zero-knowledge encryption and backup reminders. */
  async upgradeToPaidTier(): Promise<void> {
    await this.saveSettings({ paidTier: true });
    getAuditLog().record("tier", "upgraded", { detail: "paid tier enabled" });
    this.toast("Paid tier unlocked. Zero-knowledge encryption and backup reminders are now available.");
  }

  /** Downgrade to free tier. Disables encryption first if active. */
  async downgradeToFreeTier(): Promise<void> {
    // Check persisted encryption state, not the in-memory key: after a reload the
    // vault is still encrypted on disk even though `key` is null until unlock.
    if (this.security.salt) {
      throw new Error("Disable encryption before downgrading to free tier.");
    }
    await this.saveSettings({ paidTier: false });
    getAuditLog().record("tier", "downgraded", { detail: "free tier enabled" });
    this.toast("Downgraded to free tier.", "info");
  }

  /* --------------------------- Backup / restore -------------------------- */

  private async collectBackup(): Promise<BackupPayload> {
    const blobs = await readAll<StoredBlob>("blobs");
    const payloads = [];
    for (const row of blobs) {
      if (row.encrypted) {
        if (!this.key) throw new Error("Unlock the vault before exporting an encrypted backup.");
        const plain = await this.openBlob(row);
        payloads.push({ id: row.id, mime: row.mime, data: await blobToBase64(plain) });
      } else {
        payloads.push({ id: row.id, mime: row.mime, data: await blobToBase64(row.blob) });
      }
    }
    return {
      documents: this.data.documents,
      reminders: this.data.reminders,
      subscriptions: this.data.subscriptions,
      bills: this.data.bills,
      warranties: this.data.warranties,
      vault: this.data.vault,
      settings: this.settings,
      blobs: payloads,
    };
  }

  async exportBackup(passphrase: string | null): Promise<Blob> {
    if (this.security.salt && !this.key) {
      throw new Error("Unlock the vault before exporting.");
    }
    const payload = await this.collectBackup();
    const envelope = passphrase
      ? await sealEnvelope(payload, passphrase)
      : buildPlainEnvelope(payload);
    return new Blob([JSON.stringify(envelope, null, 2)], { type: "application/json" });
  }

  /** A prepared blob is not a backup until the download starts; cancelled exports must not count. */
  async markBackupDownloaded(): Promise<void> {
    await this.saveSettings({ lastBackupAt: new Date().toISOString() });
  }

  async importBackup(text: string, passphrase: string | undefined, mode: "merge" | "replace"): Promise<void> {
    const envelope = parseBackupFile(text);
    const payload = await openEnvelope(envelope, passphrase);
    // Document links must resolve: in replace mode the target must be in the payload, in merge
    // mode it may also point at a document already on this device.
    validateDocumentLinks(payload, mode, new Set(this.data.documents.map((doc) => doc.id)));
    // A vault sealed by a newer build cannot be decrypted here: the passphrase would be rejected
    // for a reason unrelated to it. Refuse before any write.
    if (this.securityTooNew) {
      throw new Error("This vault was sealed by a newer version of LifeAdmin. Update the app to open it.");
    }
    // Vault rows and attachments are written encrypted with the in-memory key. Without it a locked
    // vault would receive plaintext rows that init() hides on the next load, losing the data and
    // breaking the promise that sensitive data is encrypted at rest.
    if (this.security.salt && !this.key) throw new Error("Unlock the vault before restoring a backup.");
    const key = this.key;

    // Encrypt and decode before opening the transaction: IndexedDB auto-commits a transaction
    // with no pending requests, so an awaited WebCrypto call inside one would abort the restore.
    const vaultRows: StoredVaultItem[] = [];
    for (const item of payload.vault) {
      vaultRows.push({
        id: item.id,
        encrypted: Boolean(key),
        ciphertext: key ? await encryptJSON(key, item) : null,
        item: key ? null : item,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
      });
    }
    const now = new Date().toISOString();
    const blobRows: StoredBlob[] = [];
    for (const blob of payload.blobs) {
      const plain = base64ToBlob(blob.data, blob.mime);
      blobRows.push({
        id: blob.id,
        blob: key ? await encryptBlob(key, plain) : plain,
        encrypted: Boolean(key),
        mime: blob.mime,
        createdAt: now,
      });
    }
    const nextSettings: Settings | null = payload.settings.currency
      ? {
          ...this.settings,
          currency: payload.settings.currency,
          displayName: this.settings.displayName || payload.settings.displayName || "",
        }
      : null;

    // One transaction over every store the restore touches (settings live in "kv"), so a failure
    // after validation rolls the whole restore back instead of leaving half of a device restored.
    const rowsByStore = {
      documents: payload.documents,
      reminders: payload.reminders,
      subscriptions: payload.subscriptions,
      bills: payload.bills,
      warranties: payload.warranties,
      vault: vaultRows,
      blobs: blobRows,
    };
    const stores = Object.keys(rowsByStore) as StoreName[];
    await writeTx([...stores, "kv"], (transaction) => {
      if (mode === "replace") for (const name of stores) transaction.objectStore(name).clear();
      for (const [name, rows] of Object.entries(rowsByStore)) {
        for (const row of rows) transaction.objectStore(name as StoreName).put(row);
      }
      if (nextSettings) transaction.objectStore("kv").put({ id: "settings", value: nextSettings });
    });

    // The disk is committed; only now mirror it in memory.
    if (mode === "replace") {
      this.data = {
        documents: [],
        reminders: [],
        subscriptions: [],
        bills: [],
        warranties: [],
        vault: [],
      };
      this.storedVault = [];
    }
    this.data.documents = mergeById(this.data.documents, payload.documents);
    this.data.reminders = mergeById(this.data.reminders, payload.reminders);
    this.data.subscriptions = mergeById(this.data.subscriptions, payload.subscriptions);
    this.data.bills = mergeById(this.data.bills, payload.bills);
    this.data.warranties = mergeById(this.data.warranties, payload.warranties);
    this.data.vault = mergeById(this.data.vault, payload.vault);
    this.storedVault = mergeById(this.storedVault, vaultRows);
    if (nextSettings) this.settings = nextSettings;

    this.storage = await storageEstimate();
    this.toast(mode === "replace" ? "Backup restored." : "Backup merged into this device.");
    this.emit();
  }

  /**
   * Apply one reviewed amount correction. Only the chosen record changes, so a legitimate
   * whole-dollar amount sitting next to a wrongly-scaled one is left alone.
   */
  async applyAmountCorrection(correction: AmountCorrection): Promise<void> {
    const cents = correction.suggestedCents;
    if (!Number.isInteger(cents) || cents < 0) throw new Error("That amount is not valid.");
    const now = new Date().toISOString();

    switch (correction.entity) {
      case "documents": {
        const doc = this.data.documents.find((d) => d.id === correction.id);
        if (!doc) throw new Error("That document is no longer here.");
        const record: DocumentRecord = { ...doc, amountCents: cents, updatedAt: now };
        this.data.documents = this.upsert("documents", record);
        await putRecord("documents", record);
        break;
      }
      case "bills": {
        const bill = this.data.bills.find((b) => b.id === correction.id);
        if (!bill) throw new Error("That bill is no longer here.");
        const record: Bill = { ...bill, amountCents: cents, updatedAt: now };
        this.data.bills = this.upsert("bills", record);
        await putRecord("bills", record);
        break;
      }
      case "bill-payments": {
        const bill = this.data.bills.find((b) => b.id === correction.id);
        if (!bill) throw new Error("That bill is no longer here.");
        const record: Bill = {
          ...bill,
          payments: bill.payments.map((payment) =>
            payment.id === correction.paymentId ? { ...payment, amountCents: cents } : payment,
          ),
          updatedAt: now,
        };
        this.data.bills = this.upsert("bills", record);
        await putRecord("bills", record);
        break;
      }
      case "subscriptions": {
        const subscription = this.data.subscriptions.find((s) => s.id === correction.id);
        if (!subscription) throw new Error("That subscription is no longer here.");
        const record: Subscription = { ...subscription, priceCents: cents, updatedAt: now };
        this.data.subscriptions = this.upsert("subscriptions", record);
        await putRecord("subscriptions", record);
        break;
      }
      case "warranties": {
        const warranty = this.data.warranties.find((w) => w.id === correction.id);
        if (!warranty) throw new Error("That warranty is no longer here.");
        const record: Warranty = { ...warranty, priceCents: cents, updatedAt: now };
        this.data.warranties = this.upsert("warranties", record);
        await putRecord("warranties", record);
        break;
      }
    }

    // The corrected value may itself end in .00 (for example 65.00 stored as 650000). It was just
    // reviewed, so record that decision instead of asking about it again.
    const reviewedKey = amountCandidateKey(
      correction.entity,
      correction.id,
      correction.paymentId,
      cents,
    );
    if (!this.dismissedAmounts.includes(reviewedKey)) {
      this.dismissedAmounts = [...this.dismissedAmounts, reviewedKey];
      await kvSet("amountReviewKept", this.dismissedAmounts);
    }

    this.toast("Amount corrected.");
    this.emit();
  }

  /** The user confirmed an amount that ends in .00 is correct, so stop asking about it. */
  async keepAmount(key: string): Promise<void> {
    if (this.dismissedAmounts.includes(key)) return;
    this.dismissedAmounts = [...this.dismissedAmounts, key];
    await kvSet("amountReviewKept", this.dismissedAmounts);
    this.emit();
  }

  /* ------------------------------ Utilities ----------------------------- */

  async loadDemoData(): Promise<void> {
    const demo = buildDemoData(this.settings.currency);
    this.data = { ...this.data, ...demo };
    for (const doc of demo.documents) await putRecord("documents", doc);
    for (const r of demo.reminders) await putRecord("reminders", r);
    for (const s of demo.subscriptions) await putRecord("subscriptions", s);
    for (const b of demo.bills) await putRecord("bills", b);
    for (const w of demo.warranties) await putRecord("warranties", w);
    for (const v of demo.vault) {
      const stored: StoredVaultItem = {
        id: v.id,
        encrypted: false,
        ciphertext: null,
        item: v,
        createdAt: v.createdAt,
        updatedAt: v.updatedAt,
      };
      this.storedVault = [...this.storedVault, stored];
      await putRecord("vault", stored);
    }
    await this.saveSettings({ onboarded: true });
    this.toast("Example data added. Remove it any time from Settings.");
    this.emit();
  }

  async wipeAll(): Promise<void> {
    await clearAll();
    this.data = { documents: [], reminders: [], subscriptions: [], bills: [], warranties: [], vault: [] };
    this.storedVault = [];
    this.security = { salt: null, verifier: null };
    this.key = null;
    this.settings = { ...DEFAULT_SETTINGS };
    this.dismissedAmounts = [];
    await kvSet("settings", this.settings);
    this.storage = await storageEstimate();
    this.toast("All LifeAdmin data was deleted from this device.", "info");
    this.emit();
  }

  async refreshStorage(): Promise<void> {
    this.storage = await storageEstimate();
    this.emit();
  }

  private upsert<K extends ListName>(name: K, record: Collections[K]): Collections[K][] {
    const list = this.data[name] as Collections[K][];
    return [...list.filter((r) => r.id !== record.id), record] as Collections[K][];
  }
}

function mergeById<T extends { id: ID }>(existing: T[], incoming: T[]): T[] {
  const map = new Map(existing.map((item) => [item.id, item]));
  for (const item of incoming) map.set(item.id, item);
  return [...map.values()];
}

export const store = new LifeAdminStore();

export function useLifeAdmin(): Snapshot {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}
