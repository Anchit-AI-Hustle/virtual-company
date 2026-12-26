// The product sites this company runs, each on <id>.anchit-tandon.com.
// One Worker serves them all: sites/router.mjs maps the host name to a folder built by
// scripts/build-sites.mjs. To add a site, add it here and add its host to wrangler.jsonc.
export const DOMAIN = 'anchit-tandon.com';
export const HQ_HOST = 'hq.' + DOMAIN;

export const SITES = [
  {
    id: 'wp-care', name: 'WordPress Care Plan', dir: 'sites/wp-care', kind: 'service', ideaId: 'wp-care-plan',
    liveSince: '2026-12-23', // the live URL was checked that day; the watchdog watches it
    blurb: 'Weekly updates, backups and checks for small business WordPress sites.',
    description: 'Check whether your WordPress site is out of date, free. Then have it updated, backed up and checked every week for Rs 3,999 a month.',
    pages: ['', 'sample-report/', 'terms/', 'refunds/', 'privacy/'], theme: '#0D5C46', refPrefix: 'WC',
    fonts: ['schibsted-grotesk-latin-wght-normal.woff2'],
    form: { link: 'Ask about the plan', button: 'Send my enquiry', message: 'Anything we should know? (optional)', phone: true, website: true }
  },
  {
    id: 'work-order', name: 'Work Order Maker', dir: 'ventures/work-order', kind: 'test', keeps: 'customer names, prices and signatures', ideaId: 'work-order',
    blurb: 'Fill in a work order on your phone, get it signed on screen, save it as a PDF.',
    description: 'Free work order maker for small service businesses. Fill it in on your phone, get the customer to sign on screen and save a PDF. No signup.',
    pages: ['', 'work-order-template/', 'how-to-write-a-work-order/', 'work-order-vs-invoice/', 'maintenance-work-order-template/', 'auto-repair-work-order-template/', 'construction-work-order-template/', 'work-order-examples/', 'privacy/'], theme: '#1B3A8C', refPrefix: 'WO',
    fonts: ['sofia-sans-condensed-latin-wght-normal.woff2', 'instrument-sans-latin-wght-normal.woff2'],
    form: { link: 'Tell us what is missing', button: 'Send', message: 'What should it do that it does not do yet?' }
  },
  {
    id: 'tech-pack', name: 'Tech Pack Builder', dir: 'ventures/tech-pack', kind: 'test', keeps: 'sketches, measurements and notes', ideaId: 'tech-pack',
    blurb: 'Build a tech pack with graded sizes and a materials list, ready for the factory.',
    description: 'Free tech pack builder for small clothing brands. Sketches, graded measurements, materials and construction notes, saved as a PDF. No signup.',
    pages: ['', 'what-goes-in-a-tech-pack/', 'size-grading/', 'bill-of-materials/', 'tech-pack-example/', 'hoodie-tech-pack/', 'jeans-tech-pack/', 'blank-tech-pack-template/', 'privacy/'], theme: '#B4371F', refPrefix: 'TP',
    fonts: ['archivo-latin-wdth-normal.woff2'],
    form: { link: 'Tell us what is missing', button: 'Send', message: 'What should it do that it does not do yet?' }
  }
];

export const hostOf = (site) => site.id + '.' + DOMAIN;
export const urlOf = (site) => 'https://' + hostOf(site) + '/';
export const siteForHost = (host) => SITES.find((s) => hostOf(s) === String(host || '').toLowerCase().split(':')[0]) || null;
