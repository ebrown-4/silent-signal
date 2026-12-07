document.addEventListener('DOMContentLoaded', function () {
    // turn on materialize stuff (menus, modals, selects, collapsibles)
    M.AutoInit();
    nameSelectInputs();

    // online/offline status pill (every page)
    initNetworkStatus();

    // draft saving (submit page). Saving reports to Firebase/IndexedDB
    // is handled in js/reports.js and js/data.js.
    initReportForm();

    // boost buttons
    var boosts = document.querySelectorAll('.boost');
    boosts.forEach(function (btn) {
        btn.addEventListener('click', function (e) {
            e.preventDefault();
            var num = parseInt(btn.textContent.replace(/\D/g, '')) + 1;
            btn.textContent = 'Boost (' + num + ')';
            M.toast({ html: 'Demo boost added for this visit' });
        });
    });

    // category chips
    var chips = document.querySelectorAll('.chip');
    chips.forEach(function (chip) {
        chip.addEventListener('click', function () {
            chips.forEach(function (c) { c.classList.remove('active'); });
            chip.classList.add('active');
            var category = chip.textContent.trim();
            var visibleCount = 0;
            document.querySelectorAll('.post').forEach(function (post) {
                var info = post.querySelector('.post-info');
                if (!info) return; // empty-state cards are always shown
                var postCategory = info.textContent.split('|')[0].trim();
                var visible = category === 'All' || category === postCategory;
                post.hidden = !visible;
                if (visible) visibleCount++;
            });
            var empty = document.getElementById('feed-empty');
            if (empty) empty.hidden = visibleCount > 0;
        });
    });

    // comment form
    var commentForm = document.getElementById('comment-form');
    if (commentForm) {
        commentForm.addEventListener('submit', function (e) {
            e.preventDefault();

            var flagged = screenContent([document.getElementById('comment').value]);
            if (flagged && flagged.level === 'block') {
                showBlockModal();
                return;
            }
            if (flagged && flagged.level === 'warn') {
                M.toast({ html: 'Please keep comments respectful - describe the situation, not the people' });
            }

            M.toast({ html: 'Comment preview only; nothing was published' });
        });
    }

    // flag button in the report popup
    var flag = document.getElementById('send-flag');
    if (flag) {
        flag.addEventListener('click', function () {
            M.toast({ html: 'Report preview only; no moderator service is connected yet' });
        });
    }
});

// ================= Content safety screening =================

// Slurs and hate speech are blocked outright.
var BLOCKED_WORDS = [
    'nigger', 'nigga', 'faggot', 'fag', 'tranny', 'chink', 'spic', 'wetback',
    'kike', 'gook', 'towelhead', 'raghead', 'paki', 'shitskin', 'coon',
    'cracker', 'honky', 'honkey', 'beaner', 'porchmonkey', 'junglebunny',
    'retard', 'retarded', 'bitch', 'slut', 'whore', 'cunt'
];

// Mild name-calling gets a warning, but the post is allowed through.
var WARNING_WORDS = [
    'idiot', 'stupid', 'dumb', 'moron', 'loser', 'pathetic', 'fool',
    'clown', 'coward', 'liar', 'trash', 'garbage', 'scum'
];

// Split text into lowercase words so "Stupid!" and "stupid" both match,
// without flagging words that merely contain the same letters.
function tokenize(text) {
    return text.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);
}

function checkList(text, list) {
    var tokens = tokenize(text);
    for (var i = 0; i < tokens.length; i++) {
        // check the word and its simple singular form ("idiots" -> "idiot")
        var token = tokens[i];
        var singular = token.replace(/s$/, '');
        if (list.indexOf(token) !== -1 || list.indexOf(singular) !== -1) {
            return token;
        }
    }
    return null;
}

// Returns { level: 'block' | 'warn', word } or null if the text is fine.
function screenContent(texts) {
    var joined = texts.join(' ');
    var blocked = checkList(joined, BLOCKED_WORDS);
    if (blocked) {
        return { level: 'block', word: blocked };
    }
    var warned = checkList(joined, WARNING_WORDS);
    if (warned) {
        return { level: 'warn', word: warned };
    }
    return null;
}

// A modal explaining why a post was blocked. Created once by JS
// so every page gets it without duplicate HTML.
function showBlockModal() {
    var existing = document.getElementById('block-modal');
    if (existing) {
        M.Modal.getInstance(existing).open();
        return;
    }
    var modal = document.createElement('div');
    modal.id = 'block-modal';
    modal.className = 'modal';
    modal.innerHTML =
        '<div class="modal-content">' +
        '<h5><i class="material-icons" style="vertical-align:middle;color:#5b63b7">block</i> This post can\'t be submitted</h5>' +
        '<p>It contains slurs or hate speech, which our community guidelines don\'t allow.</p>' +
        '<p>Please rewrite your post to describe the situation without attacking or demeaning people. ' +
        'You can read what\'s allowed on the <a href="about.html">Guidelines</a> page.</p>' +
        '</div>' +
        '<div class="modal-footer">' +
        '<a href="#!" class="modal-close btn-flat">Close</a>' +
        '<a href="about.html" class="modal-close btn">View Guidelines</a>' +
        '</div>';
    document.body.appendChild(modal);
    M.Modal.init(modal).open();
}

