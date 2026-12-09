# Silent Signal

Silent Signal is my PWA for INF 654. It is a place for people to write down
concerns about injustice, discrimination, safety, or other problems in their
community. Reports can be labeled anonymous or show a display name.

For the final project I added Firebase Authentication. Each person signs in with
an email and password, and their reports belong to their account. They can
create, read, edit, and delete reports online or offline. When the connection
comes back, offline changes sync to Firebase once, with the same ID, and only
the owner can ever see them.

**Live app:** https://ebrown-4.github.io/silent-signal/

**Video demo:** https://youtu.be/btGwMLd_Odw

## Features

- Sign in, create an account, reset a password, and sign out (Firebase Authentication)
- Create, read, update, and delete reports, online or offline
- Every report shows **Synced** or **Waiting to sync**
- Automatic sync when the connection returns, plus a **Sync now** button
- Firestore Security Rules that only let the owner read or write their reports
- A separate IndexedDB database for each user on the device
- App shell cached by a service worker, so every page opens offline
- Installable (web app manifest), with an install prompt shown at a good time
- "New version ready" banner when the service worker updates
- Responsive layout for phones, tablets, and desktops (Materialize CSS + my own CSS)
- Word filter that blocks slurs and warns about name-calling

## Project Files

| File | What it does |
| --- | --- |
| `index.html` | Feed: the signed-in user's reports plus sample stories |
| `submit.html` | Report form and the "My reports" list (create, edit, delete) |
| `signin.html` | Sign in, create account, forgot password |
| `about.html`, `post.html` | Guidelines and a sample post page |
| `offline.html` | Shown for pages that aren't cached when offline |
| `js/firebase.js` | Starts Firebase App, Authentication, and Firestore |
| `js/session.js` | Watches who is signed in, updates the menu, shows or hides sign-in screens |
| `js/data.js` | IndexedDB storage, the outbox, and syncing to Firestore |
| `js/reports.js` | Forms, lists, badges, and status messages |
| `js/app.js` | Menus, drafts, word filter, install prompt, service worker registration |
| `js/firebase-config.js` | My Firebase web app settings |
| `js/firebase-config.example.js` | Placeholder version of the settings for anyone setting up their own copy |
| `firestore.rules` | Firestore Security Rules used by the app |
| `sw.js` | Service worker (app shell cache and update handling) |
| `manifest.json` | Web app manifest |
| `firebase.json`, `.firebaserc` | Firebase CLI settings for the emulators and hosting |
| `tests/rules.test.mjs` | Automated tests for the security rules |
| `vendor/` | Materialize, fonts, icons, and the Firebase SDK saved locally so they work offline |

## How the Pieces Work Together

1. **Authentication.** `js/session.js` listens to `onAuthStateChanged`. When
   someone signs in, it tells the data layer their user ID (`uid`). When they sign
   out, the data layer closes their database and the screen is cleared. Firebase
   keeps the sign-in in its own IndexedDB storage, so a signed-in user stays signed
   in after a refresh, even offline.
2. **Firestore.** Each report is saved at `users/{uid}/reports/{reportId}`.
3. **IndexedDB.** Each user gets their own database named
   `silent-signal-user-{uid}` with two stores:
   - `reports`: a copy of the user's reports
   - `pending`: an outbox of changes that still need to go to Firestore
4. **Service worker.** Caches the app shell (HTML, CSS, JavaScript, fonts, icons,
   Firebase SDK). It does not touch Firestore or Authentication requests, so no
   private data or tokens go into Cache Storage.
5. **Manifest.** Gives the app its name, icons, colors, and standalone window so
   it can be installed.

### Keeping user data private

- **Security Rules** (the real protection): a user can only read or write
  `users/{theirOwnUid}/...`, `ownerId` must equal their `uid`, and the document ID
  must equal the report's `id`. Anything else is denied, including the old shared
  `reports` collection from the midterm.
- **IndexedDB per user:** another account on the same browser opens a different
  database, so it can't see the first user's saved or pending reports.
- **Drafts per user:** the unfinished form draft is saved under a key that
  includes the `uid`.
- **Sign out:** clears the lists and the form from the screen. If changes are
  still waiting, the app warns first. Those changes stay in that user's own
  database and sync the next time they sign in.

### Sync and stable IDs

- A new report gets its ID from `crypto.randomUUID()` the moment it is created,
  online or offline. That same ID is the IndexedDB key and the Firestore document
  ID, and it never changes.
- Every change is saved to IndexedDB first and added to the outbox.
- Sync uses `setDoc(doc(db, 'users', uid, 'reports', id), data)`. Because the ID
  is set by the app, sending the same change twice overwrites the same document
  instead of making a duplicate.
- A report only changes to **Synced** after Firestore confirms the write.
- Each outbox entry has a `changeId`. If the report is edited again during a
  sync, the newer change stays in the outbox and is sent next.
- Only one sync runs at a time. If the user signs out or another user signs in
  during a sync, it stops.

### Service worker updates

