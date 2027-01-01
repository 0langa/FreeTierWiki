import Link from "next/link";

import { CapLabel, CardLabel, FreshnessLabel, PlanLabel, RiskPill, StatusPill } from "@/components/entry/labels";
import { OfferText } from "@/components/entry/offer-text";
import { DOMAIN_LABELS } from "@/lib/content";
import type { ListItem } from "@/lib/entry-view";

const COLS_WITH_CHECK = "wide:grid-cols-[minmax(170px,1fr)_minmax(0,1.9fr)_112px_80px_90px_100px]";
const COLS_NO_CHECK = "wide:grid-cols-[minmax(170px,1fr)_minmax(0,1.9fr)_112px_80px_90px]";
/** Resets a cell's place in the narrow layout, so the wide one puts the cells in columns in source order. */
const COLUMN = "wide:col-auto wide:row-auto wide:mt-0 wide:justify-self-start wide:self-auto";

type EntryListProps = { items: ListItem[]; showChecked?: boolean; showCap?: boolean; label?: string };

/** A table when the list is at least 890px wide (the `wide:` variant), otherwise one compact block per entry. */
export function EntryList({ items, showChecked = true, showCap = false, label = "Free tiers" }: EntryListProps) {
  const cols = showChecked ? COLS_WITH_CHECK : COLS_NO_CHECK;
  return (
    <div
      role="table"
      aria-label={label}
      className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface [container-type:inline-size] [&>*:nth-child(2)]:!border-t-0 wide:[&>*:nth-child(2)]:!border-t"
    >
      <div
        role="row"
        className={`hidden h-10 items-center gap-4 bg-surface-2 px-5 font-mono text-[11px] font-medium uppercase tracking-[0.06em] text-ink-3 wide:grid ${cols}`}
      >
        <span role="columnheader">Free tier</span>
        <span role="columnheader">What you get free</span>
        <span role="columnheader">Plan type</span>
        <span role="columnheader">Risk</span>
        <span role="columnheader">{showCap ? "Card · Cap" : "Card"}</span>
        {showChecked ? <span role="columnheader">Freshness</span> : null}
      </div>
      {items.map((item) => {
        const ended = item.status === "ended";
        return (
          <div
            key={item.id}
            role="row"
            className={`relative grid grid-cols-[minmax(0,1fr)_auto] grid-rows-[auto_1fr] gap-x-3 px-4 py-4 transition-colors hover:bg-surface-2 wide:min-h-[68px] wide:grid-rows-none wide:items-center wide:gap-4 wide:px-5 wide:py-3 ${cols} ${ended ? "opacity-80" : ""}`}
          >
            <div role="cell" className={`col-start-1 row-span-2 row-start-1 min-w-0 ${COLUMN}`}>
              <div className="flex flex-wrap items-center gap-1.5">
                <Link href={item.url} className={`text-[15.5px] font-semibold leading-snug after:absolute after:inset-0 ${ended ? "line-through decoration-1" : ""}`}>
                  {item.title}
                </Link>
                <StatusPill status={item.status} ends={item.ends} />
              </div>
              <div className="mt-0.5 text-[13px] text-ink-3">
                {item.provider} · {DOMAIN_LABELS[item.domain]}
              </div>
            </div>
            <div role="cell" className={`col-span-2 row-start-3 mt-2 line-clamp-2 text-[14px] leading-snug text-ink-2 ${COLUMN}`}>
              {item.offer.length > 0 ? (
                item.offer.map((part, index) => (
                  <span key={index}>
                    {index > 0 ? <span className="text-ink-3"> · </span> : ""}
                    <OfferText text={part} />
                  </span>
                ))
              ) : (
                <span>See the official pricing page</span>
              )}
            </div>
            <div role="cell" className={`col-start-1 row-start-4 mt-2 leading-snug ${COLUMN}`}>
              <PlanLabel facts={item} />
            </div>
            <div role="cell" className={`col-start-2 row-start-1 justify-self-end ${COLUMN}`}>
              <RiskPill risk={item.risk} />
            </div>
            <div role="cell" className={`col-start-2 row-start-2 mt-1 justify-self-end text-right leading-snug wide:text-left ${COLUMN}`}>
              <CardLabel card={item.card} />
              {showCap ? <CapLabel cap={item.cap} /> : null}
            </div>
            {showChecked ? (
              <div role="cell" className={`col-start-2 row-start-4 mt-2 self-end justify-self-end ${COLUMN}`}>
                <FreshnessLabel freshness={item.freshness} />
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