// ================= Online / offline status =================

// Small pill fixed to the bottom-left corner that always shows
// whether the app currently has a connection.
function initNetworkStatus() {
    var pill = document.createElement('div');
    pill.className = 'net-status';
    pill.setAttribute('aria-live', 'polite');
    var nav = document.querySelector('nav');
    if (nav) nav.insertAdjacentElement('afterend', pill);
    else document.body.prepend(pill);

    function update() {
        var online = navigator.onLine;
        pill.classList.toggle('offline', !online);
        pill.innerHTML = online
            ? '<i class="material-icons">wifi</i>Online'
            : '<i class="material-icons">wifi_off</i>Offline';
    }

    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
}

// ================= Drafts =================

// Unfinished form text is kept in localStorage so it survives a reload.
// Each signed-in user has their own draft key, so one person's draft is
// never shown to another account. Finished reports are stored in
// IndexedDB and Firebase (see js/data.js).
function draftKey() {
    var user = window.SilentSignalUser;
    return user ? 'silent-signal-draft-' + user.uid : null;
}

// localStorage helpers with error handling
function readJson(key) {
    try {
        return JSON.parse(localStorage.getItem(key));
    } catch (error) {
        console.warn('[Silent Signal] Could not read saved data:', error);
        return null;
    }
}

function writeJson(key, value) {
    try {
        localStorage.setItem(key, JSON.stringify(value));
        return true;
    } catch (error) {
        console.warn('[Silent Signal] Could not save data:', error);
        return false;
    }
}

// Materialize wraps selects, so setting a value needs a re-init
// for the visible dropdown to match.
function setSelectValue(el, value) {
    if (!el) return;
    if (el.M_FormSelect) {
        el.M_FormSelect.destroy();
    }
    el.value = value;
    M.FormSelect.init(el);
    nameSelectInputs();
}

// Materialize builds a visible text box for each dropdown without an id or
// name. Give each one a name so the browser doesn't warn about it.
function nameSelectInputs() {
    document.querySelectorAll('.select-wrapper').forEach(function (wrapper) {
        var select = wrapper.querySelector('select');
        var input = wrapper.querySelector('input.select-dropdown');
        if (select && input && select.id) {
            input.name = select.id + '-display';
        }
    });
}

function resetReportForm(form) {
    if (!form) return;
    form.reset();
    M.updateTextFields();
    setSelectValue(document.getElementById('category'), '');
    setSelectValue(document.getElementById('state'), '');
    updateNameField();
}

// Save whatever is currently typed into the report form.
// An empty form clears the draft instead of saving it.
function saveDraft() {
    var key = draftKey();
    var title = document.getElementById('title');
    var story = document.getElementById('story');
    if (!key || !title || !story) return null;

    var draft = {
        title: title.value,
        category: document.getElementById('category').value,
        state: document.getElementById('state').value,
        city: document.getElementById('city').value,
        story: story.value,
        postAs: isNamed() ? 'named' : 'anonymous',
        displayName: document.getElementById('display-name').value,
        savedAt: new Date().toISOString()
    };

    if (!draft.title.trim() && !draft.story.trim()) {
        clearDraft();
        return draft;
    }

    writeJson(key, draft);
    return draft;
}

function clearDraft() {
    var key = draftKey();
    if (!key) return;
    try {
        localStorage.removeItem(key);
    } catch (error) {
        console.warn('[Silent Signal] Could not clear draft:', error);
    }
}

// Called by js/reports.js after the user is known
function restoreDraft() {
    var key = draftKey();
    var form = document.getElementById('report-form');
    if (!key || !form || form.dataset.editingId) return;
    var draft = readJson(key);
    if (!draft || !(draft.title || draft.story)) return;
    document.getElementById('title').value = draft.title || '';
    document.getElementById('city').value = draft.city || '';
    document.getElementById('story').value = draft.story || '';
    document.getElementById('display-name').value = draft.displayName || '';
    document.getElementById('post-named').checked = draft.postAs === 'named';
    document.getElementById('post-anon').checked = draft.postAs !== 'named';
    setSelectValue(document.getElementById('category'), draft.category || '');
    setSelectValue(document.getElementById('state'), draft.state || '');
    updateNameField();
    M.updateTextFields();
    M.toast({ html: 'Your unfinished draft was restored.' });
}

