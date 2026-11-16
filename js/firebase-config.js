/*
 * Silent Signal - Firebase settings
 *
 * Replace the placeholder values below with the web app config from
 * Firebase Console > Project settings > General > Your apps > Web app.
 * These values identify the project; they are not a password. Access is
 * controlled by the Firestore security rules in firestore.rules.
 *
 * Until real values are added, the app still works, but only with
 * IndexedDB (data stays on this device and never syncs).
 */
export const firebaseConfig = {
    apiKey: 'YOUR_API_KEY',
    authDomain: 'YOUR_PROJECT_ID.firebaseapp.com',
    projectId: 'YOUR_PROJECT_ID',
    storageBucket: 'YOUR_PROJECT_ID.firebasestorage.app',
    messagingSenderId: 'YOUR_SENDER_ID',
    appId: 'YOUR_APP_ID'
};
