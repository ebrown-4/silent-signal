/*
 * Silent Signal - data layer (Firestore + IndexedDB + sync)
 *
 * How it works:
 *  - Every report belongs to the signed-in user. In Firestore it is saved at
 *    users/{uid}/reports/{reportId}, and the security rules only let that
 *    user read or write it.
 *  - Each user gets their own IndexedDB database on this device, named
 *    silent-signal-user-{uid}. Switching accounts switches databases, so one
 *    user's saved or pending reports are never read for another user.
 *  - Every report gets one ID made in the browser (crypto.randomUUID). The
 *    same ID is the IndexedDB key AND the Firestore document ID, so syncing
 *    a report twice just overwrites it instead of making a copy.
 *  - Every create, update, or delete is written to IndexedDB first, along
 *    with an entry in a "pending" store (an outbox). If the app is online,
 *    the outbox is pushed to Firestore right away. If not, it waits.
 *  - A report is only marked "synced" after Firestore confirms the write.
 *  - Each outbox entry has a changeId. After a change is sent, it is only
 *    removed if the changeId still matches, so an edit made during a sync
 *    is not lost.
 */
import {
    isFirebaseConfigured, auth, reportDoc, reportsCollection,
    setDoc, deleteDoc, getDocsFromServer, friendlyError
} from './firebase.js';

export { isFirebaseConfigured, friendlyError };

// ================= Settings =================

const DB_PREFIX = 'silent-signal-user-';
const DB_VERSION = 1;
const REPORTS = 'reports';   // this user's reports (synced copies + local changes)
const PENDING = 'pending';   // outbox of changes waiting for Firestore

// The midterm version used one shared database for everyone. It is removed
// so older, non-user data can never show up for a signed-in user.
const LEGACY_DB = 'silent-signal-db';

// How long to wait for Firestore before treating the request as failed
const FIREBASE_TIMEOUT_MS = 10000;

// ================= IDs =================

// Create a unique, stable ID on the client. It is reused in IndexedDB
// and Firestore for the life of the record, including every sync retry.
export function newId() {
    if (window.crypto && crypto.randomUUID) {
        return crypto.randomUUID();
    }
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
}

// ================= Current user session =================

// The signed-in user's data session: { uid, dbPromise, syncPromise }
let session = null;

// Called by session.js whenever the signed-in user changes.
export function setActiveUser(uid) {
    if (session && session.uid === uid) return;
    if (session) {
        session.closed = true;
        if (session.dbPromise) {
            session.dbPromise.then((db) => db.close()).catch(() => { });
        }
    }
    session = uid ? { uid, dbPromise: null, syncPromise: null, syncAgain: false, closed: false } : null;
}

export function activeUid() {
    return session ? session.uid : null;
}

function requireSession() {
    if (!session) throw new Error('Please sign in first.');
    return session;
}

// Is this session still the signed-in user in both the app and Firebase Auth?
function stillActive(s) {
    return s === session && !s.closed && auth.currentUser && auth.currentUser.uid === s.uid;
}

// ================= IndexedDB =================

function openDB(s) {
    if (s.dbPromise) return s.dbPromise;
    s.dbPromise = new Promise((resolve, reject) => {
        if (!('indexedDB' in window)) {
            reject(new Error('IndexedDB is not supported in this browser.'));
            return;
        }
        const request = indexedDB.open(DB_PREFIX + s.uid, DB_VERSION);
        request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains(REPORTS)) {
                db.createObjectStore(REPORTS, { keyPath: 'id' });
            }
            if (!db.objectStoreNames.contains(PENDING)) {
                db.createObjectStore(PENDING, { keyPath: 'id' });
            }
        };
        request.onsuccess = () => {
            const db = request.result;
            // Let a newer version in another tab take over cleanly
            db.onversionchange = () => db.close();
            resolve(db);
        };
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error('The database is open in another tab with an older version.'));
    });
    s.dbPromise.catch(() => { s.dbPromise = null; });
    return s.dbPromise;
}

