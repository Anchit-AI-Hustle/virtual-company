# Bowling League Secretary business case

Author: Meera, Head of Research. Date: 2026-11-29. FX used: USD 1 = INR 94.2754 (company/config.json, source xflowpay, as of 2026-11-14). I did not propose or validate this idea and gain nothing if it passes. Vendor prices were read today on the vendor's own page or store listing. Search volumes are seodata.dev US, read today (10 lookups). Page one results are live US WebSearch standard results from today. Firecrawl was not used (out of credits). The LeaguePals home page (leaguepals.com) could not be fetched today, so LeaguePals facts come from its App Store listing, its help center and Brunswick's page.

## Summary

- The job is real and weekly: every certified US league has a secretary who turns scores into averages, handicaps, team points and a standing sheet. USBC certified 29,026 leagues with 1,075,194 members in 2024-2025 [1], and membership is flat to slightly down [2].
- Secretaries do pay: CDE's Windows BLS is USD 155 for a new licence but only USD 42 to upgrade each season [3], which is about Rs 330 a month, under the owner's Rs 500 bar for the returning buyer who is most of the market. LaneTalk charges centers USD 500 a year [4].
- The buyer terms are small but reachable: "bowling league software" 1,600, "bowling league secretary software" 720, "bowling league management software" 320 a month [8], with page one full of thin listicles and small sites [9]. The helper term "bowling handicap calculator" (1,600) is crowded with calculator sites and is mostly bowlers, not buyers [10].
- The free gap is narrower than the screen said: a free Taskade "Bowling League Tracker" claims standings, handicaps and averages in a browser [11], BowlSec is free with ads on Windows [5], and LeaguePals is free for bowlers and may be free for secretaries (unconfirmed) [6][7].
- Score 20 of 35. Recommendation: no-go. Fails the 24 bar; it is also mid-season, so secretaries do not switch tools until about August 2027, and there is no payment rail (ap-2).

## Market

**Who pays.** The volunteer secretary of a US adult bowling league, sometimes reimbursed by the league, or the bowling center on the league's behalf. Prices on every vendor page are USD [3][4][12][13]. It is a USD market; an INR price would have no buyers.

| Measure | Number | Source |
|---|---|---|
| USBC members, 2024-2025 season | 1,075,194 | USBC 2025 annual report [1] |
| USBC certified leagues, 2024-2025 | 29,026 | USBC 2025 annual report [1] |
| USBC certified tournaments, 2024-2025 | 10,280 | USBC 2025 annual report [1] |
| Membership trend | 1,093,909 (2022-23), 1,093,000 (2023-24), 1,075,194 (2024-25); 2025-26 forecast down less than 1% | USBC state of the association [2] |
| Centers measured by USBC in 2025 | more than 3,400 centers, 73,000 lanes | USBC state of the association [2] |
| Leagues not certified by USBC | unknown | no source found |
| Secretaries using BLS, LaneTalk, LeaguePals, BowlSec or paper | unknown | no source found |

**Buyers per year.** At most one paying secretary per league, so the ceiling is roughly the 29,026 certified leagues [1] plus an unknown number of uncertified ones. Many of these leagues sit in centers that already run LaneTalk or LeaguePals, where the center pays and the secretary pays nothing [4][6]; I found no count of how many. "leaguesecretary" gets 40,500 US searches a month [8e], which is bowlers looking up standings that BLS uploads to leaguesecretary.com [14]; with the League Secretary app's 2.7K ratings [15], it shows BLS is widely used, but it is navigational traffic for an existing brand, not buyers we can win.

**Ceiling, my arithmetic.** If every certified league paid the BLS upgrade price: 29,026 x USD 42 = USD 1,219,092 a year (about Rs 11.5 crore). That is the whole category, held today mainly by BLS and the center tools, not our reachable share.

## Problem

