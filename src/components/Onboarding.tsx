import { Bell, Check, CloudOff, KeyRound, Lock, ShieldCheck, Sparkles, Wallet } from "lucide-react";
import { useState } from "react";
import { CURRENCIES } from "../lib/format";
import { passphraseScore } from "../lib/crypto";
import { requestNotificationPermission } from "../lib/notify";
import { store, useLifeAdmin } from "../lib/store";
import { Badge, Button, Field, Input, Progress, Select, Switch } from "./ui";

export function Onboarding() {
  const { settings } = useLifeAdmin();
  const [step, setStep] = useState(0);
  const [name, setName] = useState(settings.displayName);
  const [currency, setCurrency] = useState(settings.currency);
  const [notifications, setNotifications] = useState(settings.notificationsEnabled);
  const [encrypt, setEncrypt] = useState(false);
  const [passphrase, setPassphrase] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const strength = passphraseScore(passphrase);

  const finish = async () => {
    setError("");
    if (encrypt) {
      if (passphrase.length < 8) {
        setError("Use at least 8 characters for the vault passphrase.");
        return;
      }
      if (passphrase !== confirm) {
        setError("The passphrases do not match.");
        return;
      }
    }
    setBusy(true);
    try {
      if (encrypt) await store.enableEncryption(passphrase);
      if (notifications) {
        const granted = await requestNotificationPermission();
        if (!granted) store.toast("Notifications were not enabled by the system.", "info");
      }
      await store.saveSettings({
        onboarded: true,
        displayName: name.trim(),
        currency,
        notificationsEnabled: notifications,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  const skip = () => void store.saveSettings({ onboarded: true });

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-canvas"
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-title"
    >
      <div className="mx-auto flex min-h-full w-full max-w-xl flex-col justify-center px-5 py-10">
        <div className="mb-6 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="flex size-9 items-center justify-center rounded-[10px] bg-brand text-white dark:text-[#14141a]">
              <svg viewBox="0 0 24 24" className="size-5" fill="none" aria-hidden>
                <path d="M7 17V7.5h2.6v7.4H16V17H7z" fill="currentColor" />
                <circle cx="16.4" cy="8.6" r="1.9" fill="currentColor" opacity="0.8" />
              </svg>
            </span>
            <div className="leading-tight">
              <p className="font-semibold">LifeAdmin</p>
              <p className="text-2xs text-faint">Setup · {step + 1} of 3</p>
            </div>
          </div>
          <Button variant="ghost" size="sm" onClick={skip}>
            Skip setup
          </Button>
        </div>

        <Progress value={(step / 3) * 100} />

        <div className="card mt-4 px-5 py-6 sm:px-7 sm:py-8">
          {step === 0 ? (
            <div>
              <Badge tone="brand">Offline first · No account required</Badge>
              <h1 id="onboarding-title" className="mt-4 text-2xl leading-tight">
                One quiet place for your life admin
              </h1>
              <p className="mt-2 text-sm leading-6 text-muted">
                Keep documents, reminders, bills, subscriptions and identity records together — private on
                your device, searchable without the internet.
              </p>
              <ul className="mt-6 space-y-4">
                <Feature icon={<Wallet className="size-4" />} title="Know what needs attention">
                  Bills, renewals, warranties and document expiry surfaced before they become urgent.
                </Feature>
                <Feature icon={<Sparkles className="size-4" />} title="Office-work, done for you">
                  Scan a receipt or bill and LifeAdmin suggests the category, dates and amount. You confirm
                  before anything is saved.
                </Feature>
                <Feature icon={<CloudOff className="size-4" />} title="No cloud by default">
                  Nothing is uploaded. You can export an encrypted backup whenever you want one.
                </Feature>
              </ul>
            </div>
          ) : null}

          {step === 1 ? (
            <div>
              <h1 id="onboarding-title" className="text-xl">
                A little about you
              </h1>
              <p className="mt-1 text-sm text-muted">
                These stay on this device and only shape how the app greets you and formats money.
              </p>
              <div className="mt-6 space-y-5">
                <Field label="Your name" htmlFor="onboarding-name" hint="Optional. Used for the greeting only.">
                  <Input
                    id="onboarding-name"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    placeholder="e.g. Anika"
                    autoComplete="given-name"
                  />
                </Field>
                <Field label="Currency" htmlFor="onboarding-currency" hint="Applied to bills, subscriptions and warranties.">
                  <Select id="onboarding-currency" value={currency} onChange={(event) => setCurrency(event.target.value)}>
                    {CURRENCIES.map((code) => (
                      <option key={code} value={code}>
                        {code}
                      </option>
                    ))}
                  </Select>
                </Field>
                <div className="rounded-md border border-line bg-canvas px-3.5 py-3 text-xs leading-5 text-muted">
                  <p className="flex items-center gap-1.5 font-medium text-ink">
                    <Check className="size-3.5 text-success" /> Stored locally
                  </p>
                  Your records live in this device’s application storage. LifeAdmin works with no network
                  connection and no sign-in.
                </div>
              </div>
            </div>
          ) : null}

          {step === 2 ? (
            <div>
              <h1 id="onboarding-title" className="text-xl">
                Privacy and reminders
              </h1>
              <p className="mt-1 text-sm text-muted">
                Two optional choices. Both can be changed later in Settings.
              </p>

              <div className="mt-6 space-y-3">
                <div className="rounded-md border border-line px-4 py-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="flex items-center gap-2 text-sm font-medium">
                        <Bell className="size-4 text-muted" /> Reminder notifications
                      </p>
                      <p className="mt-1 text-xs leading-5 text-faint">
                        Show a system notification when a reminder becomes due. LifeAdmin has to be open,
                        or installed and allowed to run in the background.
                      </p>
                    </div>
                    <Switch checked={notifications} onChange={setNotifications} label="Enable notifications" />
                  </div>
                </div>

                <div className="rounded-md border border-line px-4 py-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="flex items-center gap-2 text-sm font-medium">
                        <Lock className="size-4 text-muted" /> Encrypt the personal vault
                      </p>
                      <p className="mt-1 text-xs leading-5 text-faint">
                        Protects vault entries and attached files with AES-256. Your passphrase is never
                        stored and cannot be recovered.
                      </p>
                    </div>
                    <Switch checked={encrypt} onChange={setEncrypt} label="Encrypt vault" />
                  </div>

                  {encrypt ? (
                    <div className="mt-4 grid gap-3 border-t border-line pt-4">
                      <Field label="Vault passphrase" htmlFor="onboarding-pass">
                        <Input
                          id="onboarding-pass"
                          type="password"
                          value={passphrase}
                          onChange={(event) => setPassphrase(event.target.value)}
                          autoComplete="new-password"
                          placeholder="At least 8 characters"
                        />
                      </Field>
                      {passphrase ? (
                        <div className="flex items-center gap-2">
                          <Progress value={(strength.score / 5) * 100} tone={strength.score < 2 ? "danger" : strength.score < 4 ? "warning" : "brand"} />
                          <span className="w-20 shrink-0 text-2xs text-faint">{strength.label}</span>
                        </div>
                      ) : null}
                      <Field label="Confirm passphrase" htmlFor="onboarding-pass2">
                        <Input
                          id="onboarding-pass2"
                          type="password"
                          value={confirm}
                          onChange={(event) => setConfirm(event.target.value)}
                          autoComplete="new-password"
                        />
                      </Field>
                    </div>
                  ) : null}
                </div>

                <div className="rounded-md border border-line bg-canvas px-3.5 py-3 text-xs leading-5 text-muted">
                  <p className="flex items-center gap-1.5 font-medium text-ink">
                    <ShieldCheck className="size-3.5 text-success" /> What leaves this device
                  </p>
                  Nothing, unless you export a backup or choose to share a file. There is no analytics,
                  advertising or remote logging in LifeAdmin.
                </div>
              </div>
            </div>
          ) : null}

          {error ? (
            <p className="mt-4 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger" role="alert">
              {error}
            </p>
          ) : null}

          <div className="mt-7 flex items-center justify-between gap-3">
            <Button variant="ghost" onClick={() => (step === 0 ? skip() : setStep(step - 1))}>
              {step === 0 ? "Not now" : "Back"}
            </Button>
            {step < 2 ? (
              <Button variant="primary" onClick={() => setStep(step + 1)}>
                Continue
              </Button>
            ) : (
              <Button variant="primary" loading={busy} onClick={finish}>
                <KeyRound className="size-4" />
                Start using LifeAdmin
              </Button>
            )}
          </div>
        </div>

        <p className="mt-4 text-center text-2xs text-faint">
          LifeAdmin never cancels subscriptions, pays bills or uploads files on your behalf.
        </p>
      </div>
    </div>
  );
}

function Feature({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md border border-line bg-canvas text-brand">
        {icon}
      </span>
      <div>
        <p className="text-sm font-medium">{title}</p>
        <p className="mt-0.5 text-sm leading-6 text-muted">{children}</p>
      </div>
    </li>
  );
}
