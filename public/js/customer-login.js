import { getCsrfToken } from './common.js';

let csrfToken = '';

function setFieldError(field, message) {
  const input = document.getElementById(`login-${field}`);
  const error = document.getElementById(`login-${field}-error`);
  input.setAttribute('aria-invalid', 'true');
  error.textContent = message;
  return input;
}

function clearFieldErrors() {
  for (const field of ['phone', 'password']) {
    document.getElementById(`login-${field}`).removeAttribute('aria-invalid');
    document.getElementById(`login-${field}-error`).textContent = '';
  }
}

async function submitLogin(event) {
  event.preventDefault();
  clearFieldErrors();

  const form = event.currentTarget;
  const formData = new FormData(form);
  const phone = String(formData.get('phone') || '').replace(/\s+/g, '');
  const password = String(formData.get('password') || '');
  let firstInvalid = null;

  if (!/^[6-9]\d{9}$/.test(phone)) {
    firstInvalid = setFieldError('phone', 'Enter a valid 10-digit Indian mobile number.');
  }
  if (password.length < 1 || password.length > 72) {
    firstInvalid ||= setFieldError('password', 'Enter your password.');
  }
  if (firstInvalid) {
    firstInvalid.focus();
    return;
  }

  const button = form.querySelector('[type="submit"]');
  const summary = document.getElementById('customer-login-error');
  const status = document.getElementById('customer-login-status');
  button.disabled = true;
  button.classList.add('is-loading');
  button.setAttribute('aria-busy', 'true');
  summary.hidden = true;
  status.textContent = 'Signing you in…';
  status.className = 'form-status is-info';
  status.hidden = false;

  try {
    if (!csrfToken) csrfToken = await getCsrfToken();
    const response = await fetch('/api/customer/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ phone, password, csrfToken })
    });
    const data = await response.json();
    if (!response.ok) {
      if (response.status === 403) csrfToken = '';
      throw new Error(data.error || 'We could not sign you in.');
    }
    window.location.assign('/account.html');
  } catch (error) {
    console.error('Customer sign-in failed:', error);
    status.hidden = true;
    summary.textContent = error.message;
    summary.hidden = false;
    summary.focus();
  } finally {
    button.disabled = false;
    button.classList.remove('is-loading');
    button.removeAttribute('aria-busy');
  }
}

async function initializeCustomerLogin() {
  try {
    const response = await fetch('/api/customer/session', { headers: { Accept: 'application/json' } });
    const sessionData = await response.json();
    if (sessionData.authenticated) {
      window.location.replace('/account.html');
      return;
    }
  } catch (error) {
    console.error('Could not check customer session:', error);
  }
  document.getElementById('customer-login-form').addEventListener('submit', submitLogin);
}

initializeCustomerLogin();
