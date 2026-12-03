/* Domain model for LifeAdmin. Persisted locally in IndexedDB (see db.ts). */

export type ID = string;
export type Cents = number;

export type DocumentCategory =
  | "receipt"
  | "bill"
  | "certificate"
  | "identity"
  | "insurance"
  | "invoice"
  | "contract"
  | "medical"
  | "tax"
  | "other";

export type Recurrence = "none" | "daily" | "weekly" | "monthly" | "yearly";

export interface ExtractedFields {
  issuer: string | null;
  issuedOn: string | null;
  expiresOn: string | null;
  amountCents: Cents | null;
  currency: string;
  dates: string[];
  amounts: Cents[];
  confidence: number;
  signals: string[];
}

export interface DocumentRecord {
  id: ID;
  title: string;
  category: DocumentCategory;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  blobId: ID | null;
  extractedText: string;
  issuer: string | null;
  issuedOn: string | null;
  expiresOn: string | null;
  amountCents: Cents | null;
  currency: string;
  notes: string;
  tags: string[];
  /** Unreviewed extracts are suggestions, never trusted facts. */
  reviewState: "unreviewed" | "confirmed" | "corrected";
  encrypted: boolean;
  createdAt: string;
  updatedAt: string;
}

export type ReminderStatus = "pending" | "done";
export type Priority = "low" | "normal" | "high";
export type LinkType = "document" | "subscription" | "bill" | "warranty" | "personal";

export interface Reminder {
  id: ID;
  title: string;
  notes: string;
  dueAt: string;
  recurrence: Recurrence;
  /** "Every N days" for custom schedules; null for standard recurrences. */
  intervalDays: number | null;
  status: ReminderStatus;
  priority: Priority;
  /** Days before dueAt to surface/notify. */
  leadDays: number;
  linkType: LinkType | null;
  linkId: ID | null;
  snoozedUntil: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type BillingCycle = "weekly" | "monthly" | "quarterly" | "yearly";

export interface Subscription {
  id: ID;
  service: string;
  priceCents: Cents;
  currency: string;
  cycle: BillingCycle;
  nextRenewal: string;
  status: "active" | "cancelled" | "paused";
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export type BillCategory =
  | "electricity"
  | "internet"
  | "mobile"
  | "rent"
  | "water"
  | "insurance"
  | "other";

export interface BillPayment {
  id: ID;
  paidAt: string;
  amountCents: Cents;
  note: string;
}

export interface Bill {
  id: ID;
  title: string;
  provider: string;
  category: BillCategory;
  amountCents: Cents;
  currency: string;
  dueDate: string;
  paid: boolean;
  paidAt: string | null;
  recurrence: Recurrence;
  intervalDays: number | null;
  notes: string;
  payments: BillPayment[];
  createdAt: string;
  updatedAt: string;
}

export interface Warranty {
  id: ID;
  product: string;
  store: string;
  purchaseDate: string;
  priceCents: Cents;
  currency: string;
  warrantyMonths: number;
  warrantyEnd: string;
  serialNumber: string;
  supportInfo: string;
  notes: string;
  documentId: ID | null;
  createdAt: string;
  updatedAt: string;
}

export type VaultKind =
  | "identity"
  | "license"
  | "insurance"
  | "education"
  | "vehicle"
  | "medical"
  | "other";

export interface VaultField {
  id: ID;
  label: string;
  value: string;
  secret: boolean;
}

export interface VaultItem {
  id: ID;
  title: string;
  kind: VaultKind;
  holder: string;
  reference: string;
  issuer: string;
  issuedOn: string | null;
  expiresOn: string | null;
  notes: string;
  fields: VaultField[];
  documentId: ID | null;
  createdAt: string;
  updatedAt: string;
}

/** Stored form: ciphertext only when a passphrase is configured. */
export interface StoredVaultItem {
  id: ID;
  encrypted: boolean;
  ciphertext: string | null;
  item: VaultItem | null;
  createdAt: string;
  updatedAt: string;
}

export interface Settings {
  onboarded: boolean;
  displayName: string;
  theme: "light" | "dark" | "system";
  currency: string;
  notificationsEnabled: boolean;
  reminderLeadDays: number;
  ocrLanguage: string;
  autoScanOnUpload: boolean;
  encryptionEnabled: boolean;
  /** Paid tier: Pro/Team/Enterprise users get zero-knowledge encryption + scheduled sync. */
  paidTier: boolean;
  /** Scheduled sync interval (paid tier only). */
  syncInterval: "manual" | "15min" | "1hr" | "1day";
  /** Last successful sync timestamp. */
  lastSyncAt: string | null;
  /** Auth method ids the user has enabled (see auth-methods.ts). */
  enabledAuthMethods: string[];
  lockTimeoutMinutes: number;
  lastBackupAt: string | null;
}

export interface SecurityMeta {
  salt: string | null;
  verifier: string | null;
  /** 2 once the record carries KDF parameters; absent on records written by older builds. */
  version?: number;
  kdf?: { name: string; hash: string; iterations: number };
  /**
   * Set while a vault is being re-sealed at a higher KDF cost. The previous salt and cost stay
   * here until every row has moved, so an interrupted upgrade can still be opened and resumed.
   */
  upgradingFrom?: { salt: string; verifier: string; iterations: number } | null;
}

export interface Collections {
  documents: DocumentRecord;
  reminders: Reminder;
  subscriptions: Subscription;
  bills: Bill;
  warranties: Warranty;
  vault: VaultItem;
}

export interface ReminderInput {
  title: string;
  notes?: string;
  dueAt: string;
  recurrence?: Recurrence;
  intervalDays?: number | null;
  priority?: Priority;
  leadDays?: number;
  linkType?: LinkType | null;
  linkId?: ID | null;
}

export interface SearchHit {
  entity: "document" | "reminder" | "subscription" | "bill" | "warranty" | "vault";
  id: ID;
  title: string;
  subtitle: string;
  date: string | null;
  score: number;
  snippet: string;
}
