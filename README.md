# Financing Finder

Prototype for the Development Bank of Jamaica challenge at Tech Beach. Door:
**for the baker**. A small business owner answers seven plain questions and
gets a readiness pack: which DBJ programmes fit and why, which ones don't and
why, where to apply, and which documents they have and still need, with how to
get each one. They can print it or send it on WhatsApp.

## How it decides

Eligibility is decided by rules held as data in
[`public/rules.json`](public/rules.json), not by a model. Each programme lists
conditions, and each condition carries a plain-language reason for a pass and
for a fail. An answer of "not sure" makes a programme a *might fit*, never a
fit or a no. The engine is [`public/engine.js`](public/engine.js). The rules
file is the part DBJ would own and keep true.

## Run it

```bash
npm start
```

Then open http://localhost:4173. No dependencies.

```bash
npm test
```

## What the data rests on

Programme details come from DBJ's public pages and JIS, OPM and Gleaner
reports, read on 2 December 2026. Each programme card links its source. Not
confirmed, and marked so in the app:

1. DBJ's own pages conflict on the MSME ceiling (J$425M on most pages, J$150M
   on one). The app uses J$425M.
2. M5 Recovery: loan range (up to J$50M, or J$20M to J$50M) and the rate-fix
   period; detailed guidelines were still to come.
3. Energy Audit Grant amount (J$200,000 or J$500,000).
4. Tool Loan, VTA and IGNITE current terms and whether they are open.
5. Lenders: DBJ's site names only ORBIT's four banks. No other lender list
   or locations are published, so the app names no others.
6. Rates for the SME, Comprehensive and Agribiz loans are not published.

Amounts are matched on the bottom of the band a person picks, so someone
picking "J$30M to J$50M" may still fit a J$40M cap.
