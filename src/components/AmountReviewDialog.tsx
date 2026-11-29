import { ArrowRight } from "lucide-react";
import { useState } from "react";
import type { AmountCandidate } from "../lib/amounts";
import { money } from "../lib/format";
import { store, useLifeAdmin } from "../lib/store";
import { Button, Modal } from "./ui";

/**
 * Review screen for amounts saved before the decimal parsing fix.
 *
 * Every row is a suggestion, never an automatic change: the stored cents cannot prove that an
 * amount was inflated, so a legitimate whole-dollar entry can look exactly like a broken one.
 */
export function AmountReviewDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const state = useLifeAdmin();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const candidates = state.amountCandidates;

  // Kept rows are remembered on disk, so a legitimate round amount is asked about once, not forever.
  const visible = candidates.filter((candidate) => !state.dismissedAmounts.includes(candidate.key));

  const accept = async (candidate: AmountCandidate) => {
    setBusyKey(candidate.key);
    try {
      await store.applyAmountCorrection({
        entity: candidate.entity,
        id: candidate.id,
        paymentId: candidate.paymentId,
        suggestedCents: candidate.suggestedCents,
      });
    } catch (error) {
      store.toast(error instanceof Error ? error.message : "Could not correct that amount.", "error");
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Review amounts"
      description="Possible 100× inflation in records saved before the decimal fix."
      size="md"
      footer={<Button onClick={onClose}>Done</Button>}
    >
      {visible.length === 0 ? (
        <div className="rounded-md border border-line bg-canvas px-3.5 py-6 text-center">
          <p className="text-sm font-medium">
            {candidates.length === 0 ? "No amounts need review." : "Everything on this list has been reviewed."}
          </p>
          <p className="mx-auto mt-1 max-w-sm text-xs leading-5 text-faint">
            {candidates.length === 0
              ? "No saved amount ends in .00, so none can be a doubled decimal amount."
              : "Corrections you accepted are already saved."}
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-xs leading-5 text-muted">
            Before the fix, an amount typed with cents was stored 100 times too large. Amounts ending in
            <span className="font-medium"> .00</span> are listed here because a whole-dollar entry looks the
            same. Keep anything that really is a round amount.
          </p>
          <div className="max-h-[55vh] space-y-2 overflow-y-auto pr-1">
            {visible.map((candidate) => (
              <div key={candidate.key} className="rounded-md border border-line px-3.5 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{candidate.title}</p>
                  <p className="mt-0.5 text-2xs text-faint">{candidate.detail}</p>
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                  <span className="text-faint">Saved</span>
                  <span className="font-medium text-danger">{money(candidate.currentCents, candidate.currency)}</span>
                  <ArrowRight className="size-3.5 text-faint" aria-hidden />
                  <span className="text-muted">{money(candidate.suggestedCents, candidate.currency)}</span>
                  <span className="text-faint">if this was a decimal entry</span>
                </div>

                {candidate.hint ? (
                  <p className="mt-1.5 line-clamp-2 text-2xs leading-5 text-faint">
                    In the document: “{candidate.hint}”
                  </p>
                ) : null}

                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="primary"
                    loading={busyKey === candidate.key}
                    onClick={() => void accept(candidate)}
                  >
                    Use {money(candidate.suggestedCents, candidate.currency)}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busyKey === candidate.key}
                    onClick={() => void store.keepAmount(candidate.key)}
                  >
                    Keep {money(candidate.currentCents, candidate.currency)}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </Modal>
  );
}
