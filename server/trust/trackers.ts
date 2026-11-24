/**
 * Tracking services mail goes through. `clicks`: a link through `host` counts the visit and hides where it goes.
 * `pixel`: an image from `host` at that path only tells the sender the mail was opened (`EVERY_IMAGE` for all of its
 * images; a host of /./ is any host, for a pixel's path that is the service's alone).
 */
export type Tracking = { host: RegExp; by: string; pixel?: RegExp; clicks?: true }

const EVERY_IMAGE = /^/

export const TRACKING: Tracking[] = [
  { host: /(?:^|\.)(?:list-manage|mailchimp|mandrillapp)\.com$/, by: 'Mailchimp', pixel: /\/track\/open/, clicks: true },
  { host: /(?:^|\.)mcusercontent\.com$/, by: 'Mailchimp', pixel: /\/track\/open/ },
  { host: /(?:^|\.)sendgrid\.net$/, by: 'SendGrid', pixel: /\/wf\/open|\/trk/, clicks: true },
  { host: /(?:^|\.)(?:hubspotlinks\.com|hs-analytics\.net)$/, by: 'HubSpot', pixel: /\/(?:__ptq\.gif|e\d*\/|o\/|Ctc\/|track)/, clicks: true },
  { host: /(?:^|\.)(?:hubspot|hubspotemail|sidekickopen\d*)\.(?:com|net)$/, by: 'HubSpot', pixel: /\/(?:__ptq\.gif|e\d*\/|o\/|Ctc\/|track)/ },
  { host: /(?:^|\.)mailtrack\.io$/, by: 'Mailtrack', pixel: EVERY_IMAGE },
  { host: /(?:^|\.)superhuman\.com$/, by: 'Superhuman', pixel: /^\/[^/]+$/ },
  { host: /(?:^|\.)yesware\.com$/, by: 'Yesware', pixel: EVERY_IMAGE },
  { host: /(?:^|\.)mailfoogae\.appspot\.com$/, by: 'Streak', pixel: EVERY_IMAGE },
  { host: /(?:^|\.)mixmax\.com$/, by: 'Mixmax', pixel: /\/(?:api\/)?track/ },
  { host: /(?:^|\.)exct\.net$/, by: 'Salesforce', pixel: /open/i },
  { host: /(?:^|\.)exacttarget\.com$/, by: 'Salesforce', clicks: true },
  { host: /(?:^|\.)rs6\.net$/, by: 'Constant Contact', pixel: /\/on\.jsp/, clicks: true },
  { host: /(?:^|\.)(?:createsend\d*|cmail\d+)\.com$/, by: 'Campaign Monitor', pixel: /\/t\//, clicks: true },
  { host: /(?:^|\.)(?:intercom-mail\.com|intercom\.io)$/, by: 'Intercom', pixel: /\/(?:o|open|q)\// },
  { host: /(?:^|\.)customer\.io$/, by: 'Customer.io', pixel: /\/e\/o\// },
  { host: /(?:^|\.)pstmrk\.it$/, by: 'Postmark', pixel: EVERY_IMAGE },
  { host: /(?:^|\.)awstrack\.me$/, by: 'Amazon SES', pixel: /\/I0\//, clicks: true },
  { host: /(?:^|\.)klclick\d*\.com$/, by: 'Klaviyo', pixel: /open|\/o\//, clicks: true },
  { host: /(?:^|\.)klaviyomail\.com$/, by: 'Klaviyo', pixel: /open|\/o\// },
  { host: /(?:^|\.)sendib[twm]\d*\.com$/, by: 'Brevo', pixel: EVERY_IMAGE, clicks: true },
  { host: /(?:^|\.)brevo\.com$/, by: 'Brevo', clicks: true },
  { host: /(?:^|\.)mailgun\.(?:org|net)$/, by: 'Mailgun', pixel: /\/o\//, clicks: true },
  { host: /(?:^|\.)(?:mailjet\.com|mjt\.lu)$/, by: 'Mailjet', pixel: /\/oo\//, clicks: true },
  { host: /(?:^|\.)mlsend\.com$/, by: 'MailerLite', pixel: /\/o\//, clicks: true },
  { host: /(?:^|\.)sparkpostmail\.com$/, by: 'SparkPost', clicks: true },
  { host: /(?:^|\.)convertkit-mail\d*\.com$/, by: 'Kit', clicks: true },
  { host: /(?:^|\.)inflection\.io$/, by: 'Inflection', clicks: true },
  { host: /(?:^|\.)urldefense\.com$/, by: 'Proofpoint', clicks: true },
  { host: /(?:^|\.)(?:mimecast|mimecastprotect)\.com$/, by: 'Mimecast', clicks: true },
  { host: /(?:^|\.)substack\.com$/, by: 'Substack', pixel: /\/o\// },
  { host: /(?:^|\.)google-analytics\.com$/, by: 'Google Analytics', pixel: EVERY_IMAGE },
  { host: /(?:^|\.)facebook\.com$/, by: 'Facebook', pixel: /email_open_log_pic/ },
  { host: /(?:^|\.)linkedin\.com$/, by: 'LinkedIn', pixel: /\/emimp\// },
  { host: /(?:^|\.)github\.com$/, by: 'GitHub', pixel: /\/notifications\/beacon\// },
  { host: /(?:^|\.)zendesk\.com$/, by: 'Zendesk', pixel: /\/tracking\/open/ },
  { host: /(?:^|\.)salesloft\.com$/, by: 'Salesloft', pixel: /\/t\// },
  { host: /(?:^|\.)outreach\.io$/, by: 'Outreach', pixel: /\/(?:api\/)?(?:t|o)\// },
  { host: /./, by: 'SendGrid', pixel: /^\/wf\/open\?upn=/ },
  { host: /./, by: 'Oracle Responsys', pixel: /^\/ee\/v1\/open\?|^\/pub\/as\?_ri_=/ },
]

/** Who counts the opens of an image at `host` (lower case) and `path` (with its query), if a known service. */
export const pixelOf = (host: string, path: string) => TRACKING.find((t) => t.pixel?.test(path) && t.host.test(host))?.by

/** Whether `host` (lower case) is a known click tracker's. */
export const clicksThrough = (host: string) => TRACKING.some((t) => t.clicks && t.host.test(host))
