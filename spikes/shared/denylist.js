// SR-5 / R9 deny-list. Starter list: U and Security tune it before any live run.
// Add entries from U's private blocklist by hand; do not copy that file here.
export const DENY_DOMAINS = [
  // Link-only platforms (R16): no automated fetches
  'raceroster.com',
  'runsignup.com',
  'strava.com',
  // Registration and listing aggregators
  'active.com',
  'athlinks.com',
  'ahotu.com',
  'eventbrite.com',
  'eventbrite.ca',
  'letsdothis.com',
  // Social and marketplaces
  'facebook.com',
  'instagram.com',
  'x.com',
  'twitter.com',
  'youtube.com',
  'linkedin.com',
  'reddit.com',
  'tiktok.com',
  'kijiji.ca',
  'amazon.ca',
  'amazon.com',
  'ebay.ca',
  'ebay.com',
  // Search engines and reference
  'google.com',
  'google.ca',
  'bing.com',
  'wikipedia.org',
  // News (starter set)
  'cbc.ca',
  'ctvnews.ca',
  'globalnews.ca',
  'thestar.com',
  // Government
  'canada.ca',
  'gc.ca',
  'gov.bc.ca',
  'gov.on.ca',
  'gouv.qc.ca',
  // Our own infrastructure (SR-5)
  'workers.dev',
  'r2.dev',
  'pages.dev', // m3: look-alike of our own infrastructure
  // URL shorteners (SR-12, m3): the target is unknown until followed
  'bit.ly',
  't.co',
  'tinyurl.com',
  'goo.gl',
  // m3: alias and short-link domains for Race Roster, RunSignup and Strava are NOT listed here.
  // U adds those by hand from his private blocklist before the first live run. Nothing is invented here.
];

// Our own zones: fill in once the production domain exists.
export const OWN_ZONES = [];

export function isDenied(hostname) {
  const h = String(hostname).toLowerCase().replace(/\.$/, '');
  return [...DENY_DOMAINS, ...OWN_ZONES].some((d) => h === d || h.endsWith('.' + d));
}
