# Bor/d

Personal workspace for **expenses**, **pendings** (Notion-style tasks) and **savings**, with a customizable Home dashboard and a Profile/settings centre.

- **Apps:** Windows (Tauri) and Android (Capacitor). There is no public website.
- **Cloud:** *Bor/d Cloud*, your own Cloudflare Worker with a D1 database, on the free tier.
- **Offline-first:** every change is saved on the device first and syncs automatically when the connection returns.

```
Windows app (Tauri) ────┐
                        ├─ same React app ─ IndexedDB + outbox ──HTTPS──► Worker API ──► D1 (records)
Android app (Capacitor) ┘
```

## Project layout

```
src/            React app (shared by Windows + Android)
  db/           data models, Dexie (IndexedDB) schema, outbox writes, backup import/export
  sync/sync.ts  Bor/d Cloud client: push outbox → pull by cursor → upload files, retry/back-off
  lib/          money (integer centavos), dates, calculations, CSV, reminders, platform bridge
src-tauri/      Windows app (Tauri v2)
android/        Android app (Capacitor 6)
worker/         Bor/d Cloud API (Cloudflare Worker + D1) with its own tests
tests/          app acceptance + offline-sync tests
```

## 1 · Set up Bor/d Cloud (one time, free)

Needs a free Cloudflare account. Run these from `bord/worker`:

```powershell
npm install
npx wrangler login
npx wrangler d1 create bord                 # copy the printed database_id into wrangler.toml
npx wrangler d1 migrations apply bord --remote
npx wrangler secret put ALLOWED_EMAILS      # e.g. you@gmail.com,partner@gmail.com — only these can sign up
npx wrangler deploy                         # prints https://bord-api.<you>.workers.dev
```

Then in `bord/`, copy `.env.example` to `.env.production` and set `VITE_API_URL` to that address.

**Security:**
- Passwords are hashed with PBKDF2 (100k rounds).
- Sessions are random bearer tokens, stored hashed, that expire after 90 days.
- Every query is scoped to the signed-in user.
- Login attempts are throttled.
- CORS only accepts the app origins.
- Only allow-listed emails can create an account.

## 2 · Build the Windows app

