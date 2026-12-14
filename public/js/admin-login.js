import { getCsrfToken } from './common.js';

let csrfToken = '';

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
      throw new Error(data.error || 'We could not sign you in. Check your details and try again.');
    }
    form.reset();
    window.location.replace('/admin.html');
  } catch (error) {
    console.error('Admin sign in failed:', error);
    showStatus(error.message || 'We could not sign you in. Please try again.', 'error');
  } finally {
    button.disabled = false;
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
}, { once: true });
