# Tech Pack Builder (demand test)

A free, labelled 14 day test under the owner approval `ap-company-6`. A small clothing brand fills
in style details, uploads a flat sketch, grades measurements across sizes, lists materials and
construction notes, and saves the tech pack as a PDF. Everything is kept in the browser. Only what
a visitor sends through the enquiry form reaches us.

It is served by the HQ Worker at https://tech-pack.anchit-tandon.com, not by Vercel. The files here
are parts of a page: `scripts/build-sites.mjs` adds the header, form and footer. After a change run
`npm run build:sites`, then `npm run check`. `node scripts/sites-check.mjs` tests it in a browser.
