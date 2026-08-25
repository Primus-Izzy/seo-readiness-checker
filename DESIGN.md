# SEO Readiness Checker: Design Direction

Grounded in a read of `frontend/src` (App.tsx, index.css, tailwind.config.js, components/*), `mockups/brand-guidelines.html`, `mockups/01-scanner.html` and `mockups/03-results.html`.

---

## 1. The diagnosis

This product has a design system, a written brand language, and a set of mockups, and the running interface uses almost none of it: `tailwind.config.js` defines `text-score`, `text-display`, `text-h1`, `text-title`, `shadow-sm`, `shadow-md` and `max-w-prose`, and a grep of the entire `src` tree finds **zero** uses of any of them, while the one step from that scale that does ship is `text-micro` at 11px, the orphan size the audit says to delete. Worse, the components are still calling a token vocabulary that no longer exists: `rounded-brand`, `bg-surface2`, `text-accent`, `text-primary-dark`, `text-warning`, `text-danger`, `var(--danger)`, `var(--status-fail-bg)` and `var(--status-warn-border)` appear 40-odd times across ReportView, Header, BatchPanel, PasteScan, HistoryPanel, ErrorBoundary, ChecksLibrary and App, and none of them resolve to anything, so a meaningful share of what a user currently sees is not a design decision at all, it is unstyled fallback. That is the uncomfortable part: the flat, rankless, shadowless report the audit measured is not a system being applied badly, it is a system that was written, half-migrated, and abandoned mid-rename, with `.skip-link` sitting in the CSS unused and `Skeleton`/`StatusDot` sitting in `ui.tsx` unused beside it.

On top of that broken foundation sits a structural error: the report is a filing cabinet pretending to be an argument. Five cards of identical geometry, a 24px gap that exactly equals the 24px inset, HTTP trivia in second position, and the six recommendations printed twice in full mean the screen makes no claim about what matters. And the whole layout is tuned for failure: a 30 produces 9,249px of usable document while a 97, the best outcome the product can deliver, collapses to 1,287px ending in an empty box.

---

## 2. The principles

1. **The report argues, it does not file.** Verdict, then plan, then evidence, in that order, and anything that is not one of those three either gets demoted into a line of metadata or gets deleted. Page facts is metadata about the scan, not a finding, and it should never again hold the second position on the page.

2. **Rank with geometry, spend colour on meaning.** Importance is carried by elevation, inset, width and position, so that a report printed in one ink still reads in the right order. The accent hue is reserved for one primary action and the pass state, and nothing else earns it.

3. **Fifty-nine checks are a directory, not a document.** The default state of the evidence is collapsed and grouped, never a flat 7,000px scroll, and the control that filters it must sit next to the thing it changes rather than 1,400px above it.

4. **Every state ends in a door.** No screen may terminate in a message without an action attached: not the failed scan, not the empty filter, not the 97 with nothing left to fix, not the failed batch re-run. If the interface can tell you something went wrong, it can tell you the next press.

5. **A token that is not in the config does not exist.** One vocabulary, enforced by a test that fails the build on any `var(--…)` or utility class the theme does not define, because the current mess proves that a design system nobody can accidentally break is the only kind that survives a rename.

6. **Status is a position before it is a hue.** A failing row is identifiable by where its rail and glyph sit in a fixed left column, so a reader can find problems by running one eye down a channel instead of sweeping 950px sideways per row.

---

## 3. The system

Colour is specified as roles. Assume a neutral canvas and a single accent replace the current mint-and-green palette.

### 3.1 Type scale

Six steps, three weights. Anything off this list is a bug.

| Role | Size / weight | Leading | Use |
|---|---|---|---|
| Score | 48 / 700, tracking −0.03em, tabular | 1.0 | The score numeral inside the ring. Once per report. |
| Display | 40 / 700, tracking −0.02em | 1.1 | Landing h1 only. Never appears on the report screen. |
| Title | 28 / 700, tracking −0.02em | 1.25 | The report h1, which is the scanned host, not the words "SEO Report". |
| Section | 18 / 600 | 1.25 | Card headings. |
| Body | 15 / 400 and 15 / 600 | 1.5 | Check names and emphasis at 600, messages and fix text at 400. |
| Caption | 13 / 400 | 1.5 | Timestamps, counts, snippet destinations, meta strip. |
| Label | 12 / 600, uppercase, 0.06em | 1.5 | Eyebrows, group headers, table headers. |

Deleted: 11px (`micro`), 17px (`lg`), 20px (`title` at its current value), 30px, and the 14 size-and-weight pairs currently in the report. Three leading ratios only: 1.0 for the score numeral, 1.25 for headings, 1.5 for everything else. The current inversion where a 16px check title carries 1.60 leading over 1.43 body goes away by construction.

**Measure.** Every prose run is capped at 68 characters. `max-w-prose` is already defined in `tailwind.config.js:52` and used nowhere. Apply it to check messages, fix sentences and section intros so 1920px stops producing 145-character lines.

### 3.2 Spacing

One 4-point scale: **4, 8, 12, 16, 24, 32, 48, 64**. The half-steps `mt-0.5` (2px), `mt-1.5` (6px), `mt-2.5` (10px) and `py-3.5` (14px) are removed everywhere.

Composition rules, which matter more than the values:

- **Card inset is 24 at every breakpoint.** No `p-5`/`p-6`/`p-8` mixture. ReportView currently carries five different `sm:p-*` variants.
- **Gap between cards is 32.** Grouping only reads if the distance between siblings is strictly smaller than the distance to the next group, and today they are both 24.
- **Gap between page sections is 48.**
- **One left edge.** Every text run in the report starts at exactly 24px from the card edge: section headings, group headers, check names, the report title. Today there are four edges spread over 32px.
- List rows are `py-12px`, not 14.

### 3.3 Radius and borders

Two radii plus pills:

- **16px** for cards. One value, no `p-8` card at 14px next to a `p-6` card at 14px next to inner blocks at 8 and 6.
- **10px** for everything rectangular below card size: buttons, fields, tiles, code blocks, badges, segmented controls, snippet panels.
- **9999px** for pills and status glyph circles only.

Deleted: the current 6 / 8 / 12 / 14 spread, which puts three radii inside a single 150px priority item.

Border rules:

- **1px hairline** is structural separation only, never a decorative frame around content that already has a background step.
- **1.5px** is reserved for exactly two things: the Tier 2 verdict card, and the selected state of a control.
- **Focus ring** is 2px accent at 2px offset, and it must win over component classes. Today `index.css:136` uses `:where(…)` (zero specificity) and loses to `focus:outline-none` on `.field` at `index.css:194`, so every text input in the product has a transparent ring.

Contrast rules for non-text pairs, which is where the current build fails WCAG 1.4.11 at roughly 1.1:1:

- Raised surface against canvas: **≥ 1.5:1**
- Any structural hairline against the surface it sits on: **≥ 3:1**
- Selected-state fill against unselected: **≥ 3:1**, plus a second non-colour signal (a 2px bottom rule and a weight change)
- Gauge track against the card: **≥ 3:1**

### 3.4 Elevation

Three tiers, and only three. Depth is what ranks the page when colour is neutral.

- **Tier 0, flat.** Sunken surfaces, list rows, group header strips, code blocks. No shadow, 1px hairline, background is the sunken role.
- **Tier 1, raised.** Standard cards. `0 1px 2px rgb(ink / 0.05)`, 1px hairline, raised-surface background.
- **Tier 2, lifted.** The verdict card, one per screen, never more. `0 1px 2px rgb(ink / 0.05), 0 8px 24px -12px rgb(ink / 0.14)`, 1.5px hairline.

In dark theme shadows do not read, so the same three tiers are carried by a lightness step instead: canvas, then raised at roughly +4% lightness, then lifted at +8%, with the hairline stepping up to hold its 3:1. `--shadow-sm` and `--shadow-md` already exist in `index.css` and in the Tailwind theme and are applied to nothing.

### 3.5 Colour roles

Structural roles:

`canvas` · `surface-raised` · `surface-sunken` · `hairline` · `hairline-strong` · `ink` · `ink-2` · `ink-3` · `accent` · `accent-soft` · `accent-on`

Two additions the current file lacks:

- **`surface-sunken` must be visibly distinct from `canvas`.** The check-list group headers are painted in `bg-bg`, the page canvas, so inside a white card they read as a hole rather than a subhead band.
- **`gauge-track`, its own neutral, unrelated to the status ramp.** The ring and the bars currently draw their unfilled remainder in `--border`, which in the shipped palette is a pale green, so 70% of a score of 30 is drawn in the reassuring family. In dark theme it resolves near-invisible and the ring loses its reference circle entirely.

Status roles, four only: `status-fail`, `status-warn`, `status-pass`, `status-neutral`, each with an ink, a tint and an edge value.

**Cut `--fair`.** A fifth hue that exists only on the score band is a token nobody can learn. Map score bands onto the three status hues (≥85 pass, 50 to 84 warn, below 50 fail) and let `rating.label` carry the finer distinction in words, which is what `scoreColor()` in `lib/score.ts` is straining to do with a colour it invented for the purpose.

### 3.6 Status encoding

Four signals per status, applied in this priority order. Colour is last and is never sufficient on its own.

1. **Position.** A 3px left rail on the row or card, keyed to status. This is the change that makes 59 rows skimmable: failures form a continuous vertical channel the eye can run down.
2. **Glyph.** ✕ / ! / ✓ / – in a 20px circle, in a fixed left column at a constant x, so the icons stack. Today the badge is right-aligned at four different widths (54, 65, 69, 82px) and the icons never line up.
3. **Word.** Issue / Warning / Pass / Not applicable, in a fixed 96px column with `justify-start`.
4. **Hue.** Tint and edge from the status role.

For proportions, a single-value bar that encodes the integer printed 8px above it carries no information. Replace `ScoreBar` with a **three-segment stacked bar** (pass / warn / fail widths), print all three counts as "5 pass · 3 warn · 1 issue", and remove the `Math.max(2, …)` clamp at `ui.tsx:99` so a true zero renders an empty track instead of a 6px nub that looks like a clipping artefact. Where a category total is 1 or 2, append "from 1 check" so a 100 built on one check does not read like a 100 built on nine.

---

## 4. The report screen

Target page width drops from 1120 to **1000px**, matching `mockups/03-results.html`, with prose capped at 68ch inside that.

### First: the verdict

One Tier 2 card, and it is the only Tier 2 element on the page. Left column: a 12px eyebrow reading "SEO REPORT", then an **h1 at 28/700 carrying the host name**, then the scanned URL as a link at 15, then the rating sentence. Right: the ring at 148px with the 48/700 numeral. Under the rating, one row of three counts backed by the stacked pass/warn/fail bar.

Below that, one 13px meta line: `200 · 619 ms · 559 B · 17 words · 0 internal, 1 external · no redirects`. That line **is** Page facts. The six-tile card at `ReportView.tsx:281` is deleted, along with its `truncate` cells that clip "273 internal / 224 external" on a 1920px screen with 720px of unused gutter.

The card gets `scroll-mt-20`, and post-scan focus moves to the h1 with `tabIndex={-1}` rather than to the 6,294px wrapper div. That fixes three findings at once: the ring stops landing under the sticky header, the full-page green focus outline disappears, and a screen reader lands on a named heading instead of an unlabelled container.

The word "cached" is replaced by "Reusing a scan from 2 minutes ago. Re-scan for a fresh fetch", with Re-scan as an inline control, suppressed entirely under 30 seconds.

### Second: "Do these first"

Tier 1 card, immediately after the verdict, which puts the first fix at roughly y=560 instead of y=850 on a 900px viewport.

Items are **grouped by destination** using `snippet.where`, which the code already computes and currently prints as a 12px grey trailing note: a "Goes in the head" block, a "robots.txt" block, a "Site template" block. One edit per file beats six context switches.

Each item: a 28px rank circle with a 16/700 numeral (currently 24px at 12/700, quieter than the 16/600 label it ranks), the check name, an impact pill at 12px, and a **"+N pts" tag**. The section subtitle at `ReportView.tsx:354` promises "the points each fix recovers" and then prints nothing numeric, while `SeoCheck.weight` sits in `types/seo.ts:27` unused by the report. Join `rec.id` back to `report.checks` and print the number.

Each item gets a **checkbox**, persisted to localStorage alongside the existing history store, keyed on the final URL plus check id, with "3 of 6 done" in the section header. After a re-scan, any check that moved fail to pass is badged "Fixed since your last scan".

**Cut from each item:** the `StatusBadge`. Every entry in this list is by definition a problem, so two chips in the failure palette saying the same thing is noise.

### Third: the evidence, as eight disclosures

This is the structural move. **The "Score by category" grid and the "All checks" section merge into one card.** Eight rows, not eight tiles, each one a disclosure.

A collapsed row shows: category label at 15/600, the three-segment stacked bar, "5 pass · 3 warn · 1 issue", the score, and a chevron. Expanding it reveals that category's checks in place.

This resolves six findings at once. The click now changes something 40px below the pointer rather than 1,400px below the fold, so the tiles stop looking decorative. The 7,000px flat list is gone, so the group header no longer needs to be sticky to tell you where you are. The category select and the page-level Issues/All/Passed segmented control both become redundant and are deleted, taking with them the silent forced filter reset at `ReportView.tsx:313-316` and the empty-state dead ends it produces.

Default open state does the ranking: categories holding a failure open, clean categories collapsed. At a score of 97 that means eight collapsed rows all showing their pass counts, which is a real page instead of a 191px box reading "No issues in this view."

Inside a category, a check row is: `[3px status rail][20px glyph, fixed column][name 15/600, message 15/400 capped at 68ch][badge, fixed 96px column, left aligned]`, at 12px vertical padding and 24px inset.

**Cut:** the full-width monospace value box. It measures 996px wide with a median content length of three characters, and 16 of them together burn 480px of height. Render the value inline after the message when it is under about 48 characters, and break it to its own `w-fit` line only when it is longer.

**Cut:** the duplicate rendering of the six priority items. Inside their category they collapse to a one-line stub with a "Priority 1" chip that anchors back up. Today all six appear twice in full, each with a second identical snippet panel, inside about 1,000px of scrolling.

### Also cut

The `animate-fade-up` on the report container at `ReportView.tsx:200`, which translates all 6,570px of document by 6px and is currently the only motion that actually runs.

---

## 5. The work

**1. Unify the token vocabulary and lock it.** Rename every dead reference to the roles defined in `index.css`: `rounded-brand` → `rounded-xl`/`rounded-lg`, `bg-surface2` → `bg-sunken`, `text-accent` → the accent role, `text-primary-dark` → `text-primary`, `text-warning`/`text-danger` → `text-warn`/`text-fail`, `var(--status-*-bg|border)` → `var(--pass|warn|fail-bg|border)`, `var(--danger)` → `var(--fail)`. Then add a build-time check that greps for `var(--…)` and colour utilities not present in the theme and fails on a miss. Files: `index.css`, `tailwind.config.js`, `App.tsx:210,238`, `components/ReportView.tsx` (12 sites), `components/Header.tsx:40-50`, `components/BatchPanel.tsx`, `components/PasteScan.tsx`, `components/HistoryPanel.tsx:20`, `components/ErrorBoundary.tsx`, `components/ChecksLibrary.tsx`, `components/ApiDocs.tsx`. Nothing below this line is verifiable until it is done.

**2. Fix focus visibility.** Change `:where(…)` to `:is(…)` at `index.css:136` and delete `focus:outline-none` from `.field` at `index.css:195`. Add the skip link as the first child of the root div, targeting the existing `<main id="main">`, and give `main` `tabIndex={-1}`. The `.skip-link` CSS at `index.css:155` already exists and is used by nothing. Add a test asserting every focusable element reports a non-transparent outline colour. Files: `index.css`, `App.tsx:244,252`.

**3. Land the report correctly.** Add `tabIndex={-1}` to the report h1, focus that instead of the wrapper, add `scroll-mt-20` to the wrapper, and remove `tabIndex` from the wrapper so the full-page outline stops being painted. Files: `App.tsx:147-149,229-233`, `components/ReportView.tsx:205`.

**4. Encode the system.** Rewrite the `fontSize`, `spacing`, `borderRadius` and `boxShadow` blocks in the theme to sections 3.1 to 3.4, and split `.card` into `.card`, `.card-raised` and `.card-lifted` component classes. Add the `gauge-track` and distinct `surface-sunken` tokens, and delete `--fair`. Files: `tailwind.config.js`, `index.css`, `lib/score.ts`.

**5. Rebuild the verdict card and delete Page facts.** New heading structure (one h1 carrying the host, sections at h2, group headers at h3, check names at h4), the meta line, the counts bar, the honest cached wording. Remove the h1 from the compact scan form path so there is exactly one per screen. Files: `components/ReportView.tsx:200-299`, `components/ScanForm.tsx:23-33`.

**6. Merge categories and All checks into disclosures.** Delete the segmented filter and the category select, build the disclosure rows with default-open-on-failure, and restyle the check row to the rail/glyph/name/badge anatomy with inline values. Files: `components/ReportView.tsx:112-138,301-345,387-450`.

**7. Rework the status and gauge primitives.** Three-segment stacked bar replacing `ScoreBar`, glyph column, fixed-width badge column, `gauge-track` on the ring, remove the 2% clamp, raise `ImpactPill` from 11px to 12px, unify `StatusBadge` radius to the brand value. Files: `components/ui.tsx:9-121`.

**8. Rework Priority fixes.** Group by `snippet.where`, print `+N pts` joined from `SeoCheck.weight`, add the persisted done checkboxes, grow the rank circle, drop the `StatusBadge`, collapse the two snippet buttons into one control so each fix contributes one tab stop rather than two. Files: `components/ReportView.tsx:52-110,347-385`, `lib/snippets.ts`, `lib/history.ts`.

**9. Fix the failure paths.** Render the re-scan error inside the summary card under the Re-scan row rather than above the report, mark the stale report in its header instead of dimming the whole thing, move focus to the alert when `error` is set, and give each error class its own card with a title, a plain cause and one action (Try again, or Use Paste mode with the URL pre-filled). Map any message that is not one of your own strings to a written fallback so "fetch failed" never reaches the DOM. Stop blanking batch results on a failed re-run. Files: `App.tsx:147-149,207-241`, `components/BatchPanel.tsx:211-224`, `lib/api.ts:107-133`.

**10. Fix the loading state.** Replace the spinner block with a skeleton in the report's shape driven by named stages, add an elapsed counter after 5 seconds and a Cancel wired to an `AbortController`, tag each request with an id so a late scan cannot overwrite a pasted report, give Scan and Paste their own report slots, and make the read-only field look read-only. The unused `Skeleton` component at `ui.tsx:133` already exists. Files: `App.tsx:51-143,216-226`, `lib/api.ts`, `components/ScanForm.tsx:51`, `components/PasteScan.tsx`.

**11. Make state changes audible.** Put the "Showing X of Y" counter and the empty-state sentence in an `aria-live="polite"` region with self-describing text, announce every disclosure toggle and every copy action, and add `aria-pressed` plus a selected treatment to any remaining toggle. Replace `pointer-events-none` during a re-scan with the `inert` attribute so the keyboard is frozen along with the mouse. Files: `components/ReportView.tsx`, `App.tsx:229-233,253-256`.

**12. Fix the header and touch targets.** Below `sm`, make the nav a horizontally scrollable strip with `flex-none` tabs and move the theme toggle beside the logo so it can never be pushed off a 320px screen. Add `whitespace-nowrap` and shorten "Fix Guide" to "Guide". Raise the `sm:` padding step to `md:`. Add a `.tap` helper setting a 44px minimum under `@media (pointer: coarse)`. Add `relative` to the batch table wrapper so `.sr-only` spans stop pushing the page sideways, and harden `.sr-only` with `clip-path: inset(50%)`. Require `scrollWidth === clientWidth` across a 300 to 820 sweep. Files: `components/Header.tsx:22-56`, `components/Logo.tsx:36`, `components/BatchPanel.tsx:181`, `index.css:142`.

**13. Make the motion real.** Mount the ring at full circumference and the bar at zero width, then set the true value on the next frame so the existing 600ms transitions have something to interpolate. Stagger the category bars by 60ms. Exempt the spinner from the blanket `animation-duration: 0.01ms` rule, or swap it under reduced motion for a staged text list so a reduced-motion user is not left with a frozen arc for 30 seconds. Remove `animate-fade-up` from the report container. Files: `components/ui.tsx:78,98,123-130`, `index.css:182-188`, `components/ReportView.tsx:200`.

**14. Fix the deliverable.** Wrap the print state change in `flushSync` in both the `beforeprint` listener and the Print button handler, add a repeating print header carrying URL, score and date, set `break-inside: avoid` on check rows and priority items, and render snippets open in print instead of stripping all 22 of them with `no-print`. Files: `components/ReportView.tsx:70,87,145-156,259`, `index.css` print block.

**15. Rebuild the landing screen.** Fill the empty half-viewport with what `mockups/01-scanner.html` already specifies and the build dropped: the count of checks and groups with the eight category names as chips into the Fix Guide, the privacy line that is currently only visible to people who already have history, and a "how it works" strip. Give `HistoryPanel` a real empty state instead of `return null`, and make Clear a two-step action with an Undo. Relabel the tabs by job and cross-link Paste from the scan error and Batch from the report. Files: `components/ScanForm.tsx:22-95`, `components/HistoryPanel.tsx:12,20`, `components/Header.tsx:5-11`, `App.tsx:278-286`.