- **Pain:** Real but moderate. Each week the secretary enters three games per bowler, recomputes averages and handicaps, scores team points and posts a standing sheet; a forum poster asking for a spreadsheet lists exactly these fields (week, games, three games a week, average, high game, high series, total pins) [16]. BLS works but is Windows only (Windows 10, 11 and Server, not S Mode) [3], so a Mac, Chromebook or phone secretary has a real problem. A Windows secretary has a working, cheap tool.
- **Frequency:** Weekly, for a season of roughly 30 weeks, every year. The job repeats, which suits a per season price.
- **How people solve it today:** BLS on Windows [3]; center software the center pays for (LaneTalk [4], LeaguePals [6]); free BowlSec with ads [5]; Spare Me! on Apple devices [13]; spreadsheets [16]; a free Taskade tracker [11].
- **Sceptic's note:** the pain peaks at season start (setting up leagues and rules) and when a secretary hands over to a successor. Mid-season, the secretary has already entered weeks of history in whatever tool they use and will not move it. Today is 29 Nov 2026, deep into the fall season.

## Competition

INR at 94.2754.

| Alternative | Price (own page or listing) | What it does | Source |
|---|---|---|---|
| CDE Software BLS-2026 Standard | USD 155 (Rs 14,613) new; USD 42 (Rs 3,960) upgrade from BLS-2025; USD 75 from 2024; USD 105 from 2023; covers Fall 2025 to Summer 2026 | Full secretary program "built for secretaries managing one or two simple leagues"; Windows only; uploads to leaguesecretary.com and bowl.com | [3] |
| CDE Software BLS Professional | USD 225 (Rs 21,212) a season (venture evidence) | More leagues and features; Windows only | [3a] |
| LaneTalk League Manager | USD 500 (Rs 47,138) a year per center, unlimited leagues; 3 month free trial for selected centers | Automatic score import, standings, averages, handicaps; only Qubica Conqueror X v14 or later; secretary use without a connected center not stated | [4] |
| LeaguePals (Brunswick) | App free; bowlers join free, 5% fee on payments; a Premium package exists, price not shown | Cloud league scoring, payments, accounting, aimed at centers; whether a lone secretary at a non-Brunswick center can use it free is not stated on any page I could read; app rates 2.2 from 44 ratings | [6][7][17] |
| BowlSec (Microsoft Store) | Free with ads; full subscription price not shown on the listing | Secretary duties free with ads; subscription adds treasurer, awards, some reports; 30 day trial; Windows only | [5] |
| Spare Me! | USD 2.99 (Rs 282) once | League Secretary feature with a 7 point system, schedules, teams, standings sheets; handicap not mentioned; iPhone, iPad, Apple silicon Mac only | [13] |
| R2 Sports bowling leagues | USD 20 (Rs 1,885) per league activation, plus USD 5 per team and USD 2 per team division; 5.5% card fee optional. A 12 team league in one division: 20 + 60 + 2 = USD 82 (Rs 7,730) | Schedules, score updates, printed league sheets, results online; averages, handicaps and standings not mentioned | [12] |
| Taskade Bowling League Tracker | Free to clone, preview without signup | "Standings, handicaps and averages for a weekly bowling league, with lane pairs, captain score entry"; cloning needs a Taskade account; quality untested | [11] |
| Spreadsheets (Excel, Google Sheets) | Free | Secretaries build their own; "bowling league spreadsheet" shows 0 US searches [8f], so few look for a template | [16][8f] |
| Perfect Secretary (Treasure Software) | Price not found | Named by USBC as a program that uploads standing sheets | [18] |
| leaguesecretary.com and the League Secretary app | Free to bowlers | Viewer only; data uploaded with BLS; the app says it does not run or score a league | [14][15] |

Two products named in a listicle, Spareable and BowlerX [19], could not be found on their own pages today, so I do not count them.

**The gap.** No verified free tool does all of: any device including phone and Mac, no install, no connected center, computes averages, handicaps, team points and a USBC ready standing sheet. That gap is real for Mac, Chromebook and phone secretaries outside LaneTalk and LeaguePals centers. But it is narrower than the screen said: Taskade's free tracker claims the core calculations in a browser [11], BowlSec gives Windows users the job free with ads [5], and LeaguePals may already be free for a secretary [6][7]. USBC accepts a manual PDF standing sheet from any software [18], so our output would be accepted.

## Willingness to pay

