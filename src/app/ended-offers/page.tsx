import type { Metadata } from "next";
import Link from "next/link";

import { PageHeader } from "@/components/site/page-header";
import { HIDE_UNREACHABLE_AFTER_DAYS, unreachableSince } from "@/lib/availability";
import { DOMAIN_LABELS } from "@/lib/content";
import { getEndedEntries, getUnreachableEntries } from "@/lib/content.server";
import { formatDay } from "@/lib/format";
import { pendingCheck } from "@/lib/freshness";
import { pageUrl } from "@/lib/metadata";
import type { AtlasEntry } from "@/types/content";

const TITLE = "Ended offers";
const DESCRIPTION = "Former free tiers kept here as a record of what changed. Each listing includes its history and sources.";
const UNREACHABLE_TITLE = "Currently unreachable";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  robots: { index: false, follow: true },
  ...pageUrl("/ended-offers/"),
};

type Row = { entry: AtlasEntry; date: string; note: string };

const newestFirst = (a: Row, b: Row) => b.date.localeCompare(a.date) || a.entry.title.localeCompare(b.entry.title);

function OfferList({ label, rows, className }: { label: string; rows: Row[]; className: string }) {
  return (
    <ul aria-label={label} className={`${className} divide-y divide-line rounded-2xl border border-line bg-surface`}>
      {rows.map(({ entry, date, note }) => (
        <li key={entry.id} className="grid gap-1 px-4 py-4 sm:grid-cols-[110px_1fr] sm:gap-x-3 sm:px-5">
          <time dateTime={date} className="font-mono text-xs font-medium leading-7 text-ink-3">
            {formatDay(date)}
          </time>
          <div>
            <Link href={entry.url} className="text-[15.5px] font-semibold hover:underline">
              {entry.title}
            </Link>
            <p className="mt-0.5 text-[14px] leading-relaxed text-ink-2">{note}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}

export default async function EndedOffersPage() {
  const rows = (await getEndedEntries())
    .map((entry) => {
      const change = entry.changes.find(({ kind }) => kind === "ended");
      return {
        entry,
        date: change?.date ?? entry.lastUpdated,
        note: change?.note ?? entry.answer,
      };
    })
    .sort(newestFirst);
  const unreachable = (await getUnreachableEntries())
    .flatMap((entry): Row[] => {
      const since = unreachableSince(entry);
      const attempt = pendingCheck(entry);
      const checked = attempt ? ` · Checked ${formatDay(attempt)}, unconfirmed` : "";
      return since ? [{ entry, date: since, note: `${entry.provider} · ${DOMAIN_LABELS[entry.domain]}${checked}` }] : [];
    })
    .sort(newestFirst);

  return (
    <div className="max-w-3xl">
      <PageHeader
        crumbs={[{ href: "/changelog/", label: "Changelog" }]}
        current={TITLE}
        title={TITLE}
        lede={DESCRIPTION}
      />
      {rows.length > 0 ? (
        <OfferList label={TITLE} rows={rows} className="mt-8" />
      ) : (
        <p className="mt-8 text-sm text-ink-3">No ended offers have been recorded yet.</p>
      )}
      {unreachable.length > 0 ? (
        <section aria-labelledby="unreachable-title" className="mt-12">
          <h2 id="unreachable-title" className="section-title">
            {UNREACHABLE_TITLE}
          </h2>
          <p className="mt-2 max-w-[68ch] text-[14.5px] leading-relaxed text-ink-2">
            Each provider&apos;s site has been down for {HIDE_UNREACHABLE_AFTER_DAYS} days or more, so the limits cannot be confirmed. These
            entries are left out of the catalog until the site is back. The date is the first day the site was found down.
          </p>
          <OfferList label={UNREACHABLE_TITLE} rows={unreachable} className="mt-5" />
        </section>
      ) : null}
    </div>
  );
}
