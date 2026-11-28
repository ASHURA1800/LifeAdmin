import { KeyRound, Lock, ShieldCheck, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { passphraseScore } from "../lib/crypto";
import { store, useLifeAdmin } from "../lib/store";
import { Button, Field, Input, Modal, Progress } from "./ui";

function Strength({ passphrase }: { passphrase: string }) {
  const strength = passphraseScore(passphrase);
  if (!passphrase) return null;
  return (
    <div className="flex items-center gap-2">
      <Progress
        value={(strength.score / 5) * 100}
        tone={strength.score < 2 ? "danger" : strength.score < 4 ? "warning" : "brand"}
      />
      <span className="w-20 shrink-0 text-2xs text-faint">{strength.label}</span>
    </div>
  );
}

export function EnableEncryptionDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [passphrase, setPassphrase] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setPassphrase("");
      setConfirm("");
      setError("");
      setBusy(false);
    }
  }, [open]);

  const submit = async () => {
    if (passphrase.length < 8) {
      setError("Use at least 8 characters.");
      return;
    }
    if (passphrase !== confirm) {
      setError("The passphrases do not match.");
      return;
    }
    setBusy(true);
    try {
      await store.enableEncryption(passphrase);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not enable encryption.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Encrypt your vault"
      description="Vault records and their attached files are encrypted with AES-256 on this device."
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={submit}>
            <Lock className="size-4" /> Turn on encryption
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Passphrase" htmlFor="enc-pass" hint="At least 8 characters">
          <Input
            id="enc-pass"
            type="password"
            autoComplete="new-password"
            value={passphrase}
            onChange={(event) => setPassphrase(event.target.value)}
          />
        </Field>
        <Strength passphrase={passphrase} />
        <Field label="Confirm passphrase" htmlFor="enc-pass2">
          <Input
            id="enc-pass2"
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
          />
        </Field>
        <p className="flex items-start gap-2 rounded-md border border-warning/30 bg-warning-soft px-3 py-2 text-xs leading-5 text-warning">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          There is no recovery. If you forget this passphrase, encrypted vault records cannot be read.
        </p>
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

export function ChangePassphraseDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setCurrent("");
      setNext("");
      setConfirm("");
      setError("");
      setBusy(false);
    }
  }, [open]);

  const submit = async () => {
    if (next.length < 8) {
      setError("The new passphrase must be at least 8 characters.");
      return;
    }
    if (next !== confirm) {
      setError("The new passphrases do not match.");
      return;
    }
    setBusy(true);
    try {
      await store.changePassphrase(current, next);
      store.toast("Passphrase changed.");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not change the passphrase.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Change vault passphrase"
      description="Existing encrypted records are re-encrypted with the new key."
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={submit}>
            Update passphrase
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Current passphrase" htmlFor="chg-current">
          <Input
            id="chg-current"
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(event) => setCurrent(event.target.value)}
          />
        </Field>
        <Field label="New passphrase" htmlFor="chg-next">
          <Input
            id="chg-next"
            type="password"
            autoComplete="new-password"
            value={next}
            onChange={(event) => setNext(event.target.value)}
          />
        </Field>
        <Strength passphrase={next} />
        <Field label="Confirm new passphrase" htmlFor="chg-confirm">
          <Input
            id="chg-confirm"
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
          />
        </Field>
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

export function DisableEncryptionDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [passphrase, setPassphrase] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setPassphrase("");
      setError("");
      setBusy(false);
    }
  }, [open]);

  const submit = async () => {
    setBusy(true);
    try {
      await store.disableEncryption(passphrase);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove encryption.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Remove encryption?"
      description="Records and files will be stored without encryption on this device."
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Keep encryption</Button>
          <Button variant="danger" loading={busy} onClick={submit}>
            Remove encryption
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="rounded-md border border-warning/30 bg-warning-soft px-3 py-2 text-xs leading-5 text-warning">
          Only do this on a device you trust and protect with a screen lock and disk encryption.
        </p>
        <Field label="Passphrase" htmlFor="dis-pass">
          <Input
            id="dis-pass"
            type="password"
            autoComplete="current-password"
            value={passphrase}
            onChange={(event) => setPassphrase(event.target.value)}
          />
        </Field>
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}

export function VaultUnlockCard() {
  const { settings } = useLifeAdmin();
  const [passphrase, setPassphrase] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      await store.unlock(passphrase);
      setPassphrase("");
      store.toast("Vault unlocked.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not unlock the vault.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card mx-auto max-w-md px-6 py-8">
      <span className="mx-auto flex size-11 items-center justify-center rounded-lg bg-brand-soft text-brand">
        <Lock className="size-5" />
      </span>
      <h2 className="mt-4 text-center text-lg font-semibold">Your vault is locked</h2>
      <p className="mt-1 text-center text-sm text-muted">
        Enter your passphrase to read encrypted records and open attached files.
      </p>
      <form
        className="mt-5 space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Field label="Passphrase" htmlFor="unlock-pass">
          <Input
            id="unlock-pass"
            type="password"
            autoComplete="current-password"
            value={passphrase}
            onChange={(event) => setPassphrase(event.target.value)}
            autoFocus
          />
        </Field>
        {error ? (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <Button type="submit" variant="primary" className="w-full" loading={busy}>
          <KeyRound className="size-4" /> Unlock vault
        </Button>
      </form>
      <p className="mt-4 flex items-start gap-1.5 text-2xs leading-5 text-faint">
        <ShieldCheck className="mt-0.5 size-3.5 shrink-0" />
        The vault locks automatically after {settings.lockTimeoutMinutes} minutes of inactivity. There is no
        passphrase recovery.
      </p>
    </div>
  );
}
