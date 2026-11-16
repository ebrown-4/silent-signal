/*
 * Silent Signal - report screens (create, read, update, delete)
 *
 * Uses the data layer in data.js, which decides whether a change goes to
 * Firebase (online) or waits in IndexedDB (offline). This file only handles
 * the forms, lists, buttons, and messages the user sees.
 *
 * Helper functions such as screenContent, isNamed, saveDraft, clearDraft,
 * resetReportForm, setSelectValue, and updateNameField come from app.js.
 */
import {
    saveReport, deleteReport, loadReports, syncPending, pendingCount,
    getDeviceId, isFirebaseConfigured, requestPersistentStorage
} from './data.js';

const toast = (html) => window.M && M.toast({ html });

// ================= Small helpers =================

// "2h ago" style time for the feed
function timeAgo(iso) {
    const seconds = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
    if (seconds < 60) return 'just now';
    if (seconds < 3600) return Math.floor(seconds / 60) + 'm ago';
    if (seconds < 86400) return Math.floor(seconds / 3600) + 'h ago';
    return Math.floor(seconds / 86400) + 'd ago';
}

function placeText(report) {
    return [report.city, report.state].filter(Boolean).join(', ') || 'Location not shared';
}

function authorText(report) {
    return report.postAs && report.postAs !== 'anonymous' ? report.postAs : 'Anonymous';
}

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text; // textContent keeps user text safe
    return node;
}

// ================= Status message =================

// One line that explains where data is going right now
async function updateStatusLine() {
    const line = document.getElementById('sync-status');
    if (!line) return;
    const waiting = await pendingCount();
    let text;
    if (!isFirebaseConfigured()) {
        text = 'Firebase is not set up yet, so reports are saved on this device only.';
    } else if (!navigator.onLine) {
        text = 'You are offline. Reports are saved on this device and will sync when you reconnect.';
    } else if (waiting > 0) {
        text = waiting + ' change(s) waiting to sync with Firebase.';
    } else {
        text = 'Online. All changes are saved to Firebase.';
    }
    if (waiting > 0 && (!navigator.onLine || !isFirebaseConfigured())) {
        text += ' ' + waiting + ' change(s) waiting.';
    }
    line.textContent = text;
    line.classList.toggle('offline', !navigator.onLine || !isFirebaseConfigured());
}

// ================= Submit page: create / update =================

let editingId = null;

function setEditing(id) {
    const form = document.getElementById('report-form');
    const cancel = document.getElementById('cancel-edit');
    editingId = id;
    form.dataset.editingId = id || '';
    if (cancel) cancel.hidden = !id;
    window.updateNameField(); // also resets the submit button text
}

// Read the form into a plain object
function readForm() {
    return {
        title: document.getElementById('title').value.trim(),
        category: document.getElementById('category').value,
        state: document.getElementById('state').value,
        city: document.getElementById('city').value.trim(),
        story: document.getElementById('story').value.trim(),
        postAs: window.isNamed() ? document.getElementById('display-name').value.trim() : 'anonymous'
    };
}

// Put a saved report back into the form for editing
function fillForm(report) {
    document.getElementById('title').value = report.title || '';
    document.getElementById('story').value = report.story || '';
    document.getElementById('city').value = report.city || '';
    const named = report.postAs && report.postAs !== 'anonymous';
    document.getElementById('post-named').checked = !!named;
    document.getElementById('post-anon').checked = !named;
    document.getElementById('display-name').value = named ? report.postAs : '';
    window.setSelectValue(document.getElementById('category'), report.category || '');
    window.setSelectValue(document.getElementById('state'), report.state || '');
    M.updateTextFields();
    M.textareaAutoResize(document.getElementById('story'));
}

