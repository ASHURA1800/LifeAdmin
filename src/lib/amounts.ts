/**
 * Amount review for records saved before the decimal parsing fix.
 *
 * Until that fix, `parseAmountToCents("42.50")` returned 425000, so every amount typed with
 * cents was stored 100x too large. Whole-dollar entries ("50") were stored correctly.
 *
 * The stored cents alone cannot tell the two apart: a broken `425000` and a legitimate
 * 4250-dollar entry are both multiples of 100. So this module only *suggests* corrections,
 * and the user accepts or keeps each one.
 */
import { humanDate } from "./format";
import type { Bill, DocumentRecord, ID, Subscription, Warranty } from "./types";

export type AmountEntity = "documents" | "bills" | "bill-payments" | "subscriptions" | "warranties";

export interface AmountCandidate {
  /** Record, field and current value: a row the user keeps stays dismissed until that amount changes. */
  key: string;
  entity: AmountEntity;
  id: ID;
  paymentId: ID | null;
  title: string;
  detail: string;
  currency: string;
  currentCents: number;
  suggestedCents: number;
  /** Text found in the document itself, to cross-check the suggestion. */
  hint: string | null;
}

export interface AmountCorrection {
  entity: AmountEntity;
  id: ID;
  paymentId: ID | null;
  suggestedCents: number;
}

export interface AmountSources {
  documents: DocumentRecord[];
  bills: Bill[];
  subscriptions: Subscription[];
  warranties: Warranty[];
}

/** Identity of one reviewable amount, including its current value so a changed amount is new. */
export function amountCandidateKey(
  entity: AmountEntity,
  id: ID,
  paymentId: ID | null,
  cents: number,
): string {
  return [entity, id, paymentId ?? "", cents].join(":");
}

/** A stored amount that a pre-fix decimal entry could plausibly have produced. */
export function needsAmountReview(cents: number | null | undefined): cents is number {
  return (
    typeof cents === "number" &&
    Number.isFinite(cents) &&
    Number.isInteger(cents) &&
    cents > 0 &&
    cents % 100 === 0
  );
}

function amountHint(text: string): string | null {
  const line = text
    .split(/\r?\n/)
    .map((value) => value.trim())
    .find((value) => /(?:[$€£₹]|\d[.,]\d{2}\b)/.test(value));
  if (!line) return null;
  return line.length > 120 ? `${line.slice(0, 119)}…` : line;
}

function byDateDesc<T extends { createdAt: string }>(a: T, b: T): number {
  return b.createdAt.localeCompare(a.createdAt);
}

/**
 * Every amount that may have been inflated, newest first within each collection.
 * Legitimate whole-dollar amounts are included too: they look identical, so the user decides.
 */
export function findAmountCandidates(sources: AmountSources): AmountCandidate[] {
  const found: AmountCandidate[] = [];

  for (const doc of [...sources.documents].sort(byDateDesc)) {
    if (!needsAmountReview(doc.amountCents)) continue;
    found.push({
      key: amountCandidateKey("documents", doc.id, null, doc.amountCents),
      entity: "documents",
      id: doc.id,
      paymentId: null,
      title: doc.title,
      detail: `Document · saved ${humanDate(doc.createdAt)}`,
      currency: doc.currency,
      currentCents: doc.amountCents,
      suggestedCents: doc.amountCents / 100,
      hint: amountHint(doc.extractedText),
    });
  }

  for (const bill of [...sources.bills].sort(byDateDesc)) {
    if (needsAmountReview(bill.amountCents)) {
      found.push({
        key: amountCandidateKey("bills", bill.id, null, bill.amountCents),
        entity: "bills",
        id: bill.id,
        paymentId: null,
        title: bill.title,
        detail: `Bill · ${bill.provider || "added"} · ${humanDate(bill.createdAt)}`,
        currency: bill.currency,
        currentCents: bill.amountCents,
        suggestedCents: bill.amountCents / 100,
        hint: null,
      });
    }
    for (const payment of bill.payments) {
      if (!needsAmountReview(payment.amountCents)) continue;
      found.push({
        key: amountCandidateKey("bill-payments", bill.id, payment.id, payment.amountCents),
        entity: "bill-payments",
        id: bill.id,
        paymentId: payment.id,
        title: bill.title,
        detail: `Bill payment · ${humanDate(payment.paidAt)}`,
        currency: bill.currency,
        currentCents: payment.amountCents,
        suggestedCents: payment.amountCents / 100,
        hint: null,
      });
    }
  }

  for (const subscription of [...sources.subscriptions].sort(byDateDesc)) {
    if (!needsAmountReview(subscription.priceCents)) continue;
    found.push({
      key: amountCandidateKey("subscriptions", subscription.id, null, subscription.priceCents),
      entity: "subscriptions",
      id: subscription.id,
      paymentId: null,
      title: subscription.service,
      detail: `Subscription · added ${humanDate(subscription.createdAt)}`,
      currency: subscription.currency,
      currentCents: subscription.priceCents,
      suggestedCents: subscription.priceCents / 100,
      hint: null,
    });
  }

  for (const warranty of [...sources.warranties].sort(byDateDesc)) {
    if (!needsAmountReview(warranty.priceCents)) continue;
    found.push({
      key: amountCandidateKey("warranties", warranty.id, null, warranty.priceCents),
      entity: "warranties",
      id: warranty.id,
      paymentId: null,
      title: warranty.product,
      detail: `Warranty · ${warranty.store || "bought"} · ${humanDate(warranty.purchaseDate)}`,
      currency: warranty.currency,
      currentCents: warranty.priceCents,
      suggestedCents: warranty.priceCents / 100,
      hint: null,
    });
  }

  return found;
}
