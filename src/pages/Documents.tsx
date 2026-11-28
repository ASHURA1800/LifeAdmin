import {
  BadgeCheck,
  Download,
  FileText,
  FolderOpen,
  MoreHorizontal,
  Pencil,
  Plus,
  SearchX,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { DocumentDialog } from "../components/DocumentDialog";
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  IconButton,
  Input,
  Menu,
  Modal,
  PageHeader,
  Segmented,
  Select,
} from "../components/ui";
import { downloadBlob } from "../lib/files";
import { loadPdfjs } from "../lib/pdf";
import { formatBytes, humanDate, money } from "../lib/format";
import { store, useLifeAdmin } from "../lib/store";
import type { DocumentCategory, DocumentRecord } from "../lib/types";

const CATEGORY_TONES: Record<
  DocumentCategory,
  "neutral" | "brand" | "success" | "warning" | "info" | "danger"
> = {
  receipt: "neutral",
  bill: "warning",
  invoice: "info",
  insurance: "brand",
  identity: "success",
  certificate: "brand",
  contract: "neutral",
  medical: "danger",
  tax: "info",
  other: "neutral",
};

const CATEGORY_OPTIONS: DocumentCategory[] = [
  "receipt", "bill", "invoice", "insurance", "identity", "certificate", "contract", "medical", "tax", "other",
];