// Show or hide the display-name field based on the chosen option.
function updateNameField() {
    var nameField = document.getElementById('name-field');
    if (!nameField) return;
    nameField.style.display = isNamed() ? '' : 'none';
    document.getElementById('display-name').required = isNamed();
    var submitButton = document.getElementById('submit-report');
    if (submitButton) {
        var form = document.getElementById('report-form');
        if (form && form.dataset.editingId) {
            submitButton.textContent = 'Update Report';
        } else {
            submitButton.textContent = isNamed() ? 'Submit Named Report' : 'Submit Anonymous Report';
        }
    }
}

// Is the "Show my name" option selected?
function isNamed() {
    var named = document.getElementById('post-named');
    return !!(named && named.checked);
}

function initReportForm() {
    var form = document.getElementById('report-form');
    if (!form) return;

    var saveButton = document.getElementById('save-draft');
    var anonRadio = document.getElementById('post-anon');
    var namedRadio = document.getElementById('post-named');
    document.getElementById('delete-draft').addEventListener('click', function () {
        resetReportForm(form);
        clearDraft();
        M.toast({ html: 'Draft cleared.' });
    });

    if (anonRadio) anonRadio.addEventListener('change', updateNameField);
    if (namedRadio) namedRadio.addEventListener('change', updateNameField);

    // auto-save as the user types (skipped while editing a saved report)
    function autoSave() {
        if (!form.dataset.editingId) saveDraft();
    }
    form.addEventListener('input', autoSave);
    form.addEventListener('change', autoSave);

    if (saveButton) {
        saveButton.addEventListener('click', function () {
            var savedDraft = saveDraft();
            var storedDraft = draftKey() ? readJson(draftKey()) : null;
            M.toast({ html: savedDraft && storedDraft
                ? 'Draft saved on this device for your account.'
                : 'No draft saved. Add a title or story first.' });
        });
    }
}

// ================= Banners (install + update) =================

// A small card at the bottom of the screen with one or two buttons.
function showBanner(options) {
    var old = document.getElementById(options.id);
    if (old) old.remove();
    var banner = document.createElement('div');
    banner.id = options.id;
    banner.className = 'app-banner';
    banner.setAttribute('role', 'dialog');
    banner.setAttribute('aria-live', 'polite');
    banner.setAttribute('aria-label', options.title);
    banner.innerHTML =
        '<i class="material-icons banner-icon" aria-hidden="true">' + options.icon + '</i>' +
        '<div class="banner-text"><strong></strong><span></span></div>' +
        '<div class="banner-actions"></div>';
    banner.querySelector('strong').textContent = options.title;
    banner.querySelector('.banner-text span').textContent = options.text;
    var actions = banner.querySelector('.banner-actions');
    if (options.secondary) {
        var later = document.createElement('button');
        later.type = 'button';
        later.className = 'btn-flat';
        later.textContent = options.secondary;
        later.addEventListener('click', function () {
            banner.remove();
            if (options.onSecondary) options.onSecondary();
        });
        actions.appendChild(later);
    }
    var main = document.createElement('button');
    main.type = 'button';
    main.className = 'btn';
    main.textContent = options.primary;
    main.addEventListener('click', function () {
        banner.remove();
        options.onPrimary();
    });
    actions.appendChild(main);
    document.body.appendChild(banner);
    return banner;
}

// ================= Install prompt =================

// The browser's install prompt is saved and shown at a good moment:
// after the user has saved a report or visited a few pages, never on the
// very first screen. "Not now" hides it for 14 days.
var INSTALL_DISMISSED_KEY = 'silent-signal-install-dismissed';
var VISITS_KEY = 'silent-signal-page-views';
var DISMISS_DAYS = 14;
var deferredInstallPrompt = null;

function isStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

function installDismissedRecently() {
    var at = Number(localStorage.getItem(INSTALL_DISMISSED_KEY) || 0);
    return at && (Date.now() - at) < DISMISS_DAYS * 24 * 60 * 60 * 1000;
}

function isIos() {
    return /iphone|ipad|ipod/i.test(navigator.userAgent) && !window.MSStream;
}

function updateInstallLinks() {
    document.querySelectorAll('.install-link').forEach(function (link) {
        link.hidden = !deferredInstallPrompt || isStandalone();
    });
}

async function runInstall() {
    if (!deferredInstallPrompt) return;
    var promptEvent = deferredInstallPrompt;
    deferredInstallPrompt = null;
    updateInstallLinks();
    promptEvent.prompt();
    try {
        var choice = await promptEvent.userChoice;
        if (choice.outcome !== 'accepted') {
            localStorage.setItem(INSTALL_DISMISSED_KEY, String(Date.now()));
            M.toast({ html: 'No problem. You can install later from the footer link.' });
        }
    } catch (error) {
        console.warn('[Silent Signal] Install prompt failed:', error);
    }
}

