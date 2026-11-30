# Collectables Tracker — project notes for Claude

Read this whole file at the start of every session. Update it (and add a line to the change log at the bottom) at the end of every session that changes anything.

## What this is

A private web app that is the single home for Greg's Thrilljoy PIX! figures (and later his Funko Pops): what he owns, how many copies, whose they are, where each is stored, where each is listed, and what he has spent and made.

- **Owner and only user:** Greg. He collects and resells on eBay and Vinted. His partner Kaitlyn also collects; she is a *label on copies*, not a user.
- **Greg has zero coding experience.** Claude does all building and maintenance. Greg uses his iPhone most (often mid-sale or in a store), a computer sometimes.
- **The full specification** is `collection-tracker-brief2.md` in this folder (Greg's updated brief of 2026-11-28; `collection-tracker-brief.md` is the older version, kept for reference). It is the source of truth for behaviour. Re-read the relevant section before building a stage. Main changes in the update: both brands at launch (Funko has no releases), files are synced by ID and updated over time, check counts live in each file's "Read me" tab, Vinted rows are "unconfirmed", bundles of any brand.
- **Data files (the source of truth for inventory):** `Thrilljoy Starting Data for Claude Code - Greg.xlsx` and `Funko Starting Data for Claude Code - Greg.xlsx`. Greg updates them as he inventories more. Each "Read me" tab explains the tabs and columns, lists the counts the import must match, and lists what changed since the last version. Neither file is in git (ignored by name). They are loaded with the app's "Sync from a data file" screen (see "Syncing the data files").

## How to work with Greg (standing rules)

1. Plain language. No jargon, or explain a term the first time it is used.
2. Before writing code for a new stage: ask the questions still needed, show a short plan, wait for his OK.
3. Build in stages (brief section 13), one at a time, so he can try each on his phone.
4. Walk him through every account and setting **one step at a time**, and say what each thing costs **before** he signs up.
5. **Never ask him to paste a password or secret key into the chat.** Tell him which file or dashboard it goes in. He creates accounts and types passwords and verification codes himself.
6. Show changes on a **preview address** before they replace the live app. Wait for his OK to go live.
7. If it is his call (cost, a trade-off, how a screen should work): ask. If it is a technical detail: decide and tell him in one line.
8. Usefulness beats looks whenever they conflict.
9. **Never delete or overwrite his real data** when changing the app. Take a backup before any change to how data is stored.
10. Every change must be undoable: commit to git, push to the private GitHub repository.
11. Run `npm run check` (lint + tests + build) before every deploy. Never deploy with a failing test. Deploy only with `npm run deploy:preview` / `npm run deploy:live`, never by calling wrangler directly.
12. **At the start of every session, check the backups**: `git fetch origin backups` then `git log -1 --format=%cd origin/backups`. If the newest backup is more than two days old, tell Greg first and fix it before other work.
13. **Testing with real data:** Claude cannot sign in to the app (no password). When screens need checking with real data, show the app's sign-in page in the side panel (`npm run dev`, Browser pane at http://localhost:5173) and ask Greg to sign in there; that session then lets Claude click through everything. It is lost if he changes his password. Only make changes that can be undone straight away, and undo them.
14. **Keep his part tiny.** On 2026-11-26 he said the multi-step setup was exhausting and asked Claude to do it through his Chrome instead. Do everything possible for him (he is happy for Claude to use the Chrome extension on Supabase, GitHub and Cloudflare); design each step so what is left for him is one paste or one click; never hand him a list of manual steps when Claude could do them. Claude still may not type or handle passwords, keys or other secrets: for those, open the right page, fill in everything else, and leave him the single paste.
15. Keep him informed during long jobs. He asked "What's going on?" when a session went quiet for a long stretch (2026-11-26).

## Decisions already made (do not re-ask)

| Topic | Decision | When |
|---|---|---|
| Hosting | **Cloudflare** (Workers static assets, free plan). Greg chose it over Vercel because Vercel's free plan terms say "personal or non-commercial use". | 2026-11-26 |
| Database, login, later photos | **Supabase**, free plan. | 2026-11-26 |
| Monthly cost target | $0 (free or a few dollars at most; never a server to maintain). | 2026-11-26 |
| App type | A single-page app that runs in the browser and talks straight to Supabase. No server code of our own. Chosen so search is instant and the host can be swapped without a rebuild. | 2026-11-26 |
| Login | One account, email + password, created by hand in the Supabase dashboard. The app has no sign-up screen. Public sign-up **must be switched off in Supabase** when the project is created (see the setup checklist; not done until ticked there). | 2026-11-26 |
| Deploying | From this Mac with wrangler (`npm run deploy:preview`, then `npm run deploy:live`). Not connected to GitHub builds: fewer accounts linked, fewer permissions granted. | 2026-11-26 |
| Money | Stored as whole cents (integers). Blank cost = unknown, never zero. | 2026-11-26 |
| Nightly backup timing | Set up at the **end of stage 3**, as soon as real data is in the database (earlier than the brief's stage 8), because rule 9 needs a backup to exist before stages 4 to 7 change how data is stored. The CSV export button stays in stage 8. | 2026-11-26 |
| Sold history on import | The 18 sold units (17 sales) become "sold" copies with cost unknown. They are *not* part of the 226 owned copies. | 2026-11-26 |
| Cross-listed figures on import | Nine figures are on both eBay and Vinted. Import each listing as its own copy (matches the brief's 44 listed units / 102 not listed). The one-time Vinted review screen lets Greg mark any that are really the same copy. | 2026-11-26 |
| Undated Vinted sales | The four Vinted sales have no date. Show them in a "date not recorded" group until Greg fills them in on the review screen. | 2026-11-26 |
| eBay listing 287751723503, The Flash (Chase), "Box Wear" | Greg confirmed it **is** the flawed Bag 05 copy (C-0123, slight tear on the inner box). Attach the listing to that copy on import. | 2026-11-26 |

| "Unconfirmed" listings | Stored as a **live listing with `needs_review = true`**, not a new status. It counts as listed (so it guards against double-listing) until Greg confirms or removes it on the Unconfirmed listings screen (`/listings/review`). Vinted rows in both files import this way; eBay rows are live and trusted. | 2026-11-29 |
| Rows that leave a data file | Never deleted. A copy becomes status `sold` (out of stock, history, note says which sync); a listing becomes `ended`. If a later file lists the copy again it comes back in stock. Copies with a real sale are never touched. | 2026-11-29 |
| Funko figures | No releases in the file: each figure gets its **own one-figure release with `standalone = true`** (its code is the figure's code), so "a copy belongs to a release" still holds everywhere. Variant is `Chase` or `Standard` (Standard shows no chip). The figure's `label` ("Aaron Burr #02") is its name everywhere. | 2026-11-29 |
| IDs made in the app | Start with "A" (`AC-`, `AF-`, `AR-`, `AL-`, `AS-`) so they can never clash with IDs in a later file (`C-`, `F-`, `R-`, `L-`, `FK-`, `FKC-`, `FKL-`). A sync only ever retires IDs of the same family as the file's. | 2026-11-29 |
| What a sync may overwrite | The file wins for owner, storage location, box, sleeve and names. A value typed in the app survives when the file's cell is blank: cost (always kept), condition note, flaw (the file can add one, never remove one), a release's license, edition size, exclusive, notes, barcode and link. Tags, sales and copies sold through a sale are never touched. A listing changed in the app since its last sync is left alone (`updated_at > synced_at`). | 2026-11-29 |
| Storage names | As written in the files, except Thrilljoy "Bag 01".."06" are "Thrilljoy Selling Bag 01".."06" in the app (renamed in place). | 2026-11-29 |
| Sales in a file | Not imported by the sync (Greg adds sales by hand). The 17 Thrilljoy sales came in with the first import. A file sale that is not in the app is reported on the sync screen. | 2026-11-29 |
| Pictures of figures | **Added by hand, one figure at a time**, for both brands (choose a file, paste, or drag). Greg said on 2026-11-29: "hold off on using Thrilljoy's server. I can manually do the thrilljoys like I have to with the pops." So the app never fetches or links pictures from thrilljoy.com, funko.com or anywhere else; the figure page only offers a "Search web" link that opens a picture search in his browser. They are reference pictures for recognising a figure, **not for listings** (the screen says so). Stored privately, shrunk in the browser first. | 2026-11-29 |
| The look | "Display case": calm neutral page, white cards without borders, one indigo accent, big picture tiles, icons in the bottom bar, list or grid in the catalogue. Usefulness still beats looks (rule 8). | 2026-11-29 |

### Still open with Greg (ask once, do not nag)

- **Millie (Hero):** the eBay listing L-001 shows quantity 3 but only 2 for-sale copies are recorded (C-0013 was taken out as sold; Greg was not sure). The app shows Millie as over-listed, which is the intended warning. He is to count the Millies in Thrilljoy Selling Bag 01; if there are three, the next file restores C-0013 and a sync brings it back.
- The sticker wording "UCC Exclusive" on Man at Arms, Ed and Scarecrow is as heard in his recording; unconfirmed.
- 19 Funko copies carry a "To check" note (shown on the copy).
- **Should the starting spreadsheet be backed up to GitHub?** It holds real eBay buyer usernames and order numbers. Until he answers it is kept **off** GitHub (ignored by name in `.gitignore`); the copy in this folder is the only one, so he should keep his own copy (iCloud or external drive). If he says no for good, the stage 3 import tests still read the local file, and a new computer will need the spreadsheet copied over by hand.
- Edition sizes for Batgirl, George Jetson, Art the Clown (syringe) and Cylon Centurion are blank. Leave blank unless he supplies them.
- Lucky Cat (Chalice Collectibles Exclusive) is not on thrilljoy.com. Keep the name "PIX! Lucky Cat" unless he says otherwise.
- Whether each copy is in a protector was never recorded. Import as unknown.

## Build stages (brief section 13)

| # | Stage | Status |
|---|---|---|
| 1 | Questions, plan and data model | Done 2026-11-26 (Greg approved) |
| 2 | Accounts and hosting: a live, login-protected app with nothing in it | **Done 2026-11-26.** Live at https://collectables-tracker.collectables-tracker.workers.dev. Greg signed in on his Mac and iPhone; password reset tested. Loose ends: confirm he added the home-screen icon; make sure the latest commits are uploaded to GitHub (`git status -sb`). |
| 3 | Releases, figures, copies; import the starting data; prove the section 10 counts; **switch on the nightly backup** | **Done 2026-11-26.** Tables created and audited; Greg imported his spreadsheet and all 14 section 10 checks matched in the live database; live. Nightly locked backup running (first run succeeded 2026-11-27 07:02 UTC, `backups/2026/collectables-2026-11-27.tar.gz.enc`). Loose ends: a restore rehearsal has not been done; the one-time Vinted review screen is due in stage 5. |
| 4 | Catalogue, search and tags. Figure page. Collections. **Plus adding new copies, figures and releases** (Greg asked on 2026-11-26 to bring this forward from stage 6) | **Done; live since 2026-11-27** (Greg approved from the preview). Independently reviewed (48 confirmed findings fixed) and tested by Claude against the real data. Not exercised for real by Claude because they cannot be undone: adding copies, adding a release or figure, Reveal, removing a copy. If Greg reports a problem with any of those, start there. |
| 5 | Listings, listed badge, double-listing warning, "Not listed" view | **Done; live since 2026-11-27** (Greg approved from the preview). Migration 0004 applied and audited. Reviewed twice (22 + 15 confirmed findings, all fixed). Tested by Claude against the real data with a throwaway draft (create, edit, "very same copy", remove), then undone. Not exercised for real because they cannot be undone: the three one-tap buttons on the review screen, ending a listing, saving a new listing as live (a live listing can only be ended, never removed). If Greg reports a problem with any of those, start there. Greg still has the 12 Vinted listings to review himself. |
| 6 | Sales, mark sold, take-down tasks, home screen | **Built; live since 2026-11-29** (Greg's OK). Migration 0005 applied and audited. Reviewed twice (21 + 7 confirmed). Still to do from the second review, all low impact: (3) Home `TaskCard` wording and a "Change the quantity here" link for a listing with quantity above 1; (5) bound the after-save refresh to about 8 seconds; (7) a mounted flag in `MarkSold` so a slow save does not navigate after he has left the screen. **Never record a real sale to test: a sale cannot be deleted** (refund only). Mark sold has been exercised on the throwaway database and, in the real app, only up to the last tap. |
| 6b | **Refocus of 2026-11-28/29: both brands, sync from the data files, bundles** (Greg's request, brief2 sections 4, 5, 7, 10) | **Done; live since 2026-11-29** (Greg's OK). Migrations 0006 and 0007 applied and audited. Both files synced into the real database from the side panel; every number in each file's check table matched (Thrilljoy 23 of 23, Funko 21 of 21). Reviewed once (13 confirmed, fixed in 0007 and the app). |
| 6c | **Pictures and the new look** (Greg, 2026-11-29: "finish up the rest… sophisticated user friendly portal… aesthetically pleasing… stock photos of each product"; step 1 of the six-step plan he approved) | **Done; live since 2026-11-30** (Greg's OK). Migration 0008 applied and audited. Every screen restyled (presentation only; no behaviour changed). Reviewed once (13 confirmed, all fixed). The picture path was tested for real with a made-up test image on one Pop (added, reloaded, removed). Three things he may still want changed (he has not commented): catalogue opens as a list (grid is one tap), Quick sits in the centre of the bottom bar, the order of Home. |
| 7 | Purchases, expenses, money dashboard | **Plan step 2 (purchases and expenses): done; live since 2026-11-30** (Greg's OK) (see "Purchases and expenses" below). Migration 0009 applied and audited 2026-11-30 (Greg's OK). Reviewed twice. Tested by Claude against the real database with throwaway records, all removed again: an expense (add, change, remove) and a purchase (three existing copies, then one taken off and one brand-new copy added, the new copy removed, the purchase removed); the database counts were the same before and after. Not exercised for real: the dropped-connection lock and two devices at once (tests only). **Plan step 3a (money dashboard and export): done; live since 2026-11-30** (Greg's OK) (see "Money dashboard and export" below; no database change). Reviewed once (15 findings, 8 distinct confirmed, all fixed). Looked at by Claude with the real data on phone and computer sizes; the two download buttons were NOT pressed by Claude (Greg is to try them, on his iPhone especially; not yet confirmed). **Plan step 3b (a bundle's sale price split by hand): done; live since 2026-11-30** (Greg's OK; migration 0010 applied and audited the same day; see "Bundle price split" below). Reviewed twice (6 distinct confirmed, then 4, all fixed). Tested by Claude against the real database on the one two-copy sale (S-003, Zak Bagans ×2): a split of $20.00 / $13.98 saved, reloaded, then set back to even; the database showed no stored share before and after. Not exercised for real: Mark sold with a split (a sale cannot be deleted; rehearsed on the throwaway database only). **Asked, not yet answered:** is the bottom line right as profit on copies with a known cost + proceeds of copies with cost unknown − supplies? It lives in one function, `bottomLine` in `src/lib/ledger/ledger.ts`. |
| 8 | Saved listing text. CSV export. Import screen | Not started. **Plan step 4**: saved listing text (eBay title with an 80-character counter, descriptions, Vinted text, prices per site, package presets, copy buttons, new listings prefilled) and the Settings lists (rename bags and sites, variants). The import screen exists (sync). |
| 9 | Hunt list | Not started. **Plan step 5**, together with: add a new Pop by hand, edit the Funko fields, signed copies (who signed, who authenticated, how many). |
| 10 | Later stages (photos, barcode scanner, Funko, eBay sync), one at a time, when asked | **Plan step 6**: bulk upload of his own photos with a zip download, barcode scanner. Reference pictures and Funko are done. eBay sync cannot be done without a server of our own holding secret keys (against the $0 / no-server decision); the alternative is importing eBay's own report files. Ask Greg when we get there. |

"Done" for the whole project is defined in brief section 15.

## How the app is built

- **Language and tools:** TypeScript 7, React 19, Vite 8 (build tool), Tailwind CSS 4 (styling), React Router 8 (screens; import from `react-router`, there is no `react-router-dom` any more), supabase-js 2 (database and login), Vitest 5 (tests), oxlint (code checks; ESLint's TypeScript plugin does not support TypeScript 7 yet), wrangler 4 (Cloudflare deploys). These are all newer than most online examples; read the installed package or the official docs instead of trusting memory.
- **No service worker** (the piece that would make the app work offline). Left out on purpose: it is not needed for the iPhone home-screen install, and it is the usual cause of "my app is showing an old version".
- **"A new version is ready" notice instead.** Every build gets a unique id (`__BUILD_ID__`, a timestamp) and writes it to `/version.json` (the `buildId` plugin in `vite.config.ts`). The running app re-reads that file when opened or brought to the front (`src/lib/version.ts`, `src/components/update.tsx`) and shows an "Update now" button when it differs. A home-screen app has no reload button, so do not remove this.
- **Build-time settings guard.** `vite.config.ts` runs `src/lib/build-guard.ts` on every build. It stops the build if any `VITE_…` setting holds a Supabase secret key or is not one of the two expected names. For deploy builds (`DEPLOY=1`, set by the deploy scripts) it also requires valid settings pointing at `https://….supabase.co` and refuses to run while any `.env.local`-style file exists.
- **Text colours pass WCAG AA contrast** (4.5:1) on every background in both light and dark. Re-check if tokens change.

### Folder map

| Path | What it is |
|---|---|
| `collection-tracker-brief.md` | Greg's specification. Do not edit. |
| `Thrilljoy Starting Data for Claude Code - Greg.xlsx` | His real starting data. Do not edit. Not in git (see "Still open"). |
| `index.html` | The single page. Holds the iPhone home-screen tags. |
| `src/main.tsx`, `src/App.tsx` | Start-up, and the **AuthGate**: nothing behind the login is drawn without a session. |
| `src/auth/` | Sign-in state (`AuthProvider`, `auth-context`), plain-language error messages (`messages`). |
| `src/screens/` | One file per screen: `Login`, `SetNewPassword`, `NotConnected`, `Home`, `Catalogue`, `FigurePage` (also a release's sealed boxes), `Collections`, `AddCopies`, `Settings`, `Import` (now "Sync from a data file"), and from stage 5 `Listings` (live / drafts / ended, by site), `ListingForm` (create and edit, with the double-listing check), `NotListed`, `ListingReview` (the one-time Vinted review), `More` (everything without its own tab; drawn even when the data failed to load, because it is the way to Settings); from stage 6 `MarkSold`, `Sales`, `SaleForm`, `Quick`, `SellingSettings`. |
| `src/components/` | `AppShell` (title bar with the search box on every screen, navigation: Home, Catalogue, Listings, Add, More; each tab lists the addresses that belong under it so it stays lit; scroll-to-top on each new screen), `ui` (buttons, fields, cards), `update` (new-version notice), `catalogue-ui` (tag links, chips, catalogue rows), `CopyCard` (one copy, a group of identical copies, the copy editor), `forms` (form pieces, storage picker, tag editor). |
| `src/lib/catalogue/` | `build.ts` turns the tables into one entry per figure (plus one per release with sealed boxes), with counts, listings, sales and which copies are spoken for; `filter.ts` (filter groups, the address-bar form, applying a filter); `search.ts` (typo-tolerant search); `copies.ts`, `condition.ts`. Tested against the real spreadsheet in `catalogue.test.ts`. |
| `src/lib/listings/` | `check.ts`: the double-listing check (`checkListing`: where a figure is already listed, how many copies are free, warnings, reminders, and which other listings could be "the very same copy"), listing age, names, units, the safe link to a listing (`listingLink`: https only, or the eBay item page from the listing number). `input.ts`: `fieldsFromView` and `listingChanges` (only what differs is saved). Tested against the real spreadsheet in `check.test.ts`. |
| `src/lib/money.ts` | **All money maths.** Whole cents only. Fully tested. |
| `src/lib/config.ts`, `src/lib/supabase.ts` | Reads and checks the two public Supabase values; the one shared database connection; password-reset link handling. |
| `src/lib/build-guard.ts` | The build-time settings check described above. |
| `src/lib/version.ts`, `src/lib/device.ts` | New-version check; "is this running from the home screen?". |
| `src/index.css` | Design tokens and base styles. Light and dark follow the device. The page colour is repeated in `index.html` (theme-color) and `public/manifest.webmanifest`, and the accent colour in `scripts/make-icons.mjs`: change those too, then run `npm run icons`. |
| `public/` | Icons, `manifest.webmanifest` (home-screen install), `_headers` (security rules), `robots.txt`. |
| `scripts/make-icons.mjs` | Redraws every icon. Run `npm run icons`. |
| `vite.config.ts` | Build settings, the build id and the settings guard. |
| `wrangler.jsonc` | Cloudflare settings: serve `dist/` as plain files, with preview addresses on. |
| `.env.example` | Shows the two settings the app needs. `.env` (real values) is created during setup. |
| `supabase/migrations/` | Database structure as numbered SQL files. See "Changing the database structure". |
| `src/lib/photos/` | `resize.ts` shrinks a chosen or pasted picture in the browser (full size up to 1200px, thumbnail up to 320px, both JPEG on white); `urls.ts` turns a stored picture into a short-lived link (`usePhotoUrl`). See "Pictures". |
| `src/components/Photo.tsx`, `PhotosCard.tsx`, `icons.tsx` | The picture tile used everywhere (`FigurePhoto`: picture, or the figure's initials when there is none; two overlapped tiles for a set), the "Pictures" card on the figure page (choose, paste, search web, make main, remove), and every icon (plain drawings in the code, no icon package). |
| `src/lib/import/` | Reads Greg's data files (`parse.ts`: both the Thrilljoy and the Funko layout), works out a sync (`sync.ts`), reads each file's own check table and counts the same things from the app (`file-checks.ts`), the browser file reader (`read-xlsx.ts`). `files.test.ts` reads the two real files and must match every number in their check tables; it is skipped, with a warning, on a computer that does not have the files. |
| `src/lib/ledger/` | **The money dashboard's maths**: `ledger.ts` (one line per sold copy with its share of the sale, the six dashboard lines, periods, the series over time, cost coverage, stock value), `chart.ts` (bar layout and axis steps), `address.ts` (the Money screen's address-bar state). See "Money dashboard and export". |
| `src/lib/export/` | `csv.ts` (CSV writing with the formula guard), `zip.ts` (a small store-only zip writer), `tables.ts` (every table as a CSV file, the year's sales file, the READ-ME), `save.ts` (share sheet on touch devices, download elsewhere). |
| `src/lib/purchases/` | `plan.ts` and `form.ts`: sharing a receipt's total across copies, the purchases and supplies logs, and the purchase form's logic. See "Purchases and expenses". |
| `src/lib/sales/` | `plan.ts` (a sale worked out before it is saved), `summary.ts` (sales log rows, month figures, Home reminders), tested against the real Thrilljoy file. |
| `src/lib/inventory/stats.ts` | Works out all the at-a-glance numbers, including which for-sale copies are spoken for by listings. Runs on a spreadsheet and on the database alike. |
| `src/data/` | The only place that talks to the database: `types.ts` (table shapes), `inventory.ts` (load everything, save an import, plain-language errors), `store.tsx` (the app's memory and every write action). `database.test.ts` rehearses every migration on a throwaway in-memory database (PGlite, a dev-only package) and exercises the listing functions as the owner, as another signed-in user and as a visitor; **extend it whenever a migration adds a function, and run it before applying a migration.** |

### Security model (important)

- The **real lock is in the database**. Every table must have Row Level Security switched on **and** policies that compare a row's owner to the signed-in user: an `owner_id uuid not null default auth.uid()` column with policies `to authenticated using ((select auth.uid()) = owner_id)` (and the same `with check` for insert/update). **Never write a policy that only says `to authenticated`**: if sign-ups were ever switched on by mistake, any stranger who signed up would then see everything. Do it in the same SQL file that creates the table.
- Since Supabase's 2026 change, a new table also needs an explicit `grant select, insert, update, delete on … to authenticated` (and `revoke all … from anon`), plus grants on any sequence or function it uses. A missing grant shows as error 42501 "permission denied".
- The login screen in the app (`AuthGate`) is for tidiness, not protection. Anyone can download the app's code; it contains no data.
- Only two Supabase values are in the app, both public by design: the project URL and the **publishable** key (`sb_publishable_…`). They live in the file named `.env`, which *is* committed (private repository), alongside `.env.example`. No other `.env.*` file may exist: `.env.local` silently overrides `.env` in every build made on this Mac, including published ones (the build guard blocks deploys while one exists).
- The Supabase **secret key** (`sb_secret_…`), legacy **service_role key** and **database password** must never appear anywhere in this folder, in the chat, or in the app. The build guard stops a build that contains one; `src/lib/config.ts` repeats the check in the running app as a second layer. This app needs no secret key at all. The database connection string for the nightly backup goes in GitHub's "Secrets" page only.
- "Sign out everywhere" revokes other devices' ability to renew their sign-in; a device already open keeps working until its current pass runs out (up to one hour, Supabase's default). The on-screen text says "within the hour". There is no change-password screen: the route is "Forgot password?" on the sign-in screen.
- Password-reset emails on the free plan come from Supabase's built-in mailer: **2 emails an hour, and only to addresses that are members of the Supabase organization.** So the app login email must be the same email Greg's Supabase account uses. The dashboard has no "set password" button for an existing user; reset email is the only route. On iPhone the email link always opens in Safari, never in the home-screen app; the screens tell him to go back to the app and sign in with the new password.
- Search engines: kept out by the `X-Robots-Tag: noindex` header in `public/_headers` and the matching tag in `index.html`. `robots.txt` deliberately *allows* fetching, because a blocked crawler never sees "noindex". None of this makes an address private; the login does.
- No public file links, ever. Pictures are in a **private** storage bucket (`photos`) and are shown with signed links that stop working after 24 hours. The bucket has four policies on `storage.objects`, each requiring the first folder of the file's path to be the signed-in user's id; a visitor can neither read, list nor upload (audited 2026-11-29).

### Data model (as built in `supabase/migrations/0001_core.sql`)

Rules that are easy to get wrong:

- **"Listed" is computed, never stored** (`reserveForSaleCopies` in `src/lib/inventory/stats.ts`). A listing has figures (`listing_figures`: one, or two for a set) and a quantity. Specific copies are attached (`listing_copies`) only when it matters. A copy with a flaw is never counted as listed unless attached by hand. Sealed blind boxes (no figure) are never "listed".
- **Codes** (`R-001`, `F-001`, `C-0001`, `L-001`, `S-001`) come from the spreadsheet and are optional for records made in the app. Sold-history copies are `SOLD-<sale>-<n>`.
- `brands`, `platforms` and `storage_locations` names are unique ignoring capitals.
- A copy's figure must belong to the copy's release (composite foreign key); moving a figure to another release carries its copies along.
- The signed-in role cannot delete sales, sale_copies or import_runs (history is kept). Refunds will set a status, not delete.
- `sale_copies` allows a copy under more than one sale (a refunded copy can be sold again); the app must make sure at most one of those sales is un-refunded.
- The one-time Vinted review (brief section 10) is `needs_review = true` on Vinted listings and sales; the screen for it is built in stage 5.
- Reading tables: the database returns at most 1,000 rows per request; `fetchAll` pages through with a fixed order.

Brands and the data files (`0006_brands_and_sync.sql`, `0007_sync_fixes.sql`):

- `releases.standalone` (Funko), `figures.label / box_number / pop_line / product_type / special_feature / stickers / sticker_info`, `copies.box_condition / protector_note / check_note`, `listings.synced_at`.
- `entryLabel(entry)` and `figureLabel(figure)` in `src/lib/catalogue/build.ts` give the name everywhere: the label for a stand-alone figure, otherwise "Name (Variant)". Search also matches box number, Pop line, product type, special feature and stickers.
- A listing with two or more figures is a set or bundle, of any brand; nothing else is needed for bundles. Marking it sold picks one copy of each figure and marks them all sold (the sale price is NOT yet split across the copies: money stage).
- Not built: adding a brand-new Funko figure by hand (the Add screen still assumes a Hero/Chase release; new Pops come in through the Funko file), signed-copy fields (who signed, who authenticated, how many; the one signed Pop carries it in its condition note), editing the new Funko fields in the app.

Sales and tasks (stage 6, `0005_sales_and_tasks.sql`):

- All sale writes go through database functions: `record_sale` (the sale, its copies marked sold, the listing's quantity reduced or the listing closed, take-down tasks; one step), `update_sale` (only the fields sent), `refund_sale` (sale marked refunded, copies back in stock, its take-down tasks ticked off or handed to a later sale), `finish_task`. Sales are never deleted (the signed-in role has no delete on sales).
- `src/lib/sales/plan.ts` works a sale out before it is saved (which copies are offered, what happens to the listing, which other listings need a take-down); `summary.ts` builds the Sales log rows, the month's figures and Home's reminders. Fee presets live on `platforms` (`fee_bp`, `fee_fixed_cents`, `fee_on_tax`), the default tax rate and the "up too long" days in `settings` (one row). All fee maths is `estimateFee` in `money.ts`.
- The bottom bar is Home, Catalogue, Listings, Quick (Mark sold, Create listing, Add copies), More.

Listings (stage 5, `0004_listing_saving.sql`):

- **All listing writes go through two database functions**, never plain table writes: `save_listing(payload)` and `delete_draft_listing(listing)`. In the app: `actions.createListing`, `actions.updateListing(id, patch)`, `actions.deleteDraftListing`.
- **A change sends only the fields that differ** from the listing as the form first showed it (`listingChanges` against a snapshot taken when the screen opened, not against current memory). A field not in the payload is left alone in the database. This is what stops a phone with old data undoing a change made on the Mac. `copy_ids` replaces the attached copies; `add_copy_ids` attaches more without touching the others (used for "the very same copy" and the review screen).
- **A new listing carries `new_id`**, made up once per form. Saving again with the same one (a retry on a weak signal) changes that listing instead of creating a second one. A failed read-back after a successful save is not reported as a failure (`pullSaved`).
- **Drafts:** only a draft can be removed. A listing that has been live can never go back to draft (the database refuses), so live, ended and sold listings are history. A draft has no "date listed"; it is set when it goes live. `ended_on` is stamped only by the save that ends a listing; NULL means not recorded.
- **The very same copy on two sites:** the copy is attached (`listing_copies`) to both listings; it then counts once. The form offers a tick box per other live listing on a different site, per figure (a set has one copy of each figure). The other listing gets the copy first, then this one is saved, so a failure in between miscounts nothing. The check shows a calm reminder (take the other down when it sells), not a warning.
- **No more attached copies per figure than the listing's quantity** (form and database both refuse), or the listed / not-listed counts would be wrong.
- The double-listing check treats a draft as if it were about to go live; an ended listing gets facts but no warnings, and "Make it live again" runs the check as live first.
- Sealed blind boxes cannot be put on a listing (a listing needs a figure). The Not listed screen says so. Add "list a sealed box" only if Greg asks.
- Reminder date and note are stored on the listing; **showing reminders on Home is stage 6.**

How the app holds data (stage 4):

- **Everything is loaded once into memory** (`DataProvider` in `src/data/store.tsx`) and every screen reads from there, which is why search is instant. Writes go to the database first and memory is updated only on success. Memory is re-read when the app returns to the front after 3 minutes, and when a new record's ID turns out to be taken (another device added one).
- **Saves send only the fields that changed** (`changedFields`), so a phone with slightly old data does not undo a change made on the computer.
- **The filter lives in the address bar** (`/catalogue?q=...&f=group:value`). Tapping any tag anywhere is a link to that address; a saved filter stores that string. Different groups AND; same group OR; owner, storage, condition, listed-or-not and per-copy tags are checked against the SAME copy.
- **"Listed or not" per copy:** `CopyView.listed` is `attached` (this exact copy is on a listing), `assumed` (a listing's quantity covers it; which identical copies count is arbitrary but the number is exact), `no`, or `na`. Flawed copies are never `assumed`.
- **Figures with nothing owned** are hidden in the catalogue unless searched for by name or "Also show figures I no longer own" is ticked.
- **Identical copies are grouped** on the figure page ("9 identical copies") with "Edit all" and "Show each copy".
- New records made in the app get the next code: `C-0227`, `F-111`, `R-090` (`src/lib/codes.ts`).
- A copy can be **removed** only if it was never sold or attached to a listing (the database refuses otherwise). This exists to undo a mistaken add; it is not how sold copies are handled.
- Not built yet (later Settings work): renaming or removing storage locations, an editable variant list (fixed for now at Hero, Chase, Rare Chase), renaming a figure or changing its variant.

In plain language:

- **Release** → has one or two **Figures** (Hero, Chase). Hero and Chase of the same release pair automatically.
- **Figure** → has many **Copies**. A sealed blind box is a copy attached to a release with no figure until "Reveal".
- **Copy** → owner (For sale / Greg's collection / Kaitlyn's collection), storage location, condition (boxed or loose, sleeve, certificate card, protector, flaw yes/no, note), optional cost (blank = unknown), status (on its way, in hand, sold, shipped).
- **Listing** → platform, status (draft, live, ended, sold), price, floor, quantity, link/ID, date, reminder. Attached to one or more figures with a quantity, and optionally to specific copies. "Listed" is always *worked out* from listings, never typed.
- **Sale** → the copies sold, price, shipping the buyer paid, fee, label cost, net, buyer, order number, status.
- **Purchase** (one receipt, many copies, cost split evenly by default), **Expense**, **Hunt list item**, **Tags** (automatic + custom), **Tasks** (take-downs, reminders), **Settings lists** (platforms and fee presets, storage locations, variants, package presets, reminder thresholds).
- Keep a **Brand** field everywhere needed so Funko is a second brand later; Funko-only fields (box number) optional. Every release has an optional barcode (UPC). Leave room for photos on figures and copies.
- History is never deleted: sold copies and ended listings stay.

### Purchases and expenses (`0009_purchases_and_expenses.sql`)

- **Tables:** `purchases` (date, where, total paid, note, code `AP-001`), `purchase_copies` (which copies a purchase covers; `copy_id` is the primary key, so **a copy is on at most one purchase**), `expenses` (date, description, amount, note). No existing table is changed. **What a copy cost still lives on `copies.cost_cents`**; a purchase's total is shared across its copies (evenly by default, any share can be typed).
- The copies may add up to **less** than the total (something on the receipt was not a copy), never more (form and database both refuse).
- **`save_purchase(payload)`** does everything in one step. `copies` = copies to put on the purchase or re-cost (**copies not named are left alone**, so a phone with old data cannot take off what the computer added); `remove_copy_ids` = copies to take off (cost goes back to unknown); `new_copies` = brand-new copies bought with it (the form makes each one's id once, so a retry never creates it twice). A second save with the same `new_id` may change amounts and add copies but is refused if it leaves out a copy already on the purchase. **`delete_purchase(purchase)`** removes the record; the copies stay and their costs go back to unknown. Both effects are stated on screen before he confirms.
- **Unknown stays unknown:** a copy on a saved purchase whose cost is blank takes no share and is not sent, until he types an amount or presses "Split evenly again".
- **Dropped connection while saving a purchase** (`sendPurchase` in `store.tsx`): wait, re-read, treat a new purchase that now exists as saved, otherwise send the same thing once more; if there is still no answer the action throws a `DataError` with `unsure = true` and the form locks to "Try again" (re-sends exactly the same input) or "Leave". Do not make the form editable in that state: editing and re-sending is what leaves copies behind.
- **Expenses** are plain rows (`actions.addExpense` carries a `new_id` so a retry does not add it twice).
- **Code:** `src/lib/purchases/plan.ts` (splitting with `shareOut`, the log rows, month spending, which copies a purchase may cover), `form.ts` (the purchase form's state and what it sends), both tested; screens `PurchaseForm` (`/purchase/new`, `/purchase/:id`, accepts `?copies=id,id`), `Purchases` (`/purchases`, `?show=supplies`), `ExpenseForm` (`/expense/new`, `/expense/:id`). The three tables are loaded as optional, so the app opens even if it is published before the migration.
- `refresh()` in the store now reads again when something was saved from this device while a read was under way (this also settles stage 6's open item 4).
- Not built: pictures of receipts.

### Money dashboard and export (plan step 3a; no database change)

- **The dashboard works per sold copy**, because the brief's lines are per copy and the brand and owner filters are properties of a copy. `saleLines(db)` in `src/lib/ledger/ledger.ts` gives one line per sold copy of every un-refunded sale: the sale price shared evenly across the sale's copies (first copies take the odd cents, in copy-code order), the net shared in proportion (`allocate` in `money.ts`, exact), then profit when the copy has a cost, otherwise "proceeds, cost unknown". A sale with no copy recorded is one line with no brand or owner. When every `sale_copies` row of a sale carries a `price_cents` (step 3b, not in the database yet) those are used as the proportions instead of the even split.
- **The six lines** (`summarise`): net received, profit on copies with a cost, proceeds with cost unknown, supplies, bottom line, cost coverage. **Bottom line = profit + proceeds − supplies**, only in `bottomLine()`. With any filter on, supplies and the bottom line are not shown (supplies belong to no site, brand or owner) and the screen says so.
- **Dates:** a period is a month, a year or all time. A record with no date, or a date that is not a real YYYY-MM-DD from 2000 on (`plainDate`; a typed 11/29/26 becomes year 0026 and the database accepts it for a sale), counts in all time only and is owned up to in a note. Mark sold and the sale form now refuse such a date (`dateProblem`).
- **Home, the Sales log and Money all use the same engine** (`monthFigures` in `sales/summary.ts` calls the ledger), so they cannot disagree. A bundle with only some costs shows "profit $x on 1 of 2 copies" in the log and "cost entered for 1 of 2 copies" on the sale screens (`costGapText`).
- **Screen:** `Money` (`/money`; More → Money, and a link on Home's month card). State is in the address bar (`?p=2026-11|2026|all&site=&brand=&owner=&chart=net|bottom|spent&by=month|year`, read by `src/lib/ledger/address.ts`; a change replaces the address, like the catalogue). The chart is hand-drawn SVG (`src/components/MoneyChart.tsx`, layout maths in `ledger/chart.ts`), each bar a real button; the table under it holds the same numbers. Stock value uses `figures.est_value_cents` of copies owned today and says how many copies the total covers.
- **Export:** `ExportData` (`/export`; More → Export your data, and Settings). "Everything" is a zip of one CSV per kind of record plus a READ-ME; "a year's sales" is one CSV with a row per sold copy (refunded sales are listed, marked, with blank shares). Built in the browser from memory; nothing is sent anywhere. Text cells that start with `= + - @` get a leading `'` so a spreadsheet never runs them. On a touch device the file goes to the share sheet ("Save to Files"), elsewhere it downloads. **Not yet confirmed on Greg's iPhone.**
- The real database's sales now add up to $496.51, not the Thrilljoy file's $501.51: one Vinted sale (Post Malone) was edited in the app after the import (it is no longer marked "To check"). The tests that pin $501.51 read the file, not the database. The next sync's check table will show that one line as different; that is expected, not a bug.

### Bundle price split (plan step 3b; `0010_sale_split.sql`)

- **Column:** `sale_copies.price_cents` (nullable). **Blank on every copy of a sale = split evenly**, and nothing is stored until he types an amount, so a later change of price is still split evenly. A split is stored for every copy of the sale or for none.
- **Functions:** `set_sale_split(sale, shares)` (a share for each copy of the sale exactly once, whole cents, zero allowed, adding up to the sale price; an empty list clears the split) and `record_sale_split(payload, shares)` (the existing `record_sale` plus the split in one step: if the split is refused the sale is not saved either; **an empty list = split evenly, and clears a split left by an earlier try with the same `new_id`**). `record_sale` itself is unchanged. `actions.recordSale` uses `record_sale_split` for every sale of two or more copies (with `[]` when the split is even) and plain `record_sale` for one copy.
- **A price changed later** (`update_sale`) leaves the stored shares; the ledger (`priceShares`) and the sale screen (`typedFromStored`) then read them as proportions of the new price until a new split is saved.
- **Code:** `src/lib/sales/split.ts` (`splitView`: typed amounts stay, the copies left alone share what is left, first copies take the odd cents, in the ledger's own order `inSplitOrder`; `splitChange`: only a split he touched is sent), `src/components/SaleSplit.tsx` (the "How the price is split" card: closed it says "Split evenly: $x each", open there is one amount box per copy), shown on Mark sold and on a saved sale whenever two or more copies sold together (not on a refunded sale). `actions.recordSale` takes `price_shares`; `actions.setSaleSplit(id, shares)`.
- On a saved sale the sale is saved first and the split second (the split has to add up to the price just saved). If the second fails the screen says the other changes were saved and "Save changes" tries again (only the split is re-sent); when the database refused it on purpose (the price or copies changed on the other device) memory is re-read and the message says to open the sale again instead. After a split send with no clear answer (`splitUnsure`) the next save sends what the screen shows, even "split evenly", instead of comparing with the split as the screen opened.
- **The first load copes without the column** (`fallbackColumns` in `fetchAll`: on error 42703 `sale_copies` is read without `price_cents`), so publishing a moment before the migration does not stop the app opening. Before 0010 a hand-typed split cannot be saved (plain message); a bundle with an even split still saves, because `recordSale` falls back to plain `record_sale` when `record_sale_split` is missing and nothing was typed.

### Pictures (`0008_photos.sql`)

- **Table `photos`**: one row per picture of a figure (`figure_id`, `kind` 'reference' or 'mine', `path`, `thumb_path`, size, `is_main`, `sort_order`). At most one main picture per figure (a unique index); `set_main_photo(photo)` swaps it in one step. Removing a figure removes its picture rows.
- **Files** live in the private bucket `photos` (JPEG only, 5 MB limit) at `<user id>/<figure id>/<random>.jpg` and `…_t.jpg` (thumbnail). `actions.addPhoto` shrinks the picture, uploads both files, then adds the row; if the row cannot be added the two files are removed again (unless the reply was simply lost, when memory is re-read instead). `actions.removePhoto`, `actions.setMainPhoto`.
- **Showing them**: `usePhotoUrl(path)` asks Supabase for signed links in batches, valid 24 hours, and remembers them in the browser's storage (`photo-links-v1`) so a reopened app shows pictures at once. Forgotten on sign-out. A failed link is retried after 30 seconds, when the phone comes back online, and when the app returns to the front. A picture just added is shown from memory straight away.
- **Catalogue filter** "No picture yet / Has a picture" (`f=photo:no`) is how Greg works through the figures that still need one.
- Sets and bundles show their figures' tiles overlapped. Sealed blind boxes show a box icon.
- Not built: `kind = 'mine'` (his own photos of a copy, bulk upload, zip download: plan step 6), reordering pictures.
- The security rules in `public/_headers` already allow pictures from `https://*.supabase.co`; no other picture source is allowed, on purpose.

### The look (design tokens and shared pieces)

- **Colours and type are named once** in `src/index.css` (page, surface, raised, photo, line, ink / ink-2 / ink-3, accent, good / warn / bad and their soft tints; `text-display`, `text-title`, `text-headline`, `text-stat`, `text-money`). Screens use the names, never raw colours. Light and dark follow the device.
- Custom Tailwind utilities there: `eyebrow` (small capital label; **not** `overline`, which clashes with a built-in), `lift-card` / `lift-raised` (a card's shadow; in dark mode a hairline edge instead, through the `--elev-card` / `--elev-raised` variables — Tailwind's own `shadow-*` theme values cannot be overridden per colour scheme), `press`, `animate-screen-in` (movement only, no fade), `animate-skeleton`.
- **Shared pieces** in `src/components/ui.tsx`: `Button`, `LinkButton`, `Field`, `Notice`, `Card`, `PageHeader`, `SectionHeader`, `Segmented`, `EmptyState`, `SkeletonList`, `StickyBar` (the save bar that stays above the bottom navigation; **warnings and errors for a save go inside it**, so they are in view when he taps). Build new screens from these.
- The title bar's height is `--header-h` when the "new version" banner is showing; anything that sticks below the title bar (the catalogue toolbar) must use it.
- Every tap target is at least 44px. Catalogue list / grid choice is remembered per device (`catalogue-view`, `collections-view`).

### Money rules (brief section 9)

- Net for a sale = sale price + shipping the buyer paid − platform fee − label cost − any other cost.
- Profit = net − cost, **only when the cost is known**. Blank cost → "cost unknown", kept out of the profit figure. Never fill in a default cost. Never nag for one.
- All US dollars, whole cents, no rounding drift.
- **Built and tested so far** in `src/lib/money.ts` (`money.test.ts`): reading and showing amounts (`toCents`, `formatCents`), exact adding (`sumCents`), net (`saleNet`), profit (`profit`), even split of a receipt (`splitEvenly`), and a percentage helper (`percentOf`).
- **Not built yet:** the fee presets. eBay: 13.6% of the buyer's total (item + shipping + sales tax) + $0.40 per order, with tax estimated from a default rate Greg sets, or he types the real fee. Vinted: 0%. Others: a percentage he sets. When stage 6 needs them, add them to `money.ts` **with tests first**. No money maths anywhere else.

### Numbers the import must reproduce

They are no longer kept here or in the brief: each data file's "Read me" tab has a "Check: counts" table and an "Other totals" list, and the sync screen shows them next to the app's numbers (`src/lib/import/file-checks.ts`). As of the files of 2026-11-28: Thrilljoy 246 copies (158 for sale / 55 Greg / 33 Kaitlyn), 124 figures, 97 releases, 41 units listed, net $501.51; Funko 371 copies (50 / 161 / 160), 362 figures, 15 listings. The file counts "for-sale copies not on any listing" as for-sale minus listed units (117 for Thrilljoy); the app's own "not listed" is 118 for Thrilljoy because Millie is listed for one more than there is.

For reading `.xlsx` in stage 3: do not use the npm `xlsx` package (stuck at an old version with known vulnerabilities) or `exceljs` (unmaintained). Use `read-excel-file` from npm, or SheetJS from its own site saved into the project. Check current advisories first.

## Everyday commands

| Command | What it does |
|---|---|
| `npm install` | Fetches the building blocks (first time on a new computer). |
| `npm run dev` | Runs the app on this Mac at http://localhost:5173 for trying things out. This is **not** the preview Greg sees. |
| `npm test` | Runs the automated tests (money maths, settings checks, and from stage 3 the import). |
| `npm run check` | Lint + tests + full build. **Run before every deploy.** |
| `npm run deploy:preview` | Runs every check, then publishes to the **preview address** for Greg to try. Does not touch the live app. |
| `npm run deploy:live` | Runs every check, then **replaces the live app**. Only after Greg's OK on the preview. |
| `npm run icons` | Redraws the app icons. |

`npm run preview` is something else (a local look at the built files); do not show it to Greg as "the preview".

## Accounts and deployment

Facts below were read from the official docs on 2026-11-26 and fact-checked. Dashboards change; if a label is not where this says, look nearby and update this section.

### Stage 2 setup checklist

Tick each line as it is done and record the date. Greg does every sign-up, password and verification code himself.

**GitHub** (free; unlimited private repositories)
- [x] Greg creates the account at github.com/signup and verifies his email. (2026-11-26; username `gregoryrobertsfilm`)
- [x] Greg creates a **private** repository named `collectables-tracker` at github.com/new (no README, no .gitignore, no license). (2026-11-26)
- [x] Claude creates an SSH key on this Mac for this one repository (`~/.ssh/collectables_tracker_deploy`; this repository's git is set to use only that key); Greg pastes the **public** half at repository → Settings → Deploy keys → Add deploy key, with "Allow write access" ticked. (2026-11-26) (Chosen over installing the GitHub command-line tool: no download, and the key can reach only this one repository. Trade-off: anything else on GitHub, such as adding a secret, Greg does in the browser.)
- [x] Set this repository's git email to Greg's GitHub no-reply address (`361811936+gregoryrobertsfilm@users.noreply.github.com`) and push to `git@github.com:gregoryrobertsfilm/collectables-tracker.git`. (First push 2026-11-26.)
- [ ] Recommended: Greg turns on two-factor authentication (Settings → Password and authentication) and saves the recovery codes.

**Supabase** (free: 500 MB database, 1 GB files, no automatic backups, pauses after about a week without use)
- [x] (2026-11-26) Greg signs up at supabase.com/dashboard/sign-up **with the email he will use to log in to the app** (see the mailer rule above). Password rules: 8 to 72 characters with an uppercase letter, a lowercase letter, a number and a symbol.
- [x] (2026-11-26) Organization: any name, plan **Free**.
- [x] (2026-11-26; project "Collectables Tracker", ref `mtpsviwgvlvdoppbpivt`, organization "Gregory's Collectables"; the Data access boxes were **verified from inside the database**: the `ensure_rls` event trigger is on, and new tables get no select/insert/update/delete for `anon` or `authenticated` by default, only truncate/references/trigger/maintain, which every migration must revoke) Project: name `collectables-tracker`; "Generate a password" for the database and save it in his password manager at once (it is never shown again); region: the general Americas region. Under "Data access": leave **Enable Data API** on, **untick** "Grant API access to new tables automatically", **tick** "Enable RLS on new tables automatically". Leave Advanced Configuration alone.
- [x] (2026-11-26, seen off in the dashboard) Authentication → Sign In / Providers → "User Signups": switch **off** "Allow new users to sign up". Leave "Allow anonymous sign-ins" off.
- [x] (2026-11-26, one user present) Authentication → Users → Add user → Create new user: his email and a strong password he types himself, "Auto confirm user?" ticked.
- [x] (2026-11-26; Greg could not find the values in the Connect window and asked Claude to fetch them through his Chrome extension: URL from the project address, key from Project Settings → API Keys. `DEPLOY=1 npm run check` passes.) The Project URL and the **Publishable** key go into the file `.env` in this folder. Never a key starting `sb_secret_` or a long one starting `eyJ`.
- [x] (2026-11-26) First real sign-in works on this Mac (http://localhost:5173, Greg typed his own password, Home screen shown).
- [x] (2026-11-26, done by Claude through Greg's Chrome at his request, then re-read from the dashboard) Authentication → URL Configuration: "Site URL" is `https://collectables-tracker.collectables-tracker.workers.dev`; "Redirect URLs" are `https://collectables-tracker.collectables-tracker.workers.dev/**` and `http://localhost:5173/**`. Needed for password-reset links. If the live address ever changes, or reset links are wanted from preview addresses, update both.
- [x] **Verify sign-up is really off:** done 2026-11-26 without creating anything: Supabase's own public settings address (`/auth/v1/settings`, called with the publishable key) reports `disable_signup: true` and anonymous sign-ins off. Re-run that check after any change to Auth settings. "Forgot password?" tested end to end by Greg on the live address on 2026-11-26: it works.

**Cloudflare** (free: static files unlimited; preview addresses included)
- [x] (2026-11-26) Greg signs up at dash.cloudflare.com/sign-up with **email and password** (not Google/Apple/GitHub: those accounts start without a password, which blocks some later steps) and verifies his email. No card is asked for at sign-up.
- [x] (2026-11-26) Address name: Greg found this step confusing, so it was skipped. The first publish registered the subdomain `collectables-tracker` automatically, giving the live address **https://collectables-tracker.collectables-tracker.workers.dev** (no personal name in it). It can be changed in the Cloudflare dashboard under Workers & Pages → subdomain, but that changes the address, so only before he relies on it.
- [x] (2026-11-26) Claude runs `npx wrangler login --use-keyring --device`; Greg approves the short code in his browser (Firefox). **The plain `wrangler login` does not work from Claude's sandbox** (it cannot listen on localhost:8976 for the reply, so the browser shows "Unable to connect"); always use `--device`. The sign-in is stored encrypted with its key in the Mac's Keychain.
- [x] (2026-11-26) First publish: `npm run deploy:live` once (preview addresses only start working after one live deploy), then `npm run deploy:preview` for every later change. A brand-new address took about a minute before its security certificate worked.
- [x] (2026-11-26; all real files, security headers present, sign-in screen loads with no errors and can reach Supabase; **wait about ten seconds after a live deploy before checking**: for a few seconds the address can still serve the previous page, which looks like a missing script file) After each deploy, open `/manifest.webmanifest`, `/version.json` and `/icons/apple-touch-icon.png` on the live address to confirm they are the real files (a missing file would silently return the app page instead of an error). When checking with `curl`, send a browser-style User-Agent: Cloudflare blocks default script User-Agents on workers.dev.
- [x] (2026-11-26) Greg signed in on the live address in Safari on his iPhone and reached Home.
- [ ] (not yet confirmed whether he added the icon) Greg adds the app to his iPhone home screen: Safari → Share → Add to Home Screen → leave "Open as Web App" on → Add. He signs in once more inside the installed app. (The icon, name and status-bar style are fixed at the moment of adding; changing them later means removing and re-adding the icon, which also signs him out.)

### Changing the database structure (migrations)

- Every change to tables is a numbered SQL file in `supabase/migrations/`, wrapped in `begin; ... commit;` so it applies completely or not at all, ending with `insert into public.schema_migrations (version) values ('NNNN_name');`. Never edit a file that has been applied; add a new one.
- **How they are applied:** through the Supabase dashboard SQL Editor in Greg's Chrome (he approved this for stage 3; ask again for later stages). No database password is needed. Steps that worked: open `https://supabase.com/dashboard/project/mtpsviwgvlvdoppbpivt/sql/new`; copy the file to the clipboard with `pbcopy < file`; click in the editor and paste with cmd+v; confirm the editor holds exactly the file by comparing a SHA-256 computed in the page (`window.monaco.editor.getModels()[0].getValue()`) with `shasum -a 256 file`; click Run; expect "Success. No rows returned". The editor runs as the `postgres` role, which bypasses row security (so backups can read everything).
- The SQL Editor tab then asks to confirm leaving because of the unsaved snippet. Nothing needs saving.
- **After every migration, audit the locks** (both were done for 0001/0002 on 2026-11-26): (1) in the SQL editor, check each table has `relrowsecurity` true, exactly one policy, and that `anon` has no privileges and `authenticated` has no TRUNCATE; (2) from this Mac, `curl` each table and each function through `https://mtpsviwgvlvdoppbpivt.supabase.co/rest/v1/...` with only the publishable key and confirm every one answers 401 "permission denied".
- **Take a backup before any migration that changes or removes existing columns or tables** (rule 9).
- Applied so far: `0001_core` (brands, storage_locations, platforms, releases, figures, copies, listings, listing_figures, listing_copies, sales, sale_copies, import_runs, schema_migrations), `0002_import_batch` (the all-or-nothing import function), `0003_tags_and_saved_filters` (tags, figure_tags, copy_tags, saved_filters; applied 2026-11-27), `0004_listing_saving` (listings.ended_on, `save_listing`, `delete_draft_listing`; applied and audited 2026-11-27), `0005_sales_and_tasks` (fee presets on platforms, settings, tasks, `record_sale`, `update_sale`, `refund_sale`, `finish_task`), `0006_brands_and_sync` (stand-alone releases, Funko figure and copy fields, `listings.synced_at`, `sync_batch`), `0007_sync_fixes` (corrections to `sync_batch` found in review; stamps `synced_at` on the listings that existed) — all three applied and audited 2026-11-29; `0008_photos` (the `photos` table, `set_main_photo`, the private `photos` bucket and its four policies; applied and audited 2026-11-29; the tests rehearse it with a stand-in `storage` schema); `0009_purchases_and_expenses` (`purchases`, `purchase_copies`, `expenses`, `save_purchase`, `delete_purchase`; applied and audited 2026-11-30); `0010_sale_split` (`sale_copies.price_cents`, `set_sale_split`, `record_sale_split`; applied and audited 2026-11-30, no warning box this time).
- **Order matters: apply the migration first, then publish the app.** The preview and live apps share one database, and new code that reads a column which does not exist yet cannot load anything at all.
- **Rehearse first:** add the new file to `FILES` in `src/data/database.test.ts` and run `npm test`. It applies every migration to a throwaway database, so SQL mistakes show up before the real database is touched.
- Supabase shows a "Potential issue detected: destructive operations" box when a file contains the word `delete` (even inside a function body). Check that is the only reason, then choose "Run query".
- Supabase also warns about "an UPDATE without a WHERE" when a file has one on purpose (0007 stamps every listing). Read the line it means before confirming.
- After pasting, the tab keeps an unsaved snippet and cannot be closed by Claude; tell Greg he can close it (nothing needs saving).

### Syncing the data files

- **Screen:** More → "Sync from a data file" (`/import`, `src/screens/Import.tsx`). Choosing a file shows what it would change (to add, already here, taken out of stock, listings ended, bags renamed), then "Sync now" applies it in one all-or-nothing step (`sync_batch`), then the file's "Check: counts" table is shown next to the app's numbers. Syncing the same file twice changes nothing.
- **How Claude runs it for Greg:** with `npm run dev` and the side panel signed in, the same screen shows two extra buttons, "Open Thrilljoy / Funko from the project folder", which read the files straight from this folder. They exist only in development (`import.meta.env.DEV`), never in the published app. Greg can do the same himself on his phone or Mac by choosing the file.
- **Before a sync that retires or ends rows:** the preview lists them by ID. Check the newest backup first (rule 9); a sync cannot be undone except by restoring.
- **Code:** `src/lib/import/parse.ts` reads both layouts (a file with no Releases tab is treated as stand-alone figures), `sync.ts` works out what to retire and end (`buildSync`), `file-checks.ts` reads and compares the check tables. `src/lib/import/files.test.ts` checks both real files against their own tables; `src/data/sync.test.ts` rehearses the whole sync on a throwaway database, starting from the app as it stood before the Nov 28 files.
- **When Greg sends a new version of a file:** read its "Read me" changes, run the tests (they read the real files; a number pinned in a test may need updating), preview the sync, sync, and show him the check table.

### Backups and restoring

**What runs:** `.github/workflows/backup.yml`, a GitHub Actions job in this repository, every night at 09:17 UTC and on demand (repository → Actions → "Nightly database backup" → Run workflow). It copies the database with the Supabase tool (`supabase db dump`, pinned version, three files: roles, structure, data), checks the copy holds the main tables, locks it (with the database password, see below), proves the locked file opens, and commits it to the **`backups` branch** as `backups/<year>/collectables-YYYY-MM-DD.tar.gz.enc`. Greg chose locked backups on 2026-11-26 because the data includes buyer usernames.

**One secret** (repository → Settings → Secrets and variables → Actions; Greg pastes it himself, never through chat): `SUPABASE_DB_PASSWORD`, the Supabase database password exactly as it is. The job builds the connection address itself (Session pooler, `postgres.mtpsviwgvlvdoppbpivt` at `aws-0-us-west-2.pooler.supabase.com:5432`; the direct address is IPv6-only on the free plan and GitHub's machines are IPv4-only) and converts any symbols in the password.

**The database password is also what locks each backup.** This was simplified on 2026-11-26 from a separate passphrase because Greg found the setup exhausting; it leaves him one thing to paste and nothing extra to keep. Consequences to remember:
- A backup can be opened only with the database password **that was in force the night it was made**.
- **Before the database password is ever reset:** have Greg keep the old one in his password manager (labelled with the date range it opens), then update the GitHub secret. Otherwise older backups can never be opened.
- If the password is lost entirely, existing backups cannot be opened by anyone; reset it in Supabase, update the secret, and backups work again from that night on.

**What a backup contains:** everything in the database, including the login email and password hash and buyer usernames. It does **not** contain stored files (photos, a later stage) and it is not a copy of the app's code (that is the `main` branch).

**Checking backups:** `git fetch origin backups && git log -3 --format='%cd %s' origin/backups && git ls-tree -r --name-only origin/backups | tail -5`. Failed runs email Greg from GitHub. It is not confirmed whether GitHub pauses scheduled jobs in a quiet private repository after 60 days; the session-start check (rule 12) is the safety net. It is also not confirmed that the nightly job counts as "activity" that stops Supabase pausing the project.

**Restoring** (never without Greg's go-ahead; it replaces data):
1. Take a fresh backup first (run the job by hand and wait for it to finish), so nothing entered since the last one can be lost.
2. Get the file: `git fetch origin backups && git show origin/backups:backups/2026/collectables-YYYY-MM-DD.tar.gz.enc > /tmp/restore.enc`.
3. Greg unlocks it himself in a Terminal panel, typing the database password when asked (it is not shown and never goes in chat): `openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -md sha256 -in /tmp/restore.enc | tar -xz -C /tmp/restore` (make the folder first). This works with the `openssl` built into his Mac. The options must match the job exactly.
4. Look at what is in `data.sql` and tell Greg what would change before doing anything.
5. Loading it back needs a database connection with the database password (psql or the Supabase tool; neither is installed on this Mac today) or, for a small fix, pasting the relevant rows through the dashboard SQL editor. Work out the least destructive route for the actual problem: usually restoring specific tables or rows, not the whole database. Supabase's own guide: https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore
6. Afterwards delete the unlocked files from `/tmp`.

**Starting a backup by hand:** Claude Code's safety check refuses to let Claude press "Run workflow" (it sends the database's contents to GitHub). Open the Actions page in Greg's Chrome, open the Run workflow menu, and leave him the one click on the green button. Reading the result afterwards is allowed.

A full restore has **not been rehearsed yet**. Do one practice run (unlock a backup and inspect it) soon after the first backups exist, and record the result here.

### Uploading to GitHub (pushing)

Claude Code's safety check **refuses to let Claude run `git push`** in this project (it treats sending files to an outside service as sensitive), and Claude must not change its own permission settings. So **Greg runs the upload himself**: give him the single line `cd "/Users/gregoryroberts/Documents/Collectables Business" && git push` in a `bash` code block (he uses the Run button on it) or open a Terminal panel tab in this folder for him to type `git push`. Then confirm with `git status -sb` that local and GitHub match. Commit locally as often as needed, but batch the uploads so he is not asked after every small change: ask at the end of each stage and before anything risky. He found the first request confusing when it was explained in jargon; keep it to "click Run on this line" (2026-11-26).

### Things to know later

- **Preview address:** https://preview-collectables-tracker.collectables-tracker.workers.dev (always the latest `npm run deploy:preview`). It uses the **same database** as the live app: only the app's code is a preview, the data is real.
- **Preview and live addresses are public** (anyone with the link sees the login screen, nothing else). They can be put behind Cloudflare Access ("Protect all Workers" on the Workers & Pages overview) for free, but that needs Zero Trust set up, which asks for a payment card even though it is $0, and adds a second login for Greg. Not done; his call if he ever wants it.
- **Supabase pausing:** the project pauses after about a week of low activity. Greg gets a warning email first; using the app prevents it. If paused: dashboard → the project → "Resume project", within one year, with all data kept. It is **not confirmed** that the nightly backup job counts as activity, so do not rely on it to keep the project awake.
- **If GitHub builds are ever connected to Cloudflare:** set `"packageManager": "npm@<version>"` to match this Mac (already in `package.json`), keep `"previews": {}` in `wrangler.jsonc`, and commit `wrangler.jsonc` first.
- **Custom domain later:** needs a domain active in Greg's Cloudflare account (roughly the price of the domain per year); then Worker → Domains → Add.

## Change log

| Date | What changed |
|---|---|
| 2026-11-26 | Stage 1: read brief and spreadsheet, verified every section 10 number, checked hosting terms and prices, Greg chose Cloudflare + Supabase, plan approved. |
| 2026-11-26 | Stage 2 (part 1): project created; login screen, password reset, empty Home and Settings (sign out here / everywhere), new-version notice, iPhone home-screen install files and icons, security headers, build-time settings guard, money maths library. 60 automated tests. Setup steps researched and fact-checked against today's official docs. Independent review (security, correctness, iPhone use, match to brief) run and its confirmed findings fixed. First commit made locally. Not yet online: waiting on Greg's accounts. |
| 2026-11-26 | Stage 2 (part 2): GitHub repository created and code uploaded; Supabase project created, sign-up off, one user, app connected; Cloudflare account created and the app published for the first time. Live address works and shows only the sign-in screen. |
| 2026-11-26 | Stage 2 complete: Supabase URL configuration set, password reset tested by Greg, live sign-in confirmed on Mac and iPhone. |
| 2026-11-26 | Stage 3 (part 1): core tables and import function created in Supabase (0001, 0002) after an independent review whose 18 confirmed findings were fixed first; locks audited from inside and outside. Spreadsheet import, Import screen, Starting data check screen and Home counts built; 122 tests, including the real spreadsheet reproducing every section 10 number. Published to the preview address only. |
| 2026-11-26 | Stage 3 (part 2): Greg imported his starting spreadsheet; all 14 section 10 checks match in the live database; that version went live. Nightly passphrase-locked backup job written; waiting on Greg's two secrets and a first run. |
| 2026-11-26 | Stage 3 complete: nightly locked backup set up with a single secret (the database password, which also locks the backups) after Greg found the two-secret setup exhausting; first run succeeded and the locked file is on the `backups` branch. |
| 2026-11-27 | Stage 4 built: catalogue with counts and listed badges, search on every screen (typo-tolerant), filters and tappable tags, saved filters, figure page (partner, grouped copies, listings, sales, value and prices, editable details), one-tap owner change with listed warning, copy editing (one or a whole group), Reveal, collections, and adding copies / a missing figure / a new release. Migration 0003 applied. 162 tests. Independent review: 49 findings, 48 confirmed, fixed. On the preview address only. |
| 2026-11-27 | Stage 4 put live after Greg's OK. |
| 2026-11-27 | Stage 5 built: Listings screen (live, drafts, ended, by site, with age), create / edit / end listings with the double-listing check, "the very same copy" on two sites, reminder date and note, Not listed screen, one-time Vinted review, more selling sites, bottom bar now Home / Catalogue / Listings / Add / More. Migration 0004 applied and audited. Migrations are now rehearsed on a throwaway database in the tests. 186 tests. Two independent reviews (22 and 15 confirmed findings), all fixed. On the preview address only. |
| 2026-11-27 | Stage 5 put live after Greg's OK. |
| 2026-11-27 | Stage 6 built (Mark sold, sales log with refunds, take-down tasks, new Home, fee presets, Quick tab) and reviewed twice; paused before applying anything when Greg went to bed. |
| 2026-11-29 | Refocus at Greg's request (updated brief and two complete data files). Migrations 0005, 0006 and 0007 applied and audited. Importer reads both layouts; new "Sync from a data file" screen that syncs by ID and shows each file's check table against the app. Both files synced into the real database: Thrilljoy 246 copies and Funko 371 copies, every check number matching (23 of 23, 21 of 21). Five sold Thrilljoy copies taken out of stock and three sold listings ended (kept as history); bags renamed; 19 Vinted listings unconfirmed. Funko figures in the catalogue, search by box number, app-made IDs now start with "A". The fixed "Starting data check" screen was replaced by the file-driven check. 208 tests, including full rehearsals of the migrations and the sync on a throwaway database. Stage 6 and all of this on the preview address. |
| 2026-11-29 | Put live after Greg's OK. The newest backup at that moment (2026-11-28 10:02 UTC) predates the sync; check that the next nightly backup ran (rule 12) so the synced data is backed up. |
| 2026-11-29 | Step 1 of the "finish the briefs" plan: pictures and the new look. Migration 0008 applied and audited (private picture store). Pictures are added by hand on the figure page (choose, paste or drag; shrunk in the browser; main picture; remove), shown as tiles across the app, with a "No picture yet" catalogue filter. Every screen restyled with shared design tokens and components, icons, a list / grid catalogue, a new Home, sticky save bars. 215 tests. Reviewed once (13 confirmed, fixed). On the preview address only. |
| 2026-11-30 | Step 2 of the plan: purchases and supplies. Migration 0009 applied and audited after Greg's OK (three new tables; nothing existing changed). Log a purchase (one receipt across many copies, split evenly or by hand, new copies made with it), a purchases log and a supplies log by month, links from each copy to its purchase. Tested for real with throwaway records, all removed. 283 tests. Reviewed twice. On the preview address, together with step 1; live is still the version of 2026-11-29. |
| 2026-11-30 | Steps 1 and 2 (new look, pictures, purchases and supplies) put live after Greg's OK. |
| 2026-11-30 | Step 3a of the plan: the Money screen (the six lines by month, year or all time; filters by site, brand and owner; a chart and table over time; money spent on purchases; stock value) and Export (everything as a zip of spreadsheet files, or one year's sales). No database change. Home, the Sales log and Money now share one engine that works per sold copy. 482 tests. Reviewed once (8 confirmed, fixed). On the preview address only. |
| 2026-11-30 | Step 3a (Money screen and Export) put live after Greg's OK (build 20261130154007). That night's backup had landed first (10:38 UTC). Still unanswered: the bottom-line formula; whether the Export buttons work on his iPhone. |
| 2026-11-30 | Step 3b of the plan: a bundle's sale price split across its figures by hand ("How the price is split" card on Mark sold and on a saved sale). Migration 0010 applied and audited after Greg's OK (one new empty column on sold copies, two functions; no existing value changed). Tested for real on one two-copy sale and set back. 509 tests. Reviewed twice. On the preview address only. |
| 2026-11-30 | Step 3b (bundle price split) put live after Greg's OK (build 20261130163015). Plan step 3 is complete; next is step 4 (saved listing text and the Settings lists). |