The cache name has a version (`silent-signal-v11`). When I change files, I bump
the version. The new worker downloads every file into a new cache and then waits.
The app shows a **"A new version is ready"** banner, and the update only happens
when the user clicks **Refresh**. After that, the old cache is deleted. This way a
page never ends up with a mix of old and new files.

## Setup

### 1. Firebase project

1. Go to the [Firebase Console](https://console.firebase.google.com/) and create
   a project (or open an existing one).
2. **Authentication:** go to **Build > Authentication**, click **Get started**,
   open **Sign-in method**, choose **Email/Password**, turn it on, and click
   **Save**.
3. **Firestore:** go to **Build > Firestore Database** and click **Create
   database** (production mode).
4. **Rules:** open the **Rules** tab, paste everything from `firestore.rules`,
   and click **Publish**.
5. **Web app config:** go to **Project settings > General > Your apps**, add a
   web app (`</>`), and copy the config.
6. Copy `js/firebase-config.example.js` to `js/firebase-config.js` and paste in
   your values.
7. If you deploy the app somewhere new, add that domain under **Authentication >
   Settings > Authorized domains**.

**About the config file:** the Firebase web config (`apiKey`, `projectId`, and
the others) is meant to be public. It only says which project to use. It is not
a password, and the Security Rules decide who can read or write data. This repo
has no passwords, private keys, or service-account files, and `.gitignore` blocks
them.

### 2. Run it locally

1. Open the folder in VS Code.
2. Install the **Live Server** extension.
3. Right-click `index.html` and choose **Open with Live Server**
   (http://127.0.0.1:5500).

Service workers and `crypto.randomUUID()` need `localhost` or `https`, which Live
Server provides.

### 3. Optional: test with the Firebase Emulator Suite

This keeps test accounts and data out of the real project. You need Node.js and
Java.

```bash
npm install -g firebase-tools
firebase emulators:start --only auth,firestore
```

In the browser console, run `localStorage.setItem('silent-signal-emulator', '1')`
and reload. The app now uses the local emulators. To switch back, run
`localStorage.removeItem('silent-signal-emulator')`.

To run the security rules tests:

```bash
cd tests
npm install
npm run test:rules
```

### 4. Deploy

The live version is on GitHub Pages (HTTPS). It can also go on Firebase Hosting:

```bash
firebase login
firebase deploy --only hosting,firestore:rules
```

## Testing Checklist and Results

I ran this checklist in Chrome on desktop and with phone and tablet screen sizes,
using the Firebase Emulator Suite. All of it passed.

| # | Test | Result |
| --- | --- | --- |
| 1 | Signed out: the Submit page shows a sign-in prompt instead of the form | Pass |
| 2 | Create an account and sign in; the menu changes to **Sign out** | Pass |
| 3 | Create a report online; it appears in Firestore at `users/{uid}/reports/{id}` with the same ID and shows **Synced** | Pass |
| 4 | Go offline; the Offline label and message appear | Pass |
| 5 | Offline: create a report and edit another; both show **Waiting to sync**, Firestore is unchanged | Pass |
| 6 | Refresh while offline; the page loads and both pending changes are still there | Pass |
| 7 | IndexedDB shows the reports and 2 pending changes for this user | Pass |
| 8 | Reconnect; changes sync, badges change to **Synced**, outbox is empty | Pass |
| 9 | The report created offline has the same ID in IndexedDB and Firestore | Pass |
| 10 | Running sync twice and reloading leaves exactly 2 documents (no duplicates) | Pass |
| 11 | Delete offline, reconnect; the document is removed from Firestore | Pass |
| 12 | Sign out; the reports and form are cleared from the screen | Pass |
| 13 | Leave a pending change, sign out, and sign in as a second user in the same browser; none of the first user's records or pending changes show | Pass |
| 14 | As the second user, reading the first user's reports through Firestore is blocked (`permission-denied`) | Pass |
| 15 | The first user signs back in; their waiting change syncs | Pass |
| 16 | The first user signs in on a second browser profile (phone size); their cloud reports load | Pass |
| 17 | Offline on the second device, every page opens and unknown pages show the offline page | Pass |
| 18 | Cache Storage only holds app files, with no Firestore or Authentication responses | Pass |
| 19 | No sideways scrolling at 1366px, 820px, and 390px widths | Pass |
| 20 | Chrome reports the app as installable, and the manifest has no errors | Pass |
| 21 | A new service worker version waits, shows the update banner, and removes the old cache after **Refresh** | Pass |
| 22 | Security rules tests (`tests/rules.test.mjs`): 8 of 8 pass | Pass |

## Known Limits

- Reports are private to each account. There is no public feed yet, because that
  would need moderation first. The feed shows sample stories as an example.
- If the same report is edited on two devices while both are offline, the last
  one to sync wins.
- Images are not uploaded yet. Reports are not encrypted on the device, so use
  test information.
- Flags, comments, and boosts are still demos.

## AI Use

I used an AI assistant to help develop and debug the code, write tests, and work
through areas I was unsure about. The app idea, design choices, and site content
are my own.
