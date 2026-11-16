/*
 * Silent Signal - Firebase settings
 *
 * Web app config from Firebase Console > Project settings > Your apps.
 * These values identify the project; they are not a password. Access is
 * controlled by the Firestore security rules in firestore.rules.
 *
 * If these are ever replaced with placeholder values, the app still works,
 * but only with IndexedDB (data stays on the device and never syncs).
 */
export const firebaseConfig = {
    apiKey: 'AIzaSyAlVi1gsnKJNhdAENIyf0rENHNqKLJsC_4',
    authDomain: 'silent-signal-d76a4.firebaseapp.com',
    projectId: 'silent-signal-d76a4',
    storageBucket: 'silent-signal-d76a4.firebasestorage.app',
    messagingSenderId: '960114378285',
    appId: '1:960114378285:web:4053f1d1a7f0f6f08d9aa4'
};
