import { escapeHtml, getCsrfToken } from './common.js';

const state = {
  csrfToken: '',
  booking: null,
  phone: '',
  submittingCancellation: false
};

function isValidPhone(value) {
  return /^[6-9]\d{9}$/.test(value);
}

function setFieldError(field, message) {
  const input = document.querySelector(`#lookup-${field}`);
  const errorId = field === 'booking-id' ? 'error-lookup-id' : `error-lookup-${field}`;
  const error = document.getElementById(errorId);
  input.setAttribute('aria-invalid', 'true');
  error.textContent = message;
}

function clearLookupErrors() {
  for (const field of ['id', 'phone']) {
    document.querySelector(`#lookup-${field === 'id' ? 'booking-id' : 'phone'}`).removeAttribute('aria-invalid');
    document.querySelector(`#error-lookup-${field}`).textContent = '';
  }
  document.querySelector('#lookup-error').hidden = true;
  document.querySelector('#lookup-status').hidden = true;
}

function showLookupMessage(message, type = 'error') {
  const status = document.querySelector('#lookup-status');
  status.textContent = message;
  status.className = `form-status is-${type}`;
  status.hidden = !message;
}

function statusClass(status) {
  return `booking-status-${String(status || '').toLowerCase().replace(/[^a-z]+/g, '-')}`;
}

function formatDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
  if (!match) return value || 'Not provided';
  return new Intl.DateTimeFormat(document.documentElement.lang === 'kn' ? 'kn-IN' : 'en-IN', {
    dateStyle: 'long'
  }).format(new Date(`${value}T00:00:00`));
}

function formatPrice(priceInPaise) {
  if (!Number.isSafeInteger(priceInPaise) || priceInPaise < 0) {
    return 'Price not listed; confirm directly with the hall office.';
  }
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0
  }).format(priceInPaise / 100);
}