One-time prerequisites: [Rust](https://rustup.rs) and *Visual Studio Build Tools → Desktop development with C++*. WebView2 is already included in Windows 11.

```powershell
npm install
npm run win:build      # → src-tauri\target\release\bundle\msi\*.msi and nsis\*-setup.exe
```

Run the setup `.exe` to install. The app is unsigned, so SmartScreen shows *More info → Run anyway* once. For development, `npm run win:dev` opens the app with hot reload.

## 3 · Build the Android app (sideload, free)

One-time prerequisites (already installed on this PC): Android Studio, the Android SDK (platform 34, build-tools 34) and **Java 17** (Microsoft OpenJDK). Gradle 8.2 can't run on Java 25. `scripts\build-apk.cmd` sets Java 17, short paths (your user folder has a space) and a socket temp folder that this PC needs.

```powershell
npm install
npm run android:apk    # → android\app\build\outputs\apk\debug\app-debug.apk
```

To install on your phone, either:
- copy the APK to the phone and open it (allow *Install unknown apps* for your file manager once), or
- run `adb install` with USB debugging on.

For a release build, use `npm run android:open` and then *Build → Generate Signed App Bundle/APK* with your own keystore. Keep the keystore safe: updates must be signed with the same key.

## 4 · Use it

On each device, go to **Profile → Bor/d Cloud** and sign in with the same account. The first person on the allow-list uses *Create account*.

**First sign-in on a new device:**
- If the device has no records of its own yet, it downloads your account.
- If both the device and the account have data, Bor/d asks whether to merge them or to use the cloud copy.

**How syncing runs:**
- **When it runs:** about 2.5 s after each change, every 60 s while the app is open, when the app is reopened or focused, and when the network returns. Failures retry with back-off.
- **Status:** the pending count and last-sync time show under Profile → Bor/d Cloud, which also has *Sync now*.
- **Conflicts:** last write wins per record. Deletions sync too.
- **Attachments:** task attachments stay on the device that added them and are included in backup files. Expenses have no receipt attachments.

**Backups:** Profile → Data & backup → *Export backup* still creates a full `.json` backup. *Import backup* restores it, with *Merge* or *Replace*.

## Money left (wallets)

Your payment methods double as **wallets** (Cash, GCash, Maya, Bank Transfer, Debit Card).

- **Set your money:** Expenses → *Set my money*. Type what you actually have in each wallet today. You can update a wallet any time, and it becomes the new starting point.
- **Money in:** allowance, salary, freelance pay and so on. Use Quick Add → *Money in*, the wallet strip, or **Ctrl/⌘ + Shift + U**. Each source remembers its last amount.
- **Spending:** an expense lowers the wallet it was *Paid from*. Expenses with no wallet use the default wallet (Cash unless you change it).
- **Savings:** a deposit to savings lowers the wallet it was *Taken from*, and a withdrawal raises the wallet it *Goes into*. Savings never count as spending.
- **What counts:** credit cards and "Other" don't count toward Money left. Change this, and the default wallet, in Profile → *Wallets & payment methods*.
- **Where you see it:** Home shows **Money left**. Expenses → Monthly shows *Money in · Spent · Net*.

## Paid work (Video Tracker)

Pendings → **+** (new workspace) → starter **Video Tracker** sets up:
- statuses *Not started · Waiting Revision · Done*
- properties **Price** (money), **Date started** and **Paid**
- a **GoTyme** wallet

**How the money moves:**
- **Tick Paid** and that video's price goes into GoTyme as **Salary** income, with Undo. Untick and it's taken back out.
- **No double counting:** each video can only ever add its money once, even if you tick it twice or on two devices.
- **Pending:** unpaid prices add up to **Pending**. You see it in the Pendings header, at the bottom of the table, as a chip in the Expenses wallet strip, and on Home's Money left card.
- **Other workspaces:** any workspace can do this. Go to Pendings ••• → *Properties & statuses* → **Payment link** to pick the amount, the paid checkbox, the wallet and the income source.

**Coming from Notion:** Pendings ••• → *Import Notion CSV* → choose **New Video Tracker**.
- Price, Payment (Paid / Not Paid) and Date Started are mapped automatically.
- Rows already marked Paid are imported as paid but **don't add money to GoTyme**, because that money was received before Bor/d.

## Monthly cost (1–2 people)

Assumes 2 people × 2 devices, about 3 h/day open, and about 300 changes per day.

| Cloudflare service | Free allowance | Estimated use | Cost |
|---|---|---|---|
| Workers requests | 100,000 / day | ~1,500 / day | $0 |
| D1 rows read | 5,000,000 / day | ~5,000 / day (an idle poll is 1 row) | $0 |
| D1 rows written | 100,000 / day | ~1,500 / day | $0 |
| D1 storage | 5 GB | ~20–50 MB / year | $0 |
| **Total** | | | **$0 / month** |

Optional costs:
- A custom domain is about $10/year.
- Signing the Windows installer costs $100+/year and isn't needed.
- The Play Store is a $25 one-time fee and isn't needed for sideloading.

Usage would need to grow about 50× before the $5/month Workers paid plan is required.

## Key design decisions

- **Money** is stored as integer centavos (`₱12.50` → `1250`). Every expense / savings record stores its own currency; changing the currency setting never relabels or converts old records, and totals only sum records in the current currency.
- **Dates**: each record keeps a local calendar date (`YYYY-MM-DD`, computed in your configured time zone, default Asia/Manila) separate from technical timestamps.
- **Storage**: IndexedDB via Dexie (`bord` database). Survives refreshes, restarts and app closes. Bor/d asks the browser for persistent storage.
- **Templates**: each tap creates a new expense with its own id. Retries of the same tap reuse that id, so a technical retry can't double-record, while intentional repeat taps can. Editing a template never changes past expenses.
- **Savings accounting**: deposits/withdrawals/transfers live only in `savingsTx` — never in expenses. Transfers net to zero in total savings.
- **Deletes** are soft (tombstones) so they propagate through sync and support undo.


## Keyboard shortcuts (desktop)

| Keys | Action |
|---|---|
| Ctrl/⌘ + K | Search & command palette |
| Ctrl/⌘ + Shift + E | New expense |
| Ctrl/⌘ + Shift + U | Money in |
| Ctrl/⌘ + Shift + T | New task (most browsers reserve this for “reopen tab” — use **Ctrl/⌘ + Shift + Y**) |
| Ctrl/⌘ + Shift + S | Add savings |
| Alt + 1…5 | Switch tab |
| Esc | Close dialogs/panels |


## Notion migration

Pendings → ••• → *Import Notion CSV*. In Notion: database ••• → Export → Markdown & CSV, unzip, choose the `.csv`. Map columns (Name, Date, Category, Notes, Complete, Status), keep other columns as custom text properties, preview, then import into a new or existing workspace. Unknown categories are created automatically.


## Development & tests

```powershell
npm run dev            # app in a browser at http://localhost:5173 (development only)
npm --prefix worker run dev   # local API at http://127.0.0.1:8787 (uses worker/.dev.vars)
npm test               # app: acceptance + offline-sync tests
npm run test:worker    # API: auth, isolation, last-write-wins, cursor paging, tombstones, CORS
npm run typecheck; npm run build
```

For local sync testing, create `.env.development.local` containing `VITE_API_URL=http://127.0.0.1:8787` and `worker/.dev.vars` containing `ALLOWED_EMAILS="you@example.com"`. Then apply the local schema with `npx wrangler d1 migrations apply bord --local`.

## Limitations

- **Unsigned apps:** the Windows build is unsigned (one SmartScreen prompt), and the Android APK is sideloaded rather than published.
- **Reminders:**
  - Android deadline reminders are scheduled with the OS and fire while the app is closed.
  - Budget and savings reminders, and all reminders on Windows, run only while Bor/d is open or minimized.
- **Conflicts:** resolution is per record, last write wins, using device clocks. Two people editing the *same* record at the same time keep the later edit.
- **Attachments:** task attachments are device-only; they don't sync between devices (use a backup file to move them).
