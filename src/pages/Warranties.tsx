import {
  BellPlus,
  FileText,
  MoreHorizontal,
  Pencil,
  Plus,
  SearchX,
  ShieldCheck,
  ShoppingBag,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  Menu,
  Modal,
  PageHeader,
  Progress,
  Select,
  Textarea,
} from "../components/ui";
import {
  addMonths,
  daysUntil,
  fromDateInput,
  humanDate,
  isoDate,
  money,
  parseAmountToCents,
  toDateInput,
  uid,
} from "../lib/format";
import { store, useLifeAdmin } from "../lib/store";
import type { Warranty } from "../lib/types";

export function Warranties() {
  const state = useLifeAdmin();
  const [params, setParams] = useSearchParams();
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Warranty | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (params.get("new")) {
      setEditing(null);
      setFormOpen(true);
      const next = new URLSearchParams(params);
      next.delete("new");
      setParams(next, { replace: true });
    }
  }, [params, setParams]);

  const sorted = useMemo(
    () =>
      [...state.warranties].sort(
        (a, b) => new Date(a.warrantyEnd).getTime() - new Date(b.warrantyEnd).getTime(),
      ),
    [state.warranties],
  );

  const docName = (id: string | null) => state.documents.find((doc) => doc.id === id)?.title ?? null;

  return (
    <div>
      <PageHeader
        title="Warranties"
        subtitle="What is covered, until when, and where the invoice is. Reminders before cover runs out."
        actions={
          <Button
            variant="primary"
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
          >
            <Plus className="size-4" /> Add purchase
          </Button>
        }
      />

      {state.warranties.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<ShieldCheck className="size-5" />}
            title="No warranties tracked"
            description="Save a purchase with its date, price and warranty length. LifeAdmin calculates the end date and can remind you before it expires."
            action={
              <Button
                variant="primary"
                onClick={() => {
                  setEditing(null);
                  setFormOpen(true);
                }}
              >
                <Plus className="size-4" /> Add your first purchase
              </Button>
            }
          />
        </div>
      ) : sorted.length === 0 ? (
        <div className="card">
          <EmptyState icon={<SearchX className="size-5" />} title="Nothing here" description="Add a purchase to track its warranty." />
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          {sorted.map((warranty) => {
            const days = daysUntil(warranty.warrantyEnd) ?? 0;
            const expired = days < 0;
            const total = new Date(warranty.warrantyEnd).getTime() - new Date(warranty.purchaseDate).getTime();
            const elapsed = Date.now() - new Date(warranty.purchaseDate).getTime();
            const used = total > 0 ? Math.max(0, Math.min(100, (elapsed / total) * 100)) : 100;
            const linkedDoc = docName(warranty.documentId);
            return (
              <article key={warranty.id} className="card flex flex-col p-4 sm:p-5">
                <div className="flex items-start gap-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-md border border-line bg-canvas text-muted">
                    <ShoppingBag className="size-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{warranty.product}</p>
                    <p className="truncate text-xs text-faint">
                      {warranty.store || "Unknown store"} · bought {humanDate(warranty.purchaseDate)}
                    </p>
                  </div>
                  <Menu
                    trigger={(props) => (
                      <button
                        {...props}
                        aria-label={`Actions for ${warranty.product}`}
                        className="rounded-md p-1.5 text-faint hover:bg-elevated hover:text-ink"
                      >
                        <MoreHorizontal className="size-4" />
                      </button>
                    )}
                    items={[
                      {
                        label: "Remind before expiry",
                        icon: <BellPlus className="size-4" />,
                        onSelect: () => {
                          const due = new Date(warranty.warrantyEnd);
                          due.setDate(due.getDate() - 14);
                          due.setHours(9, 0, 0, 0);
                          const now = new Date().toISOString();
                          void store.saveReminder({
                            id: uid(),
                            title: `Warranty ends: ${warranty.product}`,
                            notes: "Check the product and decide whether to extend or claim before cover ends.",
                            dueAt: due.toISOString(),
                            recurrence: "none",
                            intervalDays: null,
                            status: "pending",
                            priority: "normal",
                            leadDays: 0,
                            linkType: "warranty",
                            linkId: warranty.id,
                            snoozedUntil: null,
                            completedAt: null,
                            createdAt: now,
                            updatedAt: now,
                          });
                          store.toast("Warranty reminder added.");
                        },
                      },
                      {
                        label: "Edit",
                        icon: <Pencil className="size-4" />,
                        onSelect: () => {
                          setEditing(warranty);
                          setFormOpen(true);
                        },
                      },
                      {
                        label: "Delete",
                        icon: <Trash2 className="size-4" />,
                        destructive: true,
                        onSelect: () => setDeleteId(warranty.id),
                      },
                    ]}
                  />
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Badge tone={expired ? "danger" : days <= 30 ? "warning" : "success"}>
                    {expired ? `Expired ${Math.abs(days)} days ago` : `${days} days of cover left`}
                  </Badge>
                  <Badge tone="neutral">{money(warranty.priceCents, warranty.currency)}</Badge>
                  {warranty.serialNumber ? (
                    <Badge tone="neutral">SN {warranty.serialNumber}</Badge>
                  ) : null}
                </div>

                <div className="mt-3">
                  <Progress value={used} tone={expired ? "danger" : days <= 30 ? "warning" : "brand"} />
                  <div className="mt-1.5 flex justify-between text-2xs text-faint">
                    <span>{humanDate(warranty.purchaseDate)}</span>
                    <span>Ends {humanDate(warranty.warrantyEnd)}</span>
                  </div>
                </div>

                {warranty.supportInfo ? (
                  <p className="mt-3 rounded-md bg-canvas px-3 py-2 text-2xs leading-5 text-muted">
                    Support: {warranty.supportInfo}
                  </p>
                ) : null}
                {warranty.notes ? (
                  <p className="mt-2 line-clamp-2 text-xs text-faint">{warranty.notes}</p>
                ) : null}

                {linkedDoc ? (
                  <p className="mt-3 flex items-center gap-1.5 border-t border-line pt-3 text-2xs text-muted">
                    <FileText className="size-3.5" /> {linkedDoc}
                  </p>
                ) : null}
              </article>
            );
          })}
        </div>
      )}

      <WarrantyForm
        open={formOpen}
        editing={editing}
        onClose={() => {
          setFormOpen(false);
          setEditing(null);
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteId)}
        title="Delete this warranty?"
        message="The purchase and warranty record will be removed from this device. Attached documents are kept."
        onCancel={() => setDeleteId(null)}
        onConfirm={() => {
          if (deleteId) void store.deleteWarranty(deleteId);
          setDeleteId(null);
        }}
      />
    </div>
  );
}