// Run work inside one IndexedDB transaction. Resolves with the value
// returned by work() once the transaction has fully committed.
async function withStores(s, storeNames, mode, work) {
    const db = await openDB(s);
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

function req(request) {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

export function removeLegacyDatabase() {
    try {
        if ('indexedDB' in window) indexedDB.deleteDatabase(LEGACY_DB);
    } catch (error) {
        console.warn('[Silent Signal] Could not remove the old shared database:', error);
    }
}

// ================= Firebase helpers =================

export function canUseFirebase() {
    return isFirebaseConfigured() && navigator.onLine;
}

// Firestore waits quietly when the network drops, so give up after a while
// and leave the change in the outbox instead of hanging forever.
function withTimeout(promise, ms) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            const error = new Error('Firebase took too long to respond.');
            error.code = 'deadline-exceeded';
            reject(error);
        }, ms);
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

function announceChange() {
    window.dispatchEvent(new CustomEvent('reports-changed'));
}

// ================= CRUD =================

// Create (no id) or update (with id) a report for the signed-in user.
// Returns { record, synced, offline, error }.
export async function saveReport(fields, id) {
    const s = requireSession();
    const now = new Date().toISOString();

    const record = await withStores(s, [REPORTS, PENDING], 'readwrite', async (reports, pending) => {
        const existing = id ? await req(reports.get(id)) : null;
        if (id && !existing) throw new Error('That report is no longer saved for this account.');
        const saved = {
            id: existing ? existing.id : newId(), // created once, never replaced
            title: fields.title,
            category: fields.category || '',
            state: fields.state || '',
            city: fields.city || '',
            story: fields.story,
            postAs: fields.postAs || 'anonymous',
            ownerId: s.uid,
            createdAt: existing ? existing.createdAt : now,
            updatedAt: now,
            syncStatus: 'pending'
        };
        reports.put(saved);
        pending.put({ id: saved.id, op: 'save', changeId: newId(), record: toCloud(saved), queuedAt: now });
        return saved;
    });

    announceChange();
    return finishChange(s, record.id, record);
}

// Delete a report. Returns { synced, offline, error }.
export async function deleteReport(id) {
    const s = requireSession();
    const now = new Date().toISOString();
    await withStores(s, [REPORTS, PENDING], 'readwrite', (reports, pending) => {
        reports.delete(id);
        // A delete replaces any unsent save for the same ID
        pending.put({ id, op: 'delete', changeId: newId(), queuedAt: now });
    });
    announceChange();
    return finishChange(s, id, null);
}

async function finishChange(s, id, record) {
    if (!canUseFirebase()) {
        return { record, synced: false, offline: true };
    }
    const result = await syncPending();
    const stillPending = await withStores(s, [PENDING], 'readonly', (pending) => req(pending.get(id)));
    return { record, synced: !stillPending, error: result.error };
}

// Read: when online, pull this user's reports from Firestore into IndexedDB.
// Then (online or offline) return what this user's IndexedDB has.
// Returns { reports, source: 'firebase' | 'device', error }.
export async function loadReports() {
    const s = requireSession();
    let source = 'device';
    let error = null;

    if (canUseFirebase()) {
        try {
            await syncPending(); // send waiting changes first
            // getDocsFromServer fails when offline instead of returning an
            // empty cache, so local data is never wiped by mistake
            const snapshot = await withTimeout(getDocsFromServer(reportsCollection(s.uid)), FIREBASE_TIMEOUT_MS);
            if (stillActive(s)) {
                await mergeFromServer(s, snapshot.docs.map((d) => d.data()));
                source = 'firebase';
            }
        } catch (err) {
            console.warn('[Silent Signal] Could not load from Firebase, using this device:', err);
            error = friendlyError(err);
        }
    }

    if (s !== session || s.closed) {
        // The user signed out or switched while loading: show nothing
        return { reports: [], source, error: null, stale: true };
    }
    const reports = await withStores(s, [REPORTS], 'readonly', (store) => req(store.getAll()));
    reports.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    return { reports, source, error };
}

