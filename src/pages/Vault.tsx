import {
  BadgeCheck,
  Car,
  Copy,
  Eye,
  EyeOff,
  FileText,
  GraduationCap,
  HeartPulse,
  IdCard,
  KeyRound,
  Lock,
  MoreHorizontal,
  Pencil,
  Plus,
  SearchX,
  ShieldCheck,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  Badge,
  Button,
  Checkbox,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  Menu,
  Modal,
  PageHeader,
  Select,
  Textarea,
} from "../components/ui";
import {
  ChangePassphraseDialog,
  DisableEncryptionDialog,
  EnableEncryptionDialog,
  VaultUnlockCard,
} from "../components/SecurityDialogs";
import { daysUntil, fromDateInput, relativeDay, toDateInput, uid } from "../lib/format";
import { store, useLifeAdmin } from "../lib/store";
import type { VaultField, VaultItem, VaultKind } from "../lib/types";

const KIND_META: Record<VaultKind, { label: string; icon: typeof IdCard }> = {
  identity: { label: "Identity", icon: IdCard },
  license: { label: "Licence", icon: KeyRound },
  insurance: { label: "Insurance", icon: ShieldCheck },
  education: { label: "Education", icon: GraduationCap },
  vehicle: { label: "Vehicle", icon: Car },
  medical: { label: "Medical", icon: HeartPulse },
  other: { label: "Other", icon: FileText },
};

const KINDS = Object.keys(KIND_META) as VaultKind[];

