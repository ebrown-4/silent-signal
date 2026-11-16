# Silent Signal

Silent Signal is my PWA project for INF 654. It is for people who want to share
concerns about injustice, discrimination, safety, or other problems in their
community without having to give their name. There is also an option to use a
display name.

For this assignment I added Firebase Firestore and IndexedDB. Reports are saved
to Firebase when the app is online and to IndexedDB when it is offline. When the
connection comes back, the offline changes sync to Firebase automatically.

## Pages

- Feed with community reports, sample posts, and category filters
- Submit Report, with a "My reports" list for editing and deleting
- Post Details with comments and a report button
- About and Guidelines
- Offline page

The site uses HTML, Materialize CSS, and JavaScript.

## Project Files

| File | What it does |
| --- | --- |
| `js/app.js` | Menus, drafts, content checks, online/offline pill, service worker registration |
| `js/reports.js` | The report form, the "My reports" list, the feed, and sync messages |
| `js/data.js` | All Firebase and IndexedDB code, plus syncing |
| `js/firebase-config.js` | My Firebase project settings |
| `firestore.rules` | Security rules to paste into the Firebase Console |
| `sw.js` | Service worker that caches the app for offline use |
| `vendor/firebase/` | Firebase SDK files, saved locally so they work offline |

## How Firebase and IndexedDB Are Used

- **Firebase Firestore** is the online database. Each report is a document in
  the `reports` collection, so every user sees the same reports.
- **IndexedDB** is the database on the device. It has two stores:
  - `reports` keeps a copy of every report, so the app can show and edit
    reports offline and after closing the browser.
  - `pending` is an outbox of changes that still need to be sent to Firebase.

Every change is saved to IndexedDB first. If the app is online, the change is
sent to Firebase right away. If the app is offline, it waits in the outbox.

## Doing CRUD Online and Offline

The steps are the same online and offline. The app picks the right storage.

- **Create:** On the Submit page, fill out the form, check the guidelines box,
  and click **Submit Anonymous Report** (or **Submit Named Report**).
- **Read:** Your reports show under **My reports** on the Submit page. Everyone's
  reports show on the Feed. Online, they load from Firebase. Offline, they load
  from IndexedDB.
- **Update:** Click **Edit** on a report, change it, and click **Update Report**.
  Click **Cancel Edit** to stop without saving.
- **Delete:** Click **Delete** on a report and confirm.

Each report has a label. **Synced** means it is in Firebase. **Waiting to sync**
means it is only on this device for now.

There are no accounts, so the app gives each browser a random device ID. Only
reports made in this browser show Edit and Delete.

## How Syncing Works

1. The app watches the browser's `online` and `offline` events. When you go
   offline, it shows a message and the status pill changes to **Offline**.
2. While offline, creates, edits, and deletes are saved to IndexedDB and added
   to the outbox.
3. When the connection comes back, the app sends each outbox change to Firebase,
   oldest first, then shows a message that the offline changes synced.
4. If a sync fails, the change stays in the outbox and the app shows an error
   message. It tries again the next time the app is online.

Only one sync runs at a time. Each outbox entry has a `changeId`. After a change
is sent, it is removed from the outbox only if the `changeId` still matches. If
the report was edited again during the sync, the newer change stays and gets
sent next, so changes made while switching between online and offline are not
lost.

## How Record IDs Stay the Same

Each report gets an ID in the browser with `crypto.randomUUID()` when it is
created. That same ID is:

- the key in IndexedDB, and
- the document ID in Firestore (`setDoc(doc(db, 'reports', id), ...)`).

Because `setDoc` with a set ID overwrites the document instead of adding a new
one, syncing the same report more than once never makes a duplicate.

## Setup

### 1. Create the Firebase project

1. Go to the [Firebase Console](https://console.firebase.google.com/) and click
   **Create a project**. Name it something like `silent-signal`.
2. In the project, go to **Build > Firestore Database** and click
   **Create database**. Choose a location and start in **production mode**.
3. Open the **Rules** tab, paste in everything from `firestore.rules`, and click
   **Publish**.
4. Go to **Project settings** (the gear icon) > **General** > **Your apps**,
   click the web icon (`</>`), and register a web app. You do not need
   Firebase Hosting.
5. Copy the `firebaseConfig` values into `js/firebase-config.js`.

The config values identify the project but are not a password. The security
rules control what can be read and written.

If `js/firebase-config.js` still has the placeholder values, the app still
works, but reports stay on the device only.

### 2. Run the app

1. Open the project folder in VS Code.
2. Install the **Live Server** extension.
3. Right-click `index.html` and choose **Open with Live Server**.

Service workers and `crypto.randomUUID()` need `localhost` or `https`, which Live
Server provides.

## Testing

I tested in Chrome, Firefox, and Safari's WebKit engine, on desktop and phone
screen sizes.

1. **Online CRUD:** Create, edit, and delete a report. Check the
   `reports` collection in the Firebase Console after each step.
2. **Offline CRUD:** In DevTools, go to **Network** and choose **Offline**. Create,
   edit, and delete reports. They show **Waiting to sync** and nothing changes in
   Firebase.
3. **Persistence:** While still offline, reload the page, or close and reopen the
   browser. The reports are still there. In DevTools, open **Application >
   IndexedDB > silent-signal-db** to see the `reports` and `pending` stores.
4. **Sync:** Set Network back to **No throttling**. The app shows a sync message,
   the labels change to **Synced**, and Firebase matches the app.
5. **Same IDs:** The Firestore document ID matches the `id` in IndexedDB, and
   there are no duplicate reports.
6. **Offline app shell:** In **Application > Service Workers**, check that the
   worker is active. Go offline and reload, and the pages still load.

I also tested with the Firebase Local Emulator, so test data didn't go into the
real database. To use it, run `firebase emulators:start --only firestore`, then
in the browser console run `localStorage.setItem('silent-signal-emulator', '1')`
and reload.

## Known Limits

- There are no accounts, so the security rules can't check who owns a report.
  Edit and Delete only show for reports made in the same browser, but this is
  not real security.
- If the same report is changed on two devices, the last change to sync wins.
- Images are not uploaded yet. Drafts and reports are not encrypted, so use test
  information.
- Moderation, flags, comments, and boosts are still demos.

## AI Use

I used Perplexity AI to help develop and debug the code and to assist in areas of
uncertainty. The app idea, design choices, and site content are my own.
