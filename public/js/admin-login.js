import { getCsrfToken } from './common.js';

let csrfToken = '';
let lockoutTimer = null;
const ADMIN_LOCKOUT_KEY = 'shagun-admin-lockout-until';

function setLockout(seconds) {
  const lockUntil = Date.now() + (Number(seconds) || 120) * 1000;
  try {
    window.localStorage.setItem(ADMIN_LOCKOUT_KEY, String(lockUntil));
  } catch (error) {
    console.error('Could not save the admin lockout timer:', error);
  }
  startLockoutCountdown(lockUntil);
}

function startLockoutCountdown(lockUntil) {
  if (lockoutTimer) window.clearInterval(lockoutTimer);
  const form = document.querySelector('#admin-login-form');
  const button = form?.querySelector('[type="submit"]');
  const username = document.querySelector('#admin-username');
  const password = document.querySelector('#admin-password');

  const update = () => {
    const seconds = Math.max(0, Math.ceil((lockUntil - Date.now()) / 1000));
    if (seconds <= 0) {
      window.clearInterval(lockoutTimer);
      lockoutTimer = null;
      try {
        window.localStorage.removeItem(ADMIN_LOCKOUT_KEY);
      } catch (error) {
        console.error('Could not clear the admin lockout timer:', error);
      }
      if (username) username.disabled = false;
      if (password) password.disabled = false;
      if (button) button.disabled = false;
      showStatus('You can try signing in again now.', 'success');
      return;
    }
    if (username) username.disabled = true;
    if (password) password.disabled = true;
    if (button) button.disabled = true;
    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = String(seconds % 60).padStart(2, '0');
    showStatus(`Too many incorrect attempts. Try again in ${minutes}:${remainingSeconds}.`, 'error');
  };

  update();
  lockoutTimer = window.setInterval(update, 1000);
}

function showStatus(message, type = 'error') {
  const status = document.querySelector('#admin-login-status');
  status.textContent = message;
  status.className = `form-status is-${type}`;
  status.hidden = !message;
}

function showFormError(message) {
  const summary = document.querySelector('#admin-login-error');
  summary.textContent = message;
  summary.hidden = !message;
  if (message) summary.focus();
}

function clearErrors() {
  for (const field of ['username', 'password']) {
    document.querySelector(`#admin-${field}`).removeAttribute('aria-invalid');
    document.querySelector(`#error-admin-${field}`).textContent = '';
  }
  showFormError('');
  showStatus('');
}

async function checkExistingSession() {
  const response = await fetch('/api/admin/session', {
    headers: { Accept: 'application/json' },
    cache: 'no-store'
  });
  if (!response.ok) throw new Error('Could not check the current admin session.');
  const data = await response.json();
  if (data.authenticated) window.location.replace('/admin.html');
}

async function submitLogin(event) {
  event.preventDefault();
  if (lockoutTimer) return;
  clearErrors();
  const form = event.currentTarget;
  const username = form.elements.username.value.trim();
  const password = form.elements.password.value;
  let firstInvalid = null;

  if (!/^[a-zA-Z0-9._@-]{3,50}$/.test(username)) {
    const input = document.querySelector('#admin-username');
    input.setAttribute('aria-invalid', 'true');
    document.querySelector('#error-admin-username').textContent = 'Enter your administrator username.';
    firstInvalid = input;
  }
  if (!password || password.length > 128) {
    const input = document.querySelector('#admin-password');
    input.setAttribute('aria-invalid', 'true');
    document.querySelector('#error-admin-password').textContent = 'Enter your password.';
    firstInvalid ||= input;
  }
  if (firstInvalid) {
    firstInvalid.focus();
    return;
  }

  const button = form.querySelector('[type="submit"]');
  button.disabled = true;
  button.classList.add('is-loading');
  button.setAttribute('aria-busy', 'true');
  showStatus('Checking your sign-in details…', 'info');

  try {
    if (!csrfToken) csrfToken = await getCsrfToken();
    const response = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ username, password, csrfToken })
    });
    const data = await response.json();
    if (!response.ok) {
      if (response.status === 403) csrfToken = '';
      if (response.status === 429 || data.locked) {
        setLockout(data.retryAfterSeconds || 120);
        throw new Error(data.error || 'Too many incorrect password attempts.');
      }
      const remaining = Number(data.failedAttemptsRemaining);
      const attemptMessage = Number.isInteger(remaining)
        ? `${remaining} attempt${remaining === 1 ? '' : 's'} remaining before a 2-minute lockout.`
        : '';
      throw new Error([data.error || 'We could not sign you in.', attemptMessage].filter(Boolean).join(' '));
    }
    form.reset();
    window.location.replace('/admin.html');
  } catch (error) {
    console.error('Admin sign in failed:', error);
    showStatus(error.message || 'We could not sign you in. Please try again.', 'error');
  } finally {
    if (!lockoutTimer) button.disabled = false;
    button.classList.remove('is-loading');
    button.removeAttribute('aria-busy');
  }
}

document.addEventListener('DOMContentLoaded', () => {
  document.querySelector('#admin-login-form').addEventListener('submit', submitLogin);
  document.querySelector('#toggle-admin-password').addEventListener('click', (event) => {
    const input = document.querySelector('#admin-password');
    const visible = input.type === 'password';
    input.type = visible ? 'text' : 'password';
    event.currentTarget.textContent = visible ? 'Hide' : 'Show';
    event.currentTarget.setAttribute('aria-pressed', String(visible));
    input.focus();
  });
  checkExistingSession().catch((error) => {
    console.error('Could not check the admin session:', error);
    showStatus('We could not check the current sign-in session. Please refresh the page.', 'error');
  });
  getCsrfToken()
    .then((token) => { csrfToken = token; })
    .catch((error) => {
      console.error('Admin sign-in security token could not be loaded:', error);
      showStatus('The secure sign-in form could not be loaded. Refresh this page to try again.', 'error');
    });
  try {
    const savedLockUntil = Number(window.localStorage.getItem(ADMIN_LOCKOUT_KEY));
    if (savedLockUntil > Date.now()) startLockoutCountdown(savedLockUntil);
    else window.localStorage.removeItem(ADMIN_LOCKOUT_KEY);
  } catch (error) {
    console.error('Could not restore the admin lockout timer:', error);
  }
}, { once: true });
