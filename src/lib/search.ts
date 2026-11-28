import type {
  Bill,
  DocumentRecord,
  Reminder,
  SearchHit,
  Subscription,
  VaultItem,
  Warranty,
} from "./types";
import { addDays, daysBetween, isOverdue, money, monthlyEquivalent, relativeDay, startOfDay } from "./format";

/**
 * Offline natural-language search over local records.
 * No network, no embeddings: intent detection + weighted token scoring.
 * Queries such as "when does my insurance expire" or "payments due this week"
 * resolve to the relevant entity and time window.
 */

interface SearchData {
  documents: DocumentRecord[];
  reminders: Reminder[];
  subscriptions: Subscription[];
  bills: Bill[];
  warranties: Warranty[];
  vault: VaultItem[];
}

type Entity = SearchHit["entity"];

interface Intent {
  entities: Set<Entity>;
  window: { from: Date; to: Date } | null;
  overdueOnly: boolean;
  expiringOnly: boolean;
  tokens: string[];
}

const STOPWORDS = new Set([
  "a", "an", "the", "my", "me", "i", "of", "for", "to", "in", "on", "at", "is",
  "are", "was", "when", "does", "do", "did", "what", "which", "show", "find",
  "get", "list", "all", "and", "or", "with", "from", "next", "this", "that",
  "please", "any", "have", "has", "expire", "expires", "expiring", "expiry",
  "upcoming", "due", "payments", "payment", "paid", "document", "documents",
  "doc", "docs", "detail", "details", "about", "where", "how", "much", "bill",
  "bills", "subscription", "subscriptions", "reminder", "reminders", "warranty",
  "warranties", "vault", "search", "look", "up", "see", "give", "need",
  "month", "months", "week", "weeks", "day", "days", "year", "years",
  "soon", "today", "tomorrow", "renew", "renews", "renewal", "expired",
]);

const CATEGORY_WORDS: Record<string, string[]> = {
  electricity: ["electricity", "electric", "power"],
  internet: ["internet", "broadband", "wifi", "fibre", "fiber"],
  mobile: ["mobile", "phone", "cellular", "sim"],
  rent: ["rent", "landlord", "lease"],
  water: ["water"],
  insurance: ["insurance", "policy", "premium"],
  medical: ["medical", "health", "hospital", "doctor"],
  tax: ["tax", "income", "irs"],
  receipt: ["receipt"],
  invoice: ["invoice", "receipt"],
};

function detectWindow(q: string, now = new Date()): { from: Date; to: Date } | null {
  const today = startOfDay(now);
  if (/\b(today)\b/.test(q)) return { from: today, to: addDays(today, 0) };
  if (/\b(tomorrow)\b/.test(q)) return { from: addDays(today, 1), to: addDays(today, 1) };
  if (/\b(this week|next 7 days|next week)\b/.test(q)) {
    return /next week/.test(q)
      ? { from: addDays(today, 7), to: addDays(today, 13) }
      : { from: today, to: addDays(today, 7) };
  }
  if (/\b(this month)\b/.test(q)) {
    return { from: new Date(today.getFullYear(), today.getMonth(), 1), to: new Date(today.getFullYear(), today.getMonth() + 1, 0) };
  }
  if (/\b(next month)\b/.test(q)) {
    return { from: new Date(today.getFullYear(), today.getMonth() + 1, 1), to: new Date(today.getFullYear(), today.getMonth() + 2, 0) };
  }
  if (/\bnext (\d{1,2}) days?\b/.test(q)) {
    const n = Number(q.match(/next (\d{1,2}) days?/)?.[1] ?? 30);
    return { from: today, to: addDays(today, n) };
  }
  if (/\b(this year)\b/.test(q)) {
    return { from: new Date(today.getFullYear(), 0, 1), to: new Date(today.getFullYear(), 11, 31) };
  }
  return null;
}