- **For:** Secretaries or their leagues pay CDE every season: USD 155 new, USD 42 to upgrade [3], and CDE already sells the next season (venture evidence [3b]). Centers pay LaneTalk USD 500 a year [4]. PinPortal sells standings websites to centers at USD 10 to 15 a month (venture evidence [20]). Spare Me! charges USD 2.99 [13].
- **Against:** The repeat buyer pays USD 42 a season [3], which is Rs 3,960 a year or about Rs 330 a month, under the owner's Rs 500 a month bar (config.ideaScreen). Only a new BLS buyer pays USD 155 (about Rs 1,218 a month over 12 months). A league in a LaneTalk or LeaguePals center pays nothing at the secretary level [4][6]. Free options exist on Windows (BowlSec [5]) and in the browser (Taskade [11]).
- **Price we could charge:** USD 39 (Rs 3,677) a season per league for multi league, cloud backup and co-secretary, my assumption, just under the BLS upgrade. Not tested.
- **Payment rail:** none. company/approvals/ap-2.json decided "do nothing for now"; a USD rail for US buyers needs the owner's identity.

## Distribution

Only search, to pages and free tools on our own subdomain. Volumes from seodata.dev US, read 29 Nov 2026 [8]. Page one from WebSearch standard, 29 Nov 2026.

| Search term | Monthly volume | CPC, competition | Who holds page one now |
|---|---|---|---|
| bowling league software | 1,600 [8a] | USD 4.92, 0.07 | R2 Sports, LaneTalk (2), LeaguePals app, gitnux (2), a umb.edu spam page, a Squarespace site (2), Spare Me!, wifitalents (2), zipdo (2), worldmetrics, CDE (2), leaguesecretary.com, lss.bowl.com [9] |
| bowling league secretary software | 720 [8a] | USD 2.43 | BowlSec, League Secretary app, leaguesecretary.com, LaneTalk, CDE, lss.bowl.com, archives and listicles (venture screen) |
| bowling league management software | 320 [8a] | USD 21.37 | not searched separately |
| free bowling league secretary software | 70 [8b] | USD 1.93 | not searched separately |
| free bowling league software | 50 [8b] | | not searched separately |
| bowling secretary software | 30 [8a] | | not searched separately |
| cde bowling software / bls bowling software | 210 / 90 [8c] | | brand terms for CDE, not ours to win |
| bowling league secretary | 2,400 [8d] | USD 0.72 | League Secretary app, USBC workshop PDF, a center duties PDF, lss.bowl.com, leaguesecretary.com, archives, PBA rules template, Wikipedia, LaneTalk [21]; mostly how to and navigational |
| league secretary / leaguesecretary | 40,500 [8e] | | navigational to leaguesecretary.com [14] |
| bowling handicap calculator (cluster) | 1,600 [8g] | USD 9.95, 0 | gobowling.com, Alibaba, Medium, bowlingball.com, calculator.academy, printyourbrackets, legionreport, everycalculators (2), at least six pages.dev calculator clones, an App Store app [10] |
| how to calculate bowling handicap | 720 [8h] | | same calculator and guide sites [10] |
| bowling league standings | 480 [8i] | | not searched; likely bowlers looking up their own league |
| bowling standings sheet / bowling league spreadsheet | 0 / 0 [8j][8f] | | |

**Could a new subdomain page rank and convert?**

- **For:** The buyer terms total about 2,700 a month (1,600 + 720 + 320 + 50 + 30 [8a][8b]; the 70 free secretary term overlaps). Page one for "bowling league software" has at least 9 weak results (gitnux, wifitalents, zipdo and worldmetrics listicles, two Squarespace pages, a spam page) [9], and competition is 0.07 [8a]. A working free tool that does the job matches the intent better than a listicle.
- **Against:** The helper pages do not help much. "bowling handicap calculator" is held by gobowling.com, bowlingball.com and a wall of calculator sites and clones [10]; it is also bowlers checking their own handicap, not secretaries buying software. "standings sheet" and "spreadsheet" get 0 searches [8f][8j]. The big "league secretary" numbers are navigational to CDE's leaguesecretary.com [8e][14]. So the buyer pool is the 2,700 software searches, and a new subdomain with no backlinks still has to pass CDE, LaneTalk and R2 Sports.
- **Verdict:** 3. Buyer terms are small but page one is soft; helper terms are crowded and off target.

## Unit economics

Assumptions (mine, not measured): free tier one league in the browser; paid USD 39 (Rs 3,677) a season per league; no ads; Vercel free plan, cash cost Rs 0. Paid features need a backend and a payment rail that does not exist (ap-2). Click-through and conversion rates are assumptions. Seasons start around August, so the 90 day window (29 Nov 2026 to 27 Feb 2027) is mid-season.

