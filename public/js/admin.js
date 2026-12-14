import { escapeHtml, getCsrfToken } from './common.js';

const state = {
  csrfToken: '',
  halls: [],
  confirmAction: null,
  activeTab: 'overview',
  loadedTabs: new Set(),
  bookingPage: 1,
  bookingPageSize: 50
};

const STATUS_OPTIONS = ['Pending', 'Approved', 'Rejected', 'Cancelled', 'Completed'];
const ALLOWED_NEXT_STATUS = {
  Pending: ['Approved', 'Rejected', 'Cancelled'],
  Approved: ['Cancelled', 'Completed'],
  Rejected: [],
  Cancelled: [],
  Completed: []
};

function showStatus(target, message, type = 'error') {
  const element = typeof target === 'string' ? document.querySelector(target) : target;
  element.textContent = message;
  element.className = `form-status is-${type}`;
  element.hidden = !message;
}

function showFormError(target, message) {
  const element = typeof target === 'string' ? document.querySelector(target) : target;
  element.textContent = message;
  element.hidden = !message;
  if (message) element.focus();
}

function setGlobalMessage(message, type = 'error') {
  showStatus('#admin-global-status', message, type);
}

function escapeAttribute(value) {
  return escapeHtml(value).replace(/`/g, '&#96;');
}

function formatDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
  if (!match) return value || 'Date not provided';
  return new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium' })
    .format(new Date(`${value}T00:00:00`));
}

function formatMoney(paise) {
  if (!Number.isSafeInteger(paise) || paise < 0) return 'Price not listed';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2
  }).format(paise / 100);
}

function emptyMessage(message) {
  return `<p class="admin-empty">${escapeHtml(message)}</p>`;
}

async function requestJson(path, { method = 'GET', body, headers = {} } = {}) {
  const requestHeaders = { Accept: 'application/json', ...headers };
  const options = { method, headers: requestHeaders, cache: 'no-store' };
  if (body !== undefined) {
    if (!state.csrfToken) state.csrfToken = await getCsrfToken();
    requestHeaders['Content-Type'] = 'application/json';
    options.body = JSON.stringify({ ...body, csrfToken: state.csrfToken });
  }
  const response = await fetch(path, options);
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) {
    window.location.replace('/admin-login.html');
    throw new Error('Your admin session ended. Please sign in again.');
  }
  if (!response.ok) {
    if (response.status === 403) state.csrfToken = '';
    const requestError = new Error(data.error || `The request could not be completed (${response.status}).`);
    requestError.fields = data.fields || null;
    throw requestError;
  }
  return data;
}

function queryStringFromForm(form) {
  const params = new URLSearchParams();
  for (const [key, value] of new FormData(form)) {
    const text = String(value).trim();
    if (text) params.set(key, text);
  }
  return params.toString();
}

function toggleLoading(button, loading) {
  button.disabled = loading;
  button.classList.toggle('is-loading', loading);
  button.setAttribute('aria-busy', String(loading));
}

function renderDashboard(data) {
  document.querySelector('#admin-welcome-copy').textContent =
    `Today is ${formatDate(data.today)}. You have ${data.pendingCancellations} cancellation request${data.pendingCancellations === 1 ? '' : 's'} awaiting review.`;
  document.querySelector('#admin-stats').innerHTML = [
    ['Bookings this month', data.monthlyStats.total],
    ['Pending requests', data.monthlyStats.pending],
    ['Approved this month', data.monthlyStats.approved],
    ['Completed this month', data.monthlyStats.completed]
  ].map(([label, value]) => `<article class="admin-stat-card"><strong>${Number(value).toLocaleString('en-IN')}</strong><span>${escapeHtml(label)}</span></article>`).join('');

  document.querySelector('#today-events').innerHTML = data.todayEvents.length
    ? data.todayEvents.map((event) => `
      <article class="admin-list-card">
        <div class="admin-card-heading"><div><h4>${escapeHtml(event.hallName)}</h4><p>${escapeHtml(event.city)} · ${escapeHtml(event.slot)}</p></div><span class="admin-request-state">${escapeHtml(event.status)}</span></div>
        <p class="admin-card-meta"><span>${escapeHtml(event.customerName)}</span><span>${escapeHtml(event.customerPhone)}</span><span>${escapeHtml(event.eventType)} · ${Number(event.expectedGuests).toLocaleString('en-IN')} guests</span></p>
        <p class="admin-card-meta"><span>${escapeHtml(event.bookingId)}</span></p>
      </article>
    `).join('')
    : emptyMessage('No pending or approved events are scheduled for today.');

  document.querySelector('#pending-bookings').innerHTML = data.pendingBookings.length
    ? data.pendingBookings.map((booking) => `
      <article class="admin-list-card">
        <div class="admin-card-heading"><div><h4>${escapeHtml(booking.customerName)}</h4><p>${escapeHtml(booking.hallName)} · ${escapeHtml(booking.city)}</p></div><span class="admin-request-state">Pending</span></div>
        <p class="admin-card-meta"><span>${escapeHtml(formatDate(booking.bookingDate))}</span><span>${escapeHtml(booking.slot)}</span><span>${escapeHtml(booking.bookingId)}</span></p>
      </article>
    `).join('')
    : emptyMessage('There are no booking requests waiting for review.');
}

async function loadDashboard() {
  try {
    const data = await requestJson('/api/admin/dashboard');
    renderDashboard(data);
    state.loadedTabs.add('overview');
  } catch (error) {
    console.error('Could not load the admin dashboard:', error);
    setGlobalMessage(error.message);
  }
}

function renderBooking(booking) {
  const nextStatuses = ALLOWED_NEXT_STATUS[booking.status] || [];
  const allowedStatuses = [booking.status, ...nextStatuses];
  const options = STATUS_OPTIONS.filter((status) => allowedStatuses.includes(status)).map((status) =>
    `<option value="${status}" ${status === booking.status ? 'selected' : ''}>${status}</option>`
  ).join('');
  const statusOptions = nextStatuses.length
    ? options
    : `<option value="${booking.status}" selected>${booking.status}</option>`;
  const cancellation = booking.cancellationRequest
    ? `<p class="admin-card-note"><strong>Cancellation request: ${escapeHtml(booking.cancellationRequest.status)}.</strong>${booking.cancellationRequest.customerNote ? ` Visitor note: ${escapeHtml(booking.cancellationRequest.customerNote)}` : ''}${booking.cancellationRequest.reviewNote ? ` Hall response: ${escapeHtml(booking.cancellationRequest.reviewNote)}` : ''}</p>`
    : '';
  const bookingNote = booking.statusNote
    ? `<p class="admin-card-note"><strong>Current note:</strong> ${escapeHtml(booking.statusNote)}</p>`
    : '';
  const specialRequests = booking.specialRequests
    ? `<p class="admin-card-note"><strong>Special requests:</strong> ${escapeHtml(booking.specialRequests)}</p>`
    : '';
  const email = booking.customerEmail
    ? `<a href="mailto:${escapeAttribute(booking.customerEmail)}">${escapeHtml(booking.customerEmail)}</a>`
    : 'No email provided';
  const price = booking.totalPricePaise === null ? 'Confirm price with the hall office' : formatMoney(booking.totalPricePaise);
  const utm = booking.utm && (booking.utm.source || booking.utm.medium || booking.utm.campaign)
    ? `<details><summary>Campaign tracking</summary><p>${escapeHtml([booking.utm.source, booking.utm.medium, booking.utm.campaign].filter(Boolean).join(' · '))}</p></details>`
    : '';

  return `
    <article class="admin-list-card" data-booking-card="${escapeAttribute(booking.bookingId)}">
      <div class="admin-card-heading"><div><h3>${escapeHtml(booking.customerName)} · ${escapeHtml(booking.bookingId)}</h3><p>${escapeHtml(booking.hallName)} · ${escapeHtml(booking.city)}</p></div><span class="admin-request-state">${escapeHtml(booking.status)}</span></div>
      <p class="admin-card-meta"><span>${escapeHtml(formatDate(booking.bookingDate))}</span><span>${escapeHtml(booking.slot)}</span><span>${escapeHtml(booking.eventType)}</span><span>${Number(booking.expectedGuests).toLocaleString('en-IN')} guests</span><span>${escapeHtml(price)}</span></p>
      <p class="admin-card-meta"><a href="tel:${escapeAttribute(booking.customerPhone)}">${escapeHtml(booking.customerPhone)}</a><span>${email}</span></p>
      ${bookingNote}${cancellation}${specialRequests}
      <form class="admin-card-form" data-booking-update="${escapeAttribute(booking.bookingId)}">
        <div class="field"><label for="status-${escapeAttribute(booking.bookingId)}">Booking status</label><select id="status-${escapeAttribute(booking.bookingId)}" name="status">${statusOptions}</select></div>
        <div class="field"><label for="note-${escapeAttribute(booking.bookingId)}">Note visible to the customer</label><textarea id="note-${escapeAttribute(booking.bookingId)}" name="note" rows="2" maxlength="1000" placeholder="Required when rejecting or cancelling">${escapeHtml(booking.statusNote || '')}</textarea></div>
        ${nextStatuses.length ? '<button class="button button-primary" type="submit">Save status</button>' : '<span class="field-hint">This booking status is final.</span>'}
      </form>
      <div class="admin-card-actions">
        <label class="admin-advance-toggle"><input type="checkbox" data-advance-booking="${escapeAttribute(booking.bookingId)}" ${booking.advanceReceived ? 'checked' : ''}> Advance received</label>
      </div>
      <details data-audit-for="${escapeAttribute(booking.bookingId)}"><summary>Booking status history</summary><div class="admin-audit-list" aria-live="polite">Open to view recorded changes.</div></details>
      ${utm}
    </article>
  `;
}

async function loadBookings() {
  const form = document.querySelector('#booking-filter-form');
  const filters = queryStringFromForm(form);
  const params = new URLSearchParams(filters);
  params.set('page', String(state.bookingPage));
  params.set('limit', String(state.bookingPageSize));
  const query = params.toString();
  const records = document.querySelector('#booking-records');
  showStatus('#booking-record-status', 'Loading booking records…', 'info');
  try {
    const data = await requestJson(`/api/admin/bookings${query ? `?${query}` : ''}`);
    records.innerHTML = data.bookings.length
      ? data.bookings.map(renderBooking).join('')
      : emptyMessage('No booking records match these filters.');
    const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
    const pagination = document.querySelector('#booking-pagination');
    pagination.hidden = pages < 2;
    document.querySelector('#booking-page-summary').textContent =
      `Page ${data.page} of ${pages} · ${Number(data.total).toLocaleString('en-IN')} records`;
    document.querySelector('#booking-page-previous').disabled = data.page <= 1;
    document.querySelector('#booking-page-next').disabled = data.page >= pages;
    showStatus('#booking-record-status', `${data.bookings.length} booking record${data.bookings.length === 1 ? '' : 's'} shown on this page.`, 'success');
    state.loadedTabs.add('bookings');
    const exportLink = document.querySelector('#export-bookings');
    exportLink.href = `/api/admin/bookings/export.csv${filters ? `?${filters}` : ''}`;
  } catch (error) {
    console.error('Could not load booking records:', error);
    showStatus('#booking-record-status', error.message);
  }
}

function openConfirmation({ title, message, confirmLabel, action, returnFocus }) {
  const dialog = document.querySelector('#admin-confirm-dialog');
  if (typeof dialog.showModal !== 'function') {
    setGlobalMessage('This browser cannot open the secure confirmation. Update your browser and try again.');
    return;
  }
  document.querySelector('#admin-confirm-title').textContent = title;
  document.querySelector('#admin-confirm-message').textContent = message;
  document.querySelector('#accept-admin-confirm').textContent = confirmLabel || 'Confirm';
  document.querySelector('#admin-confirm-error').hidden = true;
  state.confirmAction = action;
  state.confirmReturnFocus = returnFocus || document.activeElement;
  dialog.showModal();
  document.querySelector('#cancel-admin-confirm').focus();
}

async function changeBookingStatus(form) {
  const bookingId = form.dataset.bookingUpdate;
  const status = form.elements.status.value;
  const note = form.elements.note.value.trim();
  const card = form.closest('[data-booking-card]');
  const currentStatus = card.querySelector('.admin-request-state').textContent;
  if (status === currentStatus) {
    setGlobalMessage('Choose a different booking status before saving.', 'info');
    return;
  }
  if (['Rejected', 'Cancelled'].includes(status) && note.length < 2) {
    form.elements.note.setAttribute('aria-invalid', 'true');
    form.elements.note.focus();
    setGlobalMessage(`Add a short customer-facing note before changing this booking to ${status.toLowerCase()}.`);
    return;
  }
  const performUpdate = async () => {
    await requestJson(`/api/admin/bookings/${encodeURIComponent(bookingId)}/status`, {
      method: 'PATCH',
      body: { status, note }
    });
    setGlobalMessage(`Booking ${bookingId} is now ${status.toLowerCase()}.`, 'success');
    await loadBookings();
    await loadDashboard();
    if (state.loadedTabs.has('cancellations')) await loadCancellations();
  };
  if (['Rejected', 'Cancelled'].includes(status)) {
    openConfirmation({
      title: `${status} this booking?`,
      message: `This changes the booking status to ${status}. The customer will see your note: “${note}”`,
      confirmLabel: `Confirm ${status.toLowerCase()}`,
      action: performUpdate,
      returnFocus: form.querySelector('[type="submit"]')
    });
  } else {
    try {
      await performUpdate();
    } catch (error) {
      console.error('Could not change the booking status:', error);
      setGlobalMessage(error.message);
    }
  }
}

async function loadAudit(details) {
  const bookingId = details.dataset.auditFor;
  const list = details.querySelector('.admin-audit-list');
  list.textContent = 'Loading history…';
  try {
    const data = await requestJson(`/api/admin/audit-log?bookingId=${encodeURIComponent(bookingId)}`);
    list.innerHTML = data.entries.length
      ? `<ol>${data.entries.map((entry) => `<li><strong>${escapeHtml(entry.previousStatus || 'New request')} → ${escapeHtml(entry.newStatus)}</strong><span>${escapeHtml(entry.changedAt)}${entry.changedBy ? ` · ${escapeHtml(entry.changedBy)}` : ' · Customer request'}</span>${entry.note ? `<p>${escapeHtml(entry.note)}</p>` : ''}</li>`).join('')}</ol>`
      : '<p>No status changes have been recorded.</p>';
  } catch (error) {
    console.error('Could not load the booking audit history:', error);
    list.textContent = error.message;
  }
}

async function loadCancellations() {
  const container = document.querySelector('#cancellation-records');
  container.innerHTML = emptyMessage('Loading cancellation requests…');
  try {
    const data = await requestJson('/api/admin/cancellations');
    container.innerHTML = data.cancellations.length
      ? data.cancellations.map((item) => `
        <article class="admin-list-card" data-cancellation-card="${Number(item.id)}">
          <div class="admin-card-heading"><div><h3>${escapeHtml(item.customerName)} · ${escapeHtml(item.bookingId)}</h3><p>${escapeHtml(item.hallName)} · ${escapeHtml(formatDate(item.bookingDate))} · ${escapeHtml(item.slot)}</p></div><span class="admin-request-state">${escapeHtml(item.status)}</span></div>
          <p class="admin-card-meta"><span>Booking status: ${escapeHtml(item.bookingStatus)}</span><a href="tel:${escapeAttribute(item.customerPhone)}">${escapeHtml(item.customerPhone)}</a><span>Requested ${escapeHtml(item.createdAt)}</span></p>
          ${item.customerNote ? `<p class="admin-card-note"><strong>Visitor note:</strong> ${escapeHtml(item.customerNote)}</p>` : ''}
          ${item.reviewNote ? `<p class="admin-card-note"><strong>Hall response:</strong> ${escapeHtml(item.reviewNote)}</p>` : ''}
          ${item.status === 'Requested' ? `<div class="field"><label for="cancellation-note-${Number(item.id)}">Note for the customer</label><textarea id="cancellation-note-${Number(item.id)}" data-cancellation-note="${Number(item.id)}" rows="2" maxlength="1000" required></textarea></div><div class="admin-card-actions"><button class="button button-primary" type="button" data-review-cancellation="${Number(item.id)}" data-decision="Accepted">Accept and cancel</button><button class="button button-outline" type="button" data-review-cancellation="${Number(item.id)}" data-decision="Declined">Decline request</button></div>` : ''}
        </article>
      `).join('')
      : emptyMessage('There are no cancellation requests waiting for review.');
    state.loadedTabs.add('cancellations');
  } catch (error) {
    console.error('Could not load cancellation requests:', error);
    container.innerHTML = emptyMessage(error.message);
  }
}

async function reviewCancellation(button) {
  const id = button.dataset.reviewCancellation;
  const decision = button.dataset.decision;
  const noteField = [...document.querySelectorAll('[data-cancellation-note]')]
    .find((field) => field.dataset.cancellationNote === id);
  const note = noteField?.value.trim() || '';
  if (note.length < 2) {
    noteField?.setAttribute('aria-invalid', 'true');
    noteField?.focus();
    setGlobalMessage('Add a short note for the customer before reviewing this request.');
    return;
  }
  const performReview = async () => {
    await requestJson(`/api/admin/cancellations/${encodeURIComponent(id)}/review`, {
      method: 'POST',
      body: { decision, note }
    });
    setGlobalMessage(decision === 'Accepted'
      ? 'Cancellation accepted; the booking is now cancelled.'
      : 'Cancellation request declined; the booking status remains unchanged.', 'success');
    await loadCancellations();
    await loadBookings();
    await loadDashboard();
  };
  openConfirmation({
    title: decision === 'Accepted' ? 'Accept cancellation?' : 'Decline cancellation?',
    message: decision === 'Accepted'
      ? `The booking will be cancelled. The customer will see: “${note}”`
      : `The booking status will remain unchanged. The customer will see: “${note}”`,
    confirmLabel: decision === 'Accepted' ? 'Accept and cancel' : 'Decline request',
    action: performReview,
    returnFocus: button
  });
}

function fillHallForm(hall = null) {
  const form = document.querySelector('#hall-form');
  form.reset();
  form.elements.hallId.value = hall?.id || '';
  form.elements.name.value = hall?.name || '';
  form.elements.city.value = hall?.city || '';
  form.elements.slug.value = hall?.slug || '';
  form.elements.address.value = hall?.address || '';
  form.elements.capacity.value = hall?.capacity ?? '';
  form.elements.pricePerSlotRupees.value = hall?.pricePerSlotRupees ?? '';
  form.elements.facilities.value = hall?.facilities?.join(', ') || '';
  form.elements.history.value = hall?.history || '';
  form.elements.contactPhone.value = hall?.contactPhone || '';
  form.elements.contactEmail.value = hall?.contactEmail || '';
  form.elements.imageCredit.value = hall?.imageCredit || '';
  form.elements.imageLicense.value = hall?.imageLicense || '';
  document.querySelector('#hall-form-title').textContent = hall ? `Edit ${hall.name}` : 'Add a hall';
  document.querySelector('#hall-image-upload-field').hidden = !hall;
  document.querySelector('#cancel-hall-edit').hidden = !hall;
  document.querySelector('#hall-image-file').value = '';
  document.querySelector('#hall-image-list').innerHTML = (hall?.imagePaths || [])
    .map((path) => `<img src="${escapeAttribute(path)}" alt="Hall image" loading="lazy">`).join('');
  showStatus('#hall-form-status', '');
  showFormError('#hall-form-error', '');
}

function renderHall(hall) {
  const image = hall.imagePaths?.[0] || '/images/halls/hall-placeholder.svg';
  return `
    <article class="admin-list-card ${hall.active ? '' : 'admin-hall-card-inactive'}" data-hall-card="${escapeAttribute(hall.id)}">
      <div class="admin-card-heading"><div class="admin-panel-heading"><img class="admin-hall-image" src="${escapeAttribute(image)}" alt="" loading="lazy"><div><h3>${escapeHtml(hall.name)}</h3><p>${escapeHtml(hall.city)} · ${hall.active ? 'Public listing' : 'Removed from public listings'}</p></div></div><span class="admin-request-state">${hall.active ? 'Active' : 'Inactive'}</span></div>
      <p class="admin-card-meta"><span>${hall.capacity ? `${Number(hall.capacity).toLocaleString('en-IN')} guests` : 'Capacity not listed'}</span><span>${hall.pricePerSlotRupees === null ? 'Price not listed' : `${formatMoney(Math.round(hall.pricePerSlotRupees * 100))} per slot`}</span></p>
      <div class="admin-card-actions">
        <button class="button button-outline" type="button" data-edit-hall="${escapeAttribute(hall.id)}" ${hall.active ? '' : 'disabled'}>Edit</button>
        ${hall.active ? `<button class="button button-outline" type="button" data-remove-hall="${escapeAttribute(hall.id)}">Remove listing</button>` : ''}
      </div>
    </article>
  `;
}

async function loadHalls() {
  try {
    const data = await requestJson('/api/admin/halls');
    state.halls = data.halls;
    document.querySelector('#hall-records').innerHTML = state.halls.length
      ? state.halls.map(renderHall).join('')
      : emptyMessage('No hall records have been added.');
    const options = state.halls.filter((hall) => hall.active)
      .map((hall) => `<option value="${escapeAttribute(hall.id)}">${escapeHtml(hall.name)} · ${escapeHtml(hall.city)}</option>`).join('');
    document.querySelector('#filter-booking-hall').innerHTML = `<option value="">All halls</option>${options}`;
    document.querySelector('#maintenance-hall').innerHTML = `<option value="">Choose a hall</option>${options}`;
    state.loadedTabs.add('halls');
  } catch (error) {
    console.error('Could not load hall records:', error);
    document.querySelector('#hall-records').innerHTML = emptyMessage(error.message);
  }
}

function hallInputFromForm(form) {
  const fields = new FormData(form);
  return {
    name: String(fields.get('name') || '').trim(),
    city: String(fields.get('city') || '').trim(),
    slug: String(fields.get('slug') || '').trim(),
    address: String(fields.get('address') || '').trim(),
    capacity: String(fields.get('capacity') || '').trim(),
    pricePerSlotRupees: String(fields.get('pricePerSlotRupees') || '').trim(),
    facilities: String(fields.get('facilities') || '').split(',').map((item) => item.trim()).filter(Boolean),
    history: String(fields.get('history') || '').trim(),
    contactPhone: String(fields.get('contactPhone') || '').trim(),
    contactEmail: String(fields.get('contactEmail') || '').trim(),
    imageCredit: String(fields.get('imageCredit') || '').trim(),
    imageLicense: String(fields.get('imageLicense') || '').trim()
  };
}

async function saveHall(event) {
  event.preventDefault();
  const form = event.currentTarget;
  if (!form.reportValidity()) return;
  showStatus('#hall-form-status', '');
  showFormError('#hall-form-error', '');
  const hallId = form.elements.hallId.value;
  const button = form.querySelector('[type="submit"]');
  toggleLoading(button, true);
  try {
    const data = await requestJson(hallId ? `/api/admin/halls/${encodeURIComponent(hallId)}` : '/api/admin/halls', {
      method: hallId ? 'PUT' : 'POST',
      body: hallInputFromForm(form)
    });
    showStatus('#hall-form-status', hallId ? 'Hall details saved.' : 'Hall added.', 'success');
    if (!hallId) fillHallForm(data.hall);
    await loadHalls();
  } catch (error) {
    console.error('Could not save hall:', error);
    showStatus('#hall-form-status', error.message);
    showApiFieldErrors(form, error, '#hall-form-error');
  } finally {
    toggleLoading(button, false);
  }
}

function confirmHallRemoval(button) {
  const hall = state.halls.find((item) => item.id === button.dataset.removeHall);
  if (!hall) return;
  openConfirmation({
    title: 'Remove this hall listing?',
    message: `${hall.name} will be hidden from public listings. Existing booking records will be preserved.`,
    confirmLabel: 'Remove listing',
    action: async () => {
      await requestJson(`/api/admin/halls/${encodeURIComponent(hall.id)}`, { method: 'DELETE', body: {} });
      setGlobalMessage(`${hall.name} was removed from public listings.`, 'success');
      fillHallForm();
      await loadHalls();
    },
    returnFocus: button
  });
}

async function uploadHallImage() {
  const hallId = document.querySelector('#hall-form').elements.hallId.value;
  const input = document.querySelector('#hall-image-file');
  const file = input.files[0];
  const button = document.querySelector('#upload-hall-image');
  if (!hallId || !file) {
    showStatus('#hall-form-status', 'Choose an image and save the hall before uploading.');
    return;
  }
  toggleLoading(button, true);
  try {
    if (!state.csrfToken) state.csrfToken = await getCsrfToken();
    const response = await fetch(`/api/admin/halls/${encodeURIComponent(hallId)}/images`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': file.type,
        'X-CSRF-Token': state.csrfToken
      },
      body: file
    });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) {
      window.location.replace('/admin-login.html');
      throw new Error('Your admin session ended. Please sign in again.');
    }
    if (!response.ok) {
      if (response.status === 403) state.csrfToken = '';
      throw new Error(data.error || 'The image could not be uploaded.');
    }
    input.value = '';
    showStatus('#hall-form-status', 'Image uploaded. Confirm that you have permission to publish it.', 'success');
    await loadHalls();
    const updatedHall = state.halls.find((item) => item.id === hallId);
    if (updatedHall) fillHallForm(updatedHall);
  } catch (error) {
    console.error('Could not upload the hall image:', error);
    showStatus('#hall-form-status', error.message);
  } finally {
    toggleLoading(button, false);
  }
}

async function loadMaintenance() {
  const month = document.querySelector('#maintenance-month').value;
  const container = document.querySelector('#maintenance-records');
  try {
    const data = await requestJson(`/api/admin/maintenance?month=${encodeURIComponent(month)}`);
    container.innerHTML = data.maintenance.length
      ? data.maintenance.map((item) => `
        <article class="admin-list-card">
          <div class="admin-card-heading"><div><h4>${escapeHtml(item.hallName)} · ${escapeHtml(item.city)}</h4><p>${escapeHtml(formatDate(item.startDate))} – ${escapeHtml(formatDate(item.endDate))}</p></div><span class="admin-request-state">Unavailable</span></div>
          <p>${escapeHtml(item.reason)}</p>
          <div class="admin-card-actions"><button class="button button-outline" type="button" data-remove-maintenance="${Number(item.id)}">Remove block</button></div>
        </article>
      `).join('')
      : emptyMessage('No maintenance periods overlap this month.');
    state.loadedTabs.add('maintenance');
  } catch (error) {
    console.error('Could not load maintenance dates:', error);
    container.innerHTML = emptyMessage(error.message);
  }
}

async function saveMaintenance(event) {
  event.preventDefault();
  const form = event.currentTarget;
  if (!form.reportValidity()) return;
  showStatus('#maintenance-form-status', '');
  showFormError('#maintenance-form-error', '');
  const button = form.querySelector('[type="submit"]');
  toggleLoading(button, true);
  try {
    await requestJson('/api/admin/maintenance', {
      method: 'POST',
      body: {
        hallId: form.elements.hallId.value,
        startDate: form.elements.startDate.value,
        endDate: form.elements.endDate.value,
        reason: form.elements.reason.value.trim()
      }
    });
    form.reset();
    showStatus('#maintenance-form-status', 'Maintenance dates are blocked. The public calendar will show them as unavailable.', 'success');
    await loadMaintenance();
    if (state.loadedTabs.has('availability')) await loadAvailability();
  } catch (error) {
    console.error('Could not schedule maintenance:', error);
    showStatus('#maintenance-form-status', error.message);
    showApiFieldErrors(form, error, '#maintenance-form-error');
  } finally {
    toggleLoading(button, false);
  }
}

function confirmMaintenanceRemoval(button) {
  const id = button.dataset.removeMaintenance;
  openConfirmation({
    title: 'Remove this maintenance block?',
    message: 'Visitors will be able to request this date again if no booking occupies it.',
    confirmLabel: 'Remove block',
    action: async () => {
      await requestJson(`/api/admin/maintenance/${encodeURIComponent(id)}`, { method: 'DELETE', body: {} });
      setGlobalMessage('Maintenance block removed.', 'success');
      await loadMaintenance();
      if (state.loadedTabs.has('availability')) await loadAvailability();
    },
    returnFocus: button
  });
}

async function loadAvailability() {
  const month = document.querySelector('#availability-month').value;
  const table = document.querySelector('#availability-table');
  table.innerHTML = '<caption>Loading hall availability…</caption>';
  try {
    const data = await requestJson(`/api/admin/availability?month=${encodeURIComponent(month)}`);
    const headings = data.days.map((day) => `<th scope="col"><time datetime="${escapeAttribute(day.date)}">${Number(day.date.slice(-2))}</time></th>`).join('');
    const rows = data.halls.map((hall) => `
      <tr><th scope="row">${escapeHtml(hall.name)}<span class="admin-calendar-city">${escapeHtml(hall.city)}</span></th>
      ${data.days.map((day) => {
        const status = day.entries[hall.id].status;
        const label = {
          available: 'Available',
          partial: 'Partly booked',
          booked: 'Booked',
          maintenance: 'Maintenance'
        }[status];
        const marker = { available: 'A', partial: 'P', booked: 'B', maintenance: 'M' }[status];
        return `<td class="status-${status}" aria-label="${escapeAttribute(`${hall.name}, ${day.date}: ${label}`)}" title="${escapeAttribute(`${day.date}: ${label}`)}">${marker}</td>`;
      }).join('')}</tr>
    `).join('');
    table.innerHTML = `<caption class="sr-only">${escapeHtml(month)} availability across active halls. A is available, P is partly booked, B is booked and M is maintenance.</caption><thead><tr><th scope="col">Hall / date</th>${headings}</tr></thead><tbody>${rows || `<tr><td colspan="${data.days.length + 1}">No active halls are listed.</td></tr>`}</tbody>`;
    state.loadedTabs.add('availability');
  } catch (error) {
    console.error('Could not load the availability overview:', error);
    table.innerHTML = `<caption>${escapeHtml(error.message)}</caption>`;
  }
}

async function loadSettings() {
  try {
    const data = await requestJson('/api/admin/settings');
    document.querySelector('#payment-note').value = data.paymentNote;
    state.loadedTabs.add('settings');
  } catch (error) {
    console.error('Could not load site settings:', error);
    showStatus('#payment-note-status', error.message);
  }
}

async function savePaymentNote(event) {
  event.preventDefault();
  const form = event.currentTarget;
  if (!form.reportValidity()) return;
  showStatus('#payment-note-status', '');
  showFormError('#payment-note-error', '');
  const button = form.querySelector('[type="submit"]');
  toggleLoading(button, true);
  try {
    const data = await requestJson('/api/admin/settings/payment-note', {
      method: 'PATCH',
      body: { paymentNote: form.elements.paymentNote.value.trim() }
    });
    form.elements.paymentNote.value = data.paymentNote;
    showStatus('#payment-note-status', 'Payment instructions saved and will appear on new booking requests.', 'success');
  } catch (error) {
    console.error('Could not save payment instructions:', error);
    showStatus('#payment-note-status', error.message);
    showApiFieldErrors(form, error, '#payment-note-error');
  } finally {
    toggleLoading(button, false);
  }
}

async function saveAdminPassword(event) {
  event.preventDefault();
  const form = event.currentTarget;
  if (!form.reportValidity()) return;
  showStatus('#admin-password-status', '');
  showFormError('#admin-password-error', '');
  const newPassword = form.elements.newPassword.value;
  if (newPassword !== form.elements.confirmPassword.value) {
    form.elements.confirmPassword.setAttribute('aria-invalid', 'true');
    form.elements.confirmPassword.focus();
    showStatus('#admin-password-status', 'The new password and confirmation do not match.');
    return;
  }
  const button = form.querySelector('[type="submit"]');
  toggleLoading(button, true);
  try {
    const data = await requestJson('/api/admin/password', {
      method: 'PATCH',
      body: {
        currentPassword: form.elements.currentPassword.value,
        newPassword
      }
    });
    form.reset();
    showStatus('#admin-password-status', data.message, 'success');
  } catch (error) {
    console.error('Could not change the admin password:', error);
    showStatus('#admin-password-status', error.message);
    showApiFieldErrors(form, error, '#admin-password-error');
  } finally {
    toggleLoading(button, false);
  }
}

async function confirmAdminAction() {
  if (!state.confirmAction) return;
  const button = document.querySelector('#accept-admin-confirm');
  const error = document.querySelector('#admin-confirm-error');
  error.hidden = true;
  toggleLoading(button, true);
  try {
    await state.confirmAction();
    document.querySelector('#admin-confirm-dialog').close();
    state.confirmAction = null;
  } catch (actionError) {
    console.error('Confirmed admin action failed:', actionError);
    error.textContent = actionError.message || 'The change could not be saved.';
    error.hidden = false;
    error.focus();
  } finally {
    toggleLoading(button, false);
  }
}

function selectTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll('[data-admin-tab]').forEach((button) => {
    const selected = button.dataset.adminTab === tab;
    button.classList.toggle('is-active', selected);
    button.setAttribute('aria-selected', String(selected));
    button.tabIndex = selected ? 0 : -1;
  });
  document.querySelectorAll('[data-admin-panel]').forEach((panel) => {
    panel.hidden = panel.dataset.adminPanel !== tab;
  });
  const loaders = {
    bookings: loadBookings,
    cancellations: loadCancellations,
    halls: loadHalls,
    maintenance: loadMaintenance,
    availability: loadAvailability,
    settings: loadSettings
  };
  if (loaders[tab] && !state.loadedTabs.has(tab)) loaders[tab]();
}

async function showApiFieldErrors(form, error, summarySelector) {
  form.querySelectorAll('[data-admin-field-error]').forEach((message) => {
    const input = form.elements[message.dataset.fieldName];
    if (input?.getAttribute('aria-describedby') === message.id) input.removeAttribute('aria-describedby');
    input?.removeAttribute('aria-invalid');
    message.remove();
  });
  if (!error.fields) return;
  let firstInvalid = null;
  for (const [name, message] of Object.entries(error.fields)) {
    const input = form.elements[name];
    if (!input || typeof input.setAttribute !== 'function') continue;
    input.setAttribute('aria-invalid', 'true');
    const field = input.closest('.field');
    if (field) {
      const errorMessage = document.createElement('span');
      errorMessage.className = 'field-error';
      errorMessage.dataset.adminFieldError = '';
      errorMessage.dataset.fieldName = name;
      errorMessage.id = `admin-field-error-${name}`;
      errorMessage.textContent = message;
      field.append(errorMessage);
      input.setAttribute('aria-describedby', errorMessage.id);
    }
    firstInvalid ||= input;
  }
  if (firstInvalid) {
    const summary = document.querySelector(summarySelector);
    summary.textContent = error.message;
    summary.hidden = false;
    summary.focus();
  }
}

async function logout() {
  const button = document.querySelector('#admin-logout');
  toggleLoading(button, true);
  try {
    await requestJson('/api/admin/logout', { method: 'POST', body: {} });
    window.location.replace('/admin-login.html');
  } catch (error) {
    console.error('Could not sign out:', error);
    setGlobalMessage(error.message);
    toggleLoading(button, false);
  }
}

async function initializeAdmin() {
  try {
    const sessionData = await requestJson('/api/admin/session');
    if (!sessionData.authenticated) {
      window.location.replace('/admin-login.html');
      return;
    }
    document.querySelector('#admin-signed-in-as').textContent = `Signed in as ${sessionData.username}`;
    state.csrfToken = await getCsrfToken();
    await Promise.all([loadHalls(), loadDashboard()]);
  } catch (error) {
    console.error('Could not start the admin dashboard:', error);
    setGlobalMessage(error.message);
  }
}

function initializeTabs() {
  document.querySelectorAll('[data-admin-tab]').forEach((button) => {
    button.tabIndex = button.dataset.adminTab === state.activeTab ? 0 : -1;
    button.addEventListener('click', () => selectTab(button.dataset.adminTab));
    button.addEventListener('keydown', (event) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const tabs = [...document.querySelectorAll('[data-admin-tab]')];
      const currentIndex = tabs.indexOf(button);
      const nextIndex = event.key === 'Home' ? 0
        : event.key === 'End' ? tabs.length - 1
          : (currentIndex + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length;
      tabs[nextIndex].focus();
      selectTab(tabs[nextIndex].dataset.adminTab);
    });
  });
}

function initializeAdminEvents() {
  initializeTabs();
  document.querySelector('#admin-logout').addEventListener('click', logout);
  document.querySelector('#refresh-overview').addEventListener('click', loadDashboard);
  document.querySelector('#booking-filter-form').addEventListener('submit', (event) => {
    event.preventDefault();
    state.bookingPage = 1;
    loadBookings();
  });
  document.querySelector('#booking-filter-form').addEventListener('change', () => {
    state.bookingPage = 1;
    if (state.loadedTabs.has('bookings')) loadBookings();
  });
  document.querySelector('#booking-page-previous').addEventListener('click', () => {
    state.bookingPage = Math.max(1, state.bookingPage - 1);
    loadBookings();
  });
  document.querySelector('#booking-page-next').addEventListener('click', () => {
    state.bookingPage += 1;
    loadBookings();
  });
  document.querySelector('#hall-form').addEventListener('submit', saveHall);
  document.querySelector('#new-hall-button').addEventListener('click', () => {
    fillHallForm();
    document.querySelector('#hall-name').focus();
  });
  document.querySelector('#cancel-hall-edit').addEventListener('click', () => fillHallForm());
  document.querySelector('#upload-hall-image').addEventListener('click', uploadHallImage);
  document.querySelector('#maintenance-form').addEventListener('submit', saveMaintenance);
  document.querySelector('#maintenance-month').addEventListener('change', loadMaintenance);
  document.querySelector('#availability-month').addEventListener('change', loadAvailability);
  document.querySelector('#refresh-cancellations').addEventListener('click', loadCancellations);
  document.querySelector('#payment-note-form').addEventListener('submit', savePaymentNote);
  document.querySelector('#admin-password-form').addEventListener('submit', saveAdminPassword);
  document.querySelector('#admin-confirm-dialog').addEventListener('close', () => {
    const returnFocus = state.confirmReturnFocus;
    state.confirmAction = null;
    state.confirmReturnFocus = null;
    if (returnFocus?.isConnected) returnFocus.focus();
  });
  document.querySelector('#cancel-admin-confirm').addEventListener('click', () => {
    document.querySelector('#admin-confirm-dialog').close();
  });
  document.querySelector('#accept-admin-confirm').addEventListener('click', confirmAdminAction);

  document.addEventListener('submit', (event) => {
    if (event.target.matches('[data-booking-update]')) {
      event.preventDefault();
      changeBookingStatus(event.target).catch((error) => {
        console.error('Could not save the booking status:', error);
        setGlobalMessage(error.message);
      });
    }
  });
  document.addEventListener('change', (event) => {
    if (!event.target.matches('[data-advance-booking]')) return;
    const input = event.target;
    requestJson(`/api/admin/bookings/${encodeURIComponent(input.dataset.advanceBooking)}/advance`, {
      method: 'PATCH',
      body: { advanceReceived: input.checked }
    }).then(() => setGlobalMessage('Advance payment record updated.', 'success'))
      .catch((error) => {
        console.error('Could not update the advance payment record:', error);
        input.checked = !input.checked;
        setGlobalMessage(error.message);
      });
  });
  document.addEventListener('click', (event) => {
    const editButton = event.target.closest('[data-edit-hall]');
    if (editButton) {
      const hall = state.halls.find((item) => item.id === editButton.dataset.editHall);
      if (hall) {
        fillHallForm(hall);
        document.querySelector('#hall-name').focus();
      }
      return;
    }
    const removeButton = event.target.closest('[data-remove-hall]');
    if (removeButton) {
      confirmHallRemoval(removeButton);
      return;
    }
    const reviewButton = event.target.closest('[data-review-cancellation]');
    if (reviewButton) {
      reviewCancellation(reviewButton);
      return;
    }
    const maintenanceButton = event.target.closest('[data-remove-maintenance]');
    if (maintenanceButton) confirmMaintenanceRemoval(maintenanceButton);
  });
  document.addEventListener('toggle', (event) => {
    if (event.target.matches('details[data-audit-for]') && event.target.open) loadAudit(event.target);
  }, true);
  document.addEventListener('input', (event) => {
    const field = event.target.closest('.field');
    if (!field) return;
    event.target.removeAttribute('aria-invalid');
    field.querySelectorAll('[data-admin-field-error]').forEach((message) => {
      if (event.target.getAttribute('aria-describedby') === message.id) {
        event.target.removeAttribute('aria-describedby');
      }
      message.remove();
    });
  });
}

function initializeMonths() {
  const now = new Date();
  const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  document.querySelector('#maintenance-month').value = month;
  document.querySelector('#availability-month').value = month;
}

document.addEventListener('DOMContentLoaded', () => {
  initializeMonths();
  initializeAdminEvents();
  fillHallForm();
  initializeAdmin();
}, { once: true });