export function Documents() {
  const state = useLifeAdmin();
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<DocumentCategory | "all">("all");
  const [reviewFilter, setReviewFilter] = useState<"all" | "review">("all");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<DocumentRecord | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (params.get("new")) {
      setEditing(null);
      setDialogOpen(true);
      const next = new URLSearchParams(params);
      next.delete("new");
      setParams(next, { replace: true });
    }
  }, [params, setParams]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...state.documents]
      .filter((doc) => {
        if (category !== "all" && doc.category !== category) return false;
        if (reviewFilter === "review" && doc.reviewState !== "unreviewed") return false;
        if (!q) return true;
        return (
          doc.title.toLowerCase().includes(q) ||
          doc.category.includes(q) ||
          (doc.issuer ?? "").toLowerCase().includes(q) ||
          doc.tags.some((tag) => tag.toLowerCase().includes(q)) ||
          doc.extractedText.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [state.documents, query, category, reviewFilter]);

  const selected = state.documents.find((doc) => doc.id === selectedId) ?? null;
  const reviewCount = state.documents.filter((doc) => doc.reviewState === "unreviewed").length;

  const openNew = () => {
    setEditing(null);
    setDialogOpen(true);
  };

  const confirmReview = async (doc: DocumentRecord) => {
    await store.saveDocument({ ...doc, reviewState: "confirmed" });
    store.toast("Details confirmed.");
  };

  return (
    <div>
      <PageHeader
        title="Documents"
        subtitle="Receipts, bills, policies and certificates — read and searchable on this device."
        actions={
          <Button variant="primary" onClick={openNew}>
            <Plus className="size-4" /> Add document
          </Button>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <FileText className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search titles, text, issuer or tags"
            className="pl-9"
            aria-label="Filter documents"
          />
        </div>
        <Select
          value={category}
          onChange={(event) => setCategory(event.target.value as DocumentCategory | "all")}
          aria-label="Filter by category"
          className="w-auto min-w-[140px]"
        >
          <option value="all">All categories</option>
          {CATEGORY_OPTIONS.map((option) => (
            <option key={option} value={option}>
              {option[0].toUpperCase() + option.slice(1)}
            </option>
          ))}
        </Select>
        {reviewCount ? (
          <Segmented
            label="Review filter"
            value={reviewFilter}
            onChange={setReviewFilter}
            options={[
              { value: "all", label: "All", count: state.documents.length },
              { value: "review", label: "Needs review", count: reviewCount },
            ]}
          />
        ) : (
          <Badge tone="neutral">{state.documents.length} total</Badge>
        )}
      </div>

      {state.documents.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<FolderOpen className="size-5" />}
            title="No documents yet"
            description="Add a receipt, insurance policy or certificate. LifeAdmin reads the text on your device and suggests the details for you to confirm."
            action={
              <Button variant="primary" onClick={openNew}>
                <Plus className="size-4" /> Add your first document
              </Button>
            }
          />
        </div>
      ) : filtered.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<SearchX className="size-5" />}
            title="No matching documents"
            description="Try a different word, or clear the filters."
            action={
              <Button
                onClick={() => {
                  setQuery("");
                  setCategory("all");
                  setReviewFilter("all");
                }}
              >
                Clear filters
              </Button>
            }
          />
        </div>
      ) : (
        <div className="card overflow-hidden">
          <div className="hidden grid-cols-[minmax(0,2.2fr)_120px_110px_110px_100px_40px] items-center gap-3 border-b border-line bg-canvas px-4 py-2 text-2xs font-semibold uppercase tracking-[0.06em] text-faint md:grid">
            <span>Document</span>
            <span>Category</span>
            <span>Issued</span>
            <span>Expires</span>
            <span className="text-right">Amount</span>
            <span className="sr-only">Actions</span>
          </div>
          <ul className="divide-y divide-line">
            {filtered.map((doc) => (
              <li key={doc.id}>
                <div className="grid grid-cols-[minmax(0,1fr)_40px] items-center gap-2 px-4 py-3 hover:bg-canvas md:grid-cols-[minmax(0,2.2fr)_120px_110px_110px_100px_40px] md:gap-3">
                  <button
                    onClick={() => setSelectedId(doc.id)}
                    className="flex min-w-0 items-center gap-3 text-left"
                  >
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-md border border-line bg-canvas text-muted">
                      <FileText className="size-4" />
                    </span>
                    <span className="min-w-0">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium">{doc.title}</span>
                        {doc.reviewState === "unreviewed" ? (
                          <Badge tone="warning">Review</Badge>
                        ) : null}
                        {doc.encrypted ? <BadgeCheck className="size-3.5 shrink-0 text-success" aria-label="Encrypted" /> : null}
                      </span>
                      <span className="mt-0.5 block truncate text-xs text-faint">
                        {doc.fileName} · {formatBytes(doc.sizeBytes)}
                        {doc.issuer ? ` · ${doc.issuer}` : ""}
                      </span>
                      <span className="mt-1.5 flex flex-wrap items-center gap-2 md:hidden">
                        <Badge tone={CATEGORY_TONES[doc.category]}>{doc.category}</Badge>
                        {doc.expiresOn ? (
                          <span className="text-2xs text-faint">Expires {humanDate(doc.expiresOn)}</span>
                        ) : null}
                        {doc.amountCents !== null ? (
                          <span className="text-2xs text-faint">{money(doc.amountCents, doc.currency)}</span>
                        ) : null}
                      </span>
                    </span>
                  </button>
                  <span className="hidden md:block">
                    <Badge tone={CATEGORY_TONES[doc.category]}>{doc.category}</Badge>
                  </span>
                  <span className="hidden text-xs text-muted md:block">{humanDate(doc.issuedOn)}</span>
                  <span className="hidden text-xs text-muted md:block">{humanDate(doc.expiresOn)}</span>
                  <span className="hidden text-right text-sm tabular-nums md:block">
                    {doc.amountCents !== null ? money(doc.amountCents, doc.currency) : "—"}
                  </span>
                  <Menu
                    trigger={(props) => (
                      <IconButton label={`Actions for ${doc.title}`} size="sm" {...props}>
                        <MoreHorizontal className="size-4" />
                      </IconButton>
                    )}
                    items={[
                      {
                        label: "Open details",
                        icon: <FileText className="size-4" />,
                        onSelect: () => setSelectedId(doc.id),
                      },
                      {
                        label: "Edit",
                        icon: <Pencil className="size-4" />,
                        onSelect: () => {
                          setEditing(doc);
                          setDialogOpen(true);
                        },
                      },
                      {
                        label: "Delete",
                        icon: <Trash2 className="size-4" />,
                        destructive: true,
                        onSelect: () => setDeleteId(doc.id),
                      },
                    ]}
                  />
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      <DocumentDialog
        open={dialogOpen}
        editing={editing}
        onClose={() => {
          setDialogOpen(false);
          setEditing(null);
        }}
      />

      <DocumentDetail
        doc={selected}
        onClose={() => setSelectedId(null)}
        onEdit={(doc) => {
          setSelectedId(null);
          setEditing(doc);
          setDialogOpen(true);
        }}
        onDelete={(doc) => {
          setSelectedId(null);
          setDeleteId(doc.id);
        }}
        onConfirmReview={(doc) => void confirmReview(doc)}
        currency={state.settings.currency}
      />

      <ConfirmDialog
        open={Boolean(deleteId)}
        title="Delete this document?"
        message="The record and its attached file will be removed from this device. This cannot be undone."
        onCancel={() => setDeleteId(null)}
        onConfirm={() => {
          if (deleteId) void store.deleteDocument(deleteId);
          setDeleteId(null);
        }}
      />
    </div>
  );
}

/**
 * PDFs are parsed and painted here instead of being handed to a framed viewer. A sandboxed
 * iframe cannot display Chromium's PDF viewer at all, and an unsandboxed one would run any HTML
 * that reached it on this app's origin, so the file never becomes a document of its own.
 */
function PdfPreview({ blob, title }: { blob: Blob; title: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [pages, setPages] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    let destroy: (() => Promise<void>) | null = null;
    setPages(0);
    setError("");
    void (async () => {
      try {
        const pdfjs = await loadPdfjs();
        const loadingTask = pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) });
        destroy = () => loadingTask.destroy();
        const doc = await loadingTask.promise;
        if (cancelled) return;
        setPages(doc.numPages);
        const page = await doc.getPage(1);
        const viewport = page.getViewport({ scale: 1.4 });
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext("2d");
        if (!canvas || !ctx) return;
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        await page.render({ canvas, canvasContext: ctx, viewport }).promise;
        page.cleanup();
      } catch {
        if (!cancelled) setError("This PDF could not be previewed. Download it instead.");
      }
    })();
    return () => {
      cancelled = true;
      void destroy?.().catch(() => undefined);
    };
  }, [blob]);

  if (error) return <p className="px-3 py-4 text-xs text-muted">{error}</p>;
  return (
    <div className="p-3">
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={`Preview of ${title}`}
        className="mx-auto block max-h-[340px] max-w-full"
      />
      {pages > 1 ? <p className="mt-2 text-center text-2xs text-faint">First page of {pages}</p> : null}
    </div>
  );
}

