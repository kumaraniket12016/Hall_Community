import { escapeHtml, getCsrfToken } from './common.js';

function statusClass(status) {
  return `booking-status-${String(status || '').toLowerCase().replace(/[^a-z]+/g, '-')}`;
}

function formatDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
  if (!match) return value || 'Not provided';
  return new Intl.DateTimeFormat('en-IN', { dateStyle: 'long' }).format(new Date(`${value}T00:00:00`));
}

function formatPrice(priceInPaise) {
  if (!Number.isSafeInteger(priceInPaise) || priceInPaise < 0) return 'Price not listed';
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })
    .format(priceInPaise / 100);
}

function renderBookings(bookings) {
  const container = document.getElementById('customer-bookings');
  if (!bookings.length) {
    container.innerHTML = `
      <article class="card customer-empty-state">
        <p class="eyebrow">No requests yet</p>
        <h2>Your booking requests will appear here</h2>
        <p>Choose a hall and submit a request. It will be listed with its latest approval status.</p>
        <a class="button button-primary" href="/halls.html">Explore halls</a>
      </article>
    `;
    return;
  }

  container.innerHTML = bookings.map((booking) => {
    const cancellation = booking.cancellationRequest;
    const cancellationText = cancellation
      ? cancellation.status === 'Requested'
        ? 'Cancellation request waiting for manager review'
        : `Cancellation request: ${escapeHtml(cancellation.status)}`
      : '';
    return `
      <article class="card customer-booking-card">
        <header class="customer-booking-header">
          <div><p class="eyebrow">${escapeHtml(booking.bookingId)}</p><h2>${escapeHtml(booking.hallName)}</h2><p>${escapeHtml(booking.city)}</p></div>
          <span class="booking-status ${statusClass(booking.status)}">${escapeHtml(booking.status)}</span>
        </header>
        <dl class="customer-booking-details">
          <div><dt>Event date</dt><dd>${escapeHtml(formatDate(booking.bookingDate))}</dd></div>
          <div><dt>Time</dt><dd>${escapeHtml(booking.slot)}</dd></div>
          <div><dt>Event</dt><dd>${escapeHtml(booking.eventType)}</dd></div>
          <div><dt>Guests</dt><dd>${escapeHtml(Number(booking.expectedGuests).toLocaleString('en-IN'))}</dd></div>
          <div><dt>Estimated total</dt><dd>${escapeHtml(formatPrice(booking.totalPricePaise))}</dd></div>
        </dl>
        ${booking.statusNote ? `<p class="lookup-status-note"><strong>Note from the hall:</strong> ${escapeHtml(booking.statusNote)}</p>` : ''}
        ${cancellationText ? `<p class="cancellation-state-note">${cancellationText}</p>` : ''}
        <a class="text-link" href="/booking-lookup.html">View or print booking receipt <span aria-hidden="true">→</span></a>
      </article>
    `;
  }).join('');
}

async function loadBookings() {
  const container = document.getElementById('customer-bookings');
  try {
    const response = await fetch('/api/customer/bookings', { headers: { Accept: 'application/json' } });
    if (response.status === 401) {
      window.location.replace('/customer-login.html');
      return;
    }
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'We could not load your bookings.');
    renderBookings(data.bookings);
  } catch (error) {
    console.error('Could not load customer bookings:', error);
    container.innerHTML = `<article class="card customer-empty-state"><h2>We could not load your bookings</h2><p>${escapeHtml(error.message)}</p><button class="button button-outline" type="button" id="retry-bookings">Try again</button></article>`;
    document.getElementById('retry-bookings')?.addEventListener('click', loadBookings);
  }
}

async function logout() {
  const button = document.getElementById('customer-logout');
  button.disabled = true;
  try {
    const csrfToken = await getCsrfToken();
    const response = await fetch('/api/customer/logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ csrfToken })
    });
    if (!response.ok) throw new Error('We could not sign you out.');
    window.location.replace('/customer-login.html');
  } catch (error) {
    alert(error.message);
    button.disabled = false;
  }
}

document.getElementById('customer-logout').addEventListener('click', logout);
loadBookings();