function WarrantyForm({
  open,
  editing,
  onClose,
}: {
  open: boolean;
  editing: Warranty | null;
  onClose: () => void;
}) {
  const state = useLifeAdmin();
  const [product, setProduct] = useState("");
  const [storeName, setStoreName] = useState("");
  const [purchaseDate, setPurchaseDate] = useState("");
  const [price, setPrice] = useState("");
  const [months, setMonths] = useState("24");
  const [serial, setSerial] = useState("");
  const [support, setSupport] = useState("");
  const [notes, setNotes] = useState("");
  const [documentId, setDocumentId] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setError("");
    if (editing) {
      setProduct(editing.product);
      setStoreName(editing.store);
      setPurchaseDate(toDateInput(editing.purchaseDate));
      setPrice((editing.priceCents / 100).toFixed(2));
      setMonths(String(editing.warrantyMonths));
      setSerial(editing.serialNumber);
      setSupport(editing.supportInfo);
      setNotes(editing.notes);
      setDocumentId(editing.documentId ?? "");
    } else {
      setProduct("");
      setStoreName("");
      setPurchaseDate(toDateInput(new Date().toISOString()));
      setPrice("");
      setMonths("24");
      setSerial("");
      setSupport("");
      setNotes("");
      setDocumentId("");
    }
  }, [open, editing]);

  const save = async () => {
    if (!product.trim()) {
      setError("Enter the product name.");
      return;
    }
    if (!purchaseDate) {
      setError("Choose the purchase date.");
      return;
    }
    const monthCount = Number(months);
    if (!Number.isFinite(monthCount) || monthCount < 1 || monthCount > 240) {
      setError("Warranty length must be between 1 and 240 months.");
      return;
    }
    const now = new Date().toISOString();
    const purchased = new Date(purchaseDate);
    const record: Warranty = {
      id: editing?.id ?? uid(),
      product: product.trim(),
      store: storeName.trim(),
      purchaseDate: fromDateInput(purchaseDate) || purchased.toISOString(),
      priceCents: parseAmountToCents(price) ?? 0,
      currency: editing?.currency ?? state.settings.currency,
      warrantyMonths: monthCount,
      warrantyEnd: isoDate(addMonths(purchased, monthCount)),
      serialNumber: serial.trim(),
      supportInfo: support.trim(),
      notes: notes.trim(),
      documentId: documentId || null,
      createdAt: editing?.createdAt ?? now,
      updatedAt: now,
    };
    await store.saveWarranty(record);
    store.toast(editing ? "Warranty updated." : "Purchase added.");
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? "Edit purchase" : "Add a purchase"}
      description="The warranty end date is calculated from the purchase date and length."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save}>
            {editing ? "Save changes" : "Add purchase"}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Product" htmlFor="war-product" required className="sm:col-span-2">
          <Input
            id="war-product"
            value={product}
            onChange={(event) => setProduct(event.target.value)}
            placeholder="e.g. Laptop, 14-inch"
          />
        </Field>
        <Field label="Store" htmlFor="war-store">
          <Input
            id="war-store"
            value={storeName}
            onChange={(event) => setStoreName(event.target.value)}
            placeholder="Where you bought it"
          />
        </Field>
        <Field label="Purchase date" htmlFor="war-date" required>
          <Input
            id="war-date"
            type="date"
            value={purchaseDate}
            onChange={(event) => setPurchaseDate(event.target.value)}
          />
        </Field>
        <Field label="Price" htmlFor="war-price" hint={state.settings.currency}>
          <Input
            id="war-price"
            inputMode="decimal"
            value={price}
            onChange={(event) => setPrice(event.target.value)}
            placeholder="0.00"
          />
        </Field>
        <Field label="Warranty length (months)" htmlFor="war-months">
          <Input
            id="war-months"
            type="number"
            min={1}
            max={240}
            value={months}
            onChange={(event) => setMonths(event.target.value)}
          />
        </Field>
        <Field label="Serial number" htmlFor="war-serial">
          <Input
            id="war-serial"
            value={serial}
            onChange={(event) => setSerial(event.target.value)}
            placeholder="Optional"
          />
        </Field>
        <Field label="Support or repair contact" htmlFor="war-support">
          <Input
            id="war-support"
            value={support}
            onChange={(event) => setSupport(event.target.value)}
            placeholder="Phone, email or service centre"
          />
        </Field>
        <Field label="Invoice or receipt" htmlFor="war-doc" className="sm:col-span-2">
          <Select id="war-doc" value={documentId} onChange={(event) => setDocumentId(event.target.value)}>
            <option value="">Not attached</option>
            {state.documents.map((doc) => (
              <option key={doc.id} value={doc.id}>
                {doc.title}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Notes" htmlFor="war-notes" className="sm:col-span-2">
          <Textarea
            id="war-notes"
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="Repair history, claim reference, accessories…"
          />
        </Field>
      </div>
      {purchaseDate && months ? (
        <p className="mt-3 text-2xs text-faint">
          Cover ends {new Date(addMonths(new Date(purchaseDate), Number(months) || 0)).toLocaleDateString(undefined, {
            day: "numeric",
            month: "long",
            year: "numeric",
          })}
          .
        </p>
      ) : null}
      {error ? (
        <p className="mt-3 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </Modal>
  );
}
