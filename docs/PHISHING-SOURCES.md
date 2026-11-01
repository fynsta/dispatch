# Sources for sender identity and lookalikes

Investigated 25 October 2026. This is a research recommendation, not a change to Dispatch's detection behavior.
The current feature is commit `694378a` on `codex/sender-lookalikes`.

## Recommendation

Combine sources by the question they answer. Replace the handwritten identities and character mappings where an
external source is suitable; retain explicit application policy for deciding when evidence deserves a warning.

1. Build the brand catalogue from Wikidata labels, selected aliases, P856 (official website) and P13337 (domain
   name). Store exact domains, references, qualifiers and entity revisions. Keep a small set of reviewed exceptions
   for legitimate mail domains missing from the catalogue. An incomplete list must not be treated as proof that
   another domain is fraudulent.
2. Replace `CONFUSABLE` with versioned Unicode UTS #39 data and its skeleton algorithm. Keep `tldts` for site
   boundaries. Benchmark the warning thresholds and common-name handling separately.
3. Replace the 2023 Chromium target snapshot with a fresh ranking. Majestic currently provides the clearest
   published redistribution license of the ranking sources examined. Tranco is technically attractive, but the
   mixed licensing of its default inputs needs clarification before commercial redistribution.
4. Add Tracker Radar as an ownership supplement if Dispatch's intended use satisfies its noncommercial license,
   or if commercial permission is obtained. It is much more useful for our brand mix than Disconnect. Do not merge
   shared platforms or whole corporate families into an unrestricted sender allowlist.
5. Add phishing/malware URL reputation separately. PhishTank is a promising first candidate; Google Web Risk is
   a commercial option with privacy and redistribution constraints. URLhaus adds malware-download coverage.
6. Use validated BIMI as positive mark/domain evidence, initially through results from a trusted receiving mail
   provider. App association files and RDAP are supplementary investigation tools rather than primary identity
   registries. Retire blanket exemptions based solely on the archived Related Website Sets snapshot.

These are design recommendations based on the measurements and primary documentation below. No source supplies
an exhaustive list of domains authorized to send mail for a company.

## What was actually inspected

I downloaded the public Tracker Radar entity map and Disconnect entities, inspected Phishpedia's published map,
queried seven specific Wikidata entities, searched for six organizations missing from the tracker mappings, checked
current ranking response headers, and read the protocols and service terms. No real Dispatch account or mail was
used. No phishing page, malware payload or ML model was opened or executed. Credentialed reputation APIs and paid
products were evaluated from documentation, not live account access.

The existing handwritten catalogue has **104 brand groups**. The following comparison is deliberately only a
candidate-finding exercise: a group counts if a normalized name/alias matches, or a listed domain's label matches
one of our existing labels. Common labels, subsidiaries and shared platforms can produce misleading matches.
These numbers are not validated coverage or detection accuracy.

| Source downloaded | Records | Distinct domain strings | Candidate hits among our 104 groups |
| --- | ---: | ---: | ---: |
| Tracker Radar `entity_map.json` | 19,148 entities | 38,371 properties | 94 |
| Disconnect `entities.json` | 1,892 entities | 7,865 properties/resources combined; 5,851 properties alone | 23 |
| Phishpedia `domain_map.pkl` | 5,307 labels | 4,926 | 52 |

Tracker Radar had useful candidates for ELSTER, Sparkasse, PostFinance, SBB and Zürcher Kantonalbank. Neither tracker
map produced candidates for TWINT or Barmer under this procedure. Wikidata searches did find those organizations,
illustrating why a combination helps. Search results require disambiguation: the TWINT payment system was the
third result, after unrelated entries. A first-result importer would be unsafe.

## Ownership and brand identity

### BIMI

