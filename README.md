# Financing Finder

Prototype for the Development Bank of Jamaica challenge at Tech Beach. Door:
**for the baker**. A small business owner answers seven plain questions and
gets a readiness pack: which DBJ programmes fit and why, which ones don't and
why, where to apply, and which documents they have and still need, with how to
get each one. They can print it or send it on WhatsApp.

## When something doesn't fit

No one leaves with a bare "no":

1. **Close to a yes.** A programme that missed on exactly one answer is shown
   as "one step away", with how to get there and a "Change my answer" button
   in case the person picked the wrong one. Only answers that can genuinely
   be close count (kind of business, amount, time trading, sales,
   documents). A different need, or saying the hurricane hit you when it
   didn't, is never offered as a fix.
2. **Check your answers.** Every answer is listed with a Change link; the
   results update straight away.
3. **More places to get help.** DBJ directly, JBDC, the government BizBoost
   loan, and credit unions or microfinance lenders, on every results page.

The questions are worded to welcome: a "not sure" on most of them, "a best
guess is fine", and a promise up front that nothing is saved and nobody's
credit is touched.

## What comes next

[`docs/underwriting-and-vetting.md`](docs/underwriting-and-vetting.md):
how a readiness pack reaches a loan officer and DBJ, how it is vetted, and a
one-day build slice for the officer's screen.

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

Then open http://localhost:4173. No dependencies. To publish or update the GitHub demo, the repo owner runs `sh scripts/publish.sh`.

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
