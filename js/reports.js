/*
 * Silent Signal - report screens (create, read, update, delete)
 *
 * Uses data.js, which saves to IndexedDB first and syncs to Firestore, and
 * session.js, which says who is signed in. This file only handles the
 * forms, lists, buttons, and messages the user sees.
 *
 * Helpers such as screenContent, isNamed, clearDraft, restoreDraft,
 * resetReportForm, setSelectValue, and updateNameField come from app.js.
 */
import {
    saveReport, deleteReport, loadReports, syncPending, pendingCount,
    isFirebaseConfigured, requestPersistentStorage, activeUid
} from './data.js';
import { onSession, getUser } from './session.js';

const toast = (html) => window.M && M.toast({ html });

// ================= Small helpers =================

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

function syncBadge(report) {
    const synced = report.syncStatus === 'synced';
    const badge = el('span', 'sync-badge ' + (synced ? 'synced' : 'pending'));
    badge.innerHTML = '<i class="material-icons" aria-hidden="true">' + (synced ? 'cloud_done' : 'cloud_upload') + '</i>';
    badge.appendChild(document.createTextNode(synced ? 'Synced' : 'Waiting to sync'));
    return badge;
}

function loadingItem(tag, text) {
    const node = el(tag, tag === 'li' ? 'collection-item loading-row' : 'loading-row');
    node.innerHTML = '<span class="mini-spinner" aria-hidden="true"></span>';
    node.appendChild(document.createTextNode(text));
    return node;
}

// ================= Status line =================

async function updateStatusLine() {
    const line = document.getElementById('sync-status');
    if (!line) return;
    if (!getUser()) {
        line.textContent = '';
        return;
    }
    const waiting = await pendingCount();
    let text;
    let state = 'ok';
    if (!isFirebaseConfigured()) {
        text = 'Firebase is not set up yet, so reports are saved on this device only.';
        state = 'offline';
    } else if (!navigator.onLine) {
        text = 'You are offline. Changes are saved on this device for your account and will sync when you reconnect.';
        state = 'offline';
        if (waiting > 0) text += ' ' + waiting + ' change(s) waiting.';
    } else if (waiting > 0) {
        text = waiting + ' change(s) waiting to sync with Firebase.';
        state = 'pending';
    } else {
        text = 'Online. All of your changes are saved in Firebase.';
    }
    line.textContent = text;
    line.dataset.state = state;
    const syncButton = document.getElementById('sync-now');
    if (syncButton) syncButton.hidden = !(waiting > 0 && navigator.onLine && isFirebaseConfigured());
}

// ================= Submit page: create / update =================

let editingId = null;
let formReady = false;

function setEditing(id) {
    const form = document.getElementById('report-form');
    const cancel = document.getElementById('cancel-edit');
    editingId = id;
    form.dataset.editingId = id || '';
    if (cancel) cancel.hidden = !id;
    const banner = document.getElementById('editing-banner');
    if (banner) banner.hidden = !id;
    window.updateNameField(); // also resets the submit button text
}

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

function fillForm(report) {
    document.getElementById('title').value = report.title || '';
    document.getElementById('story').value = report.story || '';
    document.getElementById('city').value = report.city || '';
    const named = report.postAs && report.postAs !== 'anonymous';
    document.getElementById('post-named').checked = !!named;
    document.getElementById('post-anon').checked = !named;
    document.getElementById('display-name').value = named ? report.postAs : '';
    document.getElementById('agree').checked = true; // agreed when the report was first saved
    window.setSelectValue(document.getElementById('category'), report.category || '');
    window.setSelectValue(document.getElementById('state'), report.state || '');
    M.updateTextFields();
    M.textareaAutoResize(document.getElementById('story'));
}

