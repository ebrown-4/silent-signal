/*
 * Silent Signal - data layer (Firebase Firestore + IndexedDB)
 *
 * How it works:
 *  - Every report gets a unique ID made in the browser (crypto.randomUUID).
 *    The same ID is the IndexedDB key AND the Firestore document ID,
 *    so syncing a report twice just overwrites it instead of making a copy.
 *  - IndexedDB keeps a copy of every report on this device, so the app can
 *    show and edit reports offline and after a reload or browser restart.
 *  - Every create, update, or delete is first written to IndexedDB along with
 *    an entry in a "pending" store (an outbox). Then, if the app is online,
 *    the outbox is pushed to Firestore right away. If the app is offline, the
 *    entries wait until the connection comes back.
 *  - Each outbox entry has a changeId. After a change is sent to Firestore, it
 *    is only removed from the outbox if the changeId still matches. If the user
 *    edited the report again while it was syncing, the newer change stays in
 *    the outbox and is sent on the next pass, so no change gets lost.
 */
import { firebaseConfig } from './firebase-config.js';

// ================= Settings =================

const DB_NAME = 'silent-signal-db';
const DB_VERSION = 1;
const REPORTS = 'reports';   // all reports (synced copies + local changes)
const PENDING = 'pending';   // outbox of changes waiting for Firestore
const COLLECTION = 'reports'; // Firestore collection name

// Firebase SDK v13.3.0, saved in vendor/firebase so it works offline
// (the service worker caches it with the rest of the app)
const SDK_URL = new URL('../vendor/firebase/', import.meta.url).href;

// How long to wait for Firestore before treating the request as failed
const FIREBASE_TIMEOUT_MS = 8000;

const DEVICE_KEY = 'silent-signal-device-id';

// ================= IDs =================

// Create a unique, stable ID on the client. It is reused in IndexedDB
// and Firestore for the life of the record.
export function newId() {
    if (window.crypto && crypto.randomUUID) {
        return crypto.randomUUID();
    }
    // Fallback for older browsers: timestamp + random characters
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
}

// A random ID for this browser. There are no accounts, so this marks
// which reports were written here and can be edited or deleted here.
export function getDeviceId() {
    let id = null;
    try {
        id = localStorage.getItem(DEVICE_KEY);
        if (!id) {
            id = newId();
            localStorage.setItem(DEVICE_KEY, id);
        }
    } catch (error) {
        console.warn('[Silent Signal] Could not save device ID:', error);
        id = id || 'unknown-device';
    }
    return id;
}

// ================= IndexedDB =================

let dbPromise = null;

// Open (or create) the database and its two object stores.
function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
        if (!('indexedDB' in window)) {
            reject(new Error('IndexedDB is not supported in this browser.'));
            return;
        }
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains(REPORTS)) {
                db.createObjectStore(REPORTS, { keyPath: 'id' });
            }
            if (!db.objectStoreNames.contains(PENDING)) {
                db.createObjectStore(PENDING, { keyPath: 'id' });
            }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error('The database is open in another tab with an older version.'));
    });
    // Allow a retry later if opening failed
    dbPromise.catch(() => { dbPromise = null; });
    return dbPromise;
}

// Run work inside one IndexedDB transaction. Resolves with the value
// returned by work() once the transaction has fully committed.
async function withStores(storeNames, mode, work) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(storeNames, mode);
        let result;
        tx.oncomplete = () => resolve(result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error('Storage transaction was cancelled.'));
        const stores = storeNames.map((name) => tx.objectStore(name));
        Promise.resolve(work(...stores)).then((value) => { result = value; }, (error) => {
            try { tx.abort(); } catch (abortError) { /* already finished */ }
            reject(error);
        });
    });
}