- **Worst:** USD 0 (Rs 0). No payment rail inside 90 days, or no secretary switches mid-season. 0 x USD 39 = 0.
- **Likely:** USD 39 (Rs 3,677). Position 6 to 10 for the software terms by day 60: 2,700 searches a month x assumed 2% click-through = 54 visits a month, about 54 over the window's last month; assumed 4% start a free league = 2 secretaries; assumed 1 in 2 pays mid-season for backup or a second league = 1 x USD 39 = USD 39.
- **Best:** USD 351 (Rs 33,090). Top 3 by day 30: 2,700 x assumed 10% = 270 visits a month x 2 months = 540 visits; assumed 8% start a free league = 43; assumed 20% pay = 9 x USD 39 = USD 351. The handicap calculator adds little: page two at about 1% of 1,600 = 16 visits a month of mostly bowlers.
- **Costs:** Rs 0 cash for the free browser version. The paid tier needs a free tier backend for shared league data and backups, which is more build and some data risk (names and scores of bowlers).

## Sizing

To follow: the sizing agent (Farhan) adds this in cases/bowl-league.sizing.json.

## Risks

- **It would prove me wrong if** pages on bowl-league.anchit-tandon.com reach 300 or more Google Search Console impressions a week for the bowling league software terms by 28 Feb 2027. I expect under 100.
- **It would prove me wrong if** 25 or more secretaries create a league in the free tool by 27 Feb 2027 (90 days), despite mid-season. I expect under 5.
- **It would prove me wrong if** LeaguePals support confirms it charges a lone secretary, or refuses leagues outside Brunswick centers; that would widen the free gap. Today this is unknown [6][7].
- **Free rival risk:** Taskade's free tracker [11] and free BowlSec [5] already cover part of the job; if CDE ships a browser BLS, the gap closes.
- **Price risk:** the returning BLS buyer pays USD 42 a season [3], about Rs 330 a month, so our price is capped near that and under the Rs 500 a month screen.
- **Timing risk:** secretaries choose tools at season start; the next big window is about August 2027, outside the 90 day test.
- **Payment risk:** no payment rail (ap-2); US buyers need a USD rail in the owner's name.
- **Legal risk:** low if we stay clear of brackets and sidepots and do not use USBC, BLS, LaneTalk or Brunswick names as our brand (venture legal note).

## Options

- **Proceed:** build the free browser secretary tool with averages, handicaps, team points and a PDF standing sheet, paid multi league and backup at about USD 39 a season. Expected 90 day revenue USD 0 to 351, likely about USD 39.
- **Pivot to a timed launch:** park the venture and build the free tool in June to July 2027 so it is ranking before the August 2027 season start; same product, better timing, still capped near the USD 42 upgrade price.
- **Stop:** kill bowl-league; keep the findings that the buyer terms are about 2,700 a month with a soft page one, that "league secretary" volume is navigational to CDE, and that the returning buyer pays only USD 42 a season.

## Scorecard

| Key | Score | Reason |
|---|---|---|
| pain | 3 | A weekly chore every season for each of 29,026 certified leagues [1]; BLS is Windows only [3], but Windows secretaries have a working cheap tool. |
| willingnessToPay | 3 | Secretaries pay CDE every season [3] and centers pay LaneTalk USD 500 a year [4]; but the repeat buyer pays USD 42, about Rs 330 a month, and center leagues pay nothing at the secretary level. |
| marketSize | 3 | At most one buyer per league, 29,026 certified leagues, flat membership [1][2]; whole category ceiling about USD 1.2 million a year at USD 42. |
| distribution | 3 | About 2,700 buyer searches a month [8a] with at least 9 weak page one results [9]; helper terms crowded by calculator sites [10] and the big volumes are navigational to CDE [8e]. |
| competitionGap | 2 | No verified free tool for a phone or Mac secretary without a center, but Taskade's free tracker claims the core calculations [11], BowlSec is free on Windows [5], and LeaguePals may be free [6][7]. |
| speedToRevenue | 2 | The free tool is a 48 hour build, but it is mid-season, there is no payment rail (ap-2), and likely 90 day revenue is about USD 39. |
| recurringRevenue | 4 | BLS sells a new edition every season with paid upgrades [3], so per season renewal is a proven pattern. |

