import { Copy, Crown, Download, Fingerprint, Link2, QrCode, RefreshCw, ScrollText, Smartphone, Trash2 } from "lucide-react";
import { useState } from "react";
import { AUTH_METHODS } from "../lib/auth-methods";
import { getAuditLog } from "../lib/audit-log";
import { getDeviceLinkManager } from "../lib/device-link";
import { downloadBlob } from "../lib/files";
import { humanDate } from "../lib/format";
import { store, useLifeAdmin } from "../lib/store";
import type { SyncInterval } from "../lib/sync";
import { Badge, Button, ConfirmDialog, Field, Input, Section, Segmented, Switch, Textarea } from "./ui";

function reportError(error: unknown): void {
  store.toast(error instanceof Error ? error.message : "Something went wrong.", "error");
}

/* ------------------------------- Plan ----------------------------------- */

export function PlanSection() {
  const state = useLifeAdmin();
  return (
    <Section title="Plan" description="Unlock encryption, sync scheduling and extra sign-in methods">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 text-sm font-medium">
            <Crown className="size-4 text-muted" /> Pro features
          </p>
          <p className="mt-0.5 text-xs leading-5 text-faint">
            This build has no account or checkout — the switch is a local licence toggle so the gated
            features can be tried. It is not a security boundary.
          </p>
        </div>
        <Switch
          label="Pro features"
          checked={state.paidTier}
          onChange={(value) => {
            if (value) void store.upgradeToPaidTier().catch(reportError);
            else void store.downgradeToFreeTier().catch(reportError);
          }}
        />
      </div>
      <div className="mt-3">
        {state.paidTier ? <Badge tone="success">Pro active</Badge> : <Badge tone="neutral">Free</Badge>}
      </div>
    </Section>
  );
}

/* ------------------------------- Sync ----------------------------------- */

const INTERVAL_OPTIONS: Array<{ value: SyncInterval; label: string }> = [
  { value: "manual", label: "Manual" },
  { value: "15min", label: "15 min" },
  { value: "1hr", label: "Hourly" },
  { value: "1day", label: "Daily" },
];