// Wrap a single IDBRequest in a promise
function req(request) {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

// ================= Firebase =================

let firestorePromise = null;

// True once real values are in js/firebase-config.js
export function isFirebaseConfigured() {
    return Boolean(firebaseConfig && firebaseConfig.projectId &&
        !String(firebaseConfig.apiKey).startsWith('YOUR_'));
}

// Can we try Firestore right now?
export function canUseFirebase() {
    return isFirebaseConfigured() && navigator.onLine;
}

// Load the Firebase SDK only when needed. Loading it with import() means
// the rest of the app still works if the SDK can't be downloaded.
async function getFirestoreApi() {
    if (!firestorePromise) {
        firestorePromise = (async () => {
            const appSdk = await import(SDK_URL + 'firebase-app.js');
            const fs = await import(SDK_URL + 'firebase-firestore.js');
            const app = appSdk.initializeApp(firebaseConfig);
            const db = fs.getFirestore(app);
            // Optional local testing with the Firebase emulator (see README)
            if (localStorage.getItem('silent-signal-emulator') === '1') {
                fs.connectFirestoreEmulator(db, '127.0.0.1', 8080);
            }
            return { fs, db };
        })();
        firestorePromise.catch(() => { firestorePromise = null; });
    }
    return firestorePromise;
}

// Firestore waits quietly when the network drops, so give up after a while
// and leave the change in the outbox instead of hanging forever.
function withTimeout(promise, ms) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Firebase took too long to respond.')), ms);
        promise.then(
            (value) => { clearTimeout(timer); resolve(value); },
            (error) => { clearTimeout(timer); reject(error); }
        );
    });
}

// Only the fields that belong in Firestore (no local sync flags)
function toCloud(record) {
    return {
        id: record.id,
        title: record.title,
        category: record.category,
        state: record.state,
        city: record.city,
        story: record.story,
        postAs: record.postAs,
        ownerId: record.ownerId,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt
    };
}

// Turn Firebase errors into short, helpful messages for the user
export function friendlyError(error) {
    const code = error && error.code ? error.code : '';
    if (code === 'permission-denied') return 'Firebase rejected the change. Check the Firestore security rules.';
    if (code === 'unavailable') return 'Firebase is unreachable right now.';
    if (code === 'not-found') return 'That report no longer exists in Firebase.';
    if (error && error.message) return error.message;
    return 'Something went wrong.';
}

// Let any open page know the data changed so it can redraw
function announceChange() {
    window.dispatchEvent(new CustomEvent('reports-changed'));
}

// ================= CRUD =================

// Create (no id) or update (with id) a report.
// Returns { record, synced, error }.
export async function saveReport(fields, id) {
    const now = new Date().toISOString();
    const deviceId = getDeviceId();

    const record = await withStores([REPORTS, PENDING], 'readwrite', async (reports, pending) => {
        const existing = id ? await req(reports.get(id)) : null;
        const saved = {
            id: id || newId(),
            title: fields.title,
            category: fields.category || '',
            state: fields.state || '',
            city: fields.city || '',
            story: fields.story,
            postAs: fields.postAs || 'anonymous',
            ownerId: existing ? existing.ownerId : deviceId,
            createdAt: existing ? existing.createdAt : now,
            updatedAt: now,
            syncStatus: 'pending'
        };
        // Save locally first, plus an outbox entry for Firestore
        reports.put(saved);
        pending.put({ id: saved.id, op: 'save', changeId: newId(), record: toCloud(saved), queuedAt: now });
        return saved;
    });

    announceChange();
    return finishChange(record.id, record);
}

// Delete a report. Returns { synced, error }.
export async function deleteReport(id) {
    const now = new Date().toISOString();
    await withStores([REPORTS, PENDING], 'readwrite', (reports, pending) => {
        reports.delete(id);
        // A "delete" outbox entry replaces any unsent save for this ID
        pending.put({ id, op: 'delete', changeId: newId(), queuedAt: now });
    });
    announceChange();
    return finishChange(id, null);
}

// After a local change, push it to Firestore if we're online.
async function finishChange(id, record) {
    if (!canUseFirebase()) {
        return { record, synced: false, offline: true };
    }
    const result = await syncPending();
    const stillPending = await withStores([PENDING], 'readonly', (pending) => req(pending.get(id)));
    return { record, synced: !stillPending, error: result.error };
}

// Read: when online, pull the latest reports from Firestore into IndexedDB.
// Then (online or offline) return what IndexedDB has.
// Returns { reports, source: 'firebase' | 'device', error }.
export async function loadReports() {
    let source = 'device';
    let error = null;

    if (canUseFirebase()) {
        try {
            // Send our own waiting changes first so the server copy is current
            await syncPending();
            const { fs, db } = await getFirestoreApi();
            // getDocsFromServer fails when offline instead of returning an
            // empty cache, so we never wipe local data by mistake
            const snapshot = await withTimeout(fs.getDocsFromServer(fs.collection(db, COLLECTION)), FIREBASE_TIMEOUT_MS);
            const serverDocs = snapshot.docs.map((d) => d.data());
            await mergeFromServer(serverDocs);
            source = 'firebase';
        } catch (err) {
            console.warn('[Silent Signal] Could not load from Firebase, using this device:', err);
            error = friendlyError(err);
        }
    }

    const reports = await withStores([REPORTS], 'readonly', (store) => req(store.getAll()));
    reports.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    return { reports, source, error };
}

