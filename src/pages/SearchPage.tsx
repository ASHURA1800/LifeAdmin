import {
  Bell,
  CreditCard,
  FileText,
  KeyRound,
  ReceiptText,
  Search,
  SearchX,
  ShieldCheck,
  WifiOff,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Badge, EmptyState, Input, PageHeader } from "../components/ui";
import { relativeDay } from "../lib/format";
import { searchAll } from "../lib/search";
import { useLifeAdmin } from "../lib/store";
import type { SearchHit } from "../lib/types";

const EXAMPLES = [
  "When does my insurance expire?",
  "What payments are due this week?",
  "Find my laptop invoice",
  "Show my subscriptions",
  "Documents expiring next month",
  "Overdue reminders",
];

const ENTITY_META: Record<
  SearchHit["entity"],
  { label: string; icon: typeof FileText; path: string }
> = {
  document: { label: "Documents", icon: FileText, path: "/documents" },
  reminder: { label: "Reminders", icon: Bell, path: "/reminders" },
  subscription: { label: "Subscriptions", icon: CreditCard, path: "/subscriptions" },
  bill: { label: "Bills", icon: ReceiptText, path: "/bills" },
  warranty: { label: "Warranties", icon: ShieldCheck, path: "/warranties" },
  vault: { label: "Personal vault", icon: KeyRound, path: "/vault" },
};

const ORDER: SearchHit["entity"][] = [
  "document",
  "reminder",
  "bill",
  "subscription",
  "warranty",
  "vault",
];

export function SearchPage() {
  const state = useLifeAdmin();
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");

  const results = useMemo(() => searchAll(state, query), [state, query]);
  const grouped = useMemo(() => {
    const map = new Map<SearchHit["entity"], SearchHit[]>();
    for (const hit of results) {
      const list = map.get(hit.entity) ?? [];
      list.push(hit);
      map.set(hit.entity, list);
    }
    return ORDER.filter((entity) => map.has(entity)).map((entity) => ({
      entity,
      hits: map.get(entity) as SearchHit[],
    }));
  }, [results]);

  return (
    <div>
      <PageHeader
        title="Search"
        subtitle="Ask in plain language. Everything is searched on this device — no internet needed."
      />

      <div className="card p-4 sm:p-5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-faint" />
          <Input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="e.g. what payments are due this week?"
            className="h-11 pl-10 text-base"
            aria-label="Search everything"
            autoFocus
          />
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {EXAMPLES.map((example) => (
            <button
              key={example}
              onClick={() => {
                setQuery(example);
                inputRef.current?.focus();
              }}
              className="rounded-full border border-line bg-canvas px-2.5 py-1 text-2xs text-muted transition-colors hover:border-line-strong hover:text-ink"
            >
              {example}
            </button>
          ))}
        </div>
      </div>

      {!query.trim() ? (
        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          <div className="card p-5 lg:col-span-2">
            <h2 className="text-sm font-semibold">What you can ask</h2>
            <ul className="mt-3 space-y-3 text-sm text-muted">
              <li className="flex gap-2.5">
                <Search className="mt-0.5 size-4 shrink-0 text-faint" />
                <span>
                  <span className="text-ink">By meaning and time</span> — “subscriptions renewing this
                  month”, “bills due next week”, “documents expiring in 30 days”.
                </span>
              </li>
              <li className="flex gap-2.5">
                <FileText className="mt-0.5 size-4 shrink-0 text-faint" />
                <span>
                  <span className="text-ink">By text inside documents</span> — search extracted PDF and OCR
                  text, issuer names, tags and notes.
                </span>
              </li>
              <li className="flex gap-2.5">
                <WifiOff className="mt-0.5 size-4 shrink-0 text-faint" />
                <span>
                  <span className="text-ink">Completely offline</span> — no query leaves this device, and no
                  AI service is required.
                </span>
              </li>
            </ul>
          </div>
          <div className="card p-5">
            <h2 className="text-sm font-semibold">Indexed on this device</h2>
            <dl className="mt-3 space-y-2 text-sm">
              <Row label="Documents" value={state.documents.length} />
              <Row label="Reminders" value={state.reminders.length} />
              <Row label="Bills" value={state.bills.length} />
              <Row label="Subscriptions" value={state.subscriptions.length} />
              <Row label="Warranties" value={state.warranties.length} />
              <Row label="Vault records" value={state.vault.length} />
            </dl>
          </div>
        </div>
      ) : results.length === 0 ? (
        <div className="card mt-4">
          <EmptyState
            icon={<SearchX className="size-5" />}
            title="Nothing matched"
            description="Try a provider name, a document type, or a time phrase like “next month”."
          />
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          <p className="text-xs text-muted">
            <span className="font-medium text-ink">{results.length}</span> result
            {results.length === 1 ? "" : "s"} · sorted by relevance and date
          </p>
          {grouped.map(({ entity, hits }) => {
            const meta = ENTITY_META[entity];
            const Icon = meta.icon;
            return (
              <section key={entity} className="card overflow-hidden">
                <div className="flex items-center gap-2 border-b border-line px-4 py-2.5 sm:px-5">
                  <Icon className="size-4 text-muted" />
                  <h2 className="text-sm font-semibold">{meta.label}</h2>
                  <Badge tone="neutral">{hits.length}</Badge>
                  <button
                    onClick={() => navigate(meta.path)}
                    className="ml-auto text-2xs font-medium text-brand hover:underline"
                  >
                    Open {meta.label.toLowerCase()}
                  </button>
                </div>
                <ul className="divide-y divide-line">
                  {hits.map((hit) => (
                    <li key={`${hit.entity}-${hit.id}`}>
                      <button
                        onClick={() => navigate(meta.path)}
                        className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-canvas sm:px-5"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{hit.title}</span>
                          <span className="mt-0.5 block truncate text-xs text-faint">{hit.subtitle}</span>
                          {hit.snippet ? (
                            <span className="mt-1 line-clamp-2 block text-2xs leading-5 text-muted">
                              {hit.snippet}
                            </span>
                          ) : null}
                        </span>
                        {hit.date ? (
                          <span className="shrink-0 text-2xs text-faint">{relativeDay(hit.date)}</span>
                        ) : null}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-center justify-between">
      <dt className="text-muted">{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}
