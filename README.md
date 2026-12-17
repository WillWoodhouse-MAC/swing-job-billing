# Swing Job Billing – Trello Power-Up: Setup Guide

Adds a **Swing Job Billing** sheet to swing job cards. When the sheet is opened, it reads the **contract PDF attached to the card** and preloads its materials (quantity, unit, material). The manager changes **Billed** to what was actually used, then clicks **Save & Update PDF**. The sheet is saved on the card and a billing PDF is attached, replacing the previous one. Lines that differ from the contract are highlighted for the office.

It is a separate Power-Up from the Planter Design Sheet, with its own repository and API key, so the two never interfere. It costs nothing to run.

**Shows on cards whose "Cost Code" custom field is one of:**
3900, 3940, 9900, 2250, 7900, 3000, 2000, 10062, 10060, 10991, 12020, 8900, 10310
(change the list in `config.js` → `costCodes`).

---

## Part 1 – Put the files online (GitHub Pages)

1. On **github.com** → **+** → **New repository** → name `swing-job-billing` → **Public** → **Create repository**.
2. Click **uploading an existing file**, drag in **everything inside** the unzipped `swing-job-billing` folder (including the `lib` folder), and click **Commit changes**. `index.html` must be at the top level.
3. **Settings → Pages →** Deploy from a branch → **main** → **/ (root)** → **Save**.
4. After 1–2 minutes, check `https://willwoodhouse-mac.github.io/swing-job-billing/icon.svg` shows a small document icon.

## Part 2 – Create the Power-Up in Trello (workspace admin)

1. **https://trello.com/power-ups/admin** → **New**.
   - Name: `Swing Job Billing`
   - Workspace: Midwest Arbor Maintenance Department
   - Iframe connector URL: `https://willwoodhouse-mac.github.io/swing-job-billing/index.html`
2. **Capabilities** tab: turn on **Card back section**, **Card badges**, **Card buttons**.

## Part 3 – API key

1. **API key** tab → **Generate a new API key**. Use a new key, not the planter one.
2. **Allowed origins**: add `https://willwoodhouse-mac.github.io`.
3. On GitHub, open `config.js` → pencil icon → replace `PASTE_YOUR_TRELLO_API_KEY_HERE` with the key → **Commit changes**.
   The Secret is not used and should not be shared. Ignore the OAuth 2.0 page.

## Part 4 – Turn it on for your boards

On each board swing job cards visit: **Power-Ups → Add Power-Ups → Custom → Swing Job Billing → Add**.

## Part 5 – Test on one card

1. Open a card with one of the cost codes that has its contract PDF attached.
2. Click **Create Billing Sheet**. Customer, job #, service, foreman and cost code fill in from the card's custom fields.
3. **First time only:** click **Allow** in the yellow bar, then **Allow** in the Trello window. Each person does this once.
4. The sheet finds the contract and opens **Materials in the contract**. Ticked lines go on the sheet; untick anything that isn't a material and fix any name, unit or quantity. Click **Add … materials**.
   - **Show all contract text** lists every line of the PDF, with **+ Add** to pull in anything that was missed.
5. Change **Billed** where the crew used more or less. Changed lines turn yellow.
6. **Save & Update PDF**. Check that the card has one PDF named like `Ackerman, Tom - 28850 - Swing Job Billing.pdf`, the contract is still attached, and the description has a **Swing Job Billing Sheet** link.
7. Save again and confirm the billing PDF is replaced rather than duplicated, and the contract is untouched.
8. Open the description link on a phone: sign in with Trello once, and the same sheet opens.

---

## How the contract is read

- It uses the newest PDF on the card that is not a billing or planter PDF. If there are several, a dropdown lets you pick.
- The text is read in the browser (pdf.js). Lines such as `18 yd bark`, `Promix 1 bag`, `Install 3 yards grade 9`, or table rows like `Hardwood Mulch | 6 | Cu Yd | $45.00` become materials. Prices are ignored.
- Lines with a number but no unit (`12 Boxwood`) are offered under **Might be materials**, unticked.
- Totals, tax, deposits, dates, phone numbers and addresses are skipped (`config.js` → `ignoreWords`).
- If your contracts use a unit word that isn't recognized, add it under `unitWords` in `config.js`.
- A scanned contract (a picture of a page, with no text) can't be read; the materials are then added by hand.
- **Reload from Contract** reads it again. It updates the Contract column and keeps your Billed changes on matching lines, unless you tick **Replace**.

## Troubleshooting

| Problem | Fix |
|---|---|
| No "Swing Job Billing" section on a card | The card's Cost Code isn't in the list, the Power-Up isn't added to that board, or Card back section is off. |
| "Could not read the contract … (401)" | Click Allow again; check the API key and allowed origin. |
| Contract found but nothing ticked | Open **Show all contract text** and add lines with **+ Add**. Send a sample contract to have the matching tuned. |
| A change on GitHub isn't showing | Wait 2 minutes, press Ctrl + F5 in Trello, reopen the card. |

## Files

| File | What it is |
|---|---|
| `index.html` | Connector Trello loads; adds the section, badge and button; applies the Cost Code filter |
| `section.html` | The Open / Create Billing Sheet button on the card |
| `billing.html` | The full-screen billing editor and contract import |
| `contract.js` | Reads the contract PDF and picks out material lines |
| `shared.js` | Saving, PDF layout, attaching and replacing the PDF, description link, shared lists |
| `standalone.js` | Lets the editor run from the phone link outside Trello |
| `config.js` | API key, cost codes, units, unit words, ignored words |
| `style.css`, `icon.svg` | Look and icon |
| `lib/` | jsPDF, lz-string, pdf.js (PDF reader) and its worker |