// Copy server reports into IndexedDB without overwriting local changes
// that are still waiting in the outbox.
async function mergeFromServer(serverDocs) {
    await withStores([REPORTS, PENDING], 'readwrite', async (reports, pending) => {
        const pendingIds = new Set(await req(pending.getAllKeys()));
        const serverIds = new Set();

        serverDocs.forEach((data) => {
            if (!data || !data.id) return;
            serverIds.add(data.id);
            if (!pendingIds.has(data.id)) {
                reports.put(Object.assign({}, data, { syncStatus: 'synced' }));
            }
        });

        // A synced report missing from the server was deleted somewhere else
        const local = await req(reports.getAll());
        local.forEach((report) => {
            if (report.syncStatus === 'synced' && !serverIds.has(report.id) && !pendingIds.has(report.id)) {
                reports.delete(report.id);
            }
        });
    });
}

// How many changes are waiting to sync
export async function pendingCount() {
    try {
        return await withStores([PENDING], 'readonly', (pending) => req(pending.count()));
    } catch (error) {
        return 0;
    }
}

// ================= Synchronization =================

let syncPromise = null;
let syncAgain = false;

// Push every outbox entry to Firestore. Only one sync runs at a time; if
// another change comes in during a sync, the loop runs one more pass.
// Returns { synced, remaining, error }.
export function syncPending() {
    if (syncPromise) {
        syncAgain = true;
        return syncPromise;
    }
    syncPromise = (async () => {
        let synced = 0;
        let error = null;
        do {
            syncAgain = false;
            const pass = await runSyncPass();
            synced += pass.synced;
            error = pass.error;
            if (error) break;
        } while (syncAgain);
        const remaining = await pendingCount();
        if (synced > 0) announceChange();
        return { synced, remaining, error };
    })().finally(() => { syncPromise = null; });
    return syncPromise;
}

async function runSyncPass() {
    if (!canUseFirebase()) {
        return { synced: 0, error: null };
    }

    let api;
    try {
        api = await getFirestoreApi();
    } catch (err) {
        console.error('[Silent Signal] Firebase SDK failed to load:', err);
        return { synced: 0, error: 'Could not load Firebase. Your changes are safe on this device.' };
    }
    const { fs, db } = api;

    // Oldest changes first
    const entries = await withStores([PENDING], 'readonly', (pending) => req(pending.getAll()));
    entries.sort((a, b) => a.queuedAt.localeCompare(b.queuedAt));

    let synced = 0;
    for (const entry of entries) {
        if (!navigator.onLine) break; // went offline mid-sync; keep the rest

        try {
            const ref = fs.doc(db, COLLECTION, entry.id); // same ID as IndexedDB
            if (entry.op === 'delete') {
                await withTimeout(fs.deleteDoc(ref), FIREBASE_TIMEOUT_MS);
            } else {
                // setDoc with our own ID: creates the doc the first time,
                // overwrites it after that, so retries never make duplicates
                await withTimeout(fs.setDoc(ref, entry.record), FIREBASE_TIMEOUT_MS);
            }
        } catch (err) {
            console.warn('[Silent Signal] Sync stopped; change kept for later:', entry.id, err);
            return { synced, error: friendlyError(err) };
        }

        // Clear the outbox entry only if it wasn't replaced while we were sending
        await withStores([REPORTS, PENDING], 'readwrite', async (reports, pending) => {
            const current = await req(pending.get(entry.id));
            if (current && current.changeId === entry.changeId) {
                pending.delete(entry.id);
                if (entry.op === 'save') {
                    const report = await req(reports.get(entry.id));
                    if (report) {
                        report.syncStatus = 'synced';
                        reports.put(report);
                    }
                }
            }
        });
        synced++;
    }
    return { synced, error: null };
}

// Ask the browser not to clear our stored data when space runs low
export async function requestPersistentStorage() {
    try {
        if (navigator.storage && navigator.storage.persist) {
            await navigator.storage.persist();
        }
    } catch (error) {
        console.warn('[Silent Signal] Persistent storage request failed:', error);
    }
}
