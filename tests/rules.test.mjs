// Silent Signal - Firestore Security Rules tests
// Run from the tests folder:  npm install  then  npm run test:rules
// Uses the Firestore emulator, so nothing touches the real database.
import { test, before, after, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import {
    initializeTestEnvironment, assertSucceeds, assertFails
} from '@firebase/rules-unit-testing';
import { doc, setDoc, getDoc, getDocs, deleteDoc, collection } from 'firebase/firestore';

let env;

function report(id, ownerId, extra = {}) {
    return Object.assign({
        id, ownerId,
        title: 'Broken crosswalk', category: 'Public Safety', state: 'Kansas', city: 'Derby',
        story: 'The crosswalk light has been out for a week.', postAs: 'anonymous',
        createdAt: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T10:00:00.000Z'
    }, extra);
}

before(async () => {
    env = await initializeTestEnvironment({
        projectId: 'demo-silent-signal',
        firestore: { rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8') }
    });
});

after(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); });

const alice = () => env.authenticatedContext('alice').firestore();
const bob = () => env.authenticatedContext('bob').firestore();
const guest = () => env.unauthenticatedContext().firestore();

test('owner can create, read, update, and delete their own report', async () => {
    const db = alice();
    const ref = doc(db, 'users/alice/reports/r1');
    await assertSucceeds(setDoc(ref, report('r1', 'alice')));
    await assertSucceeds(getDoc(ref));
    await assertSucceeds(getDocs(collection(db, 'users/alice/reports')));
    await assertSucceeds(setDoc(ref, report('r1', 'alice', { title: 'Updated', updatedAt: '2026-12-02T10:00:00.000Z' })));
    await assertSucceeds(deleteDoc(ref));
});

test('retrying the same sync (same ID) overwrites instead of failing or duplicating', async () => {
    const db = alice();
    const ref = doc(db, 'users/alice/reports/r1');
    await assertSucceeds(setDoc(ref, report('r1', 'alice')));
    await assertSucceeds(setDoc(ref, report('r1', 'alice')));
    const all = await getDocs(collection(db, 'users/alice/reports'));
    if (all.size !== 1) throw new Error('expected 1 document, found ' + all.size);
});

test("another user cannot read, list, change, or delete someone else's reports", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
        await setDoc(doc(ctx.firestore(), 'users/alice/reports/r1'), report('r1', 'alice'));
    });
    const db = bob();
    await assertFails(getDoc(doc(db, 'users/alice/reports/r1')));
    await assertFails(getDocs(collection(db, 'users/alice/reports')));
    await assertFails(setDoc(doc(db, 'users/alice/reports/r1'), report('r1', 'alice', { title: 'Hacked' })));
    await assertFails(deleteDoc(doc(db, 'users/alice/reports/r1')));
});

test('a user cannot write a report into their own folder with someone else as owner', async () => {
    await assertFails(setDoc(doc(bob(), 'users/bob/reports/r2'), report('r2', 'alice')));
});

test('signed-out visitors cannot read or write reports', async () => {
    await assertFails(getDoc(doc(guest(), 'users/alice/reports/r1')));
    await assertFails(setDoc(doc(guest(), 'users/alice/reports/r1'), report('r1', 'alice')));
});

test('invalid reports are rejected (wrong ID, empty title, extra fields, too long)', async () => {
    const db = alice();
    await assertFails(setDoc(doc(db, 'users/alice/reports/r1'), report('different-id', 'alice')));
    await assertFails(setDoc(doc(db, 'users/alice/reports/r1'), report('r1', 'alice', { title: '' })));
    await assertFails(setDoc(doc(db, 'users/alice/reports/r1'), report('r1', 'alice', { secret: 'x' })));
    await assertFails(setDoc(doc(db, 'users/alice/reports/r1'), report('r1', 'alice', { story: 'x'.repeat(5001) })));
});

test('an update cannot change createdAt', async () => {
    const db = alice();
    const ref = doc(db, 'users/alice/reports/r1');
    await assertSucceeds(setDoc(ref, report('r1', 'alice')));
    await assertFails(setDoc(ref, report('r1', 'alice', { createdAt: '2020-01-01T00:00:00.000Z' })));
});

test('the old shared reports collection is closed', async () => {
    await assertFails(getDocs(collection(alice(), 'reports')));
    await assertFails(setDoc(doc(alice(), 'reports/r1'), report('r1', 'alice')));
});