function DocumentDetail({
  doc,
  onClose,
  onEdit,
  onDelete,
  onConfirmReview,
  currency,
}: {
  doc: DocumentRecord | null;
  onClose: () => void;
  onEdit: (doc: DocumentRecord) => void;
  onDelete: (doc: DocumentRecord) => void;
  onConfirmReview: (doc: DocumentRecord) => void;
  currency: string;
}) {
  const state = useLifeAdmin();
  // Preview by the attachment's real stored type, not the record's declared type.
  const [preview, setPreview] = useState<{ url: string; type: string; blob: Blob } | null>(null);
  const [previewError, setPreviewError] = useState("");
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    let revoked: string | null = null;
    setPreview(null);
    setPreviewError("");
    if (!doc?.blobId) return;
    let cancelled = false;
    void (async () => {
      try {
        const blob = await store.readBlob(doc.blobId as string);
        if (!blob || cancelled) return;
        const url = URL.createObjectURL(blob);
        revoked = url;
        setPreview({ url, type: blob.type, blob });
      } catch (err) {
        if (!cancelled) setPreviewError(err instanceof Error ? err.message : "Preview unavailable.");
      }
    })();
    return () => {
      cancelled = true;
      if (revoked) URL.revokeObjectURL(revoked);
    };
  }, [doc?.id, doc?.blobId, state.vaultUnlocked]);

  if (!doc) return null;

  const download = async () => {
    if (!doc.blobId) return;
    setDownloading(true);
    try {
      const blob = await store.readBlob(doc.blobId);
      if (blob) downloadBlob(blob, doc.fileName);
    } catch (err) {
      store.toast(err instanceof Error ? err.message : "Could not open the file.", "error");
    } finally {
      setDownloading(false);
    }
  };

  return (
    <Modal
      open={Boolean(doc)}
      onClose={onClose}
      title={doc.title}
      description={doc.issuer ?? doc.fileName}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={() => onDelete(doc)}>
            <Trash2 className="size-4" /> Delete
          </Button>
          <div className="flex-1" />
          {doc.blobId ? (
            <Button loading={downloading} onClick={download}>
              <Download className="size-4" /> Download
            </Button>
          ) : null}
          <Button variant="primary" onClick={() => onEdit(doc)}>
            <Pencil className="size-4" /> Edit
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
          <Badge tone={CATEGORY_TONES[doc.category]}>{doc.category}</Badge>
          {doc.encrypted ? (
            <Badge tone="success">
              <BadgeCheck className="size-3" /> Encrypted
            </Badge>
          ) : (
            <Badge tone="neutral">Not encrypted</Badge>
          )}
          {doc.reviewState === "unreviewed" ? <Badge tone="warning">Needs review</Badge> : null}
          <Badge tone="neutral">{formatBytes(doc.sizeBytes)}</Badge>
        </div>

        {doc.reviewState === "unreviewed" ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning/30 bg-warning-soft px-3 py-2">
            <p className="flex items-center gap-2 text-xs text-warning">
              <ShieldAlert className="size-4" /> These details came from automatic extraction and are not
              verified.
            </p>
            <Button size="sm" variant="secondary" onClick={() => onConfirmReview(doc)}>
              Confirm details
            </Button>
          </div>
        ) : null}

        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-md border border-line bg-canvas px-4 py-3 sm:grid-cols-4">
          <Detail label="Issued" value={humanDate(doc.issuedOn)} />
          <Detail label="Expires" value={humanDate(doc.expiresOn)} />
          <Detail
            label="Amount"
            value={doc.amountCents !== null ? money(doc.amountCents, doc.currency || currency) : "—"}
          />
          <Detail label="Added" value={humanDate(doc.createdAt)} />
        </dl>

        {previewError ? (
          <p className="rounded-md border border-line bg-canvas px-3 py-2 text-xs text-muted">{previewError}</p>
        ) : null}

        {preview ? (
          <div className="overflow-hidden rounded-md border border-line bg-canvas">
            {preview.type.startsWith("image/") ? (
              <img src={preview.url} alt={`Preview of ${doc.title}`} className="max-h-[340px] w-full object-contain" />
            ) : preview.type === "application/pdf" ? (
              <PdfPreview blob={preview.blob} title={doc.title} />
            ) : preview.type.startsWith("text/") ? (
              <pre className="max-h-[300px] overflow-auto whitespace-pre-wrap p-3 text-xs text-muted">
                {doc.extractedText.slice(0, 8000)}
              </pre>
            ) : (
              <p className="px-3 py-4 text-xs text-muted">This file type cannot be previewed. Download it instead.</p>
            )}
          </div>
        ) : doc.blobId && doc.encrypted && !state.vaultUnlocked ? (
          <p className="rounded-md border border-line bg-canvas px-3 py-2 text-xs text-muted">
            This file is encrypted. Unlock the vault to preview or download it.
          </p>
        ) : null}

        {doc.notes ? (
          <div>
            <p className="text-xs font-medium text-muted">Notes</p>
            <p className="mt-1 whitespace-pre-wrap text-sm">{doc.notes}</p>
          </div>
        ) : null}

        {doc.tags.length ? (
          <div className="flex flex-wrap gap-1.5">
            {doc.tags.map((tag) => (
              <Badge key={tag} tone="neutral">
                {tag}
              </Badge>
            ))}
          </div>
        ) : null}

        {doc.extractedText ? (
          <details className="rounded-md border border-line">
            <summary className="cursor-pointer px-3 py-2 text-xs font-medium text-muted">
              Extracted text · editable in the document editor
            </summary>
            <pre className="max-h-64 overflow-auto whitespace-pre-wrap border-t border-line p-3 text-2xs leading-5 text-muted">
              {doc.extractedText}
            </pre>
          </details>
        ) : (
          <p className="text-xs text-faint">
            No text was extracted. Attach a PDF, image or text file and re-scan to make it searchable.
          </p>
        )}
      </div>
    </Modal>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-2xs font-medium uppercase tracking-[0.05em] text-faint">{label}</dt>
      <dd className="mt-0.5 text-sm">{value}</dd>
    </div>
  );
}
