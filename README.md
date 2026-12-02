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

## The loan officer's screen

[`officer.html`](public/officer.html) ("For loan officers" in the footer) is
the first slice of [`docs/underwriting-and-vetting.md`](docs/underwriting-and-vetting.md):

1. The applicant taps **Send to my loan officer** on their results (the
   phone's share menu, or a download on a laptop): a case file
   with a random case code, their answers and the rules version (as-of date
   plus a fingerprint of `rules.json`). No name or ID.
2. The officer opens it, or a sample case, and works a **checklist**: a
   progress bar ("1 of 4 checked for ORBIT"), and each fact in plain words
   with an icon, never colour alone: **Not checked yet**, **Document
   received** (a document that can confirm it is attached), **Checked**, or
   **Differs from what was said**. What needs the officer comes first,
   mismatches on top; checked facts and facts the programme does not use fold
   away. The common case is one tap, "Checked, it matches", against a
   document chosen from a select list: what is in the case first, then what
   would confirm it if seen at the branch, then "Something else…" (a site
   visit, a call). When nothing in the case can confirm a fact, the row says
   so up front and names what would; "Ask the applicant for it" marks it
   **Asked the applicant** and puts that document in the "Not yet" message.
   "Doesn't match?" opens a picker for what the document says. A bar at the
   bottom of the screen keeps progress, what Approve waits on, and "Go to
   decision" in view.
   Accepting a document offers to check the facts it shows (`proves` in
   `rules.json`, which DBJ owns), and Approve says in short words what it
   waits on.
3. The rules run twice, on what was said and on what is verified. A result
   that changed after checking is highlighted; a pass that rests only on what
   was said has a dashed border.
4. **Approve** stays shut until every rule passes on verified facts or a
   recorded override. An override needs a reason, the officer's words and the
   evidence, and the rule's own result stays beside it.
5. The officer approves, declines or says "not yet", and the message to the
   applicant is drafted from the rules' own reasons. A decline gives the
   reasons, what they can do, other help that still fits, DBJ's contact, and
   a way to ask a person to look again.
6. **Record decision** saves a decision record: officer, lender, every fact
   and its status, every rule result and override, the rules fingerprint and
   the message. A record is never edited; a change is a new record that names
   the one it corrects.

## Works with a weak signal, and reads aloud

1. **No signal needed after the first visit.** A small service worker
   (`public/sw.js`) keeps a copy of the app on the phone. It always tries
   the network first, so people get the newest version when online, and
   answers from the copy when the signal drops. The deploy stamps the copy's
   name with the commit, so old copies are cleared. It caches only the app's
   own files, never answers or photos. A note says when there is no signal.
2. **"Read this to me"** on every screen reads the question and each choice,
   or the results with their reasons, using the phone's own voice (Jamaican
   English where the phone has it). Nothing is sent to a server.

## Trust, privacy and access

1. **Stay safe from loan scams.** A line on the welcome screen and a card on
   every result: nobody can guarantee a loan or grant for a payment; never
   send money, a deposit, a PIN or a password to someone promising a loan on
   WhatsApp, social media or the phone; real fees are written into the
   lender's loan agreement; call DBJ before paying anything. The words live
   in `rules.json` (`safety`), so DBJ owns them. It does not say DBJ
   "never charges fees": its own pages list a commitment fee and a guarantee
   fee.
2. **A plain-language privacy notice** ([`privacy.html`](public/privacy.html)):
   what is asked, where it is kept and for how long, what is sent and to
   whom (including the host seeing an internet address, a WhatsApp share,
   and online voices), what a saved case holds, what changes when accounts
   arrive, and the Data Protection Act. It has its own "Clear everything
   from this phone" button.
3. **Accessibility.** Every text colour passes WCAG AA contrast (4.5:1) in
   light and dark; a visible focus ring; buttons at least 44 px tall; each
   new screen's heading takes focus so screen readers announce it; motion
   off for people who turn it off.

## The AI helper (optional)

A person can describe their business in their own words, in Jamaican English
or Patois, instead of answering the questions. Claude suggests answers; the
person must keep or change every suggestion before anything counts.

1. **Disclosure first.** What is sent (only the words typed; long numbers
   removed on the phone), to whom (the helper service, then Claude by
   Anthropic), that the helper keeps nothing, and that it never decides
   eligibility. A consent box must be ticked. The privacy notice has a full
   section.