function initReportForm() {
    const form = document.getElementById('report-form');
    if (!form) return;

    const cancel = document.getElementById('cancel-edit');
    if (cancel) {
        cancel.addEventListener('click', () => {
            window.resetReportForm(form);
            window.clearDraft();
            setEditing(null);
            toast('Edit cancelled');
        });
    }

    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const button = document.getElementById('submit-report');

        if (window.isNamed() && !document.getElementById('display-name').value.trim()) {
            toast('Add a name or choose to post anonymously');
            return;
        }

        // Same safety screening as before: slurs are blocked, name-calling gets a warning
        const fields = readForm();
        const flagged = window.screenContent([fields.title, fields.story, window.isNamed() ? fields.postAs : '']);
        if (flagged && flagged.level === 'block') {
            window.showBlockModal();
            return;
        }
        if (flagged && flagged.level === 'warn') {
            toast('Please keep posts respectful - describe the situation, not the people');
        }

        button.disabled = true;
        const wasEditing = Boolean(editingId);
        try {
            const result = await saveReport(fields, editingId);
            window.clearDraft();
            window.resetReportForm(form);
            setEditing(null);

            const verb = wasEditing ? 'updated' : 'saved';
            if (result.synced) {
                toast('Report ' + verb + ' in Firebase');
            } else if (result.error) {
                toast('Could not reach Firebase (' + result.error + '). Report ' + verb + ' on this device and will sync later.');
            } else if (!isFirebaseConfigured()) {
                toast('Report ' + verb + ' on this device. Firebase is not set up yet.');
            } else {
                toast('You are offline. Report ' + verb + ' on this device and will sync when you reconnect.');
            }
        } catch (error) {
            // IndexedDB itself failed (private mode, storage full, etc.)
            console.error('[Silent Signal] Save failed:', error);
            toast('Could not save the report. Your text is still in the form; please try again.');
        } finally {
            button.disabled = false;
            renderMyReports();
        }
    });
}

// ================= Submit page: read / update / delete list =================

async function renderMyReports() {
    const list = document.getElementById('my-reports');
    if (!list) return;

    let data;
    try {
        data = await loadReports();
    } catch (error) {
        console.error('[Silent Signal] Could not read reports:', error);
        list.replaceChildren(el('li', 'collection-item', 'Could not load saved reports from this browser.'));
        return;
    }
    if (data.error) {
        toast('Showing reports saved on this device. ' + data.error);
    }

    const deviceId = getDeviceId();
    const mine = data.reports.filter((r) => r.ownerId === deviceId);

    list.replaceChildren();
    if (!mine.length) {
        list.appendChild(el('li', 'collection-item', 'You have not submitted any reports from this browser yet.'));
    }

    mine.forEach((report) => {
        const item = el('li', 'collection-item my-report');

        const text = el('div', 'my-report-text');
        text.appendChild(el('p', 'my-report-title', report.title || 'Untitled report'));
        text.appendChild(el('span', 'post-info', (report.category || 'Other') + ' | ' + placeText(report) + ' | ' + authorText(report)));
        const badge = el('span', 'sync-badge ' + report.syncStatus,
            report.syncStatus === 'synced' ? 'Synced' : 'Waiting to sync');
        text.appendChild(badge);

        const buttons = el('div', 'my-report-actions');
        const edit = el('button', 'btn-flat', 'Edit');
        edit.type = 'button';
        edit.addEventListener('click', () => {
            fillForm(report);
            setEditing(report.id);
            document.getElementById('title').focus();
            toast('Editing your report. Make changes, then choose Update Report.');
        });

        const remove = el('button', 'btn-flat', 'Delete');
        remove.type = 'button';
        remove.addEventListener('click', async () => {
            if (!window.confirm('Delete this report? This cannot be undone.')) return;
            try {
                const result = await deleteReport(report.id);
                if (editingId === report.id) {
                    window.resetReportForm(document.getElementById('report-form'));
                    setEditing(null);
                }
                if (result.synced) toast('Report deleted from Firebase');
                else if (result.error) toast('Deleted on this device. Firebase will be updated later (' + result.error + ').');
                else toast('Deleted on this device. Firebase will be updated when you reconnect.');
            } catch (error) {
                console.error('[Silent Signal] Delete failed:', error);
                toast('Could not delete the report. Please try again.');
            }
            renderMyReports();
        });

        buttons.append(edit, remove);
        item.append(text, buttons);
        list.appendChild(item);
    });

    updateStatusLine();
}