function maybeOfferInstall(reason) {
    if (isStandalone() || installDismissedRecently()) return;
    if (document.getElementById('install-banner')) return;
    var views = Number(localStorage.getItem(VISITS_KEY) || 0);
    var engaged = reason === 'report-saved' || views >= 3;
    if (!engaged) return;

    if (deferredInstallPrompt) {
        showBanner({
            id: 'install-banner',
            icon: 'install_mobile',
            title: 'Install Silent Signal',
            text: 'Add it to your home screen or desktop to open it like an app and use your reports offline.',
            primary: 'Install',
            secondary: 'Not now',
            onPrimary: runInstall,
            onSecondary: function () {
                localStorage.setItem(INSTALL_DISMISSED_KEY, String(Date.now()));
            }
        });
    } else if (isIos()) {
        showBanner({
            id: 'install-banner',
            icon: 'ios_share',
            title: 'Add Silent Signal to your Home Screen',
            text: 'In Safari, tap the Share button, then choose Add to Home Screen.',
            primary: 'Got it',
            onPrimary: function () {
                localStorage.setItem(INSTALL_DISMISSED_KEY, String(Date.now()));
            }
        });
    }
}

window.addEventListener('beforeinstallprompt', function (event) {
    event.preventDefault(); // keep it until a better moment
    deferredInstallPrompt = event;
    updateInstallLinks();
    setTimeout(function () { maybeOfferInstall('visits'); }, 4000);
});

window.addEventListener('appinstalled', function () {
    deferredInstallPrompt = null;
    updateInstallLinks();
    var banner = document.getElementById('install-banner');
    if (banner) banner.remove();
    M.toast({ html: 'Silent Signal was installed. You can open it from your home screen or apps list.' });
});

window.addEventListener('report-saved', function () {
    setTimeout(function () { maybeOfferInstall('report-saved'); }, 1500);
});

document.addEventListener('DOMContentLoaded', function () {
    try {
        localStorage.setItem(VISITS_KEY, String(Number(localStorage.getItem(VISITS_KEY) || 0) + 1));
    } catch (error) { /* storage blocked */ }
    document.querySelectorAll('.install-link').forEach(function (link) {
        link.addEventListener('click', function (event) {
            event.preventDefault();
            runInstall();
        });
    });
    updateInstallLinks();
    if (isIos()) setTimeout(function () { maybeOfferInstall('visits'); }, 4000);
});

// ================= Service worker =================

// Register sw.js so the app shell is cached for offline use. When a new
// version is ready, the user chooses when to refresh, so a page is never
// switched to new files in the middle of their work.
async function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) {
        console.log('[Silent Signal] Service workers are not supported in this browser.');
        return;
    }

    try {
        var registration = await navigator.serviceWorker.register('./sw.js');
        console.log('[Silent Signal] Service worker registered. Scope:', registration.scope);

        if (registration.waiting && navigator.serviceWorker.controller) {
            offerUpdate(registration.waiting);
        }

        registration.addEventListener('updatefound', function () {
            var worker = registration.installing;
            if (!worker) return;
            worker.addEventListener('statechange', function () {
                if (worker.state === 'installed' && navigator.serviceWorker.controller) {
                    offerUpdate(worker);
                } else if (worker.state === 'activated' && !navigator.serviceWorker.controller) {
                    console.log('[Silent Signal] App files saved for offline use.');
                }
            });
        });

        // check for a new version when the user comes back to the app
        document.addEventListener('visibilitychange', function () {
            if (document.visibilityState === 'visible' && navigator.onLine) {
                registration.update().catch(function () { /* offline */ });
            }
        });
    } catch (error) {
        console.error('[Silent Signal] Service worker registration failed:', error);
    }

    // Reload only after the user chose Refresh on the update banner.
    // (On the very first visit the worker also takes control, and that
    // should not reload the page.)
    var refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
        if (refreshing || !updateRequested) return;
        refreshing = true;
        window.location.reload();
    });
}

var updateRequested = false;

function offerUpdate(worker) {
    showBanner({
        id: 'update-banner',
        icon: 'system_update',
        title: 'A new version is ready',
        text: 'Refresh to use the latest version of Silent Signal. Your saved reports will not be affected.',
        primary: 'Refresh',
        secondary: 'Later',
        onPrimary: function () {
            updateRequested = true;
            worker.postMessage({ type: 'SKIP_WAITING' });
        }
    });
}

// Wait until the page has fully loaded before registering,
// so the first visit isn't slowed down.
window.addEventListener('load', registerServiceWorker);
