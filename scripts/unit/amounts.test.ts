import { describe, expect, test } from "bun:test";
import { amountCandidateKey, findAmountCandidates, needsAmountReview } from "../../src/lib/amounts";
import type { Bill, DocumentRecord, Subscription, Warranty } from "../../src/lib/types";

const at = "2026-03-12T09:00:00.000Z";

const document = (overrides: Partial<DocumentRecord> = {}): DocumentRecord => ({
  id: "doc-1",
  title: "CITY BOOKS receipt",
  category: "receipt",
  fileName: "receipt.png",
  mimeType: "image/png",
  sizeBytes: 1024,
  blobId: null,
  extractedText: "CITY BOOKS\n12 Mar 2026\nTOTAL 42.50",
  issuer: "CITY BOOKS",
  issuedOn: null,
  expiresOn: null,
  amountCents: 425000,
  currency: "USD",
  notes: "",
  tags: [],
  reviewState: "unreviewed",
  encrypted: false,
  createdAt: at,
  updatedAt: at,
  ...overrides,
});

const bill = (overrides: Partial<Bill> = {}): Bill => ({
  id: "bill-1",
  title: "Internet",
  provider: "Fibre Co",
  category: "internet",
  amountCents: 6500,
  currency: "USD",
  dueDate: at,
  paid: false,
  paidAt: null,
  recurrence: "monthly",
  intervalDays: null,
  notes: "",
  payments: [],
  createdAt: at,
  updatedAt: at,
  ...overrides,
});

const subscription = (overrides: Partial<Subscription> = {}): Subscription => ({
  id: "sub-1",
  service: "Music",
  priceCents: 1299,
  currency: "USD",
  cycle: "monthly",
  nextRenewal: at,
  status: "active",
  notes: "",
  createdAt: at,
  updatedAt: at,
  ...overrides,
});

const warranty = (overrides: Partial<Warranty> = {}): Warranty => ({
  id: "war-1",
  product: "Kettle",
  store: "Home Store",
  purchaseDate: at,
  priceCents: 159900,
  currency: "USD",
  warrantyMonths: 12,
  warrantyEnd: at,
  serialNumber: "",
  supportInfo: "",
  notes: "",
  documentId: null,
  createdAt: at,
  updatedAt: at,
  ...overrides,
});

const scan = (overrides: {
  documents?: DocumentRecord[];
  bills?: Bill[];
  subscriptions?: Subscription[];
  warranties?: Warranty[];
} = {}) =>
  findAmountCandidates({
    documents: overrides.documents ?? [],
    bills: overrides.bills ?? [],
    subscriptions: overrides.subscriptions ?? [],
    warranties: overrides.warranties ?? [],
  });

describe("needsAmountReview", () => {
  test("flags whole multiples of 100 cents", () => {
    expect(needsAmountReview(425000)).toBe(true);
    expect(needsAmountReview(5000)).toBe(true);
    expect(needsAmountReview(100)).toBe(true);
  });

  test("ignores amounts with real cents", () => {
    expect(needsAmountReview(4250)).toBe(false);
    expect(needsAmountReview(1299)).toBe(false);
    expect(needsAmountReview(1)).toBe(false);
  });

  test("ignores zero, negatives, fractions and missing values", () => {
    expect(needsAmountReview(0)).toBe(false);
    expect(needsAmountReview(-100)).toBe(false);
    expect(needsAmountReview(12.5)).toBe(false);
    expect(needsAmountReview(null)).toBe(false);
    expect(needsAmountReview(undefined)).toBe(false);
    expect(needsAmountReview(Number.NaN)).toBe(false);
    expect(needsAmountReview(Number.POSITIVE_INFINITY)).toBe(false);
  });
});

describe("findAmountCandidates", () => {
  test("suggests a hundredth of each suspect amount", () => {
    const [candidate] = scan({ documents: [document()] });
    expect(candidate.currentCents).toBe(425000);
    expect(candidate.suggestedCents).toBe(4250);
    expect(candidate.entity).toBe("documents");
    expect(candidate.paymentId).toBeNull();
  });

  test("covers every collection, including recorded payments", () => {
    const found = scan({
      documents: [document()],
      bills: [
        bill({
          id: "bill-paid",
          amountCents: 5000,
          payments: [{ id: "pay-1", paidAt: at, amountCents: 450000, note: "" }],
        }),
      ],
      subscriptions: [subscription({ priceCents: 9900 })],
      warranties: [warranty()],
    });
    expect(found.map((c) => c.entity).sort()).toEqual([
      "bill-payments",
      "bills",
      "documents",
      "subscriptions",
      "warranties",
    ]);
    const payment = found.find((c) => c.entity === "bill-payments");
    expect(payment?.id).toBe("bill-paid");
    expect(payment?.paymentId).toBe("pay-1");
    expect(payment?.suggestedCents).toBe(4500);
  });

  test("leaves exact amounts out of the list", () => {
    const found = scan({
      documents: [document({ amountCents: 4250 })],
      bills: [bill({ amountCents: 1299 })],
      subscriptions: [subscription({ priceCents: 0 })],
      warranties: [warranty({ priceCents: null as unknown as number })],
    });
    expect(found).toEqual([]);
  });

  test("labels each row and quotes the document text", () => {
    const found = scan({ documents: [document()], bills: [bill()], warranties: [warranty()] });
    const doc = found.find((c) => c.entity === "documents");
    expect(doc?.detail.startsWith("Document")).toBe(true);
    expect(doc?.hint).toContain("TOTAL 42.50");
    expect(found.find((c) => c.entity === "bills")?.detail.startsWith("Bill")).toBe(true);
    expect(found.find((c) => c.entity === "warranties")?.detail.startsWith("Warranty")).toBe(true);
  });

  test("omits the hint when the document has no amount in its text", () => {
    const [candidate] = scan({ documents: [document({ extractedText: "no numbers here" })] });
    expect(candidate.hint).toBeNull();
  });

  test("keys are unique and change with the stored amount", () => {
    const found = scan({ bills: [bill({ amountCents: 5000 }), bill({ id: "bill-2", amountCents: 9900 })] });
    expect(new Set(found.map((c) => c.key)).size).toBe(2);
    expect(amountCandidateKey("bills", "bill-1", null, 5000)).not.toBe(
      amountCandidateKey("bills", "bill-1", null, 6000),
    );
    expect(found[0].key).toBe(amountCandidateKey(found[0].entity, found[0].id, found[0].paymentId, found[0].currentCents));
  });
});