function renderBookingReceipt(booking) {
  const cancellation = booking.cancellationRequest;
  const cancellationLabel = cancellation
    ? `Cancellation request: ${cancellation.status === 'Requested' ? 'Waiting for hall manager review' : cancellation.status}`
    : '';
  const cancellationExplanation = cancellation?.status === 'Requested'
    ? 'The booking remains in its current status until the hall manager reviews this request.'
    : cancellation?.status === 'Accepted'
      ? 'The hall manager accepted this request and cancelled the booking.'
      : cancellation?.status === 'Declined'
        ? 'The hall manager declined this request. The booking status is shown above.'
        : '';
  const rows = [
    ['Booking ID', `<span class="receipt-booking-id">${escapeHtml(booking.bookingId)}</span> <button class="copy-button booking-copy-button print-hide" type="button" data-copy="${escapeHtml(booking.bookingId)}" data-copy-label="Copy booking ID">Copy booking ID</button>`],
    ['Status', escapeHtml(booking.status)],
    ['Hall', `${escapeHtml(booking.hallName)} · ${escapeHtml(booking.city)}`],
    ['Event date', escapeHtml(formatDate(booking.bookingDate))],
    ['Time', escapeHtml(booking.slot)],
    ['Event type', escapeHtml(booking.eventType)],
    ['Expected guests', escapeHtml(Number(booking.expectedGuests).toLocaleString('en-IN'))],
    ['Requested by', escapeHtml(booking.customerName)],
    ['Estimated total', escapeHtml(formatPrice(booking.totalPricePaise))]
  ];

  document.querySelector('#lookup-result').innerHTML = `
    <article class="card lookup-result-card">
      <header class="lookup-result-header">
        <div><p class="eyebrow">Booking record</p><h2>${escapeHtml(booking.bookingId)}</h2></div>
        <span class="booking-status ${statusClass(booking.status)}">${escapeHtml(booking.status)}</span>
      </header>
      <section class="receipt-sheet printable-receipt" aria-label="Booking receipt">
        <header class="receipt-header"><span class="receipt-flower" aria-hidden="true">✿</span><div><p class="eyebrow">Shagun · Karnataka</p><h2>Booking receipt</h2><p>Keep this record for your reference.</p></div></header>
        <dl class="receipt-details">${rows.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${value}</dd></div>`).join('')}</dl>
        ${booking.statusNote ? `<p class="lookup-status-note"><strong>Note from the hall:</strong> ${escapeHtml(booking.statusNote)}</p>` : ''}
        ${cancellationLabel ? `<p class="cancellation-state-note">${escapeHtml(cancellationLabel)}. ${escapeHtml(cancellationExplanation)}</p>` : ''}
        <p class="receipt-payment-note">${escapeHtml(booking.paymentNote || 'Confirm payment instructions directly with the hall office.')}</p>
        <p class="receipt-small">No email or SMS notification was sent. Contact the hall directly if you need help.</p>
      </section>
      <div class="lookup-result-actions print-hide"><button class="button button-outline" type="button" data-print-receipt>Print receipt</button></div>
    </article>
  `;
}

function updateCancellationPanel() {
  const panel = document.querySelector('#cancellation-panel');
  const booking = state.booking;
  const isEligible = booking && ['Pending', 'Approved'].includes(booking.status)
    && !booking.cancellationRequest;
  panel.hidden = !isEligible;
}

function showBooking(booking) {
  state.booking = booking;
  const result = document.querySelector('#lookup-result');
  result.hidden = false;
  renderBookingReceipt(booking);
  updateCancellationPanel();
}

function validateLookup() {
  clearLookupErrors();
  const bookingId = document.querySelector('#lookup-booking-id').value.trim().toUpperCase();
  const phone = document.querySelector('#lookup-phone').value.replace(/\s+/g, '');
  let firstInvalid = null;

  if (!/^KHB-\d{4}-\d{5,}$/.test(bookingId)) {
    setFieldError('booking-id', 'Enter a booking ID such as KHB-2026-00042.');
    firstInvalid = document.querySelector('#lookup-booking-id');
  }
  if (!isValidPhone(phone)) {
    setFieldError('phone', 'Enter the same valid 10-digit Indian mobile number used for the booking.');
    firstInvalid ||= document.querySelector('#lookup-phone');
  }
  if (firstInvalid) {
    firstInvalid.focus();
    return null;
  }

  return { bookingId, phone };
}

async function submitLookup(event) {
  event.preventDefault();
  const values = validateLookup();
  if (!values) return;

  const form = event.currentTarget;
  const button = form.querySelector('[type="submit"]');
  const summary = document.querySelector('#lookup-error');
  const resultPanel = document.querySelector('#lookup-result');
  const cancellationPanel = document.querySelector('#cancellation-panel');
  button.disabled = true;
  button.classList.add('is-loading');
  button.setAttribute('aria-busy', 'true');
  summary.hidden = true;
  resultPanel.hidden = true;
  cancellationPanel.hidden = true;

  try {
    if (!state.csrfToken) state.csrfToken = await getCsrfToken();
    const response = await fetch('/api/bookings/lookup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ ...values, csrfToken: state.csrfToken })
    });
    const data = await response.json();
    if (!response.ok) {
      if (response.status === 403) state.csrfToken = '';
      if (data.fields?.bookingId) setFieldError('booking-id', data.fields.bookingId);
      if (data.fields?.phone) setFieldError('phone', data.fields.phone);
      throw new Error(data.error || 'We could not find a booking with those details.');
    }

    state.phone = values.phone;
    showBooking(data.booking);
    showLookupMessage('Booking found. Check the latest status below.', 'success');
    resultPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) {
    console.error('Booking lookup failed:', error);
    summary.textContent = error.message || 'We could not look up the booking. Please try again.';
    summary.hidden = false;
    summary.focus();
  } finally {
    button.disabled = false;
    button.classList.remove('is-loading');
    button.removeAttribute('aria-busy');
  }
}

async function submitCancellation() {
  if (!state.booking || state.submittingCancellation) return;
  const error = document.querySelector('#cancellation-confirm-error');
  error.hidden = true;
  const button = document.querySelector('#confirm-cancellation');
  state.submittingCancellation = true;
  button.disabled = true;
  button.classList.add('is-loading');
  button.setAttribute('aria-busy', 'true');

  try {
    if (!state.csrfToken) state.csrfToken = await getCsrfToken();
    const note = document.querySelector('#cancellation-note').value.trim();
    const response = await fetch(`/api/bookings/${encodeURIComponent(state.booking.bookingId)}/cancellation`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ phone: state.phone, note, csrfToken: state.csrfToken })
    });
    const data = await response.json();
    if (!response.ok) {
      if (response.status === 403) state.csrfToken = '';
      throw new Error(data.error || 'We could not send your cancellation request. Please try again.');
    }
    document.querySelector('#cancellation-confirm-dialog').close();
    document.querySelector('#cancellation-note').value = '';
    showBooking(data.booking);
    showLookupMessage(data.message, 'success');
    document.querySelector('#lookup-result').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (requestError) {
    console.error('Cancellation request failed:', requestError);
    error.textContent = requestError.message || 'We could not send your request. Please try again.';
    error.hidden = false;
    error.focus();
  } finally {
    state.submittingCancellation = false;
    button.disabled = false;
    button.classList.remove('is-loading');
    button.removeAttribute('aria-busy');
  }
}

function initializeBookingLookup() {
  const form = document.querySelector('#lookup-form');
  form.addEventListener('submit', submitLookup);
  form.addEventListener('input', (event) => {
    if (event.target.name === 'bookingId') {
      event.target.removeAttribute('aria-invalid');
      document.querySelector('#error-lookup-id').textContent = '';
    }
    if (event.target.name === 'phone') {
      event.target.removeAttribute('aria-invalid');
      document.querySelector('#error-lookup-phone').textContent = '';
    }
    document.querySelector('#lookup-error').hidden = true;
  });

  document.querySelector('#open-cancellation-confirmation').addEventListener('click', () => {
    document.querySelector('#cancellation-error').hidden = true;
    const dialog = document.querySelector('#cancellation-confirm-dialog');
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else {
      const error = document.querySelector('#cancellation-error');
      error.textContent = 'This browser cannot open the secure confirmation. Update your browser and try again.';
      error.hidden = false;
      error.focus();
    }
  });
  document.querySelector('#cancel-cancellation-confirm').addEventListener('click', () => {
    document.querySelector('#cancellation-confirm-dialog').close();
    document.querySelector('#open-cancellation-confirmation').focus();
  });
  document.querySelector('#confirm-cancellation').addEventListener('click', submitCancellation);
  document.addEventListener('click', (event) => {
    if (!event.target.closest('[data-print-receipt]')) return;
    document.body.classList.add('printing-receipt');
    window.print();
  });
  window.addEventListener('afterprint', () => document.body.classList.remove('printing-receipt'));

  getCsrfToken()
    .then((token) => { state.csrfToken = token; })
    .catch((error) => {
      console.error('Booking lookup security token could not be loaded:', error);
      showLookupMessage('The secure lookup form could not be loaded. Refresh this page to try again.', 'error');
    });
}

document.addEventListener('DOMContentLoaded', initializeBookingLookup, { once: true });
