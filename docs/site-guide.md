# Site guide

## Home and Explorer

The [home page](https://freetier.wiki/) offers search, quick filters, browsing by category, and comparison guides under **Pick by job**. **Most visited** uses the previous 30 days of available Cloudflare entry-view data. When that data is unavailable, **Common first picks** provides a curated starting point. Recent changes to current offers appear near the bottom.

[Explorer](https://freetier.wiki/explorer/) searches the full catalog and filters by plan type, quota reset, category, and billing risk. Search text, filters, and sort order live in the URL, so shared links and the back button preserve the view. Results are paged 50 at a time. **Safest first**, the default order here and on every other list, puts always-free plans before one-time credits, trials, and time-limited offers, then goes by billing risk, card rule, hard cap, and freshness. Category pages offer a narrower list for areas such as hosting, databases, or AI.

## Comparisons

[Comparison pages](https://freetier.wiki/compare/) group options for a particular job, such as free Postgres hosting. Each table uses the catalog entries' allowances, card requirements, billing risks, and freshness labels. The topics and entry references live in `content/comparisons.json`.

## Entry pages

Each entry includes a **Free tier facts** panel with plan type, card requirements, billing risk, and limits. It appears below the title on phones and alongside the entry on desktop. Links lead to official pricing and documentation, related comparisons, and alternatives.

The main sections explain what is included, what happens at the limit, gotchas, alternatives, and common questions. **Good fit** and **Not a fit** summaries help readers narrow their options. Sign-up steps and other entries in the category provide next steps.

## Plan types, freshness, and status

Lists show the plan type next to the offer, with a second line for what runs out.

| Plan type | Second line | Meaning |
| --- | --- | --- |
| Always free | None | No time limit and no quota to use up: fixed limits, such as a number of projects, or no published ones. |
| Always free | Monthly, weekly, daily or hourly quota | No time limit. Normal use draws down a quota that refills on that schedule. |
| Always free | Reset not confirmed | No time limit. The provider lists a quota but does not say when it refills. |
| One-time credit | The amount | An amount given once. It does not refill. |
| Trial | The length | Free for a number of days, usually to try a paid plan. |
| Time-limited | The length | Free for a set period after sign-up, then the offer changes. |

A checked date means the entry was compared with official sources. Source scans do not advance it automatically. It becomes stale after 90 days. An imported date marks information that has not been re-checked. See the [label guide](https://freetier.wiki/about/) for billing-risk definitions and the catalog's source history.

Entries can be `active`, `changed`, or `ended`. Changed and ended offers carry change notes. An entry has ended when new users get nothing free; a service that still offers them a trial or a one-time credit stays listed with that plan type. Ended offers keep their original pages and sources in the [Ended offers archive](https://freetier.wiki/ended-offers/), linked in the Browse footer and changelog. Use **Report outdated info** on an entry to open a GitHub issue with its URL pre-filled.

When a provider has announced the end of its whole free offer, lists show **Ends 1 Mar 2027**, **Ends Apr 2027** or **Ending soon** instead of **Changed**, and the entry page opens with that notice. After the date the label and the notice say **Ended**, and the entry moves to the Ended offers archive with the next build, usually within a day. If only a part of a free plan ends, the entry keeps its usual label and names the date in its watch-out notes.

When the weekly review finds a provider's site down, it sets `unreachableSince` on the entry. The entry page then says the site has been unreachable since that day, so the limits cannot be confirmed right now. Ended entries show their ended notice only. Seven days after that date, counted from the build day, the entry leaves the catalog the way an ended entry does: home, Explorer, category, provider and comparison pages, search, the API, and `llms.txt`. Its page stays online and in the sitemap, and the Ended offers archive lists it under **Currently unreachable**. Removing the field brings the entry back.

## Changelog and RSS

The [changelog](https://freetier.wiki/changelog/) lists new, changed, ended, and removed entries, newest first, with 100 changes per page. The filters apply to the full history, and filters and page links work without JavaScript. Subscribe to the [RSS feed](https://freetier.wiki/changelog/feed.xml) to follow updates.