// ================= Feed page: read =================

async function renderFeed() {
    const container = document.getElementById('live-reports');
    if (!container) return;

    let data;
    try {
        data = await loadReports();
    } catch (error) {
        console.error('[Silent Signal] Could not read reports:', error);
        container.replaceChildren(el('p', 'live-note', 'Could not load community reports.'));
        return;
    }

    container.replaceChildren();
    const note = document.getElementById('live-status');
    if (note) {
        if (data.source === 'firebase') note.textContent = 'Community reports are loaded from Firebase.';
        else if (!isFirebaseConfigured()) note.textContent = 'Firebase is not set up yet. Showing reports saved on this device.';
        else note.textContent = 'Offline: showing reports saved on this device.';
    }

    data.reports.forEach((report) => {
        const post = el('div', 'post live-post');
        const body = el('div');
        body.appendChild(el('span', 'post-info',
            (report.category || 'Other') + ' | ' + placeText(report) + ' | ' + timeAgo(report.createdAt) + ' | ' + authorText(report)));
        body.appendChild(el('h5', '', report.title || 'Untitled report'));
        body.appendChild(el('p', '', report.story || ''));
        if (report.syncStatus !== 'synced') {
            body.appendChild(el('span', 'sync-badge pending', 'Waiting to sync'));
        }
        post.appendChild(body);
        container.appendChild(post);
    });

    // Re-apply the selected category chip to the new posts
    const active = document.querySelector('.chip.active');
    if (active) active.click();
}

// ================= Online / offline events =================

function redraw() {
    renderMyReports();
    renderFeed();
}

window.addEventListener('offline', () => {
    toast('You are offline. Changes will be saved on this device and synced when you reconnect.');
    updateStatusLine();
});

window.addEventListener('online', async () => {
    updateStatusLine();
    if (!isFirebaseConfigured()) {
        toast('You are back online.');
        return;
    }
    const waiting = await pendingCount();
    if (!waiting) {
        toast('You are back online.');
        redraw();
        return;
    }
    toast('Back online. Syncing ' + waiting + ' offline change(s)...');
    const result = await syncPending();
    if (result.error) {
        toast('Sync did not finish: ' + result.error + ' Changes are still saved on this device.');
    } else {
        toast('Offline changes synced with Firebase (' + result.synced + ').');
    }
    redraw();
});

// Another part of the app changed data (for example, a sync finished)
window.addEventListener('reports-changed', () => {
    updateStatusLine();
});

// ================= Start =================

// The midterm version kept offline reports in localStorage. Move any of
// those into IndexedDB once, so they get IDs and sync like everything else.
async function migrateOldOutbox() {
    const OLD_KEY = 'silent-signal-outbox';
    let old;
    try {
        old = JSON.parse(localStorage.getItem(OLD_KEY));
    } catch (error) {
        old = null;
    }
    if (!Array.isArray(old) || !old.length) return;
    try {
        for (const report of old) {
            await saveReport({
                title: report.title || 'Untitled report',
                category: report.category, state: report.state, city: report.city,
                story: report.story || '', postAs: report.postAs
            });
        }
        localStorage.removeItem(OLD_KEY);
        toast('Moved ' + old.length + ' older offline report(s) into the new storage.');
    } catch (error) {
        console.warn('[Silent Signal] Could not move old offline reports:', error);
    }
}

async function start() {
    requestPersistentStorage();
    await migrateOldOutbox();
    initReportForm();
    renderMyReports();
    renderFeed();
    updateStatusLine();

    // Pages without lists (About, Post) still sync waiting changes
    if (!document.getElementById('my-reports') && !document.getElementById('live-reports') && navigator.onLine) {
        syncPending().catch((error) => console.warn('[Silent Signal] Background sync failed:', error));
    }
}

// app.js runs Materialize setup on DOMContentLoaded; run after it
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
} else {
    start();
}
