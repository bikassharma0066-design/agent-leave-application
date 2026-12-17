# agent-leave-application
## Leave desk

`index.html` is a single-page leave application app, hosted as a Claude artifact
(https://claude.ai/artifact/3tzn1e6WQFZ3K26TmEqBBH). It stores its data in the artifact's database.

- **Apply** – agents enter their Emp ID, see their balance (balance, applied, left, left after this request) and apply for future dates only.
- **My leave** – each request with its applied time, status and WFM note, with an in-app pop-up when WFM decides.
- **WFM** – pending count, daily leave load against the daily limit, approve/reject with a note, copy as CSV, and CSV import of leave balances.
- **Admin** – open/close the application window, allowed leave dates, minimum days ahead, daily limit, leave types, operations and a message to the team.

Agents need interact access; WFM and admins need edit access.