2. **Grounded suggestions only.** Claude returns, per question, an option key
   (or "not said") and the exact words it relied on. The page drops any
   suggestion that is not a real option or whose words are not in what the
   person typed (`public/assist.js`).
3. **Human review.** Each suggestion shows the words it came from, with
   Keep and Change. Continue is refused until every suggestion is reviewed;
   the remaining questions are then asked as usual. Any answer can be changed
   later.
4. **Provenance travels.** The case file and saved progress record which
   answers the AI suggested and whether the person kept or changed them; the
   officer's checklist shows it; the decision record keeps it. The typed words
   are never saved.
5. **The server** (`server/`): one Claude Opus 5.5 call with structured
   output, at low effort; only the finder's own pages may call it; text capped
   at 1,200 characters, 10 requests a minute per caller, nothing logged; a
   page on different rules is told to refresh. It runs on AWS Lambda; locally,
   `ASSIST_MOCK=1 npm start` in `server/` runs a keyword stand-in for
   testing the screens without a key. Until `public/config.js` names the
   deployed URL, the public site does not offer the helper.

## Stop and come back

Answers and document photos are saved on the applicant's own phone as they
go (IndexedDB), so a half-filled form is there when they come back:
"Welcome back: 3 of 7 questions answered. Carry on?" Nothing is sent
anywhere. Once older than 30 days it is deleted the next time the page is
opened (a web page cannot act while closed), "Clear it from this phone" sits under
every screen, and "Start again" clears it too. What comes back is checked
like a case file. Where a phone blocks storage, the page works as before
without saving.

## Document photos

1. On their results, the applicant can add a photo or PDF for each document
   the matching programmes ask for. Photos are shrunk on the phone (about
   1600 pixels, JPEG) so a case stays small enough for WhatsApp, and the
   original file name is not kept. Adding a photo ticks that document as held.
2. Photos travel inside the case file. Nothing is uploaded.
3. Only JPEG, PNG and PDF are accepted, up to 4 MB each, and the officer
   screen checks each file's first bytes match its type, so a disguised file
   is refused before anything is shown.
4. Each photo carries a fingerprint. The officer screen recomputes it and
   warns if a photo changed after it was added.
5. The officer marks each document Seen, Accepted or Rejected (with why).
   "Not yet" pre-fills with rejected and missing documents. The decision
   record keeps each document's fingerprint and review, never the photo.

Everything runs in the browser and nothing is uploaded. Not built yet: a
shared case link or QR code, progress tracking for the applicant, and any
storage or lender inbox (the design note covers them).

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

## DBJ's side: the rules desk

[`desk.html`](public/desk.html) ("For DBJ" in the footer) is where DBJ owns
the rules.

1. **Every rule in plain words**, with the words applicants see when they
   pass or fail it. The rule that says what a programme is for is marked
   ("What this programme is for"), separate from the gates.
2. **Change a rule and see whom it reaches before it goes live.** The desk
   runs the change against every combination of answers the seven questions
   allow (46,080) and says how many it opens to or shuts out, with distinct
   examples. Raising ORBIT's cap from J$30M to J$50M opens it to 384 more
   combinations and shuts out none. A save downloads a new `rules.json` to
   publish; every case and decision names the rules fingerprint it was made
   under, so a change never silently rewrites an old decision.
3. **What people need.** Drop in case files and decision records (both hold
   no names; the page keeps counts only): what people ask for, whom each
   programme reaches, which rule shuts out the most people who otherwise fit,
   which rules officers override, and why documents are rejected. A
   programme's purpose rule (a farming loan's "for farming") is its scope,
   not a barrier, so it is never counted as shutting people out. A made-up
   demo set (400 seeded, randomly generated applicants) is labelled as
   made-up on screen.

## Decisions

1. **No account before submitting; an account after** (ruled by Joe,
   2026-12-02). Until someone submits an application, their progress (answers
   and document photos) is saved on their own phone only: never sent
   anywhere, deleted after 30 days, and clearable at any time. Once they
   submit, they need an account so they can track the application and
   message the loan officer. Not built yet; open: how they sign in, where the
   accounts are hosted, and who is the data controller under the Data
   Protection Act (see the design note's open questions).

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
