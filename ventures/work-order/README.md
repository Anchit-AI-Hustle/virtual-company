# Work Order Maker (demand test)

A free, clearly labelled test tool (owner approval ap-company-6): a technician fills a work order
on a phone, the customer signs on screen (finger, stylus or mouse, or a typed name for keyboard
users), and the work order prints or saves as a PDF through the browser's print dialog.

Plain HTML, CSS and JavaScript. No build step, no dependencies, no server, no accounts, no
analytics scripts. Nothing typed is sent anywhere or saved; it lives only in the open tab.

Files: `index.html` (form), `style.css` (screen and print styles), `app.js` (line totals,
signature pad, printable sheet), `vercel.json` (security headers, no auto deploys).

## Run locally

From this folder: `python3 -m http.server 8080`, then open http://localhost:8080. Opening
`index.html` directly as a file also works.

## Deploy

Vercel project `vc-work-order` in team `anchit-ai-hustle`, root directory `ventures/work-order`,
domain `work-order.anchit-tandon.com`. Git deploys are off; DevOps deploys on purpose with
`create_deployment` (see `agents/devops.md`). The page carries no analytics script; adding one
(for example Vercel Web Analytics) is a change that needs a fresh security and legal review.