function initReportForm() {
    const form = document.getElementById('report-form');
    if (!form || formReady) return;
    formReady = true;

    const cancel = document.getElementById('cancel-edit');
    if (cancel) {
        cancel.addEventListener('click', () => {
            window.resetReportForm(form);
            window.clearDraft();
            setEditing(null);
            toast('Edit cancelled. Nothing was changed.');
        });
    }

    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (!getUser()) {
            toast('Please sign in to save reports.');
            return;
        }
        const button = document.getElementById('submit-report');

        if (window.isNamed() && !document.getElementById('display-name').value.trim()) {
            toast('Add a name or choose to post anonymously');
            return;
        }

        // Safety screening: slurs are blocked, name-calling gets a warning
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
        button.textContent = 'Saving...';
        const wasEditing = Boolean(editingId);
        const uid = activeUid();
        try {
            const result = await saveReport(fields, editingId);
            if (uid !== activeUid()) return; // signed out while saving
            window.clearDraft();
            window.resetReportForm(form);
            setEditing(null);

            const verb = wasEditing ? 'updated' : 'saved';
            if (result.synced) {
                toast('Report ' + verb + ' and synced to Firebase.');
            } else if (result.error) {
                toast('Report ' + verb + ' on this device. Sync will retry: ' + result.error);
            } else if (!isFirebaseConfigured()) {
                toast('Report ' + verb + ' on this device. Firebase is not set up yet.');
            } else {
                toast('You are offline. Report ' + verb + ' on this device and will sync when you reconnect.');
            }
            window.dispatchEvent(new CustomEvent('report-saved'));
        } catch (error) {
            console.error('[Silent Signal] Save failed:', error);
            toast('Could not save the report: ' + error.message + ' Your text is still in the form.');
        } finally {
            button.disabled = false;
            window.updateNameField();
            renderMyReports();
        }
    });

    const syncButton = document.getElementById('sync-now');
    if (syncButton) {
        syncButton.addEventListener('click', () => runSync('manual'));
    }
}

// ================= Submit page: read / update / delete list =================

let renderToken = 0;

