import {
  Check,
  FileText,
  Image as ImageIcon,
  RefreshCw,
  Sparkles,
  TriangleAlert,
  UploadCloud,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { store, useLifeAdmin } from "../lib/store";
import { analyzeDocument, extractDocumentText, type AnalysisResult } from "../lib/extract";
import {
  formatBytes,
  fromDateInput,
  parseAmountToCents,
  toDateInput,
  uid,
} from "../lib/format";
import type { DocumentCategory, DocumentRecord } from "../lib/types";
import { isAllowedUpload, MAX_UPLOAD_BYTES } from "../lib/files";
import { Badge, Button, Checkbox, Field, Input, Modal, Select, Textarea } from "./ui";

const CATEGORIES: Array<{ value: DocumentCategory; label: string }> = [
  { value: "receipt", label: "Receipt" },
  { value: "bill", label: "Bill" },
  { value: "invoice", label: "Invoice" },
  { value: "insurance", label: "Insurance" },
  { value: "identity", label: "Identity" },
  { value: "certificate", label: "Certificate" },
  { value: "contract", label: "Contract" },
  { value: "medical", label: "Medical" },
  { value: "tax", label: "Tax" },
  { value: "other", label: "Other" },
];

interface Props {
  open: boolean;
  editing: DocumentRecord | null;
  onClose: () => void;
}

export function DocumentDialog({ open, editing, onClose }: Props) {
  const { settings } = useLifeAdmin();
  const fileInput = useRef<HTMLInputElement>(null);

  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ value: number; label: string } | null>(null);
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null);
  const [error, setError] = useState("");

  const [title, setTitle] = useState("");
  const [category, setCategory] = useState<DocumentCategory>("other");
  const [issuer, setIssuer] = useState("");
  const [issuedOn, setIssuedOn] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const [amount, setAmount] = useState("");
  const [notes, setNotes] = useState("");
  const [tags, setTags] = useState("");
  const [text, setText] = useState("");
  const [showText, setShowText] = useState(false);
  const [makeReminder, setMakeReminder] = useState(true);

  useEffect(() => {
    if (!open) return;
    setError("");
    setFile(null);
    setAnalysis(null);
    setProgress(null);
    setShowText(false);
    setBusy(false);
    if (editing) {
      setTitle(editing.title);
      setCategory(editing.category);
      setIssuer(editing.issuer ?? "");
      setIssuedOn(toDateInput(editing.issuedOn));
      setExpiresOn(toDateInput(editing.expiresOn));
      setAmount(editing.amountCents !== null ? (editing.amountCents / 100).toFixed(2) : "");
      setNotes(editing.notes);
      setTags(editing.tags.join(", "));
      setText(editing.extractedText);
      setMakeReminder(false);
    } else {
      setTitle("");
      setCategory("other");
      setIssuer("");
      setIssuedOn("");
      setExpiresOn("");
      setAmount("");
      setNotes("");
      setTags("");
      setText("");
      setMakeReminder(true);
    }
  }, [open, editing]);

  const applyAnalysis = (result: AnalysisResult) => {
    setAnalysis(result);
    setTitle((current) => current || result.titleSuggestion);
    setCategory(result.category);
    setIssuer(result.fields.issuer ?? "");
    setIssuedOn(toDateInput(result.fields.issuedOn));
    setExpiresOn(toDateInput(result.fields.expiresOn));
    setAmount(
      result.fields.amountCents !== null ? (result.fields.amountCents / 100).toFixed(2) : "",
    );
    setText(result.extractedText);
  };

  const scan = async (target: File) => {
    setBusy(true);
    setError("");
    setProgress({ value: 0.05, label: "Reading file" });
    try {
      const extracted = await extractDocumentText(target, settings.ocrLanguage, (state) =>
        setProgress({ value: state.progress, label: state.message }),
      );
      const result = analyzeDocument(extracted, target.name);
      applyAnalysis(result);
      if (!extracted.trim()) {
        store.toast("No text could be read. You can still save the file and edit the details.", "info");
      }
      setProgress(null);
    } catch (err) {
      setProgress(null);
      setError(err instanceof Error ? err.message : "Text extraction failed.");
    } finally {
      setBusy(false);
    }
  };

  const onFile = (next: File | undefined) => {
    if (!next) return;
    if (!isAllowedUpload(next)) {
      setError("Only PDF, image and text files can be added.");
      return;
    }
    if (next.size > MAX_UPLOAD_BYTES) {
      setError("Files must be 25 MB or smaller.");
      return;
    }
    setFile(next);
    setError("");
    if (settings.autoScanOnUpload) void scan(next);
    else {
      setTitle(title || next.name.replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " "));
    }
  };

  const save = async () => {
    if (!title.trim()) {
      setError("Give this document a title.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const now = new Date().toISOString();
      const record: DocumentRecord = {
        id: editing?.id ?? uid(),
        title: title.trim(),
        category,
        fileName: file?.name ?? editing?.fileName ?? "document",
        mimeType: file?.type ?? editing?.mimeType ?? "application/octet-stream",
        sizeBytes: file?.size ?? editing?.sizeBytes ?? 0,
        blobId: editing?.blobId ?? null,
        extractedText: text,
        issuer: issuer.trim() || null,
        issuedOn: fromDateInput(issuedOn) || null,
        expiresOn: fromDateInput(expiresOn) || null,
        amountCents: parseAmountToCents(amount),
        currency: settings.currency,
        notes: notes.trim(),
        tags: tags
          .split(",")
          .map((tag) => tag.trim())
          .filter(Boolean),
        reviewState: analysis
          ? "confirmed"
          : editing
            ? editing.reviewState
            : "confirmed",
        encrypted: editing?.encrypted ?? false,
        createdAt: editing?.createdAt ?? now,
        updatedAt: now,
      };
      await store.saveDocument(record, file);
      if (makeReminder && record.expiresOn) {
        await store.saveReminder({
          id: uid(),
          title: `${record.title} expires`,
          notes: "Created from a document expiry date.",
          dueAt: fromDateInput(expiresOn, "09:00") || record.expiresOn,
          recurrence: "none",
          intervalDays: null,
          status: "pending",
          priority: "high",
          leadDays: 14,
          linkType: "document",
          linkId: record.id,
          snoozedUntil: null,
          completedAt: null,
          createdAt: now,
          updatedAt: now,
        });
      }
      store.toast(editing ? "Document updated." : "Document saved to your vault.");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the document.");
    } finally {
      setBusy(false);
    }
  };

  const confidence = analysis ? Math.round(analysis.fields.confidence * 100) : null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? "Edit document" : "Add a document"}
      description={
        editing
          ? "Update details or attach a replacement file. The original is kept until you save."
          : "Text is read on this device. Check every suggested field before saving."
      }
      size="lg"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={save}>
            <Check className="size-4" />
            {editing ? "Save changes" : "Save document"}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            onFile(event.dataTransfer.files?.[0]);
          }}
          className="rounded-lg border border-dashed border-line-strong bg-canvas px-4 py-5 text-center"
        >
          <input
            ref={fileInput}
            type="file"
            className="sr-only"
            accept=".pdf,image/*,.txt,.md,.csv"
            onChange={(event) => onFile(event.target.files?.[0])}
          />
          {file ? (
            <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-2 text-sm">
              <span className="flex size-8 items-center justify-center rounded-md border border-line bg-surface text-muted">
                {file.type.startsWith("image/") ? (
                  <ImageIcon className="size-4" />
                ) : (
                  <FileText className="size-4" />
                )}
              </span>
              <span className="max-w-xs truncate font-medium">{file.name}</span>
              <span className="text-xs text-faint">{formatBytes(file.size)}</span>
              <div className="flex gap-1">
                <Button size="sm" variant="ghost" onClick={() => fileInput.current?.click()}>
                  Replace
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void scan(file)}
                  disabled={busy}
                >
                  <RefreshCw className="size-3.5" /> Re-scan
                </Button>
              </div>
            </div>
          ) : (
            <>
              <UploadCloud className="mx-auto mb-2 size-5 text-faint" />
              <p className="text-sm font-medium">
                {editing ? "Attach a replacement file" : "Drop a file here, or choose one"}
              </p>
              <p className="mt-0.5 text-xs text-faint">PDF, images or text · up to 25 MB</p>
              <Button size="sm" className="mt-3" onClick={() => fileInput.current?.click()}>
                Choose file
              </Button>
            </>
          )}
        </div>

        {progress ? (
          <div>
            <div className="mb-1 flex justify-between text-xs text-muted">
              <span>{progress.label}</span>
              <span>{Math.round(progress.value * 100)}%</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-line">
              <div className="h-full bg-brand transition-[width]" style={{ width: `${progress.value * 100}%` }} />
            </div>
            <p className="mt-1.5 text-2xs text-faint">
              OCR runs locally; the first scan loads a language model and may take a moment.
            </p>
          </div>
        ) : null}

        {analysis ? (
          <div className="rounded-md border border-line bg-canvas px-3.5 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={confidence && confidence >= 70 ? "success" : "warning"}>
                <Sparkles className="size-3" /> {confidence}% confidence
              </Badge>
              <span className="text-xs text-muted">
                Suggested {analysis.category}. On-device suggestions — confirm before saving.
              </span>
            </div>
            {analysis.fields.signals.length ? (
              <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-2xs text-faint">
                {analysis.fields.signals.map((signal) => (
                  <li key={signal} className="flex items-center gap-1">
                    <span className="size-1 rounded-full bg-faint" /> {signal}
                  </li>
                ))}
              </ul>
            ) : null}
            {text ? (
              <div className="mt-2">
                <button
                  onClick={() => setShowText((v) => !v)}
                  className="text-xs font-medium text-brand hover:underline"
                >
                  {showText ? "Hide extracted text" : "Show extracted text"}
                </button>
                {showText ? (
                  <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded border border-line bg-surface p-2 text-2xs leading-5 text-muted">
                    {text.slice(0, 4000)}
                  </pre>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Title" htmlFor="doc-title" required className="sm:col-span-2">
            <Input
              id="doc-title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="e.g. Home insurance policy"
            />
          </Field>
          <Field label="Category" htmlFor="doc-category">
            <Select
              id="doc-category"
              value={category}
              onChange={(event) => setCategory(event.target.value as DocumentCategory)}
            >
              {CATEGORIES.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Issuer" htmlFor="doc-issuer" hint="Bank, shop, utility or authority">
            <Input
              id="doc-issuer"
              value={issuer}
              onChange={(event) => setIssuer(event.target.value)}
              placeholder="e.g. Northwind Power"
            />
          </Field>
          <Field label="Issued on" htmlFor="doc-issued">
            <Input
              id="doc-issued"
              type="date"
              value={issuedOn}
              onChange={(event) => setIssuedOn(event.target.value)}
            />
          </Field>
          <Field label="Expires on" htmlFor="doc-expires" hint="Used for expiry reminders">
            <Input
              id="doc-expires"
              type="date"
              value={expiresOn}
              onChange={(event) => setExpiresOn(event.target.value)}
            />
          </Field>
          <Field label="Amount" htmlFor="doc-amount" hint={`In ${settings.currency}`}>
            <Input
              id="doc-amount"
              inputMode="decimal"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              placeholder="0.00"
            />
          </Field>
          <Field label="Tags" htmlFor="doc-tags" hint="Comma separated">
            <Input
              id="doc-tags"
              value={tags}
              onChange={(event) => setTags(event.target.value)}
              placeholder="utilities, 2026"
            />
          </Field>
          <Field label="Notes" htmlFor="doc-notes" className="sm:col-span-2">
            <Textarea
              id="doc-notes"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="Anything you want to remember about this document"
            />
          </Field>
        </div>

        {expiresOn ? (
          <Checkbox
            label="Remind me 14 days before this expires"
            description="Creates a one-time reminder linked to this document."
            checked={makeReminder}
            onChange={setMakeReminder}
          />
        ) : null}

        {error ? (
          <p className="flex items-start gap-2 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger" role="alert">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" />
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
