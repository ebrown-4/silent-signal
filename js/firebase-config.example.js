/*
 * Silent Signal - example Firebase settings
 *
 * Copy this file to js/firebase-config.js and replace each value with the
 * web app config from Firebase Console > Project settings > Your apps.
 *
 * These are public web app settings, not passwords or private keys.
 * Never put a service-account key or any password in this file.
 * Access to data is controlled by firestore.rules.
 */
export const firebaseConfig = {
    apiKey: 'YOUR_API_KEY',
    authDomain: 'YOUR_PROJECT_ID.firebaseapp.com',
    projectId: 'YOUR_PROJECT_ID',
    storageBucket: 'YOUR_PROJECT_ID.firebasestorage.app',
    messagingSenderId: 'YOUR_SENDER_ID',
    appId: 'YOUR_APP_ID'
};
