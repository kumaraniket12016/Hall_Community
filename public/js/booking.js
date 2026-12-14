import { escapeHtml, getCsrfToken, trackingFields } from './common.js';
import { applySampleAvailabilityPattern } from './availability-pattern.js';

const state = {
  halls: [],
  hall: null,
  availability: null,
  month: '',
  selectedDate: '',
  step: 1,
  csrfToken: '',
  paymentNote: '',
  submitting: false,
  availabilityRequestId: 0
};

const fieldSelectors = {
  hallId: '#booking-hall',
  bookingDate: '#date-picker-panel',
  slot: 'input[name="slot"]:not(:disabled)',
  eventType: '#event-type',
  expectedGuests: '#guest-count',
  customerName: '#customer-name',
  customerPhone: '#customer-phone',
  customerEmail: '#customer-email',
  specialRequests: '#special-requests'
};

const fieldErrorIds = {
  hallId: 'error-hall',
  bookingDate: 'error-date',
  slot: 'error-slot',
  eventType: 'error-event-type',
  expectedGuests: 'error-guests',
  customerName: 'error-name',
  customerPhone: 'error-phone',
  customerEmail: 'error-email',
  specialRequests: 'error-special-requests'
};

function getToday() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());
  const part = (type) => parts.find((entry) => entry.type === type).value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function isIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function formatDate(value, options = { dateStyle: 'long' }) {
  if (!isIsoDate(value)) return value;
  return new Intl.DateTimeFormat(document.documentElement.lang === 'kn' ? 'kn-IN' : 'en-IN', options)
    .format(new Date(`${value}T00:00:00`));
}

function formatPrice(priceInPaise) {
  if (!Number.isSafeInteger(priceInPaise) || priceInPaise < 0) return 'Price not listed';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0
  }).format(priceInPaise / 100);
}

function setGlobalError(message, focus = false) {
  const error = document.querySelector('#booking-global-error');
  error.textContent = message;
  error.hidden = !message;
  if (message && focus) error.focus();
}

function clearErrors() {
  for (const [field, selector] of Object.entries(fieldSelectors)) {
    const input = document.querySelector(selector);
    if (input) input.removeAttribute('aria-invalid');
    const error = document.querySelector(`#${fieldErrorIds[field]}`);
    if (error) error.textContent = '';
  }
  const reviewError = document.querySelector('#error-review');
  reviewError.hidden = true;
  reviewError.textContent = '';
  setGlobalError('');
}

function showFieldErrors(errors) {
  const firstInvalid = [];
  for (const [field, message] of Object.entries(errors)) {
    const selector = fieldSelectors[field];
    const errorId = fieldErrorIds[field];
    if (!selector || !errorId) continue;

    const input = document.querySelector(selector);
    const error = document.querySelector(`#${errorId}`);
    if (input) {
      input.setAttribute('aria-invalid', 'true');
      if (field === 'bookingDate') input.tabIndex = -1;
      firstInvalid.push(input);
    }
    if (error) error.textContent = message;
  }
  firstInvalid[0]?.focus();
}

function showStep(step, shouldFocus = true) {
  state.step = step;
  document.querySelectorAll('[data-booking-step]').forEach((section) => {
    section.hidden = Number(section.dataset.bookingStep) !== step;
  });
  document.querySelectorAll('[data-progress-step]').forEach((item) => {
    const itemStep = Number(item.dataset.progressStep);
    item.classList.toggle('is-current', itemStep === step);
    item.classList.toggle('is-complete', itemStep < step);
    if (itemStep === step) item.setAttribute('aria-current', 'step');
    else item.removeAttribute('aria-current');
  });
  if (shouldFocus) {
    const heading = document.querySelector(`[data-booking-step="${step}"] h2`);
    if (heading) {
      heading.tabIndex = -1;
      heading.focus();
    }
  }
}

