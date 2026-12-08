import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { EntryPage } from "@/components/entry/entry-page";
import { JsonLd } from "@/components/site/json-ld";
import { isListed } from "@/lib/availability";
import { BUILD_NOW } from "@/lib/build-info";
import { comparisonsFor } from "@/lib/comparison-view";
import { DOMAIN_LABELS, isContentKind } from "@/lib/content";
import { getAllEntries, getCatalogEntries, getComparisons, getEntryWithBody, getProviderGroups } from "@/lib/content.server";
import { bodyQuestions } from "@/lib/entry-body";
import { entryDescription, entryTitle } from "@/lib/entry-metadata";
import { relatedItems } from "@/lib/entry-view";
import { absoluteUrl } from "@/lib/links";
import { OPEN_GRAPH } from "@/lib/metadata";
import { providerHref } from "@/lib/providers";
import { article, breadcrumbList, WEBSITE_ID } from "@/lib/structured-data";
import type { AtlasEntryWithBody } from "@/types/content";

type Params = Promise<{ kind: string; slug: string[] }>;

/**
 * Breadcrumbs for every entry, and the page with its two dates: the last content change and the last check against
 * official sources. The page carries the "Questions people ask" pairs once the body has them.
 */
function structuredData(entry: AtlasEntryWithBody, provider: string | undefined): object[] {
  const parents = entry.status === "ended"
    ? [{ name: "Ended offers", url: "/ended-offers/" }]
    : [
        { name: "Explore", url: "/explorer/" },
        { name: DOMAIN_LABELS[entry.domain], url: `/category/${entry.domain}/` },
        ...(provider ? [{ name: entry.provider, url: provider }] : []),
      ];
  const crumbs = breadcrumbList([...parents, { name: entry.title, url: entry.url }]);
  // Only the body's own questions go into the FAQ. The one-line intro is the page description, not a question,
  // because 914 bodies already open their FAQ with "Is X free?".
  const questions = bodyQuestions(entry.body.raw);
  const page = {
    "@type": questions.length > 0 ? "FAQPage" : "WebPage",
    "@id": absoluteUrl(entry.url),
    url: absoluteUrl(entry.url),
    name: entryTitle(entry),
    description: entry.answer,
    isPartOf: { "@id": WEBSITE_ID },
    dateModified: entry.lastUpdated,
    ...(entry.lastVerified ? { lastReviewed: entry.lastVerified } : {}),
    ...(questions.length > 0
      ? {
          mainEntity: questions.map(({ question, answer }) => ({
            "@type": "Question",
            name: question,
            acceptedAnswer: { "@type": "Answer", text: answer },
          })),
        }
      : {}),
  };
  // A Service, not a Product: Google's product snippets reject a Product without offers, reviews,
  // or a rating, and the catalog sells nothing.
  const product = {
    "@type": "Service",
    "@id": absoluteUrl(`${entry.url}#product`),
    name: entry.title,
    description: entry.description,
    provider: { "@type": "Organization", name: entry.provider },
    category: DOMAIN_LABELS[entry.domain],
    ...(entry.officialUrl ? { sameAs: entry.officialUrl } : {}),
  };
  // Editorial guides describe a service; the catalog does not sell it. Do not
  // invent prices, offers, ratings, product images, authors or publication dates.
  const guide = {
    ...article(entry.url, `${entry.title} free tier${entry.status === "ended" ? " (ended)" : ": limits and billing"}`, entry.answer, entry.lastUpdated),
    about: { "@id": product["@id"] },
    citation: entry.sourceUrls,
  };
  return [crumbs, page, guide, product];
}

export const dynamicParams = false;

export async function generateStaticParams() {
  return (await getAllEntries()).map((entry) => ({ kind: entry.kind, slug: entry.slug.split("/") }));
}

async function load(params: Params) {
  const { kind, slug } = await params;
  if (!isContentKind(kind)) return undefined;
  return getEntryWithBody(kind, slug.join("/"));
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const entry = await load(params);
  if (!entry) return {};
  const title = entryTitle(entry);
  const description = entryDescription(entry);
  return {
    title: { absolute: title },
    description,
    ...(entry.status === "ended" ? { robots: { index: false, follow: true } } : {}),
    alternates: { canonical: entry.url },
    openGraph: { ...OPEN_GRAPH, type: "article", title, description, url: entry.url, modifiedTime: entry.lastUpdated },
  };
}

export default async function DynamicEntryPage({ params }: { params: Params }) {
  const entry = await load(params);
  if (!entry) notFound();
  const related = relatedItems(entry, await getCatalogEntries(), BUILD_NOW);
  // Comparison tables leave out an entry that is not listed, so its page does not claim a place in them.
  const comparisons = isListed(entry, BUILD_NOW) ? comparisonsFor(entry.id, await getComparisons()) : [];
  const provider = providerHref(entry, await getProviderGroups());
  return (
    <>
      <JsonLd graph={structuredData(entry, provider)} />
      <EntryPage entry={entry} related={related} comparisons={comparisons} providerHref={provider} />
    </>
  );
}
