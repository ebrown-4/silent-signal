/*
 * Silent Signal - Firebase setup (App, Authentication, Firestore)
 *
 * One Firebase app is shared by Authentication and Firestore, so every
 * Firestore request is sent with the signed-in user's ID token. The
 * Firestore Security Rules use that token (request.auth.uid) to decide
 * who can read or write each report.
 *
 * The SDK files are saved in vendor/firebase so the app can start offline
 * (the service worker caches them with the rest of the app shell).
 */
import { firebaseConfig } from './firebase-config.js';
import { initializeApp } from '../vendor/firebase/firebase-app.js';
import {
    initializeAuth, indexedDBLocalPersistence, browserLocalPersistence,
    connectAuthEmulator, onAuthStateChanged, signInWithEmailAndPassword,
    createUserWithEmailAndPassword, signOut, sendPasswordResetEmail
} from '../vendor/firebase/firebase-auth.js';
import {
    getFirestore, connectFirestoreEmulator, doc, setDoc, deleteDoc,
    collection, getDocsFromServer
} from '../vendor/firebase/firebase-firestore.js';

// True once real values are in js/firebase-config.js
export function isFirebaseConfigured() {
    return Boolean(firebaseConfig && firebaseConfig.projectId &&
        !String(firebaseConfig.apiKey).startsWith('YOUR_'));
}

// Local testing with the Firebase Emulator Suite (see README).
// Turn on in the browser console: localStorage.setItem('silent-signal-emulator', '1')
function useEmulator() {
    try {
        return localStorage.getItem('silent-signal-emulator') === '1';
    } catch (error) {
        return false;
    }
}

const app = initializeApp(isFirebaseConfigured() ? firebaseConfig : {
    apiKey: 'not-configured', projectId: 'not-configured', appId: 'not-configured'
});

// Keep the user signed in across reloads and while offline. Firebase keeps
// its own session in IndexedDB (not in the service worker's Cache Storage).
export const auth = initializeAuth(app, {
    persistence: [indexedDBLocalPersistence, browserLocalPersistence]
});

export const db = getFirestore(app);

if (useEmulator()) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
}

// ---------- Authentication helpers ----------

export function watchUser(callback) {
    return onAuthStateChanged(auth, callback);
}

export function signIn(email, password) {
    return signInWithEmailAndPassword(auth, email, password);
}

export function createAccount(email, password) {
    return createUserWithEmailAndPassword(auth, email, password);
}

export function signOutUser() {
    return signOut(auth);
}

export function resetPassword(email) {
    return sendPasswordResetEmail(auth, email);
}

// ---------- Firestore helpers ----------
// Every report lives under its owner's user ID:
//   users/{uid}/reports/{reportId}
// The security rules only allow request.auth.uid == uid.

export function reportDoc(uid, id) {
    return doc(db, 'users', uid, 'reports', id);
}

export function reportsCollection(uid) {
    return collection(db, 'users', uid, 'reports');
}

export { setDoc, deleteDoc, getDocsFromServer };

// Short, plain messages for Firebase errors
export function friendlyError(error) {
    const code = error && error.code ? error.code : '';
    const messages = {
        'permission-denied': 'Firebase blocked this change because it does not belong to the signed-in account.',
        'unauthenticated': 'Your sign-in expired. Please sign in again.',
        'unavailable': 'Firebase is unreachable right now.',
        'deadline-exceeded': 'Firebase took too long to respond.',
        'auth/invalid-credential': 'That email and password do not match an account.',
        'auth/invalid-login-credentials': 'That email and password do not match an account.',
        'auth/wrong-password': 'That email and password do not match an account.',
        'auth/user-not-found': 'That email and password do not match an account.',
        'auth/email-already-in-use': 'An account with that email already exists. Try signing in instead.',
        'auth/invalid-email': 'Please enter a valid email address.',
        'auth/weak-password': 'Please use a password with at least 6 characters.',
        'auth/missing-password': 'Please enter your password.',
        'auth/too-many-requests': 'Too many attempts. Please wait a minute and try again.',
        'auth/network-request-failed': 'You need an internet connection to sign in or create an account.',
        'auth/operation-not-allowed': 'Email sign-in is not turned on in the Firebase Console yet.',
        'auth/configuration-not-found': 'Firebase Authentication is not set up yet in the Firebase Console.'
    };
    if (messages[code]) return messages[code];
    if (error && error.message) return error.message;
    return 'Something went wrong.';
}
