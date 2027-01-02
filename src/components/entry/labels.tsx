import { UntilEnd } from "@/components/entry/until-end";
import { endLabel } from "@/lib/announced-end";
import { FREE_TIER_TYPE_LABELS, OVERAGE_RISK_LABELS } from "@/lib/content";
import { formatDay, formatMonth } from "@/lib/format";
import type { Freshness } from "@/lib/freshness";
import { planDetail, type PlanFacts } from "@/lib/plan-type";
import type { ChangelogKind, EntryStatus, OverageRisk, PolicyConfirmation } from "@/types/content";

const RISK_CLASS: Record<OverageRisk, string> = {
  none: "bg-risk-none-bg text-risk-none",
  low: "bg-risk-low-bg text-risk-low",
  medium: "bg-risk-med-bg text-risk-med",
  high: "bg-risk-high-bg text-risk-high",
};

export function RiskPill({ risk, withLabel = true }: { risk: OverageRisk; withLabel?: boolean }) {
  return (
    <span className={`pill ${RISK_CLASS[risk]}`}>
      {withLabel ? <span className="sr-only">Billing risk: </span> : null}
      {OVERAGE_RISK_LABELS[risk]}
    </span>
  );
}

/** An announced end replaces "Changed", because it matters more to someone choosing a service. */
export function StatusPill({ status, ends }: { status: EntryStatus; ends?: string | null }) {
  if (status === "ended") return <span className={`pill ${RISK_CLASS.high}`}>Ended</span>;
  if (ends) {
    return (
      <span className={`pill ${RISK_CLASS.high}`}>
        <UntilEnd ends={ends} before={endLabel(ends)} after={endLabel(ends, true)} />
      </span>
    );
  }
  return status === "changed" ? <span className={`pill ${RISK_CLASS.medium}`}>Changed</span> : null;
}

const CHANGE_CLASS: Record<ChangelogKind, string> = {
  ended: RISK_CLASS.high,
  removed: RISK_CLASS.high,
  changed: RISK_CLASS.medium,
  new: RISK_CLASS.low,
};
const CHANGE_TEXT: Record<ChangelogKind, string> = { ended: "Ended", removed: "Removed", changed: "Changed", new: "New" };

export function ChangePill({ kind }: { kind: ChangelogKind }) {
  return <span className={`pill ${CHANGE_CLASS[kind]}`}>{CHANGE_TEXT[kind]}</span>;
}

/**
 * How the free offer works, and below it what runs out: "Always free / Monthly quota", "Trial / 14 days".
 * Offers that end take the warning color, like a required card. In a narrow list both parts share a line.
 */
export function PlanLabel({ facts }: { facts: PlanFacts }) {
  const detail = planDetail(facts);
  return (
    <span className="text-[13px]">
      <span className={facts.plan === "always-free" ? "text-ink" : "font-medium text-risk-med"}>{FREE_TIER_TYPE_LABELS[facts.plan]}</span>
      {detail ? (
        <>
          <span aria-hidden className="text-ink-3 wide:hidden">
            {" · "}
          </span>
          <span className="text-ink-2 wide:block wide:text-[12px]">{detail}</span>
        </>
      ) : null}
    </span>
  );
}

/** Says what is not confirmed where no column header does: visible in a narrow list, for screen readers in a wide one. */
function Unconfirmed({ policy }: { policy: "Card" | "Cap" }) {
  return (
    <>
      <span className="wide:sr-only">{policy}: </span>Not confirmed
    </>
  );
}

export function CardLabel({ card }: { card: PolicyConfirmation }) {
  if (card === "unknown") {
    return (
      <span className="text-[13px] text-ink-3" title="Card requirement not confirmed">
        <Unconfirmed policy="Card" />
      </span>
    );
  }
  return card ? (
    <span className="text-[13px] font-medium text-risk-med">Card</span>
  ) : (
    <span className="text-[13px] text-ink-2">No card</span>
  );
}

/**
 * Whether the free amount is a hard cap (service stops), matching the entry page's "Hard cap: Yes/No" row.
 * The absence of a hard cap does not establish continued service or billing; the risk pill covers billing.
 */
export function CapLabel({ cap }: { cap: PolicyConfirmation }) {
  if (cap === "unknown") {
    return (
      <span className="block text-[12px] text-ink-3" title="Cap policy not confirmed">
        <Unconfirmed policy="Cap" />
      </span>
    );
  }
  return <span className={`block text-[12px] ${cap ? "text-ink-2" : "text-ink-3"}`}>{cap ? "Hard cap" : "No hard cap"}</span>;
}

const BASE = "whitespace-nowrap font-mono text-xs font-medium";
const DASHED = "border-b border-dashed pb-px";

export function FreshnessLabel({ freshness }: { freshness: Freshness }) {
  switch (freshness.state) {
    case "unconfirmed":
      return (
        <span className="inline-flex flex-col align-top font-mono text-xs text-warn">
          <time dateTime={freshness.attempted}>{formatDay(freshness.attempted)}</time>
          <span>Unconfirmed</span>
        </span>
      );
    case "checked":
      return (
        <span className={`${BASE} text-risk-none`} title="Checked against the official pricing page">
          ✓ {formatDay(freshness.date)}
        </span>
      );
    case "stale":
      return (
        <span className={`${BASE} ${DASHED} border-warn text-warn`} title="Checked more than 3 months ago">
          {formatMonth(freshness.date)}
        </span>
      );
    case "imported":
      return (
        <span className={`${BASE} ${DASHED} border-ink-3 text-ink-3`} title="Data from about this month. Not re-checked since.">
          {formatMonth(freshness.date)}
        </span>
      );
    case "ended":
      return <span className={`${BASE} text-ink-3`}>{freshness.date ? `✓ ${formatDay(freshness.date)}` : "Ended"}</span>;
  }
}
