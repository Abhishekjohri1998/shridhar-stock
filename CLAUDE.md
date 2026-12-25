# Shridhar Stock (inventory): notes for Claude

This folder is the **stock / inventory system** for Shridhar Kirani Stores. It is the only place
the stock server and the stock website are built from.

- **Website only.** There is no stock APK: the admin APK was removed at the owner's request (it
  is in git history). Every role, the admin included, signs in on the website.
- npm workspaces:
  - `core/`: shared rules, i18n in EN and KN;
  - `server/`: Express + Mongo, database `inventory`, port 4200;
  - `web/`: the website, with `/admin`, one screen per role, and `/walkthrough` in demo mode.
- The full plan with every phase is in `docs/PLAN.md`. Deploying to the EC2 box, beside billing,
  is `docs/deploy.md`.

## Not this folder

The **billing app** is a separate project in `D:\Shridhar\billing-app`. **Never edit it from
here.** The client asked for the two to be kept apart.

The stock system may only **read** billing's API. Anything in the plan that needs a billing change
waits for the client's explicit yes. That covers:
- live drafts on the worker screen;
- the typed catalogue in the billing screen;
- the round-off on the slip;
- ticks written back to billing.

## How to work here

- **Tests:** `npm test` runs typecheck, then `unittest`, `schematest` and `apitest` against a
  throwaway file store.
- **Trying it:** `bash scripts/dev-scratch.sh`, then open http://localhost:4200 and sign in as
  admin with phone 9000000001 and PIN 4821. These are scratch-only values. Delete
  `server/.data-scratch` afterwards.
- **Never use the live Atlas database for tests.**
- **APK:** `bash app/build-apk.sh`, run in the foreground with a 10-minute timeout. The first
  build after a folder move or a cache clean takes about 25 minutes. Bump `android.versionCode`
  in `app/app.json` for each new build.
- **Signing key:** `C:\Users\hp\.keystores\shridhar-stock.jks` and `shridhar-stock.properties`.
  It is separate from billing's key. Never put either in the repo.
- **Git:** local only for now. Pushing to GitHub is the owner's decision. If git reports
  "dubious ownership", use `git -c safe.directory='*' …`.