BIMI publishes a domain's requested visual identity. A DNS record alone can be self-asserted; it is not an
independently verified company claim. The receiver workflow also depends on message authentication, policy and
indicator validation. An absent record means unknown participation, not suspicious mail. The published receiver
guidance explicitly separates successful BIMI validation from spam, phishing and malware classification.
[BIMI protocol draft](https://datatracker.ietf.org/doc/html/draft-brand-indicators-for-message-identification),
[receiver guidance](https://datatracker.ietf.org/doc/html/draft-brotman-ietf-bimi-guidance).

For Dispatch, first support provider-validated results only where we can establish that the receiving provider added
them. Fetching arbitrary sender-selected URLs at message-open time can expose reading activity and requires the
same network and resource limits as other untrusted remote content. A full independent verifier is possible, but
requires DNS discovery, caching, certificate and image validation. A receiver does not buy a sender certificate to
perform validation. This supplements identity evidence; it cannot replace the catalogue or URL reputation.

### VMC and CMC

VMC and CMC are different kinds of mark evidence. The current mark requirements distinguish registered/government
marks from common-mark categories, including prior-use and modified marks. CMC must not be described as proving
a registered trademark. Validation includes a receiver-selected BIMI trust root set, certificate validity,
revocation, the required profile and the relationship between the certificate, indicator and asserted domain.
Ordinary HTTPS certificate validation is insufficient.
[Mark requirements](https://bimigroup.org/resources/VMC_Requirements_latest.pdf),
[certificate validation draft](https://datatracker.ietf.org/doc/html/draft-fetch-validation-vmc-wchuang).

Use the evidence to display a verified mark/domain relationship. Do not turn it into a blanket safety badge, infer
every sibling domain from it, or suppress unrelated malicious-link warnings. Direct validation would be a separate
piece of implementation, including a maintained issuer trust policy. This is valuable for participating senders,
but offers no negative conclusion about brands that do not participate.

### DuckDuckGo Tracker Radar

The entity map is substantially broader than the individual tracker observations: the downloaded map has 19,148
entities and 38,371 property domains. The last commit touching that map was 20 October 2026. It supplies company
aliases and exact domain associations and is the strongest ownership supplement examined. The data is
CC BY-NC-SA 4.0; the generator's code license does not replace the data license. The maintainer offers a route to
commercial licensing.
[Repository and license](https://github.com/duckduckgo/tracker-radar),
[data model](https://github.com/duckduckgo/tracker-radar/blob/main/docs/DATA_MODEL.md).

It could replace much of our manual domain mapping, subject to licensing and validation. Preserve each source
assertion and distinguish an entity's own site from a user-content platform it operates. For example, ownership of
`appspot.com` does not make every tenant a Google sender. Do not infer that every subsidiary may impersonate the
parent or another subsidiary in its display name. Its absence is not evidence that a domain is unrelated.

### Disconnect entities

The downloaded file has 1,892 entities and 7,865 distinct property/resource domains; the latest file commit was
13 October 2026. It is also CC BY-NC-SA 4.0, with commercial licensing available. Its coverage of our specific
brand groups was much lower than Tracker Radar's. Properties and tracking resources have distinct purposes in
this dataset and should not be indiscriminately treated as a mail allowlist.
[Repository and terms](https://github.com/disconnectme/disconnect-tracking-protection),
[entities file](https://github.com/disconnectme/disconnect-tracking-protection/blob/master/entities.json).

It is a possible corroborating source or alternative when its license fits the deployment. I would not add it
first: it introduces another importer, license and reconciliation task while supplying less relevant coverage in
this sample. That is a measured prioritization, not a claim that its data is unusable. Conflicts between ownership
sources should become reviewable assertions rather than an automatic union of trusted domains.

### Related Website Sets

The Apache-2.0 repository was archived on 24 November 2025. Our existing import contains 70 sets with declared
associated/service sites and country variants. It expresses particular web relationships and has no exhaustive
brand-name catalogue. It is no longer a maintained registry for new or changed relationships.
[Repository status, license and data](https://github.com/GoogleChrome/related-website-sets).

Retain it, if useful, as dated supporting evidence or a source of candidates to revalidate. It should not be the
sole reason to suppress an identity warning indefinitely in 2026. Domain transfers and organizational changes
outlive a frozen list. This means revisiting the unconditional `related()` exemptions added in `694378a`, rather
than treating the first implementation as the final trust model.

### Wikidata

Wikidata's structured data is CC0. P856 provides official websites; P13337 supplies domain names identifying an
entity. Labels, selected aliases, qualifiers and references add the identity context that rankings lack.
[Licensing](https://www.wikidata.org/wiki/Wikidata:Licensing),
[P856](https://www.wikidata.org/wiki/Property:P856),
[P13337](https://www.wikidata.org/wiki/Property:P13337).

Our seven-entity sample exposed both strengths and limits. Google's current P856 was `about.google`, while its
P13337 assertions included `google.com` and many other domains. Apple had a deprecated `mac.com` website assertion,
which must not be imported as a current official website. ELSTER and PostFinance had useful P856 assertions.
PayPal's item included `paypal.com` and `py.pl` as domain assertions. These are samples, not a full coverage estimate.
[Google](https://www.wikidata.org/wiki/Q95), [Apple](https://www.wikidata.org/wiki/Q312),
[PayPal](https://www.wikidata.org/wiki/Q483959), [ELSTER](https://www.wikidata.org/wiki/Q1275118),
[PostFinance](https://www.wikidata.org/wiki/Q449233).

This is my recommended primary replacement for `BRANDS`: import approved entity IDs, useful names and exact domains
into a generated catalogue. A website is not an exhaustive set of mail-sending domains. Avoid deprecated/ended
statements, separate website hosts on shared platforms, retain revision/reference provenance, and resolve ambiguous
names before shipping. Parent-company assertions should not automatically authorize mail identity across all
descendants. Missing legitimate marketing or account-security domains require corroboration or reviewed exceptions.

Build the catalogue outside the mail-reading path. The public API supports revision-specific entity retrieval;
large exports should use appropriate dumps, and the query service has shared-resource limits. Do not query every
sender's name live or depend on a broad fuzzy SPARQL query at runtime.
[Access guidance](https://www.wikidata.org/wiki/Wikidata:Data_access).

### Apple app association files

Apple requires the website association file and the matching app entitlement to establish the supported
association. Merely finding a familiar application or team identifier in a website's JSON is not the reciprocal
verification the platform performs.
[Apple's associated-domain documentation](https://developer.apple.com/documentation/xcode/supporting-associated-domains).

An attacker can copy a brand's association JSON onto a domain they control. Therefore, two domains listing the
same app identifier do not alone prove common company ownership. With an independently verified app identity and
its signed entitlements, these files can corroborate specific domains. Extracting and maintaining that app evidence
is a separate acquisition problem. Use for selected enrichment or investigation; do not replace `BRANDS` with a
same-app-ID allowlist. Runtime probing would also disclose which sender domains are being examined.

### Android Digital Asset Links

Android association verification combines the website statement with the app's declared links and signing
certificate fingerprint. The file includes package and certificate identities, not a verified general company name.
[Android verification flow](https://developer.android.com/training/app-links/about),
[statement matching rules](https://developers.google.com/digital-asset-links/v1/create-statement).

As with Apple's file, a copied statement is not sufficient evidence that the copying website belongs to the app's
publisher. A collector must verify the relevant reciprocal declaration and independently establish the correct app
and signer. This can enrich known brands that have apps, but it does not cover companies without them or provide an
enumeration of every domain belonging to a company. It is a later supplement rather than the first replacement.

### WHOIS and RDAP

RDAP replaced WHOIS as the definitive gTLD registration-data mechanism in January 2025. Registration records can
provide dates, registrar information and sometimes useful registrant organization data, but redaction and privacy
services limit owner resolution. A registrar or nameserver provider is not the registrant company.
[ICANN transition](https://www.icann.org/en/announcements/details/icann-update-launching-rdap-sunsetting-whois-27-01-2025-en),
[registration-data redaction guidance](https://www.icann.org/en/system/files/files/registration-data-policy-faqs-21aug25-en.pdf).

Use RDAP for optional investigation and carefully qualified domain-age signals. Recently registered does not mean
malicious; an old registration does not mean safe. Do not make interactive reading depend on live registrant data,
or treat a matching organization string as complete proof of ownership. Free RDAP is worth supporting as an
inspection link or cached enrichment, but cannot replace the identity catalogue.

### DomainTools and WhoisXML reverse WHOIS

These services provide current/historical searches around registrant information, with authenticated account access
and product-specific pricing or usage allowances. Historical data is valuable for analyst review but can describe
former ownership, privacy services or records from before a transfer.
[DomainTools Reverse WHOIS](https://docs.domaintools.com/api/lookups/reverse-whois/),
[WhoisXML WHOIS History](https://whois-history.whoisxmlapi.com/),
[WhoisXML Reverse WHOIS](https://reverse-whois.whoisxmlapi.com/).

They can seed candidates during catalogue maintenance or power a user-configured investigation feature. They are
not attractive default dependencies for every desktop installation: queries reveal the domains being investigated,
cost scales with lookups, and purchasing access does not establish permission to redistribute the resulting
database. No subscription was bought and no paid API was tested for this investigation.

## Lookalike targets and matching

### Chromium

Our pinned repository revision concealed an important distinction: `domains.list` itself says it comes from
September 2023 CrUX data; its latest path-specific commit was 25 October 2023. The generated Dispatch snapshot
therefore has old ranking data despite its newer enclosing repository revision.
[Domain list](https://github.com/chromium/chromium/blob/main/components/url_formatter/spoof_checks/top_domains/domains.list).

The maintained C++ lookalike implementation remains useful guidance: it combines skeletons, edit distances,
target embedding, engagement and exceptions. It is integrated with Chromium's other components, not a drop-in
JavaScript sender-identity engine. The source is BSD-style licensed.
[Implementation](https://github.com/chromium/chromium/blob/main/components/lookalikes/core/lookalike_url_util.cc).

Replace the stale corpus, keep tested matching concepts, and benchmark false positives for email. A popularity
target must not be treated as evidence of company ownership or universal safety. Remove the remaining handwritten
`FAMOUS` priority list once ranking-derived priorities and explicit identity records have adequate coverage.

### Tranco

Tranco offers daily rankings, permanent list IDs, historical metadata and configurable aggregation. The examined
list was `GQ32K`, covering 25 September through 24 October 2026, with CrUX, Farsight, Majestic, Radar and Umbrella as
inputs. Its approach reduces sensitivity to individual rankings and short-lived manipulation; it does not make
membership a security guarantee.
[Method and sources](https://tranco-list.eu/), [metadata API](https://tranco-list.eu/api_documentation).

It is a strong technical candidate. However, its default inputs include Cloudflare Radar's CC BY-NC material,
alongside other licenses. I did not find an explicit combined-data grant resolving commercial redistribution.
Do not assume that a free download settles that question. Seek clarification or use a custom list whose inputs
have suitable terms. This is an unresolved deployment question, not a conclusion that Tranco cannot be used.

### Cisco Umbrella

Umbrella ranks DNS activity, including TLDs, hostnames and infrastructure destinations. It publishes current and
dated downloads. The current ZIP responded successfully and was last modified on 25 October 2026. It needs
normalization and filtering before it can become a list of registrable lookalike targets.
[Publisher's format and methodology](https://umbrella-static.s3-us-west-1.amazonaws.com/index.html).

It is useful as another popularity input, especially for domains whose DNS use differs from browser traffic.
It is not an ownership list. The public landing page provides a download and copyright notice, but I did not
establish an explicit commercial redistribution license there. Its benefit over a combined ranking or a simpler
licensed corpus should be measured before adding another feed. Availability was tested; redistribution terms
remain to be resolved for a shipped dataset.

### Majestic Million

Majestic's current page licenses the million-domain download under CC BY 3.0 and ranks referring subnets. This is
different from the share-alike terms stated in a historical 2011 announcement. The current CSV responded
successfully and was last modified on 25 October 2026.
[Current download, method and license](https://majestic.com/reports/majestic-million).

It offers a practical, fresh target corpus with attribution and modification notices. Its backlink-oriented
ranking is not a visitor ranking and can contain shared hosts, redirects and noisy domains. Use a measured,
stable subset for matching rather than comparing every sender with one million near-neighbors. It can replace
`FAMOUS` and the stale Chromium target data; it cannot replace brand-to-domain identity mapping.

### Public Suffix List

The PSL supplies domain boundaries, including private hosting suffixes. It does not identify company ownership or
whether a domain is safe. Its upstream copy is updated daily, and maintainers caution against treating a stale
copy as a domain-validity registry.
[Purpose and limitations](https://publicsuffix.org/learn/), [updates](https://publicsuffix.org/list/).

Dispatch already has `tldts`; keep it maintained and use private boundaries when comparing shared-host tenants.
Preserve exact host scope when a platform delegates control below a boundary the PSL does not express. Treat
message authentication and site ownership as separate concepts rather than using one registrable-domain helper
for every decision. This part already uses an external maintained source, so another handwritten suffix table
would be a regression.

### Phishpedia

The repository declares CC0 and documents a 277-brand model, but the separately downloaded domain map currently
contains 5,307 labels and 4,926 distinct domain strings. It is obtained from Google Drive rather than versioned in
the repository. Its code license does not, by itself, establish the separate download's licensing scope.
[Repository](https://github.com/lindsey98/Phishpedia),
[CC0 file](https://github.com/lindsey98/Phishpedia/blob/main/LICENSE),
[published download procedure](https://github.com/lindsey98/Phishpedia/blob/main/setup.sh).

Static inspection found `Google` associated with `appspot.com`, a generic `Webmail Provider` placeholder, and
`Stripe` associated with both `stripe.com` and `urbandictionary.com`. Those values cannot form an unrestricted
identity allowlist. The maintainer's issue tracker also records concerns about mapping quality and lack of
reviewable version history.
[Mapping discussion](https://github.com/lindsey98/Phishpedia/issues/58),
[versioning request](https://github.com/lindsey98/Phishpedia/issues/60).

Use it as a source of candidate brands and a benchmark after explicit rights clarification and per-entry checking.
Do not import the map wholesale. I decoded only primitive data opcodes with a restrictive parser; no pickle
objects or ML models were executed. The visual detector itself expects webpage screenshots and models and is a
different product capability from checking an email's sender address.

### Unicode UTS #39: an additional direct replacement

Unicode publishes maintained confusable data and a specified skeleton transformation under a license permitting
redistribution with its notice. This directly addresses our handwritten `CONFUSABLE` table and ad hoc character
normalization.
[UTS #39](https://www.unicode.org/reports/tr39/), [Unicode license](https://www.unicode.org/license.txt).

Generate a versioned runtime table from the published data or use a maintained implementation with conformance
tests. Preserve the original/IDNA domain for display and comparison of identity; the skeleton is only for
confusability detection. Standardized confusables still need a warning policy: common words, short names,
legitimate internationalized domains and unrelated brands can look alike. A standard table replaces character
maintenance, not judgment about whether a message is deceptive.

## Known malicious URLs

### Google Safe Browsing and Web Risk

Safe Browsing v5 supports local lists, raw URL searches and hash-prefix searches; optional Oblivious HTTP can
separate client IP visibility from request contents. This is URL reputation, not brand ownership.
[API overview](https://developers.google.com/safe-browsing/reference).

The current terms restrict commercial use absent a separate agreement and impose attribution, warning and
freshness requirements, including a thirty-minute update condition for treating a listed URL as unsafe.
Sending full URLs can expose password-reset tokens or other private mail links.
[Terms](https://developers.google.com/safe-browsing/terms).

For commercial deployments, Web Risk is the documented alternative. Its Update API supports mostly local checks
with server confirmation for candidates; returned threat information must not be redistributed. Prefer this path
over bulk raw-URL lookups if the product's terms and privacy choices permit it. Do not use its benign/global caches
as unrestricted sender trust. No authenticated API account was exercised.
[Web Risk overview and constraints](https://docs.cloud.google.com/web-risk/docs/overview).

### PhishTank

PhishTank publishes hourly databases of verified, online phishing URLs, including target-brand names where known.
Its developer guidance recommends bulk data for many checks, a descriptive user agent and an application key for
regular downloads. Without a key, downloads are limited. The FAQ permits commercial API use, while the terms page
points to Cisco's current agreement; that is not an explicit blanket redistribution grant.
[Developer information](https://phishtank.org/developer_info.php),
[commercial-use FAQ](https://phishtank.org/faq.php), [terms](https://phishtank.org/terms.php).

This is my first free-feed candidate for local phishing URL checks, subject to confirming deployment terms and
operational access. Store the provider's current status and remove expired/offline entries through updates. Match
URLs with their paths, not just entire registrable domains. A targeted brand name describes an attack, not a
legitimate-domain allowlist. No application key was created or live lookup submitted.

### OpenPhish

The community feed is limited and updated every twelve hours; commercial tiers advertise five-minute updates and
additional metadata. Current public terms restrict the service to personal/independent research outside business
operations and prohibit organizational detection/product uses and redistribution without written consent.
Calling it merely a free noncommercial feed understates those restrictions.
[Feed comparison](https://openphish.com/phishing_feeds.html), [terms](https://openphish.com/terms.html).

It could be a valuable licensed phishing feed, particularly where faster updates or target metadata justify it.
Do not ship the community feed as Dispatch protection on the assumption that a free download permits that use.
It complements other URL sources; it does not replace company mapping. Only public documentation and terms were
examined, not a paid account or the feed's accuracy on a representative mail corpus.

### URLhaus

URLhaus targets malware-distribution URLs; its submission policy expressly distinguishes these from phishing.
Current API downloads require an Auth-Key, dumps are generated every five minutes, and commercial needs may
require a paid arrangement under its fair-use policy. Its host/RPZ exports apply extra filters, including
exclusions involving Tranco, so an absent host is not meaningful evidence of safety.
[API, update rules, access and threat scope](https://urlhaus.abuse.ch/api/),
[fair-use and commercial terms](https://abuse.ch/terms-of-use/).

Add it as a malware-link supplement if access terms fit. Prefer URL-level evidence when warning on links on
shared or compromised hosts; a single bad path does not make every sender using that company's domain malicious.
Keep malware and credential-phishing reasons distinct. No Auth-Key was obtained and no malware file or payload
URL was fetched for this investigation.

## What should change in Dispatch

The remaining handwritten policy has observable weaknesses. Calling `claimedSender('Microsoft', 'office.co.uk')`
returns no claim mismatch because `office` is an accepted label, although that site identifies its operator as
OFFICE Holdings Limited. A synthetic `PayPal` sender at `paypal.test` is likewise exempted just because the label
matches. These were direct, read-only function probes; they were not messages sent through any real account.
[OFFICE's own operator statement](https://www.office.co.uk/privacypolicy).

The next implementation should therefore change the model, not just grow the array:

| Current part | Replacement or retained responsibility |
| --- | --- |
| `BRANDS` names and suffix-independent labels | Generated, reviewed entity catalogue with exact domains and source assertions |
| `FAMOUS` | Ranking-derived priorities plus known entity domains |
| `CONFUSABLE` and broad character folding | Versioned UTS #39 processing with tests |
| `related()` as an unconditional exemption | Typed, dated relationship evidence; shared platforms and historical relations do not grant blanket trust |
| Filler words and name-context checks | Keep tested language/context policy; a data source cannot determine which brand a person intended |
| Provider authentication boundary rules | Keep explicit trusted-receiver policy; ownership data cannot decide which headers are trustworthy |
| URL warning decision | Add provider-specific reputation evidence and canonicalization, with expiry and privacy choices |

DMARC authenticates use of the author domain, not a company name, local-part or message's safety. The current
standard is RFC 9989, which superseded RFC 7489 in May 2026. Dispatch should prefer authentication results from a
trusted receiver rather than pretending that fresh DNS alone can reconstruct the original SMTP transaction.
Forged and historical results in forwarded/attached mail require particular care.
[DMARC](https://www.rfc-editor.org/info/rfc9989/),
[Authentication-Results trust model](https://www.rfc-editor.org/rfc/rfc8601.html).

## Combining the evidence

Use separate records for identity, authentication, similarity and reputation. Do not union everything into one
list of safe domains.

- Identity assertions should retain the entity ID, language/name, exact host/domain, relationship type, source
  revision, references, observation date and any validity qualifiers. A corporate relationship is different from
  an explicit mail-sending delegation; a hosted profile is different from an owned domain.
- Rank-derived targets support similarity checks only. A known-bad URL can still exist on a popular or owned site.
- Validated BIMI can support a mark/domain statement, but cannot erase a provider authentication failure or a
  malicious-URL finding. Copied app-association JSON cannot supply a missing trust anchor.
- Warning text should state observed facts and uncertainty. An incomplete dataset supports “not among the known
  domains for this brand,” not a categorical claim that the sender cannot belong to it. A feed match can state
  that a particular provider currently lists the URL, with appropriate attribution.
- Update public identity/ranking data in bulk outside message reading. Keep source-specific licenses separate,
  review removals/transfers/conflicts, sign distributed manifests, and expire trust-reducing exemptions. A checksum
  proves consistency with a manifest, not the correctness of ownership assertions.
- Reputation feeds need their own shorter update and expiry schedules. Prefer local matching or privacy-preserving
  verification; do not send raw private mail URLs to services by default. Never visit a suspected destination just
  to classify it.

Suggested order: fix exact identity semantics and standardize confusables; build the Wikidata catalogue and fresh
target ranking; evaluate licensed Tracker Radar enrichment; add one URL-reputation provider; then add trusted BIMI
results and optional analyst enrichment. This replaces the most fragile handwritten parts while preserving a
small, explicit set of tested policy decisions.

## Implementation after this review

The follow-up removes `BRANDS`, `FAMOUS` and `CONFUSABLE`. The default build now uses 115 selected Wikidata entities
with 916 current domain assertions, source revisions, multilingual name evidence, statement references and qualifiers;
Unicode 18.0.0's 6,712 mappings; and the first 20,000 normalized Majestic sites (1,000 edit-distance targets).
`identity-overrides.ts` retains a small reviewed list of exact, sourced gaps, not suffix or local-bank-prefix guesses.
Identity evidence is a website/domain assertion, not a claim of authorized mail delegation. Exemptions expire after
180 days, and archived RWS no longer supplies them. Common-name and filler-word policy remains explicit code.

Tracker Radar has an opt-in local importer with reviewed entity mappings, revision/hash, rights metadata and 90-day
expiry; its data is absent from the default build. Dispatch's own code is AGPL-3.0-or-later by the owner's decision.
This does not change any source's terms or make free distribution automatically noncommercial.

PhishTank is the first implemented reputation provider: an opt-in download, exact local URL matching, a bounded
provider/CDN download path, atomic cache replacement, explicit update status and expiry. Uncompressed and gzip JSON
exports were checked during implementation: 56,195 rows, all marked verified and online. The gzip transfer measured
2,973,006 bytes, expanding to 31,611,087 bytes; Dispatch now requests gzip and reuses unchanged CDN ETags. No listed destination was fetched.
This verifies transport and input shape, not accuracy or deployment rights. No provider account/key was created.
Dismiss hides the reputation note for that message; its listed links still ask before opening. Sender trust and BIMI
do not resolve a current reputation finding. No-match is never shown as safe.

Trusted receiver results may separately report a validated BIMI mark only with aligned DMARC pass, BIMI pass and
authority pass; unknown receivers and sender-supplied logo URLs do not produce a positive mark. No logo is fetched.
Web Risk, OpenPhish and URLhaus remain alternatives requiring access/terms/privacy work, not active providers.
RDAP and app associations remain investigation evidence; neither replaces the identity catalogue or supplies an
automatic sender exemption. No signed remote data update service or universal ownership registry is introduced.

## Research input revisions

Path-specific source revisions inspected:

- Tracker Radar entity map: `550873e467608d119539aacfed98fd42f8df4d31`, 20 October 2026.
- Disconnect entities: `cb1b0c1da7b7e34955271e93ab66d0eadb7a58b5`, 13 October 2026.
- Chromium domain-list update: `fc28c87236198c79c6ca07fa2f6bc6ca35324e53`, 25 October 2023.

SHA-256 of downloaded research inputs:

| Input | SHA-256 |
| --- | --- |
| Tracker Radar entity map | `e3baf1cc37e5c820a74d0ce54e1d10d8404a11a7864632cdc693b5b36305b8fb` |
| Disconnect entities | `7b863428b5489d75898fa6edc479fe09087f749f43abc9c51b87ac3470766464` |
| Phishpedia Google Drive map | `74b28b2f731a58cc8585fbf5225c6440f554b5c18af4a33fd1b1eaf076d21e8c` |

Coverage was measured against the source at `694378a`, not against users' mail. Ranking freshness was checked from
metadata and HTTP headers, not by validating all entries. The Phishpedia asset has no repository revision for its
contents. No accuracy, false-positive rate, universal ownership coverage or complete legal suitability is claimed.
The license findings above identify published terms and unresolved deployment questions rather than assuming
that all free downloads share the same permissions.