function validateStep(step) {
  clearErrors();
  const errors = {};

  if (step === 1) {
    if (!state.hall) errors.hallId = 'Choose a community hall.';
    if (!state.selectedDate) errors.bookingDate = 'Choose an available event date.';
  }

  if (step === 2) {
    const slot = document.querySelector('input[name="slot"]:checked')?.value || '';
    const eventType = document.querySelector('#event-type').value;
    const guestValue = document.querySelector('#guest-count').value.trim();
    const guests = Number(guestValue);
    if (!slot) errors.slot = 'Choose one of the available times.';
    if (!['Wedding', 'Birthday', 'Meeting', 'Cultural event', 'Other'].includes(eventType)) {
      errors.eventType = 'Choose an event type.';
    }
    if (!/^\d+$/.test(guestValue) || !Number.isSafeInteger(guests) || guests < 1) {
      errors.expectedGuests = 'Enter a whole number of guests greater than zero.';
    } else if (state.hall?.capacity && guests > state.hall.capacity) {
      errors.expectedGuests = `This hall can host up to ${state.hall.capacity} guests. Reduce the guest count or choose another hall.`;
    }
  }

  if (step === 3) {
    const name = document.querySelector('#customer-name').value.trim();
    const phone = document.querySelector('#customer-phone').value.replace(/\s+/g, '');
    const email = document.querySelector('#customer-email').value.trim();
    const specialRequests = document.querySelector('#special-requests').value.trim();
    if (name.length < 2 || name.length > 100) errors.customerName = 'Enter your name (2 to 100 characters).';
    if (!/^[6-9]\d{9}$/.test(phone)) errors.customerPhone = 'Enter a valid 10-digit Indian mobile number.';
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      errors.customerEmail = 'Enter a valid email address, or leave this optional field blank.';
    }
    if (email.length > 254) errors.customerEmail = 'Keep the email address under 255 characters.';
    if (specialRequests.length > 1500) errors.specialRequests = 'Keep special requests under 1,500 characters.';
  }

  if (Object.keys(errors).length) {
    showFieldErrors(errors);
    return false;
  }
  return true;
}

function getSelectedSlot() {
  return document.querySelector('input[name="slot"]:checked')?.value || '';
}

function updateSlotAvailability() {
  const dateAvailability = state.availability?.days?.[state.selectedDate];
  for (const slot of ['Morning', 'Evening', 'Full day']) {
    const input = document.querySelector(`input[name="slot"][value="${slot}"]`);
    const card = document.querySelector(`[data-slot-choice="${slot}"]`);
    const status = document.querySelector(`[data-slot-status="${slot}"]`);
    const available = Boolean(dateAvailability?.slots?.[slot]);
    input.disabled = !available;
    card.classList.toggle('is-unavailable', !available);
    if (available) {
      status.textContent = 'Available to request';
    } else if (!dateAvailability) {
      status.textContent = 'Choose an available date first';
    } else if (dateAvailability.status === 'maintenance') {
      status.textContent = 'Unavailable: hall maintenance';
    } else if (dateAvailability.status === 'past') {
      status.textContent = 'Past dates cannot be booked';
    } else {
      status.textContent = 'Already booked';
    }
    if (!available) input.checked = false;
  }
}

function renderCalendar() {
  const calendar = document.querySelector('#booking-calendar');
  const [year, monthNumber] = state.month.split('-').map(Number);
  const monthIndex = monthNumber - 1;
  const firstWeekday = new Date(year, monthIndex, 1).getDay();
  const numberOfDays = new Date(year, monthIndex + 1, 0).getDate();
  const monthDate = new Date(year, monthIndex, 1);
  const monthLabel = new Intl.DateTimeFormat(document.documentElement.lang === 'kn' ? 'kn-IN' : 'en-IN', {
    month: 'long',
    year: 'numeric'
  }).format(monthDate);
  calendar.innerHTML = '';

  const statusLabels = {
    available: 'Available',
    partial: 'Some slots booked',
    booked: 'Booked',
    maintenance: 'Maintenance',
    past: 'Past date'
  };
  const spaces = Array.from({ length: firstWeekday }, () =>
    '<span class="calendar-gap" aria-hidden="true"></span>'
  ).join('');
  const days = Array.from({ length: numberOfDays }, (_, index) => {
    const day = index + 1;
    const date = `${state.month}-${String(day).padStart(2, '0')}`;
    const availability = state.availability?.days?.[date];
    const status = availability?.status || 'booked';
    const available = status === 'available' || status === 'partial';
    const selected = date === state.selectedDate;
    const sampleLabel = availability?.isSamplePattern ? ' (sample pattern)' : '';
    const label = `${formatDate(date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}: ${statusLabels[status]}${sampleLabel}${available ? ', choose this date' : ''}`;
    return `<button class="calendar-day availability-${status}${selected ? ' is-selected' : ''}" type="button" data-booking-date="${date}" aria-label="${escapeHtml(label)}" aria-pressed="${selected}"${available ? '' : ' disabled'}><span class="calendar-date-number">${day}</span><span class="calendar-date-status">${statusLabels[status]}</span></button>`;
  }).join('');

  calendar.innerHTML = `${spaces}${days}`;
  document.querySelector('#booking-calendar-title').textContent = monthLabel;
  calendar.querySelectorAll('[data-booking-date]').forEach((button) => {
    button.addEventListener('click', () => {
      state.selectedDate = button.dataset.bookingDate;
      document.querySelector('#selected-date-note').textContent =
        `Selected date: ${formatDate(state.selectedDate)}. The hall must still review your request.`;
      document.querySelector('#error-date').textContent = '';
      document.querySelector('#date-picker-panel').removeAttribute('aria-invalid');
      renderCalendar();
      updateSlotAvailability();
      calendar.querySelector(`[data-booking-date="${state.selectedDate}"]`)?.focus();
    });
  });
}

