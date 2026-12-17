# agent-leave-application

**Leave desk** – agents apply for leave, WFM approves it, and the admin sets when the team can apply.
Runs on one computer in your office network. Agents need no account: they just open a link in their browser.

## What it does

- **Apply** – agents enter their Emp ID and see their balance per leave type: balance from WFM, already applied, left now, and left after this request. They pick operation, leave type, dates (future dates only, no back dates) and a reason. The date and time they applied are saved.
- **My leave** – every request for that Emp ID with its status (Pending / Approved / Rejected / Cancelled) and the WFM note. A pop-up appears the moment WFM decides. Pending requests can be cancelled.
- **WFM** (staff PIN) – pending count, people on leave today, leave count per day against the daily limit, approve or reject with a note, copy the list as CSV, and update leave balances from a CSV file. A pop-up appears for each new request.
- **Admin** (staff PIN) – open or close the application window, set the dates it opens and closes, which leave dates are allowed, how many days ahead people must apply, the daily limit, leave types, operations and a message shown to everyone.

## Run it

1. Install **Node.js 18 or newer** from https://nodejs.org on the computer that will host the app (it must stay on while the team uses it).
2. Download this repository (green **Code** button → **Download ZIP**) and unzip it.
3. Start it:
   - **Windows:** double-click `start-windows.bat`
   - **Mac / Linux:** run `./start.sh` (or `node server.js`) in the folder
4. The window shows:
   - `http://localhost:3000` – open this on the host computer
   - `http://<computer-ip>:3000` – send this link to your team
   - **Staff PIN** – shown only the first time. Write it down and give it to WFM and admins only.
5. On the host computer, open the app, press **Staff login**, enter the PIN, then set the window in **Admin** and upload balances in **WFM**.

If Windows asks whether to allow Node.js through the firewall, allow it on **private networks**, or agents won't be able to reach the link.

### Balance CSV

First row is the header: an Emp ID column, a Name column, an optional Team/Operation column, then one column per leave type.

```
EmpID,Name,Team,Annual,Sick,Casual
E1001,Asha Rai,Inbound voice,12,6,4
```

Leave applied in the app after an upload is subtracted automatically, so upload balances that do not yet include those requests.

## Options

- Other port: `PORT=8080 node server.js` (Windows: `set PORT=8080` then `node server.js`)
- New staff PIN: `node server.js --reset-pin`
- Fixed PIN: `ADMIN_PIN=yourpin node server.js`

## Data

Everything is saved in `data/leave-data.json` next to `server.js`, with a daily copy `data/backup-YYYY-MM-DD.json`. Back up the `data` folder to keep the history. It is not committed to git.

## Things to know

- Anyone who can open the link can see the team's requests and look up balances by Emp ID, and can apply or cancel a pending request for any Emp ID they type. There are no agent passwords. Only WFM/Admin actions need the PIN.
- The app works only inside the network the host computer is on. To use it from home you would need a VPN or proper hosting.
- Notifications are pop-ups in the open page. Nothing is emailed.