- **Heredocs eat backslashes.** For edit scripts, write a file with the Write tool and run it.
- **Before adding any package** beyond the billing app's stack, ask first.
- **Commit trailer:** `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Status

- **Plan:** `docs/PLAN.md` (phases W1–W10).
- **W1 done:** every role's screens working on demo data. Run `bash scripts/demo.sh` and open
  http://localhost:4200/walkthrough (demo PIN 1111; file store only, refuses a database).
- **W2 done:** the read-only billing link (`server/src/billing/`), `npm run linktest`; `scripts/demo.sh` runs a scratch billing server beside the demo.
- **W3 (handwriting reader): removed** at the owner's request. Written bill lines wait in Bills → To confirm for a person; old readings in the data are kept.
- **W4 done:** live updates (`server/src/events.ts`, `web/src/lib/live.ts`, `npm run livetest`).
- **W5 done:** refill with editable trips, transfers between any places, cancel, received-vs-sent (`web/src/roles/admin/Moving.tsx`).
- **W6 done:** suppliers, purchase orders from the buy list, receive with actual quantity and cost (`web/src/roles/admin/Buying.tsx`).
- **W7 (deliveries): removed**, with the customer, delivery and owner logins. Their records are kept; those logins are refused with a clear message. Vehicles stay under Setup.
- **W8 done:** reports (`server/src/routes/reports.ts`, `web/src/roles/Reports.tsx`), under Home → Reports.
- **Simpler layout:** roles are Admin and Worker (the godown job is the Worker screen's Godown tab; old godown logins sign in as workers). Admin menu is 5 places with tabs (`web/src/App.tsx`). Guided tours: `web/src/components/Tour.tsx`, `web/src/tours/*.ts` (`npm run tourtest` checks every `data-tour` target exists), and `/help`.
- **Backup / restore:** Setup → Settings → "Backup and restore" (`web/src/roles/admin/Backup.tsx`, `server/src/backup.ts`, `server/src/routes/backup.ts`): one JSON of every collection (`BACKUP_COLLECTIONS` in `store/types.ts`), admin-only restore with RESTORE typed, a safety backup saved first in `DATA_DIR/backups` (or `BACKUP_DIR`). `npm run backuptest`. Below it, "Erasing everything" (POST /admin/erase, `ERASE_KEEPS` in backup.ts says what each mode keeps): admin PIN + ERASE, safety backup first, and meta.eraseCursor makes the billing sync skip bills made before the erase.
- **One app (owner decision, 2026-11-17):** inside the billing app (`web/src/lib/inApp.ts`, ReactNativeWebView) the site never shows its own sign-in (`pages/SigningIn.tsx` asks the app for a session), Sign out signs out of the whole app, and Setup → Settings shows a note instead of Backup/Erase (the app's Settings does both halves). Billing's server uses `/api/billing-link/session`, `/backup`, `/restore` (300 MB, key checked first, `check: true` validates only) and `/erase`; `npm run billinglinktest`. In a normal browser everything is as before.
- **Barcodes:** `ItemUnit.barcodes` (`core/src/barcode.ts`; checked in `checkItem`, one active item per code, 409 otherwise), a Barcode box per unit in the item editor (Enter adds, so a scanner works), a `barcodes` column in the items file. Billing's counter scanner asks `GET /billing-link/barcode?code=` (item with `matchedUnit`, or 404 `{unknown}`); unknown codes wait in `meta.unknownScans` and show on Inventory as "Scanned, not linked" (`web/src/components/UnknownScans.tsx`, `/admin/unknown-scans`).
- **Unit order:** `Item.unitOrder`, read only through `orderedUnits` (selling unit first, then the shop's order, then biggest first); `units[0]` is still the base. A range never changes the price of one (`applyPacks`, `slabsFromPacks(packs, basePrice)`). Quick edit rows keep their own state (typing must not redraw the list) and suggest prices (`quickSuggestions`); long lists are drawn a screenful at a time (`web/src/components/More.tsx`).
- **What sells first (build 100):** billing's search (`/billing-link/items`) puts the best name match first, then the item with the most bill lines in 90 days, and each item's units sold most first, the top one as `sellUnit` (`server/src/salesRank.ts`, recounted behind after new bills; `unitsBySales`, `matchTier`). Categories are renamed with `POST /admin/categories/rename` (Inventory, sorted by category). A pen never opens the long-press calculator.
- **2026-12-13:**
  - **Purchase order lines** have a Total box. It works both ways: `costFromTotal` and `lineTotal`
    in `core/src/purchasing.ts`. A pack line also shows its base units (= 288 Piece).
  - **Saved orders** show each line's total.
  - **To digitise:** on a bill (Bills), it opens that line's digitise box in place (`DigitiseOne`
    in `Confirm.tsx`).
  - **"Save, fill in the rest later"** on an item: only the name is needed (`formToLaterInput`).
    - The item is marked `Item.needsDetails`, and the next ordinary Save clears it.
    - Inventory -> "To fill in" (`?need=1`) finds these items, and they open on Details.
  - **Group search for billing:** `/billing-link/items` lists every item of a group whose name was
    typed (`categoryMatches`), after the name matches. Each item now carries `category`.
  - **Last changes** names who it was sold to, using the bill's customer (`billNoOfRef` on the
    move's ref).
- **2026-12-14, barcode labels:** the sticker shows the English name, "Max price" (the unit's `max`,
  else its price) and the bars; the dialog has a label height in mm (default 25, the shop's
  2 x 1 inch roll), sent to the app as `heightMm` (billing build 107 draws the label that tall).
- **2026-12-21, the /stock folder:** some public wifi cuts any connection naming sslip.io, so the
  site is also `https://3.111.82.220/stock` (billing's bare-number address; Caddy sends `/stock*`
  here unchanged). The server takes `/stock` off every request first (`server/src/index.ts`); the
  build's files come from `/stock/assets` (vite `base`), which therefore load at both addresses.
  `web/src/lib/base.ts`: `BASE` from the opening address, `apiUrl` for every fetch/EventSource (no
  `'/api` literal: unittest checks), `pageUrl` for customer links, the router's `basename`, and
  `keepInsideBase` pulls the billing app's root `pushState` paths back into the folder.
- **2026-12-21, order cost in the selling unit:** a purchase order line says what it costs in the
  unit the item is SOLD in (`inSellUnit` in `core/src/purchasing.ts`: the item's `sellUnit`, else its
  default unit), not the stock unit: 2 Box of Baba = 160 Pkt · ₹250 per Pkt.
  - The selling unit is billing's (chosen, else sold most, else default): `GET /admin/sell-units`
    (`unitsForBilling` + `salesRank`), since a stored `sellUnit` is often absent.
- **2026-12-21, more of the shop's list:**
  - **Shared texts:** the order to a vendor says each priced line's cost and total
    (`orderLineText` in `core/src/share.ts`); the carriers' list no longer says where goods go
    (`ShareLine.to` is gone).
  - **Prices after arrival:** an order's "Edit prices" (`data-edit-prices`) saves line costs at any
    time with `POST /admin/purchases/:id/costs {costs, updateCost}` (`actions.ts`): `lines[].cost`
    and `received[].cost` (landed redone), 400 below what was paid, 409 cancelled; `updateCost`
    also sets the item's unit costs. `npm run purchasingtest` block "P:".
  - **Speed (live Atlas is slow):** `listDocs` `fields` take dotted paths in the file store too
    (`picked` in `store/types.ts`, as Mongo's projection). Confirm counts read only `lines.state`;
    `/admin/list-facts` reads a few bill fields and is cached 10 min, refreshed behind
    (`listFacts` in `purchasing.ts`); Inventory shows the list without waiting for the facts.
- **2026-12-23, speed, and the worker's list:**
  - **Why it was slow:** the free Atlas cluster is throttled to about 100 KB/s once it has sent 10 GB in
    a week, and every screen and sync read the same few MB again. `server/src/store/held.ts` keeps every
    record but `deliveryPhotos` in memory, filled at start (handwriting only of the last 400 bills
    used); writes go to the database first. So only
    ONE server may write to a database: a second one's changes are not seen until a restart.
  - **'drafts' is its own event** (`events.ts`): each stroke at the counter used to reload Bills, Home
    and Reports.
  - **Worker's list: bills open at the counter only,** plus a saved bill someone had begun fetching
    (`walked`/`takeDraft` in `billing/drafts.ts`: up to 30 min, a minute after its last tick).
  - **Handwriting over two lines:** a draft line carries `moreInk`, every row of it
    (`DRAFT_INK_NUMBERS` 20000 per draft, above the 40 KB billing sends).
  - **Long lists** are drawn and read a page at a time (`components/More.tsx`, `?limit=`).
  - **`GET /billing-link/items?ids=`**: units of items already on a bill, for billing's colours.
  - **`npm test` runs the suites side by side** (`scripts/testall.js`, 4 at a time, about 4 minutes;
    `node scripts/testall.js role api` for some). Each has its own `.test-build-<name>` and ports.
- **2026-12-24, "Save, fill in the rest later" on every item,** one saved before too. `formToLaterInput`
  takes the item as it was (`before`): a name, pack size or price box left empty keeps the saved value,
  so a price is not lost and a unit with stock behind it is not dropped; a new unit with no price is 0.
- **2026-12-24, "to fill in" items in billing:** `unitsForBilling` sends only the units that have a price
  while `needsDetails` is on, and a pick takes the priced unit sold most, else the next size up from the
  usual one (Kg for a blank gm, not the Bag). Nothing priced yet: every unit goes, as before. A scan of an
  unpriced unit still finds it. A fully saved item with a 0 price is untouched.
- **2026-12-24, moving goods between places:** the shop had 2 Jar below its 4 and the 1st Floor 6, and
  neither the item's page nor Transfers said so; a request then waited for a worker's sign-in to send it.
  - **"Move now"** (`moved: true` on `POST /admin/transfers`, `direct: true` on `/transfers/:id/receive`)
    does both halves in one posting (`postDirect`), so no running-low alarm in between. `requestId`: one
    form, one transfer, however often it is pressed. "Send request" is the old asked, sent, received.
  - **Short** is `bringNeed` (`core/src/refill.ts`): below the place's level, or the shop below zero even
    with no level (238 live items are below zero). `proposeRefill` trips have a `to`: the shop first, then
    godowns with a level of their own. `withoutAsked` drops what is already coming.
  - **Where it shows:** the item's Places table ("Running low", "Bring from here", `BringForm.tsx`),
    Transfers (`LowTrips`, shared with Bring from godown), Home (`bring`).
  - Transfers sends and receives for any place, not only the shop; the worker's Godown tab has "Carried
    there: done" and lists what is on the way. Amounts are typed in the item's units (`QtyInput.tsx`).
- **2026-12-25, one range for the whole item, costs, other names:**
  - **Ranges:** `slabsFor` (`core/src/pricing.ts`) is a unit's own ranges plus those of the item's other
    units, turned into this one: Kg 5+ @43 is 500g 10+ @21.50. The cheaper counts (at the same quantity,
    the unit's own); one always costs its own price; a rate under half the unit's is taken for a typing
    slip. `priceFor` and billing's link both use it; the editor says what comes from the others
    (`rangesFromOthers`).
  - **Costs:** `costOfUnit` works out the cost of a unit that has none from one that has (billing shows it).
  - **Other names** are told apart as they are written, not as they sound: ಜೀರಗಿ was dropped as a
    repeat of "Jiragi". A real repeat says "Already in the list".
  - **Labels:** height, gap and top boxes (`gapMm`, `topMm` to the app; billing build 121 uses them).
- **Next:** W9 (billing-side link, only on the owner's go) and W10 deploy; 
- **Real handwriting for the demo:** export a billing backup to Downloads, then extract strokes
  only into the gitignored `scripts/demo-ink.json`.