// Copy server reports into IndexedDB without overwriting local changes
// that are still waiting in the outbox.
async function mergeFromServer(s, serverDocs) {
    await withStores(s, [REPORTS, PENDING], 'readwrite', async (reports, pending) => {
        const pendingIds = new Set(await req(pending.getAllKeys()));
        const serverIds = new Set();

        serverDocs.forEach((data) => {
            if (!data || !data.id || data.ownerId !== s.uid) return;
            serverIds.add(data.id);
            if (!pendingIds.has(data.id)) {
                reports.put(Object.assign({}, data, { syncStatus: 'synced' }));
            }
        });

        // A synced report missing from the server was deleted on another device
        const local = await req(reports.getAll());
        local.forEach((report) => {
            if (report.syncStatus === 'synced' && !serverIds.has(report.id) && !pendingIds.has(report.id)) {
                reports.delete(report.id);
            }
        });
    });
}

export async function pendingCount() {
    if (!session) return 0;
    try {
        return await withStores(session, [PENDING], 'readonly', (pending) => req(pending.count()));
    } catch (error) {
        return 0;
    }
}

// ================= Synchronization =================

// Push every outbox entry for the signed-in user to Firestore. Only one
// sync runs at a time; a change made during a sync triggers one more pass.
// Returns { synced, remaining, error }.
export function syncPending() {
    if (!session) return Promise.resolve({ synced: 0, remaining: 0, error: null });
    const s = session;
    if (s.syncPromise) {
        s.syncAgain = true;
        return s.syncPromise;
    }
    s.syncPromise = (async () => {
        let synced = 0;
        let error = null;
        do {
            s.syncAgain = false;
            const pass = await runSyncPass(s);
            synced += pass.synced;
            error = pass.error;
            if (error) break;
        } while (s.syncAgain && stillActive(s));
        const remaining = await pendingCount();
        if (synced > 0) announceChange();
        return { synced, remaining, error };
    })().finally(() => { s.syncPromise = null; });
    return s.syncPromise;
}

async function runSyncPass(s) {
    if (!canUseFirebase() || !stillActive(s)) {
        return { synced: 0, error: null };
    }

    const entries = await withStores(s, [PENDING], 'readonly', (pending) => req(pending.getAll()));
    entries.sort((a, b) => a.queuedAt.localeCompare(b.queuedAt)); // oldest first

    let synced = 0;
    for (const entry of entries) {
        if (!navigator.onLine || !stillActive(s)) break; // keep the rest for later

        try {
            const ref = reportDoc(s.uid, entry.id); // same ID as IndexedDB
            if (entry.op === 'delete') {
                await withTimeout(deleteDoc(ref), FIREBASE_TIMEOUT_MS);
            } else {
                // setDoc with our own ID creates the document the first time
                // and overwrites it after that, so a retry never duplicates it
                await withTimeout(setDoc(ref, entry.record), FIREBASE_TIMEOUT_MS);
            }
        } catch (err) {
            console.warn('[Silent Signal] Sync stopped; change kept for later:', entry.id, err);
            return { synced, error: friendlyError(err) };
        }

        // Firestore confirmed it. Clear the outbox entry only if it wasn't
        // replaced by a newer change while we were sending.
        await withStores(s, [REPORTS, PENDING], 'readwrite', async (reports, pending) => {
            const current = await req(pending.get(entry.id));
            if (current && current.changeId === entry.changeId) {
                pending.delete(entry.id);
                if (entry.op === 'save') {
                    const report = await req(reports.get(entry.id));
                    if (report) {
                        report.syncStatus = 'synced';
                        report.syncedAt = new Date().toISOString();
                        reports.put(report);
                    }
                }
            }
        });
        synced++;
    }
    return { synced, error: null };
}

export async function requestPersistentStorage() {
    try {
        if (navigator.storage && navigator.storage.persist) {
            await navigator.storage.persist();
        }
    } catch (error) {
        console.warn('[Silent Signal] Persistent storage request failed:', error);
    }
}
