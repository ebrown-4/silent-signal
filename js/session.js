/*
 * Silent Signal - sign-in state for every page
 *
 *  - Watches Firebase Authentication and tells the data layer which user
 *    is signed in, so it opens only that user's IndexedDB database.
 *  - Shows or hides parts of the page with data-auth="loading",
 *    data-auth="signed-in", and data-auth="signed-out".
 *  - Updates the navigation (Sign in / Sign out) and runs the forms on
 *    signin.html.
 */
import {
    watchUser, signIn, createAccount, signOutUser, resetPassword,
    friendlyError, isFirebaseConfigured
} from './firebase.js';
import { setActiveUser, pendingCount, removeLegacyDatabase } from './data.js';

const toast = (html) => window.M && M.toast({ html });

let currentUser;            // undefined = still checking, null = signed out
const listeners = [];

// Run callback now (if the sign-in state is known) and on every change
export function onSession(callback) {
    listeners.push(callback);
    if (currentUser !== undefined) callback(currentUser);
}

export function getUser() {
    return currentUser || null;
}

// ---------- page state ----------

function showState(state) {
    document.querySelectorAll('[data-auth]').forEach((node) => {
        node.hidden = node.dataset.auth !== state;
    });
    document.body.dataset.authState = state;
    // Materialize can't measure tabs while they are hidden, so redraw them
    document.querySelectorAll('.tabs').forEach((tabs) => {
        const instance = window.M && M.Tabs.getInstance(tabs);
        if (instance && tabs.offsetParent) instance.updateTabIndicator();
    });
}

function escapeText(text) {
    const span = document.createElement('span');
    span.textContent = text;
    return span.innerHTML;
}

function renderNav(user) {
    document.querySelectorAll('.account-nav').forEach((li) => {
        const mobile = Boolean(li.closest('.sidenav'));
        if (user) {
            li.innerHTML = (mobile ? '<span class="nav-email">' + escapeText(user.email || 'Signed in') + '</span>' : '') +
                '<a href="#!" class="sign-out-link" title="Signed in as ' + escapeText(user.email || '') + '">' +
                (mobile ? '<i class="material-icons">logout</i>' : '') + 'Sign out</a>';
        } else {
            li.innerHTML = '<a href="signin.html">' +
                (mobile ? '<i class="material-icons">login</i>' : '') + 'Sign in</a>';
        }
    });
    document.querySelectorAll('[data-user-email]').forEach((node) => {
        node.textContent = user ? (user.email || 'your account') : '';
    });
}

// ---------- sign out ----------

async function handleSignOut(event) {
    event.preventDefault();
    const waiting = await pendingCount();
    if (waiting > 0) {
        const ok = window.confirm(waiting + ' change(s) have not synced yet. They stay saved privately for your ' +
            'account on this device and will sync the next time you sign in online. Sign out now?');
        if (!ok) return;
    }
    try {
        await signOutUser();
        toast('Signed out. Your reports were cleared from the screen.');
    } catch (error) {
        toast('Could not sign out: ' + friendlyError(error));
    }
}

document.addEventListener('click', (event) => {
    const link = event.target.closest('.sign-out-link');
    if (link) handleSignOut(event);
});

// ---------- signin.html forms ----------

function nextPage() {
    const next = new URLSearchParams(location.search).get('next');
    // only allow pages inside this app
    return next && /^[a-z]+\.html$/.test(next) ? next : 'submit.html';
}

function setBusy(form, busy, label) {
    const button = form.querySelector('button[type="submit"]');
    if (!button) return;
    if (!button.dataset.label) button.dataset.label = button.textContent;
    button.disabled = busy;
    button.textContent = busy ? label : button.dataset.label;
}

function showFormError(form, message) {
    const box = form.querySelector('.form-error');
    if (box) {
        box.textContent = message || '';
        box.hidden = !message;
    }
}

function initSignInPage() {
    const signinForm = document.getElementById('signin-form');
    const signupForm = document.getElementById('signup-form');
    if (!signinForm || !signupForm) return;

    if (!isFirebaseConfigured()) {
        showFormError(signinForm, 'Firebase is not set up yet. Add your settings to js/firebase-config.js.');
    }

    signinForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        showFormError(signinForm, '');
        if (!navigator.onLine) {
            showFormError(signinForm, 'You are offline. Signing in needs a connection. If you signed in before, your session stays available offline.');
            return;
        }
        setBusy(signinForm, true, 'Signing in...');
        try {
            await signIn(signinForm.email.value.trim(), signinForm.password.value);
            toast('Signed in. Loading your reports...');
            location.href = nextPage();
        } catch (error) {
            showFormError(signinForm, friendlyError(error));
            setBusy(signinForm, false);
        }
    });

    signupForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        showFormError(signupForm, '');
        if (signupForm.password.value !== signupForm.confirm.value) {
            showFormError(signupForm, 'The passwords do not match.');
            return;
        }
        if (!navigator.onLine) {
            showFormError(signupForm, 'You are offline. Creating an account needs a connection.');
            return;
        }
        setBusy(signupForm, true, 'Creating account...');
        try {
            await createAccount(signupForm.email.value.trim(), signupForm.password.value);
            toast('Account created. You are signed in.');
            location.href = nextPage();
        } catch (error) {
            showFormError(signupForm, friendlyError(error));
            setBusy(signupForm, false);
        }
    });

    const reset = document.getElementById('reset-password');
    if (reset) {
        reset.addEventListener('click', async (event) => {
            event.preventDefault();
            const email = signinForm.email.value.trim();
            if (!email) {
                showFormError(signinForm, 'Type your email above, then choose Forgot password again.');
                return;
            }
            try {
                await resetPassword(email);
                toast('If that email has an account, a reset link is on its way.');
            } catch (error) {
                showFormError(signinForm, friendlyError(error));
            }
        });
    }
}

// ---------- start ----------

removeLegacyDatabase();
showState('loading');

watchUser((user) => {
    const changed = currentUser !== undefined && (currentUser ? currentUser.uid : null) !== (user ? user.uid : null);
    currentUser = user || null;

    // The data layer switches to this user's own IndexedDB database
    setActiveUser(currentUser ? currentUser.uid : null);
    window.SilentSignalUser = currentUser ? { uid: currentUser.uid, email: currentUser.email } : null;

    renderNav(currentUser);
    showState(currentUser ? 'signed-in' : 'signed-out');
    if (changed) window.dispatchEvent(new CustomEvent('user-changed'));
    listeners.forEach((callback) => callback(currentUser));
});

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initSignInPage);
} else {
    initSignInPage();
}
