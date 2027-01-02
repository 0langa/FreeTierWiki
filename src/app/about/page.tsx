import type { Metadata } from "next";
import Link from "next/link";

import { FreshnessLabel, PlanLabel, RiskPill, StatusPill } from "@/components/entry/labels";
import { PageHeader } from "@/components/site/page-header";
import { BUILD_NOW } from "@/lib/build-info";
import { REPO_URL } from "@/lib/links";
import { pageUrl } from "@/lib/metadata";

export const metadata: Metadata = {
  title: "How we rate free tiers",
  description: "Learn how FreeTierWiki records free plan limits, card rules, billing risks, and source checks, and how to report outdated information.",
  ...pageUrl("/about/"),
};

// Always in the future, so the example never turns into an "Ended" label.
const EXAMPLE_END = `${BUILD_NOW.getUTCFullYear() + 1}-03-01`;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-line pt-8">
      <h2 className="section-title">{title}</h2>
      <div className="reading mt-4 grid gap-4">{children}</div>
    </section>
  );
}

function Term({ name, children }: { name: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="grid gap-1 sm:grid-cols-[190px_1fr] sm:gap-4">
      <dt className="font-semibold">{name}</dt>
      <dd className="text-ink-2">{children}</dd>
    </div>
  );
}

export default function AboutPage() {
  return (
    <article className="max-w-[70ch]">
      <PageHeader
        title="How we rate free tiers"
        lede="freetier.wiki lists free plans for developers. For each one it shows the limits, the plan type, the card rules, the billing risk, and how fresh that information is."
      />
      <div className="mt-10 grid gap-10">
        <Section title="Billing risk">
          <dl className="grid gap-4">
            <Term name={<RiskPill risk="none" />}>
              The listed free offer has no automatic usage charges. Its usage limits and enforcement are described separately in the entry.
            </Term>
            <Term name={<RiskPill risk="low" />}>Going over is unlikely to cost money, but read the watch-out notes.</Term>
            <Term name={<RiskPill risk="medium" />}>A card is on file and usage above the free amount is billed. Set a spending limit.</Term>
            <Term name={<RiskPill risk="high" />}>No real free plan, or usage is billed from the start.</Term>
          </dl>
        </Section>

        <Section title="Card and cap policies">
          <p>
            “Not confirmed” means the provider does not clearly publish the policy, or its official sources conflict. The entry&apos;s
            watch-out notes explain the specific gap. These entries do not appear in filters for confirmed no-card plans or hard caps.
          </p>
        </Section>

        <Section title="Plan types">
          <dl className="grid gap-4">
            <Term name={<PlanLabel facts={{ plan: "always-free", quota: "none", term: null }} />}>
              No time limit, and no quota to use up. The plan has fixed limits, such as a number of projects, or no published ones.
            </Term>
            <Term name={<PlanLabel facts={{ plan: "always-free", quota: "monthly", term: null }} />}>
              No time limit, but normal use draws down a quota, such as requests or build minutes, that refills on the schedule shown. “Reset
              not confirmed” means the provider does not say when.
            </Term>
            <Term name={<PlanLabel facts={{ plan: "credit", quota: null, term: "$100" }} />}>An amount you get once. It does not refill.</Term>
            <Term name={<PlanLabel facts={{ plan: "trial", quota: null, term: "14 days" }} />}>Free for a number of days, usually to try a paid plan.</Term>
            <Term name={<PlanLabel facts={{ plan: "time-limited", quota: null, term: "12 months" }} />}>
              Free for a set period after sign-up, then it changes. Big clouds offer this to new customers.
            </Term>
          </dl>
          <p>
            “Safest first” lists always-free plans before every offer that ends, including one whose provider has announced a shutdown. Within each group it goes by billing risk, card rule, hard cap,
            and freshness.
          </p>
        </Section>

        <Section title="Changed and ending offers">
          <dl className="grid gap-4">
            <Term name={<StatusPill status="changed" />}>The free offer changed, or we corrected a limit that mattered. The entry says what and when.</Term>
            <Term name={<StatusPill status="changed" ends={EXAMPLE_END} />}>
              The provider has announced that the whole free offer ends, often because the service shuts down. The label shows the day or the
              month, or “Ending soon” while there is no date. Afterwards the entry moves to{" "}
              <Link href="/ended-offers/">Ended offers</Link>.
            </Term>
          </dl>
          <p>When only a part of a free plan ends, the entry keeps its usual label and the watch-out notes give the date.</p>
        </Section>

        <Section title="Freshness labels">
          <dl className="grid gap-4">
            <Term name={<FreshnessLabel freshness={{ state: "checked", date: "2026-09-25" }} />}>
              A date with a check mark is the day the entry was last compared with official sources. The weekly source scanner does not advance this date automatically. If a check is more than 3 months
              older than the site build, it shows as stale.
            </Term>
            <Term name={<FreshnessLabel freshness={{ state: "unconfirmed", attempted: "2026-09-26" }} />}>
              An unconfirmed date shows when we tried to check the offer. The entry keeps its last confirmed date separately.
            </Term>
            <Term name={<FreshnessLabel freshness={{ state: "imported", date: "2024-06-09" }} />}>
              A gray date is when the entry&apos;s data is from (about June 2024). Nobody has re-checked it since. It may be out of date.
            </Term>
          </dl>
          <p>A recent checked date records a source comparison. It does not make an unpublished card or cap policy certain; read the entry&apos;s caveats.</p>
        </Section>

        <Section title="Where the data comes from">
          <p>
            The catalog began with AI-assisted imports dating back to mid-2024. Maintenance compares entries with official pricing pages,
            billing guides, documentation and terms, then records corrections and source dates. Entries without a check mark are starting
            points for research and may be out of date.
          </p>
        </Section>

        <Section title="Report an error">
          <p>
            Every entry has a “Report outdated info” link. It opens a short form on{" "}
            <a href={`${REPO_URL}/issues/new?template=outdated-info.yml`} target="_blank" rel="noopener noreferrer">
              GitHub
            </a>
            . A link to the official pricing page helps most.
          </p>
        </Section>
      </div>
    </article>
  );
}