function parseIntent(query: string): Intent {
  const q = query.toLowerCase().trim();
  const entities = new Set<Entity>();
  if (/\b(subscriptions?|renewals?|services?|memberships?)\b/.test(q)) entities.add("subscription");
  if (/\b(bills?|payments?|payable|electricity|internet|mobile|rent|water)\b/.test(q)) entities.add("bill");
  if (/\b(reminders?|tasks?|todo|to-do|agenda)\b/.test(q)) entities.add("reminder");
  if (/\b(warrant(y|ies)|guarantee)\b/.test(q)) entities.add("warranty");
  if (/\b(vault|licen[cs]e|passport|identity|insurance|policy|certificate)\b/.test(q)) entities.add("vault");
  if (/\b(documents?|docs?|files?|receipts?|invoices?|certificates?|pdfs?)\b/.test(q)) entities.add("document");
  if (/\b(expir\w*|renew\w*|valid)\b/.test(q)) entities.add("document");
  if (/\b(insurance|policy)\b/.test(q)) entities.add("document");
  if (!entities.size) {
    for (const e of ["document", "reminder", "bill", "subscription", "warranty", "vault"] as Entity[]) {
      entities.add(e);
    }
  }

  const stop = new Set(STOPWORDS);
  const tokens = q
    .replace(/[^\p{L}\p{N}\s.&'/-]/gu, " ")
    .split(/\s+/)
    .filter((t) => t.length > 1 && !stop.has(t));

  return {
    entities,
    window: detectWindow(q),
    overdueOnly: /\b(overdue|late|past due|unpaid)\b/.test(q),
    expiringOnly: /\b(expir\w*|renew\w*)\b/.test(q),
    tokens,
  };
}

function scoreText(tokens: string[], weighted: Array<[string, number]>): number {
  if (!tokens.length) return 0;
  let score = 0;
  for (const token of tokens) {
    for (const [text, weight] of weighted) {
      if (!text) continue;
      const lower = text.toLowerCase();
      if (lower === token) score += weight * 2;
      else if (lower.split(/\W+/).some((w) => w === token)) score += weight * 1.5;
      else if (lower.startsWith(token)) score += weight;
      else if (token.length > 2 && lower.includes(token)) score += weight * 0.7;
    }
  }
  return score;
}

function makeSnippet(text: string, tokens: string[]): string {
  if (!text) return "";
  const lower = text.toLowerCase();
  const hit = tokens.map((t) => lower.indexOf(t)).filter((i) => i >= 0).sort((a, b) => a - b)[0];
  if (hit === undefined) return text.slice(0, 120);
  const start = Math.max(0, hit - 40);
  return `${start > 0 ? "…" : ""}${text.slice(start, start + 140).trim()}${text.length > start + 140 ? "…" : ""}`;
}

function inWindow(value: string | null | undefined, intent: Intent): boolean {
  if (!intent.window) return true;
  if (!value) return false;
  const d = startOfDay(new Date(value));
  return d >= intent.window.from && d <= intent.window.to;
}

export function searchAll(data: SearchData, rawQuery: string): SearchHit[] {
  const query = rawQuery.trim();
  if (!query) return [];
  const intent = parseIntent(query);
  const hits: SearchHit[] = [];
  const today = startOfDay(new Date());

  if (intent.entities.has("document")) {
    for (const doc of data.documents) {
      const textScore = scoreText(intent.tokens, [
        [doc.title, 5],
        [doc.category, 3],
        [doc.issuer ?? "", 3],
        [doc.notes, 2],
        [doc.tags.join(" "), 2],
        [doc.extractedText.slice(0, 4000), 1],
      ]);
      const wantsExpiry = intent.expiringOnly || /\bexpir\w*/.test(query.toLowerCase());
      const dateValue = wantsExpiry ? doc.expiresOn : doc.issuedOn;
      if (intent.expiringOnly && !doc.expiresOn) continue;
      if (!inWindow(dateValue, intent)) continue;
      const relevance = textScore + (intent.expiringOnly ? 3 : 0) + (doc.expiresOn ? 0.5 : 0);
      if (textScore === 0 && intent.tokens.length > 0) continue;
      hits.push({
        entity: "document",
        id: doc.id,
        title: doc.title,
        subtitle: [doc.category, doc.issuer, doc.expiresOn ? `expires ${relativeDay(doc.expiresOn)}` : ""]
          .filter(Boolean)
          .join(" · "),
        date: doc.expiresOn ?? doc.issuedOn,
        score: relevance + 1,
        snippet: makeSnippet(doc.extractedText, intent.tokens) || doc.notes,
      });
    }
  }

  if (intent.entities.has("reminder")) {
    for (const r of data.reminders) {
      if (r.status === "done") continue;
      const textScore = scoreText(intent.tokens, [[r.title, 5], [r.notes, 2]]);
      const due = r.snoozedUntil ?? r.dueAt;
      if (intent.overdueOnly && !isOverdue(due)) continue;
      if ((intent.window || intent.expiringOnly) && !inWindow(due, intent)) continue;
      if (textScore === 0 && intent.tokens.length > 0) continue;
      const relevance = textScore;
      hits.push({
        entity: "reminder",
        id: r.id,
        title: r.title,
        subtitle: `Reminder · ${relativeDay(due)}`,
        date: due,
        score: relevance + (isOverdue(due) ? 3 : 1),
        snippet: r.notes,
      });
    }
  }

  if (intent.entities.has("bill")) {
    for (const b of data.bills) {
      const textScore = scoreText(intent.tokens, [[b.title, 5], [b.provider, 4], [b.notes, 2], [b.category, 2]]);
      if (intent.overdueOnly && (b.paid || !isOverdue(b.dueDate))) continue;
      if ((intent.window || intent.expiringOnly) && !inWindow(b.dueDate, intent)) continue;
      if (textScore === 0 && intent.tokens.length > 0) continue;
      const relevance = textScore;
      hits.push({
        entity: "bill",
        id: b.id,
        title: b.title,
        subtitle: `${b.paid ? "Paid" : "Due"} · ${money(b.amountCents, b.currency)} · ${relativeDay(b.dueDate)}`,
        date: b.dueDate,
        score: relevance + (b.paid ? 0 : 2) + (isOverdue(b.dueDate) && !b.paid ? 2 : 0),
        snippet: b.notes,
      });
    }
  }

  if (intent.entities.has("subscription")) {
    for (const s of data.subscriptions) {
      const textScore = scoreText(intent.tokens, [[s.service, 5], [s.notes, 2], [s.status, 1]]);
      if ((intent.window || intent.expiringOnly) && !inWindow(s.nextRenewal, intent)) continue;
      if (textScore === 0 && intent.tokens.length > 0) continue;
      const relevance = textScore;
      hits.push({
        entity: "subscription",
        id: s.id,
        title: s.service,
        subtitle: `${s.status === "active" ? "Active" : s.status} · ${money(monthlyEquivalent(s.priceCents, s.cycle), s.currency)}/mo · renews ${relativeDay(s.nextRenewal)}`,
        date: s.nextRenewal,
        score: relevance + (s.status === "active" ? 2 : 0),
        snippet: s.notes,
      });
    }
  }

  if (intent.entities.has("warranty")) {
    for (const w of data.warranties) {
      const textScore = scoreText(intent.tokens, [[w.product, 5], [w.store, 3], [w.serialNumber, 3], [w.notes, 2]]);
      if ((intent.window || intent.expiringOnly) && !inWindow(w.warrantyEnd, intent)) continue;
      if (textScore === 0 && intent.tokens.length > 0) continue;
      const relevance = textScore;
      hits.push({
        entity: "warranty",
        id: w.id,
        title: w.product,
        subtitle: `Warranty · ${w.store || "unknown store"} · until ${relativeDay(w.warrantyEnd)}`,
        date: w.warrantyEnd,
        score: relevance + 1,
        snippet: w.notes,
      });
    }
  }

  if (intent.entities.has("vault")) {
    for (const v of data.vault) {
      const textScore = scoreText(intent.tokens, [[v.title, 5], [v.kind, 3], [v.issuer, 3], [v.holder, 2], [v.notes, 2]]);
      if ((intent.window || intent.expiringOnly) && !inWindow(v.expiresOn, intent)) continue;
      if (textScore === 0 && intent.tokens.length > 0) continue;
      const relevance = textScore;
      hits.push({
        entity: "vault",
        id: v.id,
        title: v.title,
        subtitle: `Personal vault · ${v.kind}${v.expiresOn ? ` · expires ${relativeDay(v.expiresOn)}` : ""}`,
        date: v.expiresOn,
        score: relevance + 1,
        snippet: v.notes,
      });
    }
  }

  // Contextual boosts: time-window queries sort by the nearest date first.
  if (intent.window) {
    for (const hit of hits) {
      if (!hit.date) continue;
      const days = Math.abs(daysBetween(today, new Date(hit.date)));
      hit.score += Math.max(0, 4 - days / 10);
    }
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, 60);
}

/** Category hints used by the search empty state and quick suggestions. */
export function categoryHint(query: string): string[] {
  const q = query.toLowerCase();
  const out: string[] = [];
  for (const [category, words] of Object.entries(CATEGORY_WORDS)) {
    if (words.some((w) => q.includes(w))) out.push(category);
  }
  return out;
}
