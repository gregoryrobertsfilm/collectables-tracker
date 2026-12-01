# Collectables Tracker

Your private app for tracking Thrilljoy PIX! figures (and later Funko Pops): what you own, whose it is, where it's stored, where it's listed, and what you've spent and made.

This page is written for you, Greg, not for a programmer. You never need to edit code. To change anything, open this folder in Claude Code and ask in plain English.

## Status today

**Both brands are loaded.** The app is online at **https://collectables-tracker.collectables-tracker.workers.dev** and only you can sign in. It holds your Thrilljoy PIX! figures and your Funko Pops in one catalogue: search by name, license or box number, see where each figure is listed, see what still needs listing, create listings (including bundles), mark things sold, and keep a sales log. Your two spreadsheets are the source of truth for inventory: when you update one, open More → “Sync from a data file”, choose it, and tap Sync; the app then shows the file’s own check counts next to its numbers. You can add a picture to any figure (open the figure → Pictures → choose a file or paste one); pictures are private, and the catalogue filter “No picture yet” shows which figures still need one. You can log what you paid (Quick → Log purchase) and what you spend on supplies (More → Purchases and supplies); the Money screen (More → Money) shows your net, profit and spending by month, year or all time, and Export (More → Export your data) saves everything as spreadsheet files. When two or more figures sell together you can split the sale price between them (the “How the price is split” card on Mark sold and on the sale’s screen). Each figure’s page keeps the text you reuse when listing (titles, descriptions, prices, package), each with a Copy button; write a template once in Settings → Listing templates and every figure of that brand starts filled in. Settings → Lists and saved text is also where you rename a bag or a selling site. More → Hunt list keeps the figures you are looking for and what you would pay. You can add a new Pop by hand (Quick → Add copies → Add a new release or figure), note who signed a copy, and when your spreadsheet later contains something you added by hand, the sync screen offers to link the two instead of adding it twice. You can add your own photos of your items (More → Your photos, or on a figure’s page), sort them onto figures, and download them again; and Quick → Scan a barcode pulls up what you have of a box (the first scan of a new barcode asks which release it is). New versions are shown to you first at the preview address, **https://preview-collectables-tracker.collectables-tracker.workers.dev**; both addresses use the same real data.

## Where things live

| Thing | Where | Status |
|---|---|---|
| The app's code | This folder. Every change is saved as a step that can be undone. | Working on this Mac. |
| Backup of the code | Your private GitHub repository, `gregoryrobertsfilm/collectables-tracker`. | **Set up.** A copy is uploaded at the end of each stage; you run the upload with one click when Claude asks. |
| Your data | Supabase (the database): figures, copies, listings, sales, purchases, supplies and pictures. | **Loaded** from your starting spreadsheet. |
| The live app | Cloudflare (the web host). Serves the app to your phone and computer. Holds no data. | **Online** at the address above. |
| Your starting spreadsheet | `Thrilljoy Starting Data for Claude Code - Greg.xlsx` in this folder. | This is your original. It is **not** sent to GitHub (it contains buyer usernames). Keep your own copy somewhere safe. |

## Backing up your data

Your data lives in the database: both brands, synced from your two spreadsheets on 29 November 2026 (246 Thrilljoy copies and 371 Funko copies), plus everything you have done in the app since. The nightly backup covers the database. **Pictures are not in the nightly backup yet** (they are files, stored next to the database); keep the originals of any picture you would not want to find again.

1. **Automatic nightly backup.** Every night a full copy of the database is saved to a private "backups" area of your GitHub repository. Each copy is locked, so nobody can read it even if they got into your GitHub. **Status: running.** The first backup was made on 27 November 2026 and checked to open.
2. **What unlocks a backup is your Supabase database password**, the one saved in your password manager when you created the project. Keep it. If you ever change it, keep the old one too: older backups only open with the password from the time they were made.
3. **One-button export.** In the app: More → Export your data. Downloads all your data as spreadsheet (CSV) files in one zip, or one year's sales. The files hold buyer usernames, so keep them somewhere private.
4. **Your starting spreadsheet** in this folder is still your original. Keep your own copy of it somewhere safe; it is not on GitHub.

If a nightly backup fails, GitHub emails you. Claude also checks the date of the newest backup at the start of every session.

## Restoring your data

1. **Stop making changes in the app.**
2. Open this folder in Claude Code and say: *"Something is wrong with my data. Restore from the latest backup."*
3. Claude will take a fresh backup first, show you what backups exist and what would change, and ask before touching anything.
4. At one point you will be asked to type your Supabase database password into a terminal panel on your Mac. It is never typed into the chat.

Restoring replaces data with a saved copy, so anything entered after that copy was made could be lost. That is why a fresh backup is always taken first, and why Claude will usually restore only the part that went wrong.

## If the app itself breaks (not the data)

Every change to the app is saved as a numbered step on this Mac. Tell Claude: *"The last change broke something, undo it."*

Undoing a change to how the app looks or behaves does not touch your data. If a change also altered how your data is stored, Claude will tell you and take a backup first.

## If you get a new computer

This works now that the GitHub backup is set up:

1. Install Claude Code.
2. Tell Claude: *"Set up my Collectables Tracker project from GitHub."* It will fetch the code and walk you through signing in to GitHub.
3. Copy your starting spreadsheet into the new folder yourself; it is not kept on GitHub.

Your phone needs nothing: the app is a web page. Open its address in Safari, sign in, then Share → Add to Home Screen.

## What it costs

$0 a month on the planned services (Cloudflare free, Supabase free, GitHub free). Claude will tell you before anything would start costing money.

One thing to know about Supabase's free plan: if the app goes unused for about a week, Supabase pauses the database. You get a warning email first, and simply using the app prevents it. If it does pause, nothing is lost: it can be woken from the Supabase website for up to a year.

## Passwords and keys

- Your passwords live in your password manager and nowhere else. Never paste one into a chat.
- The app's login is one account: yours. Public sign-up is switched off in Supabase, so nobody else can create one.
- **Forgot your password?** Tap "Forgot password?" on the sign-in screen. The email link opens in Safari; choose a new password there, then go back to the home-screen app and sign in with it.
- **Lost your phone?** Sign in on another device, go to Settings, and tap **Sign out everywhere**. Other devices are signed out within the hour. Then, on the sign-in screen, tap "Forgot password?" and set a new one.
