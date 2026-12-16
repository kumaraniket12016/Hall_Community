import { getCsrfToken } from './common.js';

let csrfToken = '';

function setFieldError(field, message) {
  const input = document.getElementById(`signup-${field}`);
  const error = document.getElementById(`signup-${field}-error`);
  input.setAttribute('aria-invalid', 'true');
  error.textContent = message;
  return input;
}

function clearFieldErrors() {
  for (const field of ['name', 'phone', 'email', 'password', 'confirm-password']) {
    document.getElementById(`signup-${field}`).removeAttribute('aria-invalid');
    document.getElementById(`signup-${field}-error`).textContent = '';
  }
}

async function submitSignup(event) {
  event.preventDefault();
  clearFieldErrors();

  const form = event.currentTarget;
  const formData = new FormData(form);
  const values = {
    name: String(formData.get('name') || '').trim(),
    phone: String(formData.get('phone') || '').replace(/\s+/g, ''),
    email: String(formData.get('email') || '').trim().toLowerCase(),
    password: String(formData.get('password') || ''),
    confirmPassword: String(formData.get('confirmPassword') || '')
  };
  let firstInvalid = null;

  if (values.name.length < 2 || values.name.length > 100) {
    firstInvalid = setFieldError('name', 'Enter your name (2 to 100 characters).');
  }
  if (!/^[6-9]\d{9}$/.test(values.phone)) {
    firstInvalid ||= setFieldError('phone', 'Enter a valid 10-digit Indian mobile number.');
  }
  if (values.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) {
    firstInvalid ||= setFieldError('email', 'Enter a valid email address.');
  }
  if (values.password.length < 10 || values.password.length > 72) {
    firstInvalid ||= setFieldError('password', 'Use a password between 10 and 72 characters.');
  }
  if (values.confirmPassword !== values.password) {
    firstInvalid ||= setFieldError('confirm-password', 'The passwords do not match.');
  }
  if (firstInvalid) {
    firstInvalid.focus();
    return;
  }

  const button = form.querySelector('[type="submit"]');
  const summary = document.getElementById('customer-signup-error');
  const status = document.getElementById('customer-signup-status');
  button.disabled = true;
  button.classList.add('is-loading');
  button.setAttribute('aria-busy', 'true');
  summary.hidden = true;
  status.textContent = 'Creating your account…';
  status.className = 'form-status is-info';
  status.hidden = false;

  try {
    if (!csrfToken) csrfToken = await getCsrfToken();
    const response = await fetch('/api/customer/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ ...values, csrfToken })
    });
    const data = await response.json();
    if (!response.ok) {
      if (response.status === 403) csrfToken = '';
      if (data.fields) {
        for (const [field, message] of Object.entries(data.fields)) {
          const inputField = field === 'confirmPassword' ? 'confirm-password' : field;
          setFieldError(inputField, message);
        }
      }
      throw new Error(data.error || 'We could not create your account.');
    }
    window.location.assign('/account.html');
  } catch (error) {
    console.error('Customer sign-up failed:', error);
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

async function initializeCustomerSignup() {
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
  document.getElementById('customer-signup-form').addEventListener('submit', submitSignup);
}

initializeCustomerSignup();