Total: 20 of 35. Bar: 24 total, none under 2, willingnessToPay and distribution at least 3. Passes the required keys at exactly 3 and has none under 2, but fails on total.

## Recommendation

No-go. The job is real, weekly and paid for, and the buyer search terms have a soft page one. But the market is small and flat (29,026 certified leagues), the repeat buyer pays only USD 42 a season to CDE, which is under the owner's Rs 500 a month bar, many leagues sit in centers whose software is paid by the center, and the free gap is narrower than the screen found (Taskade, BowlSec, possibly LeaguePals). It is also mid-season with no payment rail, so likely 90 day revenue is about USD 39. If the CEO wants to keep the idea, the timed launch in June to July 2027 is the only version I would back.

## Sources

1. USBC 2025 annual report (2024-2025: 1,075,194 members, 10,280 certified tournaments, 29,026 certified leagues): https://images.bowl.com/bowl/media/assets/usbc/about/051826_2025-annual-report_final_1.pdf
2. USBC, A Future For The Sport, 2025 recap, 2026 preview (membership by season, 2025-26 forecast down less than 1%, more than 3,400 centers measured): https://bowl.com/news/a-future-for-the-sport-2025-recap,-2026-preview
3. CDE Software shop, BLS-2026 Standard (USD 155 full, USD 42 upgrade from 2025, USD 75 from 2024, USD 105 from 2023, Fall 2025 to Summer 2026, Windows only, "one or two simple leagues"): https://shop.cdesoftware.com/bls-2026-standard
   - 3a. BLS-2026 Professional, USD 225 (venture evidence): https://shop.cdesoftware.com/bls-2026-professional
   - 3b. BLS-2027 Standard already on sale (venture evidence): https://www.cdesoftware.com/products/league-software/bls-2026-standard-2/