export function SyncSection() {
  const state = useLifeAdmin();
  return (
    <Section title="Sync schedule" description="How often a local sync pass runs while the app is open">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="flex items-center gap-2 text-sm font-medium">
              <RefreshCw className="size-4 text-muted" /> Automatic sync
            </p>
            <p className="mt-0.5 text-xs leading-5 text-faint">
              {state.paidTier
                ? "Runs on this device only; nothing is uploaded without a backup you create."
                : "Scheduled sync is a Pro feature. Switch it on in the Plan section above."}
            </p>
          </div>
          {state.paidTier ? (
            <Segmented<SyncInterval>
              label="Sync interval"
              value={state.settings.syncInterval}
              onChange={(value) => void store.saveSettings({ syncInterval: value }).catch(reportError)}
              options={INTERVAL_OPTIONS}
            />
          ) : (
            <Badge tone="neutral">Pro</Badge>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          <p className="text-xs text-faint">
            Last sync: {state.lastSyncAt ? humanDate(state.lastSyncAt, true) : "never"}
          </p>
          <Button size="sm" onClick={() => void store.runSyncNow().catch(reportError)}>
            <RefreshCw className="size-3.5" /> Sync now
          </Button>
        </div>
      </div>
    </Section>
  );
}

/* ---------------------------- Device linking ---------------------------- */

export function DeviceLinkSection() {
  const state = useLifeAdmin();
  const [manager] = useState(() => getDeviceLinkManager());
  const [devices, setDevices] = useState(() => manager.getLinkedDevices());
  const [payload, setPayload] = useState("");
  const [code, setCode] = useState("");
  const [scanned, setScanned] = useState("");
  const [scannedCode, setScannedCode] = useState("");

  const refresh = () => setDevices(manager.getLinkedDevices());

  const generate = async () => {
    if (!state.paidTier) {
      store.toast("Device linking requires Pro.", "error");
      return;
    }
    try {
      const next = await manager.generateLinkToken("This device", "desktop");
      const pending = manager.getPendingLinks();
      setPayload(next);
      setCode(pending[pending.length - 1]?.code ?? "");
    } catch (error) {
      reportError(error);
    }
  };

  const accept = async () => {
    if (!state.paidTier) {
      store.toast("Device linking requires Pro.", "error");
      return;
    }
    const device = await manager.acceptLinkToken(scanned.trim(), scannedCode.trim());
    if (!device) {
      store.toast("That link code is invalid, expired or unconfirmed.", "error");
      return;
    }
    setScanned("");
    setScannedCode("");
    refresh();
    getAuditLog().record("device", "linked", { detail: device.name });
    store.toast(`Linked ${device.name}.`);
  };

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      store.toast("Copied.");
    } catch {
      store.toast("Could not copy to the clipboard.", "error");
    }
  };

  return (
    <Section title="Linked devices" description="Pair another device with a link code and confirmation code">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-2 text-sm font-medium">
            <Link2 className="size-4 text-muted" /> {devices.length} linked
          </p>
          <Button size="sm" onClick={() => void generate()}>
            <QrCode className="size-3.5" /> Create link code
          </Button>
        </div>

        {payload ? (
          <div className="space-y-2 rounded-md border border-line bg-canvas p-3">
            <p className="text-xs text-muted">
              On the other device, paste this code and enter the confirmation code{" "}
              <span className="font-mono font-semibold text-ink">{code}</span>.
            </p>
            <Textarea readOnly value={payload} className="font-mono text-2xs" rows={3} aria-label="Device link code" />
            <Button size="sm" variant="ghost" onClick={() => void copy(payload)}>
              <Copy className="size-3.5" /> Copy code
            </Button>
          </div>
        ) : null}

        <div className="space-y-2 border-t border-line pt-3">
          <p className="flex items-center gap-2 text-sm font-medium">
            <Smartphone className="size-4 text-muted" /> Link this device to another
          </p>
          <Field label="Link code from the other device" htmlFor="link-payload">
            <Textarea
              id="link-payload"
              value={scanned}
              onChange={(event) => setScanned(event.target.value)}
              className="font-mono text-2xs"
              rows={2}
              placeholder="Paste the link code"
            />
          </Field>
          <Field label="Confirmation code" htmlFor="link-code" hint="The 6-digit code shown on the other device">
            <Input
              id="link-code"
              value={scannedCode}
              onChange={(event) => setScannedCode(event.target.value)}
              inputMode="numeric"
              maxLength={6}
              className="max-w-[140px] font-mono"
            />
          </Field>
          <Button size="sm" variant="primary" onClick={() => void accept()} disabled={!scanned.trim()}>
            Link device
          </Button>
        </div>

        {devices.length > 0 ? (
          <ul className="divide-y divide-line border-t border-line pt-2">
            {devices.map((device) => (
              <li key={device.id} className="flex items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm">{device.name}</p>
                  <p className="text-2xs text-faint">
                    {device.type} · {device.trustLevel} · linked {humanDate(device.linkedAt, true)}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-danger"
                  onClick={() => {
                    manager.revokeDevice(device.id);
                    refresh();
                    store.toast("Device unlinked.");
                  }}
                >
                  Revoke
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-2xs text-faint">No devices linked yet.</p>
        )}
        {!state.paidTier ? (
          <p className="text-2xs text-faint">QR device linking is a Pro feature; enable it in the Plan section.</p>
        ) : null}
      </div>
    </Section>
  );
}

/* ---------------------------- Sign-in methods --------------------------- */

export function AuthMethodsSection() {
  const state = useLifeAdmin();
  const enabled = new Set(state.settings.enabledAuthMethods);

  const toggle = (id: string, paidOnly: boolean, next: boolean) => {
    if (paidOnly && !state.paidTier) {
      store.toast("That sign-in method requires Pro.", "error");
      return;
    }
    const updated = new Set(enabled);
    if (next) updated.add(id);
    else updated.delete(id);
    if (updated.size === 0) {
      store.toast("Keep at least one sign-in method enabled.", "error");
      return;
    }
    void store.saveSettings({ enabledAuthMethods: [...updated] }).catch(reportError);
  };

  return (
    <Section title="Sign-in methods" description="Ways to unlock the vault">
      <ul className="space-y-3">
        {AUTH_METHODS.map((method) => {
          const locked = method.paidTierOnly && !state.paidTier;
          return (
            <li key={method.method} className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-sm font-medium">
                  {method.method === "biometric" ? (
                    <Fingerprint className="size-4 text-muted" />
                  ) : method.method === "qr-code" ? (
                    <QrCode className="size-4 text-muted" />
                  ) : (
                    <Crown className="size-4 text-muted" />
                  )}
                  {method.displayName}
                  {method.paidTierOnly ? <Badge tone="neutral">Pro</Badge> : null}
                </p>
                <p className="mt-0.5 text-xs leading-5 text-faint">{method.description}</p>
              </div>
              <Switch
                label={method.displayName}
                checked={enabled.has(method.method)}
                disabled={locked}
                onChange={(value) => toggle(method.method, method.paidTierOnly, value)}
              />
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-2xs leading-5 text-faint">
        Adding a method here records the intent. Verification still runs through the vault passphrase
        until each method is wired to its native authenticator.
      </p>
    </Section>
  );
}

/* ------------------------------ Audit log ------------------------------- */

export function AuditLogSection() {
  const log = getAuditLog();
  const [entries, setEntries] = useState(() => log.list());
  const [clearOpen, setClearOpen] = useState(false);

  const download = (contents: string, name: string, type: string) => {
    downloadBlob(new Blob([contents], { type }), name);
  };

  return (
    <Section
      title="Audit log"
      description="Local record of security-relevant events"
      action={
        <Button size="sm" variant="ghost" onClick={() => setEntries(log.list())}>
          Refresh
        </Button>
      }
    >
      <div className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => download(log.exportJSON(), "lifeadmin-audit.json", "application/json")}>
            <Download className="size-3.5" /> Export JSON
          </Button>
          <Button size="sm" onClick={() => download(log.exportCSV(), "lifeadmin-audit.csv", "text/csv")}>
            <Download className="size-3.5" /> Export CSV
          </Button>
          <Button size="sm" variant="ghost" className="text-danger" onClick={() => setClearOpen(true)}>
            <Trash2 className="size-3.5" /> Clear
          </Button>
        </div>
        {entries.length === 0 ? (
          <p className="flex items-center gap-2 text-xs text-faint">
            <ScrollText className="size-4" /> No events recorded yet.
          </p>
        ) : (
          <ul className="max-h-64 divide-y divide-line overflow-y-auto rounded-md border border-line">
            {entries.slice(0, 50).map((entry) => (
              <li key={entry.id} className="flex items-start justify-between gap-3 px-3 py-2 text-xs">
                <div className="min-w-0">
                  <p className="truncate">
                    <span className="font-medium text-ink">{entry.category}</span> · {entry.action}
                    {entry.detail ? <span className="text-faint"> — {entry.detail}</span> : null}
                  </p>
                  <p className="text-2xs text-faint">{humanDate(entry.at, true)}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="text-2xs text-faint">Stored on this device only; newest first, capped at 500 events.</p>
      </div>

      <ConfirmDialog
        open={clearOpen}
        title="Clear the audit log?"
        message="This removes every recorded event from this device. Exported copies are unaffected."
        confirmLabel="Clear log"
        onCancel={() => setClearOpen(false)}
        onConfirm={() => {
          log.clear();
          setEntries([]);
          setClearOpen(false);
        }}
      />
    </Section>
  );
}