async function renderMyReports() {
    const list = document.getElementById('my-reports');
    if (!list) return;
    const token = ++renderToken;

    if (!getUser()) {
        list.replaceChildren();
        updateStatusLine();
        return;
    }

    if (!list.children.length || list.dataset.empty === 'loading') {
        list.dataset.empty = 'loading';
        list.replaceChildren(loadingItem('li', navigator.onLine ? 'Loading your reports from Firebase...' : 'Loading your saved reports...'));
    }

    let data;
    try {
        data = await loadReports();
    } catch (error) {
        console.error('[Silent Signal] Could not read reports:', error);
        if (token === renderToken) list.replaceChildren(el('li', 'collection-item', 'Could not load your saved reports. ' + error.message));
        return;
    }
    if (token !== renderToken || data.stale || !getUser()) return;
    if (data.error) toast('Showing reports saved on this device. ' + data.error);

    list.replaceChildren();
    list.dataset.empty = data.reports.length ? '' : 'yes';
    if (!data.reports.length) {
        list.appendChild(el('li', 'collection-item empty-row', 'You have not saved any reports yet. Fill out the form above to add your first one.'));
    }

    data.reports.forEach((report) => {
        const item = el('li', 'collection-item my-report');
        item.dataset.id = report.id;

        const text = el('div', 'my-report-text');
        text.appendChild(el('p', 'my-report-title', report.title || 'Untitled report'));
        text.appendChild(el('span', 'post-info', (report.category || 'Other') + ' | ' + placeText(report) + ' | ' + authorText(report)));
        text.appendChild(syncBadge(report));

        const buttons = el('div', 'my-report-actions');
        const edit = el('button', 'btn-flat', 'Edit');
        edit.type = 'button';
        edit.setAttribute('aria-label', 'Edit ' + (report.title || 'report'));
        edit.addEventListener('click', () => {
            fillForm(report);
            setEditing(report.id);
            document.getElementById('report-form').scrollIntoView({ behavior: 'smooth', block: 'start' });
            document.getElementById('title').focus({ preventScroll: true });
            toast('Editing your report. Make changes, then choose Update Report.');
        });

        const remove = el('button', 'btn-flat delete-btn', 'Delete');
        remove.type = 'button';
        remove.setAttribute('aria-label', 'Delete ' + (report.title || 'report'));
        remove.addEventListener('click', async () => {
            if (!window.confirm('Delete "' + (report.title || 'this report') + '"? This cannot be undone.')) return;
            try {
                const result = await deleteReport(report.id);
                if (editingId === report.id) {
                    window.resetReportForm(document.getElementById('report-form'));
                    setEditing(null);
                }
                if (result.synced) toast('Report deleted from Firebase.');
                else if (result.error) toast('Deleted on this device. Firebase will be updated later: ' + result.error);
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

// ================= Feed page: the user's own reports =================

let feedToken = 0;

async function renderFeed() {
    const container = document.getElementById('live-reports');
    if (!container) return;
    const token = ++feedToken;
    const note = document.getElementById('live-status');

    if (!getUser()) {
        container.replaceChildren();
        if (note) note.textContent = '';
        return;
    }

    if (!container.children.length) {
        container.replaceChildren(loadingItem('p', 'Loading your reports...'));
    }

    let data;
    try {
        data = await loadReports();
    } catch (error) {
        console.error('[Silent Signal] Could not read reports:', error);
        if (token === feedToken) container.replaceChildren(el('p', 'live-note', 'Could not load your reports.'));
        return;
    }
    if (token !== feedToken || data.stale || !getUser()) return;

    container.replaceChildren();
    if (note) {
        if (data.source === 'firebase') note.textContent = 'Your reports are loaded from Firebase.';
        else if (!isFirebaseConfigured()) note.textContent = 'Firebase is not set up yet. Showing reports saved on this device.';
        else if (!navigator.onLine) note.textContent = 'Offline: showing the reports saved on this device for your account.';
        else note.textContent = 'Showing reports saved on this device. Firebase could not be reached.';
    }

    if (!data.reports.length) {
        const empty = el('div', 'post empty-post');
        empty.innerHTML = '<div><h5>No reports yet</h5><p>Your reports will show here after you submit one.</p>' +
            '<div class="actions"><a href="submit.html">Submit a report</a></div></div>';
        container.appendChild(empty);
    }

    data.reports.forEach((report) => {
        const post = el('div', 'post live-post');
        const body = el('div');
        body.appendChild(el('span', 'post-info',
            (report.category || 'Other') + ' | ' + placeText(report) + ' | ' + timeAgo(report.createdAt) + ' | ' + authorText(report)));
        body.appendChild(el('h5', '', report.title || 'Untitled report'));
        body.appendChild(el('p', '', report.story || ''));
        body.appendChild(syncBadge(report));
        post.appendChild(body);
        container.appendChild(post);
    });

    const active = document.querySelector('.chip.active');
    if (active) active.click();
}

// ================= Sync + online / offline events =================

function redraw() {
    renderMyReports();
    renderFeed();
}

async function runSync(reason) {
    if (!getUser() || !isFirebaseConfigured()) return;
    const waiting = await pendingCount();
    if (!waiting) {
        if (reason === 'manual') toast('Everything is already synced.');
        redraw();
        return;
    }
    const line = document.getElementById('sync-status');
    if (line) {
        line.textContent = 'Syncing ' + waiting + ' change(s) with Firebase...';
        line.dataset.state = 'syncing';
    }
    toast('Syncing ' + waiting + ' offline change(s)...');
    const result = await syncPending();
    if (result.error) {
        toast('Sync did not finish: ' + result.error + ' Your changes are still saved on this device.');
    } else if (result.synced > 0) {
        toast(result.synced + ' change(s) synced with Firebase.');
    }
    redraw();
}

window.addEventListener('offline', () => {
    toast('You are offline. You can keep creating, editing, and deleting reports. They will sync when you reconnect.');
    updateStatusLine();
});

window.addEventListener('online', () => {
    updateStatusLine();
    if (!getUser()) {
        toast('You are back online.');
        return;
    }
    toast('You are back online.');
    runSync('online');
});

window.addEventListener('reports-changed', updateStatusLine);

// ================= Start =================

requestPersistentStorage();

onSession((user) => {
    const form = document.getElementById('report-form');
    if (user) {
        initReportForm();
        if (form) window.restoreDraft();
        redraw();
        // Pages without lists still send waiting changes
        if (!document.getElementById('my-reports') && !document.getElementById('live-reports') && navigator.onLine) {
            syncPending().catch((error) => console.warn('[Silent Signal] Background sync failed:', error));
        }
    } else {
        // Signed out: clear everything that belonged to the last user
        if (form) {
            window.resetReportForm(form);
            if (formReady) setEditing(null);
        }
        redraw();
    }
});