export function Vault() {
  const state = useLifeAdmin();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [formOpen, setFormOpen] = useState(false);
  const [encryptOpen, setEncryptOpen] = useState(false);
  const [changeOpen, setChangeOpen] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [editing, setEditing] = useState<VaultItem | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (params.get("new")) {
      setEditing(null);
      setFormOpen(true);
      const next = new URLSearchParams(params);
      next.delete("new");
      setParams(next, { replace: true });
    }
  }, [params, setParams]);

  const locked = state.encryptionEnabled && !state.vaultUnlocked;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...state.vault]
      .filter(
        (item) =>
          !q ||
          item.title.toLowerCase().includes(q) ||
          item.holder.toLowerCase().includes(q) ||
          item.issuer.toLowerCase().includes(q) ||
          item.kind.includes(q),
      )
      .sort((a, b) => {
        const ae = a.expiresOn ? new Date(a.expiresOn).getTime() : Number.MAX_SAFE_INTEGER;
        const be = b.expiresOn ? new Date(b.expiresOn).getTime() : Number.MAX_SAFE_INTEGER;
        return ae - be;
      });
  }, [state.vault, query]);

  const selected = state.vault.find((item) => item.id === selectedId) ?? null;
  const linkedDoc = selected?.documentId
    ? state.documents.find((doc) => doc.id === selected.documentId)
    : null;

  return (
    <div>
      <PageHeader
        title="Personal Vault"
        subtitle="Identity, insurance, education and vehicle records — protected and kept offline."
        actions={
          locked ? null : (
            <>
              {state.encryptionEnabled ? (
                <Button onClick={() => store.lock()}>
                  <Lock className="size-4" /> Lock now
                </Button>
              ) : null}
              <Button
                variant="primary"
                onClick={() => {
                  setEditing(null);
                  setFormOpen(true);
                }}
              >
                <Plus className="size-4" /> Add record
              </Button>
            </>
          )
        }
      />

      {!state.encryptionEnabled ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-warning/30 bg-warning-soft px-4 py-3">
          <div>
            <p className="flex items-center gap-2 text-sm font-medium text-warning">
              <ShieldCheck className="size-4" /> Vault encryption is off
            </p>
            <p className="mt-0.5 text-xs leading-5 text-warning/90">
              Vault entries and attached files are stored without encryption. Turn it on to protect them
              with a passphrase.
            </p>
          </div>
          <Button size="sm" variant="secondary" onClick={() => setEncryptOpen(true)}>
            <Lock className="size-3.5" /> Encrypt now
          </Button>
        </div>
      ) : null}

      {state.encryptionEnabled && state.migrationIncomplete ? (
        <div
          className="mb-4 flex flex-wrap items-start justify-between gap-3 rounded-md border border-warning/30 bg-warning-soft px-4 py-3"
          role="status"
        >
          <div>
            <p className="flex items-center gap-2 text-sm font-medium text-warning">
              <TriangleAlert className="size-4" /> Encryption setup is unfinished
            </p>
            <p className="mt-0.5 text-xs leading-5 text-warning/90">
              Some records or attached files are still stored without encryption. Lock and unlock the
              vault, or reload the app, to finish encrypting them.
            </p>
          </div>
        </div>
      ) : null}

      {locked ? (
        <VaultUnlockCard />
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <div className="relative min-w-[220px] flex-1 sm:max-w-sm">
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search your vault"
                aria-label="Search vault"
              />
            </div>
            {state.encryptionEnabled ? (
              <Badge tone="success">
                <BadgeCheck className="size-3" /> {state.vault.length} encrypted{" "}
                {state.vault.length === 1 ? "record" : "records"}
              </Badge>
            ) : (
              <Badge tone="warning">Unencrypted</Badge>
            )}
          </div>

          {state.vault.length === 0 ? (
            <div className="card">
              <EmptyState
                icon={<KeyRound className="size-5" />}
                title="No records in your vault"
                description="Store passport numbers, policy references, licence details or anything you need but rarely have to hand. Add a passphrase first for encryption."
                action={
                  <Button
                    variant="primary"
                    onClick={() => {
                      setEditing(null);
                      setFormOpen(true);
                    }}
                  >
                    <Plus className="size-4" /> Add your first record
                  </Button>
                }
              />
            </div>
          ) : filtered.length === 0 ? (
            <div className="card">
              <EmptyState
                icon={<SearchX className="size-5" />}
                title="No matching records"
                description="Try a different name or kind."
                action={<Button onClick={() => setQuery("")}>Clear search</Button>}
              />
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {filtered.map((item) => {
                const meta = KIND_META[item.kind];
                const Icon = meta.icon;
                const expiryDays = daysUntil(item.expiresOn);
                return (
                  <article key={item.id} className="card p-4 sm:p-5">
                    <div className="flex items-start gap-3">
                      <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-brand-soft text-brand">
                        <Icon className="size-4" />
                      </span>
                      <button onClick={() => setSelectedId(item.id)} className="min-w-0 flex-1 text-left">
                        <p className="truncate text-sm font-semibold">{item.title}</p>
                        <p className="truncate text-xs text-faint">
                          {meta.label}
                          {item.holder ? ` · ${item.holder}` : ""}
                        </p>
                      </button>
                      <Menu
                        trigger={(props) => (
                          <button
                            {...props}
                            aria-label={`Actions for ${item.title}`}
                            className="rounded-md p-1.5 text-faint hover:bg-elevated hover:text-ink"
                          >
                            <MoreHorizontal className="size-4" />
                          </button>
                        )}
                        items={[
                          {
                            label: "View details",
                            icon: <Eye className="size-4" />,
                            onSelect: () => setSelectedId(item.id),
                          },
                          {
                            label: "Edit",
                            icon: <Pencil className="size-4" />,
                            onSelect: () => {
                              setEditing(item);
                              setFormOpen(true);
                            },
                          },
                          {
                            label: "Delete",
                            icon: <Trash2 className="size-4" />,
                            destructive: true,
                            onSelect: () => setDeleteId(item.id),
                          },
                        ]}
                      />
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      {item.expiresOn ? (
                        <Badge
                          tone={
                            expiryDays !== null && expiryDays < 0
                              ? "danger"
                              : expiryDays !== null && expiryDays <= 60
                                ? "warning"
                                : "neutral"
                          }
                        >
                          {expiryDays !== null && expiryDays < 0 ? "Expired" : "Expires"} {relativeDay(item.expiresOn)}
                        </Badge>
                      ) : (
                        <Badge tone="neutral">No expiry</Badge>
                      )}
                      {item.documentId ? (
                        <Badge tone="info">
                          <FileText className="size-3" /> Attached file
                        </Badge>
                      ) : null}
                      {item.issuer ? <span className="text-2xs text-faint">{item.issuer}</span> : null}
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          <div className="mt-5 flex flex-wrap items-center gap-2 rounded-md border border-line bg-surface px-4 py-3">
            <ShieldCheck className="size-4 text-success" />
            <p className="flex-1 text-xs text-muted">
              {state.encryptionEnabled
                ? "Vault records are encrypted with AES-256-GCM. The key exists only while the vault is unlocked."
                : "Set a passphrase to encrypt vault records and attached files."}
            </p>
            {state.encryptionEnabled ? (
              <div className="flex gap-2">
                <Button size="sm" variant="ghost" onClick={() => setChangeOpen(true)}>
                  Change passphrase
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setRemoveOpen(true)}>
                  Remove encryption
                </Button>
              </div>
            ) : (
              <Button size="sm" variant="secondary" onClick={() => setEncryptOpen(true)}>
                <Lock className="size-3.5" /> Set passphrase
              </Button>
            )}
          </div>
        </>
      )}

      <Modal
        open={Boolean(selected)}
        onClose={() => setSelectedId(null)}
        title={selected?.title ?? "Vault record"}
        description={selected ? KIND_META[selected.kind].label : undefined}
        size="md"
        footer={
          selected ? (
            <>
              <Button variant="ghost" onClick={() => setDeleteId(selected.id)}>
                <Trash2 className="size-4" /> Delete
              </Button>
              <div className="flex-1" />
              <Button onClick={() => setSelectedId(null)}>Close</Button>
              <Button
                variant="primary"
                onClick={() => {
                  setEditing(selected);
                  setSelectedId(null);
                  setFormOpen(true);
                }}
              >
                <Pencil className="size-4" /> Edit
              </Button>
            </>
          ) : null
        }
      >
        {selected ? (
          <VaultDetail
            item={selected}
            linkedDocumentTitle={linkedDoc?.title ?? null}
            onOpenDocument={() => navigate("/documents")}
          />
        ) : null}
      </Modal>

      <VaultForm
        open={formOpen}
        editing={editing}
        onClose={() => {
          setFormOpen(false);
          setEditing(null);
        }}
      />

      <EnableEncryptionDialog open={encryptOpen} onClose={() => setEncryptOpen(false)} />
      <ChangePassphraseDialog open={changeOpen} onClose={() => setChangeOpen(false)} />
      <DisableEncryptionDialog open={removeOpen} onClose={() => setRemoveOpen(false)} />

      <ConfirmDialog
        open={Boolean(deleteId)}
        title="Delete this vault record?"
        message="The record will be removed from this device. Any attached document remains in Documents."
        onCancel={() => setDeleteId(null)}
        onConfirm={() => {
          if (deleteId) void store.deleteVaultItem(deleteId);
          setSelectedId(null);
          setDeleteId(null);
        }}
      />
    </div>
  );
}

function VaultDetail({
  item,
  linkedDocumentTitle,
  onOpenDocument,
}: {
  item: VaultItem;
  linkedDocumentTitle: string | null;
  onOpenDocument: () => void;
}) {
  const [revealed, setRevealed] = useState<Set<string>>(new Set());

  const toggle = (key: string) =>
    setRevealed((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const copy = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      store.toast(`${label} copied. Clear your clipboard when done.`, "info");
    } catch {
      store.toast("Clipboard access was blocked by the system.", "error");
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Badge tone="brand">{KIND_META[item.kind].label}</Badge>
        {item.expiresOn ? <Badge tone="warning">Expires {relativeDay(item.expiresOn)}</Badge> : null}
        <Badge tone={item.documentId ? "success" : "neutral"}>
          <Lock className="size-3" /> Local record
        </Badge>
      </div>

      <dl className="grid gap-3 sm:grid-cols-2">
        <Detail label="Holder" value={item.holder} />
        <Detail label="Issuer" value={item.issuer} />
        <Detail label="Issued" value={item.issuedOn ? relativeDay(item.issuedOn) : "—"} />
        <Detail label="Expires" value={item.expiresOn ? relativeDay(item.expiresOn) : "—"} />
      </dl>

      {item.reference ? (
        <div className="rounded-md border border-line bg-canvas px-3.5 py-3">
          <p className="text-2xs font-semibold uppercase tracking-[0.06em] text-faint">Reference number</p>
          <div className="mt-1 flex items-center justify-between gap-3">
            <p className="font-mono text-sm tracking-wider">
              {revealed.has("reference") ? item.reference : "•".repeat(Math.min(18, Math.max(8, item.reference.length)))}
            </p>
            <div className="flex gap-1">
              <Button size="sm" variant="ghost" onClick={() => toggle("reference")}>
                {revealed.has("reference") ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                {revealed.has("reference") ? "Hide" : "Reveal"}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => void copy(item.reference, "Reference")}>
                <Copy className="size-3.5" />
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {item.fields.length ? (
        <div className="space-y-2">
          {item.fields.map((field) => (
            <div key={field.id} className="flex items-start justify-between gap-3 rounded-md border border-line px-3.5 py-2.5">
              <div className="min-w-0">
                <p className="text-2xs font-medium uppercase tracking-[0.05em] text-faint">{field.label}</p>
                <p className="mt-0.5 break-words text-sm">
                  {field.secret && !revealed.has(field.id) ? "••••••••" : field.value || "—"}
                </p>
              </div>
              <div className="flex shrink-0 gap-1">
                {field.secret ? (
                  <Button size="sm" variant="ghost" onClick={() => toggle(field.id)}>
                    {revealed.has(field.id) ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                  </Button>
                ) : null}
                <Button size="sm" variant="ghost" onClick={() => void copy(field.value, field.label)}>
                  <Copy className="size-3.5" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {item.notes ? (
        <div>
          <p className="text-2xs font-semibold uppercase tracking-[0.06em] text-faint">Notes</p>
          <p className="mt-1 whitespace-pre-wrap text-sm">{item.notes}</p>
        </div>
      ) : null}

      {linkedDocumentTitle ? (
        <button
          onClick={onOpenDocument}
          className="flex w-full items-center gap-2 rounded-md border border-line px-3.5 py-2.5 text-left text-sm hover:bg-canvas"
        >
          <FileText className="size-4 text-muted" />
          <span className="flex-1 truncate">{linkedDocumentTitle}</span>
          <span className="text-2xs text-brand">Open in Documents</span>
        </button>
      ) : null}
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-2xs font-medium uppercase tracking-[0.05em] text-faint">{label}</dt>
      <dd className="mt-0.5 text-sm">{value || "—"}</dd>
    </div>
  );
}

function VaultForm({
  open,
  editing,
  onClose,
}: {
  open: boolean;
  editing: VaultItem | null;
  onClose: () => void;
}) {
  const state = useLifeAdmin();
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<VaultKind>("identity");
  const [holder, setHolder] = useState("");
  const [reference, setReference] = useState("");
  const [issuer, setIssuer] = useState("");
  const [issuedOn, setIssuedOn] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const [notes, setNotes] = useState("");
  const [documentId, setDocumentId] = useState("");
  const [fields, setFields] = useState<VaultField[]>([]);
  const [makeReminder, setMakeReminder] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setError("");
    if (editing) {
      setTitle(editing.title);
      setKind(editing.kind);
      setHolder(editing.holder);
      setReference(editing.reference);
      setIssuer(editing.issuer);
      setIssuedOn(toDateInput(editing.issuedOn));
      setExpiresOn(toDateInput(editing.expiresOn));
      setNotes(editing.notes);
      setDocumentId(editing.documentId ?? "");
      setFields(editing.fields);
      setMakeReminder(false);
    } else {
      setTitle("");
      setKind("identity");
      setHolder(state.settings.displayName);
      setReference("");
      setIssuer("");
      setIssuedOn("");
      setExpiresOn("");
      setNotes("");
      setDocumentId("");
      setFields([]);
      setMakeReminder(true);
    }
  }, [open, editing, state.settings.displayName]);

  const save = async () => {
    if (!title.trim()) {
      setError("Give this record a title.");
      return;
    }
    const now = new Date().toISOString();
    const record: VaultItem = {
      id: editing?.id ?? uid(),
      title: title.trim(),
      kind,
      holder: holder.trim(),
      reference: reference.trim(),
      issuer: issuer.trim(),
      issuedOn: fromDateInput(issuedOn) || null,
      expiresOn: fromDateInput(expiresOn) || null,
      notes: notes.trim(),
      fields: fields.filter((field) => field.label.trim() && field.value.trim()),
      documentId: documentId || null,
      createdAt: editing?.createdAt ?? now,
      updatedAt: now,
    };
    await store.saveVaultItem(record);
    if (makeReminder && record.expiresOn) {
      await store.saveReminder({
        id: uid(),
        title: `${record.title} expires`,
        notes: "Created from a personal vault record.",
        dueAt: fromDateInput(expiresOn, "09:00") || record.expiresOn,
        recurrence: "none",
        intervalDays: null,
        status: "pending",
        priority: "high",
        leadDays: 30,
        linkType: "personal",
        linkId: record.id,
        snoozedUntil: null,
        completedAt: null,
        createdAt: now,
        updatedAt: now,
      });
    }
    store.toast(editing ? "Vault record updated." : "Saved to your vault.");
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? "Edit vault record" : "Add a vault record"}
      description={
        state.encryptionEnabled
          ? "This record is encrypted on this device using your vault passphrase."
          : "Encryption is off. Set a passphrase from the vault screen to protect new records."
      }
      size="lg"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save}>
            {editing ? "Save changes" : "Save record"}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Title" htmlFor="vault-title" required className="sm:col-span-2">
          <Input
            id="vault-title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="e.g. Passport"
          />
        </Field>
        <Field label="Kind" htmlFor="vault-kind">
          <Select id="vault-kind" value={kind} onChange={(event) => setKind(event.target.value as VaultKind)}>
            {KINDS.map((value) => (
              <option key={value} value={value}>
                {KIND_META[value].label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Holder" htmlFor="vault-holder">
          <Input
            id="vault-holder"
            value={holder}
            onChange={(event) => setHolder(event.target.value)}
            placeholder="Name on the document"
          />
        </Field>
        <Field label="Reference number" htmlFor="vault-ref">
          <Input
            id="vault-ref"
            value={reference}
            onChange={(event) => setReference(event.target.value)}
            placeholder="Policy, licence or ID number"
          />
        </Field>
        <Field label="Issuer" htmlFor="vault-issuer">
          <Input
            id="vault-issuer"
            value={issuer}
            onChange={(event) => setIssuer(event.target.value)}
            placeholder="Authority or company"
          />
        </Field>
        <Field label="Issued on" htmlFor="vault-issued">
          <Input
            id="vault-issued"
            type="date"
            value={issuedOn}
            onChange={(event) => setIssuedOn(event.target.value)}
          />
        </Field>
        <Field label="Expires on" htmlFor="vault-expires">
          <Input
            id="vault-expires"
            type="date"
            value={expiresOn}
            onChange={(event) => setExpiresOn(event.target.value)}
          />
        </Field>
        <Field label="Attached document" htmlFor="vault-doc" className="sm:col-span-2">
          <Select id="vault-doc" value={documentId} onChange={(event) => setDocumentId(event.target.value)}>
            <option value="">Not attached</option>
            {state.documents.map((doc) => (
              <option key={doc.id} value={doc.id}>
                {doc.title}
              </option>
            ))}
          </Select>
        </Field>

        <div className="sm:col-span-2">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-sm font-medium">Additional fields</p>
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                setFields((current) => [...current, { id: uid(), label: "", value: "", secret: false }])
              }
            >
              <Plus className="size-3.5" /> Add field
            </Button>
          </div>
          {fields.length === 0 ? (
            <p className="rounded-md border border-dashed border-line px-3 py-2.5 text-xs text-faint">
              Add anything you need to look up later — a claims line, a registration office, a blood group.
            </p>
          ) : (
            <div className="space-y-2">
              {fields.map((field, index) => (
                <div key={field.id} className="grid grid-cols-[1fr_1.2fr_auto_auto] items-center gap-2">
                  <Input
                    value={field.label}
                    onChange={(event) =>
                      setFields((current) =>
                        current.map((f, i) => (i === index ? { ...f, label: event.target.value } : f)),
                      )
                    }
                    placeholder="Label"
                    aria-label={`Field ${index + 1} label`}
                  />
                  <Input
                    value={field.value}
                    onChange={(event) =>
                      setFields((current) =>
                        current.map((f, i) => (i === index ? { ...f, value: event.target.value } : f)),
                      )
                    }
                    placeholder="Value"
                    aria-label={`Field ${index + 1} value`}
                    type={field.secret ? "password" : "text"}
                  />
                  <label className="flex items-center gap-1.5 text-2xs text-muted" title="Hide by default">
                    <input
                      type="checkbox"
                      checked={field.secret}
                      onChange={(event) =>
                        setFields((current) =>
                          current.map((f, i) => (i === index ? { ...f, secret: event.target.checked } : f)),
                        )
                      }
                      className="size-3.5 accent-[rgb(var(--brand))]"
                    />
                    <span className="hidden sm:inline">Hide</span>
                  </label>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Remove field ${index + 1}`}
                    onClick={() => setFields((current) => current.filter((_, i) => i !== index))}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>

        <Field label="Notes" htmlFor="vault-notes" className="sm:col-span-2">
          <Textarea
            id="vault-notes"
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="Renewal steps, office hours, where the original is kept…"
          />
        </Field>
      </div>

      {expiresOn ? (
        <div className="mt-4">
          <Checkbox
            label="Remind me 30 days before this expires"
            checked={makeReminder}
            onChange={setMakeReminder}
          />
        </div>
      ) : null}

      {error ? (
        <p className="mt-3 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </Modal>
  );
}
