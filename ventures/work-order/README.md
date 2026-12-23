# Work Order Maker (demand test)

A free, labelled 14 day test under the owner approval `ap-company-6`. A technician fills a work
order on a phone, the customer signs on screen, and it saves as a PDF. Jobs are kept in the
browser. Only what a visitor sends through the enquiry form reaches us.

It is served by the HQ Worker at https://work-order.anchit-tandon.com, not by Vercel. The files here
are parts of a page: `scripts/build-sites.mjs` adds the header, form and footer. After a change run
`npm run build:sites`, then `npm run check`. `node scripts/sites-check.mjs` tests it in a browser.