4. LaneTalk League Manager FAQ (USD 500 a year per center, Qubica Conqueror X v14 or later only, 3 month free trial for selected centers): https://lanetalk.com/?p=4179
5. BowlSec on the Microsoft Store (free with ads, full subscription adds treasurer and awards, 30 day trial, Windows): https://apps.microsoft.com/detail/9wzdncrdf51q?hl=en-US
6. LeaguePals help center, Introducing Bowlers ("Joining is always free" for bowlers, 5% transaction fee, depends on center's banking): https://leaguepals.freshdesk.com/support/solutions/articles/44002493606-introducing-bowlers
7. LeaguePals help center, Virtual League Secretary (included with the Premium package, price not shown) and Signing Up (sign up path creates a center account): https://leaguepals.freshdesk.com/support/solutions/articles/44002494329-virtual-league-secretary , https://leaguepals.freshdesk.com/support/solutions/articles/44002493533-signing-up
8. seodata.dev US, read 2026-11-29:
   - 8a. bowling league software 1,600 (similar: bowling league secretary software 720, bowling league management software 320, bowling secretary software 30): https://api.seodata.dev/v1/keyword?q=bowling+league+software&country=us
   - 8b. free bowling league software 50 (similar: free bowling league secretary software 70): https://api.seodata.dev/v1/keyword?q=free+bowling+league+software&country=us
   - 8c. bls bowling software 90 (similar: cde bowling software 210): https://api.seodata.dev/v1/keyword?q=bls+bowling+software&country=us
   - 8d. bowling league secretary 2,400: https://api.seodata.dev/v1/keyword?q=bowling+league+secretary&country=us
   - 8e. league secretary 40,500 (same as leaguesecretary; leaguesecretary.com bowling league 880): https://api.seodata.dev/v1/keyword?q=league+secretary&country=us
   - 8f. bowling league spreadsheet 0: https://api.seodata.dev/v1/keyword?q=bowling+league+spreadsheet&country=us
   - 8g. bowling handicap calculator 1,600 (calculate bowling handicap cluster): https://api.seodata.dev/v1/keyword?q=bowling+handicap+calculator&country=us
   - 8h. how to calculate bowling handicap 720: https://api.seodata.dev/v1/keyword?q=how+to+calculate+bowling+handicap&country=us
   - 8i. bowling league standings 480: https://api.seodata.dev/v1/keyword?q=bowling+league+standings&country=us
   - 8j. bowling standings sheet 0: https://api.seodata.dev/v1/keyword?q=bowling+standings+sheet&country=us
9. Page one, "bowling league software" (WebSearch, 29 Nov 2026): https://www.r2sports.com/cart/files/84/Bowling-League-Software.asp , https://lanetalk.com/?p=4179 , https://lanetalk.com/?p=4105 , https://apps.apple.com/us/app/-/id1171510944 , https://gitnux.org/best/bowling-software/ , https://gitnux.org/best/bowling-league-software/ , https://siegfriedt-survey.umb.edu/pti/bls-bowling-software , https://richard-price-9rnc.squarespace.com , https://apps.apple.com/us/app/spare-me/id1664303754 , https://wifitalents.com/best/bowling-league-software/ , https://zipdo.co/best/bowling-league-software/ , https://worldmetrics.org/best/bowling-league-software/ , https://cdesoftware.com/?p=1267 , https://leaguesecretary.com/about , https://lss.bowl.com/leagueStandingSheets/instructions.jsp
10. Page one, "bowling handicap calculator" (WebSearch, 29 Nov 2026): https://www.gobowling.com/?p=12201 , https://bowlingball.com/BowlVersity/how-to-calculate-bowling-handicap , https://calculator.academy/bowling-handicap-calculator/ , https://www.printyourbrackets.com/bowling-handicap-calculator.php , https://legionreport.com/bowling-handicap-calculator/ , https://everycalculators.com/calculate-bowling-handicap.html , https://calcbee.pages.dev/calculators/health/sports/bowling-handicap-calculator , https://bowlrevolution.pages.dev/tools/handicap-calculator/ , https://apps.apple.com/us/app/id1219153440
11. Taskade, Bowling League Tracker (free to clone, preview without signup, standings, handicaps and averages): https://www.taskade.com/app/bowling-league-tracker-jo9jwb165qyvann9
12. R2 Sports, Bowling League Software (USD 20 per league activation, USD 5 per team, USD 2 per team division, 5.5% card fee): https://www.r2sports.com/cart/files/84/Bowling-League-Software.asp
13. Spare Me! on the App Store (USD 2.99, League Secretary with 7 point system, iPhone, iPad, Apple silicon Mac): https://apps.apple.com/us/app/spare-me/id1664303754
14. leaguesecretary.com, About (CDE Software and NABSO joint venture since 2001, leagues upload weekly with BLS): https://leaguesecretary.com/about
15. League Secretary app on the App Store (free, 4.8 from 2.7K ratings, data uploaded with CDE BLS, viewer only): https://apps.apple.com/us/app/id1607685170
16. MrExcel forum, bowling league secretary spreadsheet request (fields a secretary tracks): https://mrexcel.com/board/threads/bowling-league-secretary.477600
17. LeaguePals on the App Store (free, 2.2 from 44 ratings, "designed for bowlers and centers") and Brunswick's LeaguePals page (aimed at centers, no price): https://apps.apple.com/us/app/leaguepals/id1171510944 , https://brunswickbowling.com/bowling-centers/equipment-parts-supplies/scoring-management/management/league-pals
18. USBC league standing sheet instructions (Perfect Secretary, BLS, or manual upload from any software; PDF recommended): https://lss.bowl.com/leagueStandingSheets/instructions.jsp
19. gitnux, Top 8 Best Bowling League Software of 2026 (names Spareable and BowlerX, no prices): https://gitnux.org/best/bowling-league-software/
20. PinPortal on AlternativeTo (USD 500 to 700 once or USD 10 to 15 a month, venture evidence): https://alternativeto.net/software/pinportal/about/
21. Page one, "bowling league secretary" (WebSearch, 29 Nov 2026): https://apps.apple.com/us/app/id1607685170 , https://bowl.com/getmedia/40172c8d-5eec-4364-b9af-04d062eea66e/091324_League-Secretary-Workshop.pdf , https://boardwalkbowl.com/wp-content/uploads/2024/06/4-LeagueSecretaryDuties.pdf , https://lss.bowl.com/leagueStandingSheets/instructions.jsp , https://leaguesecretary.com/about , https://www.pba.com/sites/pba/files/2022-09/PBA-LBC-League-Rules-Template-v8-09-15-2022.docx , https://Www.wikipedia.org/wiki/Bowling_league , https://lanetalk.com/?p=4636