function updateCalendarControls() {
  const [year, month] = state.month.split('-').map(Number);
  const currentMonth = getToday().slice(0, 7);
  document.querySelectorAll('[data-calendar-shift]').forEach((button) => {
    const target = new Date(year, month - 1 + Number(button.dataset.calendarShift), 1);
    const targetKey = `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}`;
    button.disabled = Number(button.dataset.calendarShift) < 0 && targetKey < currentMonth;
    button.setAttribute('aria-label', Number(button.dataset.calendarShift) < 0 ? 'Previous month' : 'Next month');
  });
}

async function loadAvailability({ preserveSelection = false } = {}) {
  const requestId = ++state.availabilityRequestId;
  const previousDate = preserveSelection ? state.selectedDate : '';
  state.availability = null;
  const [year, monthNumber] = state.month.split('-').map(Number);
  document.querySelector('#booking-calendar-title').textContent =
    new Intl.DateTimeFormat(document.documentElement.lang === 'kn' ? 'kn-IN' : 'en-IN', {
      month: 'long',
      year: 'numeric'
    }).format(new Date(year, monthNumber - 1, 1));
  updateCalendarControls();
  const calendar = document.querySelector('#booking-calendar');
  calendar.innerHTML = '<p class="loading-message" role="status">Checking dates…</p>';
  document.querySelector('#selected-date-note').textContent = 'Checking this hall’s calendar…';
  updateSlotAvailability();

  try {
    const response = await fetch(`/api/availability?hallId=${encodeURIComponent(state.hall.id)}&month=${state.month}`, {
      headers: { Accept: 'application/json' }
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || `Availability request returned ${response.status}`);
    if (requestId !== state.availabilityRequestId) return;
    state.availability = {
      ...result,
      days: applySampleAvailabilityPattern(result.days)
    };
    state.selectedDate = previousDate
      && state.availability.days[previousDate]
      && ['available', 'partial'].includes(state.availability.days[previousDate].status)
      ? previousDate
      : '';
    renderCalendar();
    updateCalendarControls();
    updateSlotAvailability();
    if (state.selectedDate) {
      document.querySelector('#selected-date-note').textContent =
        `Selected date: ${formatDate(state.selectedDate)}. The hall must still review your request.`;
    } else {
      document.querySelector('#selected-date-note').textContent = 'Choose a date labelled Available or Some slots booked.';
    }
  } catch (error) {
    if (requestId !== state.availabilityRequestId) return;
    console.error('Booking availability could not be loaded:', error);
    state.selectedDate = '';
    state.availability = null;
    const message = error instanceof TypeError
      ? 'The availability service could not be reached. Check your connection and try again.'
      : error.message;
    calendar.innerHTML = `<p class="error-state" role="alert">${escapeHtml(message || 'Live availability could not be checked. Please retry.')}</p>`;
    document.querySelector('#selected-date-note').textContent = 'Availability could not be confirmed. Retry by changing the month or hall.';
    updateSlotAvailability();
  }
}

function setHall(hallId, preferredDate = '') {
  state.hall = state.halls.find((hall) => hall.id === hallId) || null;
  state.selectedDate = '';
  state.availability = null;
  document.querySelector('#date-picker-panel').hidden = !state.hall;
  document.querySelector('#error-hall').textContent = '';
  document.querySelector('#booking-hall').removeAttribute('aria-invalid');
  document.querySelector('#guest-capacity-hint').textContent = state.hall?.capacity
    ? `This hall’s listed capacity is ${state.hall.capacity.toLocaleString('en-IN')} guests.`
    : 'This hall’s capacity is not listed. Contact the hall office to confirm its limit.';
  if (!state.hall) return;

  state.month = isIsoDate(preferredDate) ? preferredDate.slice(0, 7) : getToday().slice(0, 7);
  document.querySelector('#selected-date-note').textContent = 'Choose a date labelled Available or Some slots booked.';
  loadAvailability({ preserveSelection: false }).then(() => {
    if (preferredDate && state.availability?.days?.[preferredDate]
      && ['available', 'partial'].includes(state.availability.days[preferredDate].status)) {
      state.selectedDate = preferredDate;
      renderCalendar();
      updateSlotAvailability();
      document.querySelector('#selected-date-note').textContent =
        `Selected date: ${formatDate(preferredDate)}. The hall must still review your request.`;
    }
  });
}

function renderSummary() {
  const slot = getSelectedSlot();
  const eventType = document.querySelector('#event-type').value;
  const guests = Number(document.querySelector('#guest-count').value);
  const customerName = document.querySelector('#customer-name').value.trim();
  const phone = document.querySelector('#customer-phone').value.replace(/\s+/g, '');
  const email = document.querySelector('#customer-email').value.trim();
  const specialRequests = document.querySelector('#special-requests').value.trim();
  const price = Number.isSafeInteger(state.hall.price_per_slot_paise)
    ? state.hall.price_per_slot_paise * (slot === 'Full day' ? 2 : 1)
    : null;
  const summary = [
    ['Hall', `${state.hall.name} · ${state.hall.city}`],
    ['Event date', formatDate(state.selectedDate)],
    ['Time', slot],
    ['Event type', eventType],
    ['Expected guests', guests.toLocaleString('en-IN')],
    ['Name', customerName],
    ['Mobile number', phone],
    ['Email', email || 'Not provided'],
    ['Special requests', specialRequests || 'None'],
    ['Estimated total', price === null ? 'Price not listed; confirm directly with the hall office.' : formatPrice(price)]
  ];
  document.querySelector('#booking-summary').innerHTML = summary.map(([label, value]) =>
    `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`
  ).join('');
  document.querySelector('#review-payment-note').textContent = state.paymentNote
    || 'Payment details could not be loaded. Confirm any advance directly with the hall office.';
}

function getFormValues() {
  return {
    hallId: state.hall.id,
    bookingDate: state.selectedDate,
    slot: getSelectedSlot(),
    eventType: document.querySelector('#event-type').value,
    expectedGuests: Number(document.querySelector('#guest-count').value),
    customerName: document.querySelector('#customer-name').value.trim(),
    customerPhone: document.querySelector('#customer-phone').value.replace(/\s+/g, ''),
    customerEmail: document.querySelector('#customer-email').value.trim(),
    specialRequests: document.querySelector('#special-requests').value.trim(),
    ...trackingFields(),
    csrfToken: state.csrfToken
  };
}

function renderReceipt(booking) {
  const estimatedTotal = booking.totalPricePaise === null
    ? 'Price not listed; confirm directly with the hall office.'
    : formatPrice(booking.totalPricePaise);
  const receiptRows = [
    ['Booking ID', `<span class="receipt-booking-id">${escapeHtml(booking.bookingId)}</span> <button class="copy-button booking-copy-button" type="button" data-copy="${escapeHtml(booking.bookingId)}" data-copy-label="Copy booking ID">Copy booking ID</button>`],
    ['Status', 'Pending — awaiting hall manager review'],
    ['Hall', `${escapeHtml(booking.hallName)} · ${escapeHtml(booking.city)}`],
    ['Event date', escapeHtml(formatDate(booking.bookingDate))],
    ['Time', escapeHtml(booking.slot)],
    ['Event type', escapeHtml(booking.eventType)],
    ['Expected guests', escapeHtml(Number(booking.expectedGuests).toLocaleString('en-IN'))],
    ['Requested by', escapeHtml(booking.customerName)],
    ['Estimated total', escapeHtml(estimatedTotal)]
  ];
  document.querySelector('#booking-receipt').innerHTML = `
    <header class="receipt-header"><span class="receipt-flower" aria-hidden="true">✿</span><div><p class="eyebrow">Shagun · Karnataka</p><h2>Booking request receipt</h2><p>Keep this receipt and booking ID for your records.</p></div></header>
    <dl class="receipt-details">${receiptRows.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${value}</dd></div>`).join('')}</dl>
    <p class="receipt-payment-note">${escapeHtml(booking.paymentNote || state.paymentNote || 'Confirm payment instructions directly with the hall office.')}</p>
    <p class="receipt-small">This is a request, not a confirmed reservation. The hall manager must review it. No email or SMS notification was sent.</p>
  `;
}

function showSuccess(booking, message) {
  document.querySelector('#booking-form').hidden = true;
  document.querySelector('.booking-progress').hidden = true;
  document.querySelector('#booking-global-error').hidden = true;
  document.querySelector('#booking-success-message').textContent = message;
  renderReceipt(booking);
  document.querySelector('#booking-success').hidden = false;
  const heading = document.querySelector('#booking-success-title');
  heading.tabIndex = -1;
  heading.focus();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function submitBooking() {
  if (state.submitting) return;
  const confirmationError = document.querySelector('#booking-confirm-error');
  confirmationError.hidden = true;
  const button = document.querySelector('#confirm-booking');
  state.submitting = true;
  button.disabled = true;
  button.classList.add('is-loading');
  button.setAttribute('aria-busy', 'true');

  try {
    if (!state.csrfToken) state.csrfToken = await getCsrfToken();
    const response = await fetch('/api/bookings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(getFormValues())
    });
    const result = await response.json();
    if (!response.ok) {
      if (response.status === 403) {
        state.csrfToken = '';
        state.csrfToken = await getCsrfToken();
        throw new Error('Your secure form was refreshed. Select “Yes, send request” again to submit.');
      }
      if (response.status === 409) {
        document.querySelector('#booking-confirm-dialog').close();
        setGlobalError(result.error || 'That time is no longer available. Choose another date or time.', true);
        showStep(1, false);
        state.month = state.selectedDate.slice(0, 7) || getToday().slice(0, 7);
        await loadAvailability();
        return;
      }
      if (result.fields) {
        const stepForField = {
          hallId: 1, bookingDate: 1, slot: 2, eventType: 2, expectedGuests: 2,
          customerName: 3, customerPhone: 3, customerEmail: 3, specialRequests: 3
        };
        const firstField = Object.keys(result.fields)[0];
        const step = stepForField[firstField];
        document.querySelector('#booking-confirm-dialog').close();
        if (step) showStep(step, false);
        showFieldErrors(result.fields);
        return;
      }
      throw new Error(result.error || 'We could not send your booking request. Please try again.');
    }
    document.querySelector('#booking-confirm-dialog').close();
    showSuccess(result.booking, result.message || 'Your request is pending review by the hall manager.');
  } catch (error) {
    console.error('Booking request could not be submitted:', error);
    confirmationError.textContent = error.message || 'We could not send your request. Please try again.';
    confirmationError.hidden = false;
    confirmationError.focus();
  } finally {
    state.submitting = false;
    button.disabled = false;
    button.classList.remove('is-loading');
    button.removeAttribute('aria-busy');
  }
}

function initializeBookingForm() {
  const form = document.querySelector('#booking-form');
  const hallSelect = document.querySelector('#booking-hall');
  const query = new URLSearchParams(window.location.search);
  const initialDate = query.get('date') || '';

  form.addEventListener('input', (event) => {
    const errorIds = {
      hallId: 'error-hall',
      slot: 'error-slot',
      eventType: 'error-event-type',
      expectedGuests: 'error-guests',
      customerName: 'error-name',
      customerPhone: 'error-phone',
      customerEmail: 'error-email',
      specialRequests: 'error-special-requests'
    };
    const errorId = errorIds[event.target.name];
    if (!errorId) return;
    event.target.removeAttribute('aria-invalid');
    document.querySelector(`#${errorId}`).textContent = '';
  });
  hallSelect.addEventListener('change', () => setHall(hallSelect.value));
  document.querySelectorAll('[data-calendar-shift]').forEach((button) => {
    button.addEventListener('click', () => {
      const [year, month] = state.month.split('-').map(Number);
      const next = new Date(year, month - 1 + Number(button.dataset.calendarShift), 1);
      state.month = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`;
      loadAvailability({ preserveSelection: true });
    });
  });
  document.querySelectorAll('[data-next-step]').forEach((button) => {
    button.addEventListener('click', () => {
      const current = state.step;
      if (!validateStep(current)) return;
      if (Number(button.dataset.nextStep) === 4) renderSummary();
      showStep(Number(button.dataset.nextStep));
    });
  });
  document.querySelectorAll('[data-back-step]').forEach((button) => {
    button.addEventListener('click', () => {
      clearErrors();
      showStep(Number(button.dataset.backStep));
    });
  });

  document.querySelector('#open-booking-confirmation').addEventListener('click', () => {
    if (!validateStep(3)) {
      showStep(3, false);
      return;
    }
    renderSummary();
    const dialog = document.querySelector('#booking-confirm-dialog');
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else setGlobalError('This browser cannot open the secure confirmation. Update your browser and try again.', true);
  });
  document.querySelector('#cancel-booking-confirm').addEventListener('click', () => {
    document.querySelector('#booking-confirm-dialog').close();
    document.querySelector('#open-booking-confirmation').focus();
  });
  document.querySelector('#confirm-booking').addEventListener('click', submitBooking);
  document.addEventListener('click', (event) => {
    if (!event.target.closest('[data-print-receipt]')) return;
    document.body.classList.add('printing-receipt');
    window.print();
  });
  window.addEventListener('afterprint', () => document.body.classList.remove('printing-receipt'));

  fetch('/api/halls', { headers: { Accept: 'application/json' } })
    .then(async (response) => {
      const halls = await response.json();
      if (!response.ok) throw new Error(halls.error || `Hall list request returned ${response.status}`);
      if (!Array.isArray(halls) || !halls.length) throw new Error('No community halls are available to book yet.');
      state.halls = halls;
      hallSelect.innerHTML = '<option value="">Choose a community hall</option>'
        + halls.map((hall) => `<option value="${escapeHtml(hall.id)}">${escapeHtml(hall.name)} · ${escapeHtml(hall.city)}</option>`).join('');
      const requestedHall = query.get('hallId');
      const hallId = halls.some((hall) => hall.id === requestedHall) ? requestedHall : '';
      if (hallId) {
        hallSelect.value = hallId;
        setHall(hallId, initialDate);
      } else {
        state.month = getToday().slice(0, 7);
        updateCalendarControls();
      }
    })
    .catch((error) => {
      console.error('Halls could not be loaded for booking:', error);
      setGlobalError(error.message || 'Halls could not be loaded. Please retry later.', true);
      hallSelect.innerHTML = '<option value="">Hall list unavailable</option>';
      hallSelect.disabled = true;
    });

  fetch('/api/booking-settings', { headers: { Accept: 'application/json' } })
    .then(async (response) => {
      const settings = await response.json();
      if (!response.ok) throw new Error(settings.error || `Booking information request returned ${response.status}`);
      state.paymentNote = settings.paymentNote || '';
      document.querySelector('#review-notification-note').textContent = settings.notificationsConfigured
        ? 'The hall will contact you using the details provided.'
        : 'Email and SMS notifications are not configured. We’ll show your booking ID on screen after you submit.';
    })
    .catch((error) => {
      console.error('Booking information could not be loaded:', error);
      document.querySelector('#review-payment-note').textContent =
        'Payment details could not be loaded. Confirm any advance directly with the hall office.';
    });

  getCsrfToken()
    .then((token) => { state.csrfToken = token; })
    .catch((error) => {
      console.error('Booking form security token could not be loaded:', error);
      document.querySelector('#confirm-booking').disabled = true;
      setGlobalError('The secure booking form could not be loaded. Refresh this page to try again.', true);
    });
}

document.addEventListener('DOMContentLoaded', initializeBookingForm, { once: true });
