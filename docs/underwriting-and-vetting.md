# From readiness pack to a decision: underwriting and vetting

Financing Finder gets a business owner to a lender's door with a readiness
pack. This note designs the next door: what the loan officer receives, how
it is vetted, and how the decision comes back in plain words.

**How facts are marked.** A linked claim was read from that source on 2
December 2026. *Unconfirmed* means not read from any source. Programme
details come from [`public/rules.json`](../public/rules.json).

## 1. The handoff

### What the officer gets today

1. Seven answers, all self-reported, some only as bands.
2. The programmes that fit, might fit or don't, each with a reason.
3. A document list: held (ticked by the applicant, never seen) and still
   needed.

### What the officer needs that the pack doesn't carry

1. Who the person is: name, ID, TRN, contact. The pack holds none of these,
   on purpose.
2. The exact amount and purpose, not a band.
3. Months of trading. The pack asks in bands, and DBJ's CEF page
   distinguishes start-ups trading more than 12 months from other businesses
   trading more than 24 months ([dbankjm.com/cef](https://dbankjm.com/cef/)).
   `rules.json` passes from 12 months (the start-up tier) and the CEF card
   now says the larger tiers need 24 months; the officer confirms which tier.
4. Credit history. The CEF page requires "a satisfactory credit history"; the
   pack cannot know this.
5. Repayment capacity, collateral, and the lender's own customer checks
   (*unconfirmed* which checks each Jamaican lender requires).
6. Consent to a credit check and to sharing data with DBJ (*unconfirmed*
   what form Jamaican law requires).

### What travels, and how

One structured **case record** travels: the answers (each marked *said*),
the rule results and reasons, the rules version, and the document checklist.

1. **Printed page and QR code.** The printed pack carries a short case code
   and a QR code. The QR holds only a link with a random case code, never a
   name, TRN or amount, so a lost page leaks nothing.
2. **Shared link.** WhatsApp sends the same link. The officer opens it and
   sees the case on their screen.
3. **Documents by WhatsApp photo.** The link opens an upload page where the
   applicant adds phone photos against each checklist item, so they land in
   the case, not in an officer's personal chat.
4. **A lender inbox** is the end state, once a lender agrees to it.

```mermaid
flowchart LR
  A[Applicant answers 7 questions] --> B[Readiness pack + case code]
  B -->|QR on print / WhatsApp link| C[Applicant adds document photos]
  C --> D[Loan officer screen]
  D -->|re-run rules on verified facts| D
  D --> E{Lender credit decision}
  E -->|approve + needs guarantee| F[DBJ CEF / programme check]
  F --> G[Decision record]
  E -->|decline or not yet| G
  G --> H[Plain-language message to applicant]
```

## 2. Two vetting layers

### Layer 1: the lender's credit underwriting

1. **Pre-checked automatically:** documents present; amount within the
   programme cap; answers consistent with each other.
2. **Human judgment:** whether a document is genuine and readable; whether
   the cash flow can carry the repayment; collateral value; credit history;
   character. *Unconfirmed:* each lender's own policy for these.

### Layer 2: DBJ's programme eligibility and guarantee check

DBJ decides whether a loan qualifies for its money or its guarantee. For CEF
the lender assesses the application and "where appropriate" applies on the
borrower's behalf ([dbankjm.com/cef](https://dbankjm.com/cef/)).

1. **Pre-checked automatically, from rules:** turnover at or under J$425
   million; months trading; the guarantee tier (up to J$30M at 80%, J$10M at
   90%, start-up J$5M at 80%, per the CEF page); programme caps and sectors
   from `rules.json`.
2. **Human judgment:** "satisfactory credit history"; hurricane damage
   evidence for M5 Recovery, whose detailed guidelines were not yet
   published; sector edge cases (is a bakery with a shopfront "manufacturing"
   or "retail"?).
3. *Unconfirmed:* what the lender actually submits to DBJ for CEF, in what
   form, and how long DBJ takes. The CEF page does not say.

## 3. The underwriter's screen

**One officer, one workflow, one outcome:** a loan officer opens one case,
verifies its facts, and decides on one programme.

**Core idea: run the same rules twice.** The engine runs once on what the
applicant *said* and once on what the officer has *verified*. Where the two
runs differ, the screen shows it.

### Sections, top to bottom

1. **Header.** Case code, date received, officer name, the programme being
   decided, and the rules version (the `asOf` date plus a fingerprint of
   `rules.json`).
2. **Facts.** One row per fact: amount, purpose, sector, months trading,
   turnover, hurricane damage. Each row shows:
   1. the value the applicant gave;
   2. a status badge: **Said** (grey, self-reported), **Seen** (amber, a
      document is attached but not yet checked) or **Verified** (green, an
      officer checked it against a named document);
   3. the verified value, which the officer types in, and the document it
      came from.
3. **Rule results.** For the chosen programme, one row per condition from
   `rules.json`:
   1. the condition's plain reason (`why` or `whyNot`);
   2. the result on what was *said*, and the result on what is *verified*;
   3. a source link to the DBJ page the rule came from, and a "not fully
      confirmed" flag where `confirmed` is false;
   4. a pass that rests only on a *Said* fact is drawn with a dashed border,
      so nobody mistakes it for a checked pass.
4. **Documents.** The checklist with each photo, its state (missing, seen,
   accepted, rejected) and, if rejected, why ("blurred", "expired TCC").
5. **Override.** Each condition row has an "Override" button that requires
   a reason from a short list (rule out of date, evidence outside the rule,
   DBJ advised in writing, other), free text and the evidence. The row then
   shows the rule's result and the person's side by side; the rule's answer
   is never hidden.
6. **Decision.** Approve, decline, or "not yet: needs …". The officer picks
   reasons, and the screen drafts the applicant's message from them.

## 4. Decisions

### The decision record

Each decision is one record in a log, never edited; a correction is a new
record pointing to the old one.

1. Who decided: officer name and role, lender, date and time.
2. What was decided: programme, amount, outcome.
3. Evidence: each fact with its status and source document, and a
   fingerprint of each document file, not the file itself.
4. Rules version: `asOf` and the fingerprint of `rules.json`, so the same
   case can be re-run on the same rules later.
5. Overrides: which condition, the rule's result, the person's result, the
   reason.
6. The message sent to the applicant, word for word.

### How the applicant hears it

The message reuses the reasons already in `rules.json`.

1. **Yes:** "Your loan of J$X under ORBIT is approved. Next: sign at the
   branch by [date]."
2. **No, and why, and what next:** "This loan is not open to you because
   *the guarantee needs at least 12 months of trading*. What you can do now:
   keep records of every sale; come back in [month]; meanwhile, GEMINI+
   helps businesses get loan-ready." The reason is the rule's `whyNot`; the
   next steps come from the programmes that still fit.
3. **Not yet:** "We need a clear photo of your TCC. Send it through your
   link." The case stays open.

Every "no" names the rule and gives a way to ask a person to look again.

## 5. Risks

1. **Self-reported data.** Every answer starts as *Said*. Nothing is
   approved on a *Said* fact alone; the dashed border makes that visible.
2. **Overstating to get a yes.** The two-run view shows where a verified
   fact turned a pass into a fail, and the officer records exact values, not
   bands. Someone who made a mistake gets a correction path, not a mark.
3. **Fairness.** Rules held as data can be read and challenged, unlike a
   model, but a rule can still exclude a group (businesses with no formal
   accounts, say). Count outcomes by parish and sector. Collecting other
   traits to test fairness is itself personal data: ask DBJ first.
4. **Data protection.** Jamaica's regulator, the Office of the Information
   Commissioner, lists eight standards, among them purpose limitation, data
   minimisation, storage limitation and cross-border transfer limits
   ([oic.gov.jm standards](https://oic.gov.jm/page/data-protection-standards)).
   In this design:
   1. the pack and link carry no names or ID numbers;
   2. documents are collected for one loan application and deleted on a
      stated date;
   3. the applicant is told who holds their data and for how long.
   *Unconfirmed:* who the data controller is (lender, DBJ or the app's
   operator), whether photos passing through WhatsApp's servers count as a
   cross-border transfer, and the Act's breach-reporting time limit.
5. **Documents carry personal data** (IDs, TRNs, addresses). Only the
   assigned officer opens them, every opening is logged, and they never go
   into the link, the QR code or the decision record.

## 6. First build slice (one day)

**The officer's verify-and-decide page, no server, no uploads.**

1. The existing app gains an "Export case" button that downloads the answers,
   the results and the rules version as one JSON file.
2. A new `officer.html` loads that file and shows the Facts and Rule results
   sections for one programme.
3. Each fact starts as *Said*. The officer can mark it *Verified* and type a
   corrected value.
4. The page calls `match()` from `engine.js` twice, on said answers and on
   verified answers, and highlights any condition that changed.
5. The officer can override one condition with a reason.
6. The page writes a decision record as JSON and shows the applicant's
   message, built from the rules' `why` and `whyNot`.

It reuses `engine.js` and `rules.json` unchanged, adding only a fingerprint
of the rules file. A test checks that each decision record names its rules
version.

## Open questions for DBJ

1. What does a lender submit to DBJ for a CEF guarantee or an on-lent
   programme, in what form, and would DBJ accept this structured record?
2. Who is the data controller for the case record and the document photos,
   and will DBJ publish its list of Approved Financial Institutions so the
   app can route people to more than ORBIT's four banks?
3. Which figures are current: the MSME ceiling (J$425M or J$150M), CEF's
   trading periods, and M5 Recovery's range and damage evidence?
