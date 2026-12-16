import 'dotenv/config';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import express from 'express';
import helmet from 'helmet';
import session from 'express-session';
import bcrypt from 'bcrypt';
import { createAdminRouter, SQLiteSessionStore } from './admin.js';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const publicDirectory = resolve(projectRoot, 'public');
const configuredDatabasePath = process.env.DATABASE_PATH || './data/shagun.sqlite';
const databasePath = resolve(projectRoot, configuredDatabasePath);
const configuredUploadsDirectory = process.env.UPLOADS_DIRECTORY || './data/uploads';
const uploadsDirectory = resolve(projectRoot, configuredUploadsDirectory);
const csrfSecret = process.env.CSRF_SECRET;
const defaultPaymentNote = process.env.PAYMENT_NOTE
  || 'Any advance is payable directly at the venue or via UPI to the hall office. Confirm payment instructions with the hall. Shagun does not process online payments.';

if (!csrfSecret || csrfSecret.length < 32 || csrfSecret.startsWith('replace-with-')) {
  throw new Error('Set CSRF_SECRET to a private random value of at least 32 characters in .env.');
}

const app = express();
const isProduction = process.env.NODE_ENV === 'production';
const eventTypes = new Set(['Wedding', 'Birthday', 'Meeting', 'Cultural event', 'Other']);
const DUMMY_CUSTOMER_PASSWORD_HASH = '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';

class ApiRequestError extends Error {
  constructor(status, message, fields = null) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.fields = fields;
  }
}

app.disable('x-powered-by');
app.use(helmet());
app.use(express.json({ limit: '16kb' }));
app.use(express.urlencoded({ extended: false, limit: '16kb' }));

function isValidEmail(email) {
  return email === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function makeCsrfToken() {
  const nonce = crypto.randomBytes(24).toString('hex');
  const signature = crypto.createHmac('sha256', csrfSecret).update(nonce).digest('hex');
  return `${nonce}.${signature}`;
}

function requireCsrf(request, response, next) {
  const body = request.body && typeof request.body === 'object' && !Array.isArray(request.body)
    ? request.body
    : {};
  const csrfToken = typeof body.csrfToken === 'string'
    ? body.csrfToken
    : request.get('x-csrf-token') || '';
  const cookieToken = getCookie(request, 'shagun-csrf');

  if (!cookieToken || !isValidCsrfToken(csrfToken) || csrfToken !== cookieToken) {
    response.status(403).json({ error: 'This form expired. Refresh the page and try again.' });
    return;
  }

  request.validatedBody = body;
  next();
}

function isValidCsrfToken(token) {
  if (typeof token !== 'string') return false;
  const separator = token.indexOf('.');
  if (separator <= 0) return false;

  const nonce = token.slice(0, separator);
  const providedSignature = token.slice(separator + 1);
  const expectedSignature = crypto.createHmac('sha256', csrfSecret).update(nonce).digest();
  let actualSignature;

  try {
    actualSignature = Buffer.from(providedSignature, 'hex');
  } catch {
    return false;
  }

  return actualSignature.length === expectedSignature.length
    && crypto.timingSafeEqual(actualSignature, expectedSignature);
}

function getCookie(request, name) {
  const cookies = request.headers.cookie || '';
  const entry = cookies.split(';').map((cookie) => cookie.trim()).find((cookie) => cookie.startsWith(`${name}=`));
  if (!entry) return '';
  try {
    return decodeURIComponent(entry.slice(name.length + 1));
  } catch {
    return '';
  }
}

function createRateLimiter({ windowMs, maxRequests, message }) {
  const requestsByIp = new Map();

  return (request, response, next) => {
    const now = Date.now();
    const key = request.ip;
    const current = requestsByIp.get(key);
    const limit = !current || current.resetAt <= now
      ? { count: 0, resetAt: now + windowMs }
      : current;

    if (limit.count >= maxRequests) {
      response.set('Retry-After', String(Math.ceil((limit.resetAt - now) / 1000)));
      response.status(429).json({ error: message });
      return;
    }

    limit.count += 1;
    requestsByIp.set(key, limit);

    if (requestsByIp.size > 1000) {
      for (const [clientIp, entry] of requestsByIp) {
        if (entry.resetAt <= now) requestsByIp.delete(clientIp);
      }
    }

    next();
  };
}

function openDatabase() {
  const database = new Database(databasePath, { timeout: 5000 });
  database.pragma('foreign_keys = ON');
  database.pragma('busy_timeout = 5000');
  return database;
}

const customerSessionSecret = process.env.SESSION_SECRET;
if (!customerSessionSecret || customerSessionSecret.length < 32 || customerSessionSecret.startsWith('replace-with-')) {
  throw new Error('Set SESSION_SECRET to a private random value of at least 32 characters in .env.');
}

const customerSessionStore = new SQLiteSessionStore(openDatabase);
const customerSessionMiddleware = session({
  name: 'shagun-customer.sid',
  secret: customerSessionSecret,
  store: customerSessionStore,
  resave: false,
  saveUninitialized: false,
  rolling: true,
  proxy: isProduction,
  cookie: {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'strict',
    path: '/',
    maxAge: 8 * 60 * 60 * 1000
  }
});
app.use(customerSessionMiddleware);

function databaseUnavailable(response, error, action) {
  if (error.code === 'SQLITE_CANTOPEN' || (error.code === 'SQLITE_ERROR' && error.message.includes('no such table'))) {
    response.status(503).json({
      error: `The ${action} service is not ready yet. Initialize the database and try again.`
    });
    return;
  }

  console.error(`Unable to ${action}:`, error);
  response.status(500).json({ error: `We could not ${action} just now. Please try again.` });
}

function mapHallRow(row) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    city: row.city,
    address: row.address,
    capacity: row.capacity,
    facilities: JSON.parse(row.facilities_json),
    history: row.history,
    price_per_slot_paise: row.price_per_slot_paise,
    image_paths: JSON.parse(row.image_paths_json),
    contact_phone: row.contact_phone,
    contact_email: row.contact_email,
    image_credit: row.image_credit,
    image_license: row.image_license,
    verification_note: row.verification_note
  };
}

const limitContactRequests = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 8,
  message: 'Too many messages were sent. Please wait a little while and try again.'
});
const limitBookingRequests = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 8,
  message: 'Too many booking requests were sent. Please wait a little while and try again.'
});
const limitLookupRequests = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 20,
  message: 'Too many lookup attempts were made. Please wait a little while and try again.'
});
const limitCancellationRequests = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 5,
  message: 'Too many cancellation requests were sent. Please wait a little while and try again.'
});
const limitAvailabilityRequests = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 90,
  message: 'Too many availability checks were made. Please wait a moment and try again.'
});
const limitCustomerRequests = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  maxRequests: 12,
  message: 'Too many account attempts were made. Please wait a little while and try again.'
});

app.get('/api/halls', (_request, response) => {
  let database;

  try {
    database = openDatabase();
    const rows = database.prepare(`
      SELECT id, slug, name, city, address, capacity, facilities_json, history,
             price_per_slot_paise, image_paths_json, contact_phone, contact_email,
             image_credit, image_license, verification_note
      FROM halls
      WHERE is_active = 1
      ORDER BY city, name
    `).all();

    response.set('Cache-Control', 'no-store');
    response.json(rows.map(mapHallRow));
  } catch (error) {
    databaseUnavailable(response, error, 'load community halls');
  } finally {
    if (database && database.open) database.close();
  }
});

app.get('/api/csrf-token', (_request, response) => {
  const token = makeCsrfToken();
  response.cookie('shagun-csrf', token, {
    httpOnly: true,
    sameSite: 'strict',
    secure: isProduction,
    path: '/',
    maxAge: 60 * 60 * 1000
  });
  response.set('Cache-Control', 'no-store');
  response.json({ token });
});

function requireCustomer(request, response, next) {
  if (!request.session?.customerId) {
    response.status(401).json({ error: 'Please sign in to view your bookings.' });
    return;
  }
  next();
}

app.get('/api/customer/session', (request, response) => {
  response.set('Cache-Control', 'no-store');
  response.json({
    authenticated: Boolean(request.session?.customerId),
    name: request.session?.customerName || null,
    phone: request.session?.customerPhone || null
  });
});

app.post('/api/customer/signup', limitCustomerRequests, requireCsrf, async (request, response) => {
  const body = request.validatedBody;
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const phone = typeof body.phone === 'string' ? body.phone.replace(/\s+/g, '') : '';
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';
  const errors = {};

  if (name.length < 2 || name.length > 100) errors.name = 'Enter your name (2 to 100 characters).';
  if (!/^[6-9]\d{9}$/.test(phone)) errors.phone = 'Enter a valid 10-digit Indian mobile number.';
  if (!isValidEmail(email) || email.length > 254) errors.email = 'Enter a valid email address, or leave this optional field blank.';
  if (password.trim().length < 10 || Buffer.byteLength(password, 'utf8') > 72) {
    errors.password = 'Use a password between 10 and 72 characters.';
  }
  if (confirmPassword !== password) errors.confirmPassword = 'The passwords do not match.';
  if (Object.keys(errors).length) {
    response.status(400).json({ error: 'Please correct the highlighted account details.', fields: errors });
    return;
  }

  let database;
  try {
    database = openDatabase();
    const existing = database.prepare('SELECT id FROM customer_users WHERE phone = ?').get(phone);
    if (existing) {
      response.status(409).json({ error: 'An account already exists for this mobile number. Please sign in.', fields: { phone: 'Use this mobile number to sign in.' } });
      return;
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const result = database.prepare(`
      INSERT INTO customer_users (name, phone, email, password_hash)
      VALUES (?, ?, ?, ?)
    `).run(name, phone, email || null, passwordHash);
    const customerId = Number(result.lastInsertRowid);

    database.prepare(`
      UPDATE bookings SET customer_user_id = ?, customer_email = COALESCE(customer_email, ?)
      WHERE customer_phone = ? AND customer_user_id IS NULL
    `).run(customerId, email || null, phone);

    request.session.regenerate((regenerateError) => {
      if (regenerateError) {
        console.error('Unable to rotate customer session after signup:', regenerateError);
        response.status(500).json({ error: 'We could not start your account session. Please try again.' });
        return;
      }
      request.session.customerId = customerId;
      request.session.customerName = name;
      request.session.customerPhone = phone;
      request.session.save((saveError) => {
        if (saveError) {
          console.error('Unable to save customer session after signup:', saveError);
          response.status(500).json({ error: 'We could not save your account session. Please try again.' });
          return;
        }
        response.status(201).json({ success: true, name, phone });
      });
    });
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      response.status(409).json({ error: 'An account already exists for this mobile number. Please sign in.' });
      return;
    }
    databaseUnavailable(response, error, 'create the customer account');
  } finally {
    if (database && database.open) database.close();
  }
});

app.post('/api/customer/login', limitCustomerRequests, requireCsrf, async (request, response) => {
  const body = request.validatedBody;
  const phone = typeof body.phone === 'string' ? body.phone.replace(/\s+/g, '') : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!/^[6-9]\d{9}$/.test(phone) || password.length < 1 || Buffer.byteLength(password, 'utf8') > 72) {
    response.status(401).json({ error: 'The mobile number or password is not correct.' });
    return;
  }

  let database;
  try {
    database = openDatabase();
    const customer = database.prepare(`
      SELECT id, name, phone, password_hash FROM customer_users WHERE phone = ?
    `).get(phone);
    const passwordMatches = await bcrypt.compare(password, customer?.password_hash || DUMMY_CUSTOMER_PASSWORD_HASH);
    if (!customer || !passwordMatches) {
      response.status(401).json({ error: 'The mobile number or password is not correct.' });
      return;
    }

    database.prepare(`
      UPDATE bookings SET customer_user_id = ?
      WHERE customer_phone = ? AND customer_user_id IS NULL
    `).run(customer.id, phone);

    request.session.regenerate((regenerateError) => {
      if (regenerateError) {
        console.error('Unable to rotate customer session after login:', regenerateError);
        response.status(500).json({ error: 'We could not start your account session. Please try again.' });
        return;
      }
      request.session.customerId = customer.id;
      request.session.customerName = customer.name;
      request.session.customerPhone = customer.phone;
      request.session.save((saveError) => {
        if (saveError) {
          console.error('Unable to save customer session after login:', saveError);
          response.status(500).json({ error: 'We could not save your account session. Please try again.' });
          return;
        }
        response.json({ success: true, name: customer.name, phone: customer.phone });
      });
    });
  } catch (error) {
    databaseUnavailable(response, error, 'verify the customer sign-in');
  } finally {
    if (database && database.open) database.close();
  }
});

app.post('/api/customer/logout', requireCustomer, requireCsrf, (request, response) => {
  request.session.destroy((error) => {
    if (error) {
      console.error('Unable to end customer session:', error);
      response.status(500).json({ error: 'We could not sign you out. Please try again.' });
      return;
    }
    response.clearCookie('shagun-customer.sid', {
      httpOnly: true,
      secure: isProduction,
      sameSite: 'strict',
      path: '/'
    });
    response.json({ success: true });
  });
});

app.get('/api/customer/bookings', requireCustomer, (request, response) => {
  let database;
  try {
    database = openDatabase();
    const rows = database.prepare(`
      SELECT bookings.id, bookings.booking_id, bookings.booking_date, bookings.slot,
             bookings.event_type, bookings.expected_guests, bookings.customer_name,
             bookings.status, bookings.status_note, bookings.total_price_paise,
             bookings.payment_note, bookings.created_at,
             halls.name AS hall_name, halls.city AS hall_city
      FROM bookings
      JOIN halls ON halls.id = bookings.hall_id
      WHERE bookings.customer_user_id = ?
         OR (bookings.customer_phone = ? AND bookings.customer_user_id IS NULL)
      ORDER BY bookings.created_at DESC, bookings.id DESC
    `).all(request.session.customerId, request.session.customerPhone);

    const bookings = rows.map((booking) => {
      const cancellation = database.prepare(`
        SELECT status, created_at, review_note
        FROM booking_cancellation_requests
        WHERE booking_id = ?
      `).get(booking.id);
      return mapBookingForLookup(database, booking, cancellation);
    });
    response.set('Cache-Control', 'no-store');
    response.json({ bookings });
  } catch (error) {
    databaseUnavailable(response, error, 'load your bookings');
  } finally {
    if (database && database.open) database.close();
  }
});

app.get('/api/booking-settings', limitAvailabilityRequests, (_request, response) => {
  let database;

  try {
    database = openDatabase();
    const setting = database.prepare(`
      SELECT setting_value FROM site_settings WHERE setting_key = 'payment_note'
    `).get();
    response.set('Cache-Control', 'no-store');
    response.json({
      paymentNote: setting?.setting_value || defaultPaymentNote,
      notificationsConfigured: false
    });
  } catch (error) {
    databaseUnavailable(response, error, 'load booking information');
  } finally {
    if (database && database.open) database.close();
  }
});

function getKarnatakaDate() {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());
  const part = (type) => parts.find((entry) => entry.type === type).value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function isValidIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function isValidBookingId(value) {
  return typeof value === 'string' && /^KHB-\d{4}-\d{5,}$/i.test(value.trim());
}

function getBookingInput(body) {
  const values = {
    hallId: typeof body.hallId === 'string' ? body.hallId.trim() : '',
    bookingDate: typeof body.bookingDate === 'string' ? body.bookingDate.trim() : '',
    slot: typeof body.slot === 'string' ? body.slot.trim() : '',
    eventType: typeof body.eventType === 'string' ? body.eventType.trim() : '',
    expectedGuests: Number(body.expectedGuests),
    customerName: typeof body.customerName === 'string' ? body.customerName.trim() : '',
    customerPhone: typeof body.customerPhone === 'string' ? body.customerPhone.replace(/\s+/g, '') : '',
    customerEmail: typeof body.customerEmail === 'string' ? body.customerEmail.trim().toLowerCase() : '',
    specialRequests: typeof body.specialRequests === 'string' ? body.specialRequests.trim() : '',
    utmSource: typeof body.utm_source === 'string' ? body.utm_source.trim().slice(0, 200) : '',
    utmMedium: typeof body.utm_medium === 'string' ? body.utm_medium.trim().slice(0, 200) : '',
    utmCampaign: typeof body.utm_campaign === 'string' ? body.utm_campaign.trim().slice(0, 200) : ''
  };
  const errors = {};

  if (!values.hallId || values.hallId.length > 100) errors.hallId = 'Choose a community hall.';
  if (!isValidIsoDate(values.bookingDate)) errors.bookingDate = 'Choose a valid event date.';
  else if (values.bookingDate < getKarnatakaDate()) errors.bookingDate = 'Past dates cannot be booked. Choose today or a future date.';
  if (!['Morning', 'Evening', 'Full day'].includes(values.slot)) errors.slot = 'Choose a booking time.';
  if (!eventTypes.has(values.eventType)) errors.eventType = 'Choose an event type.';
  if (!Number.isSafeInteger(values.expectedGuests) || values.expectedGuests < 1) errors.expectedGuests = 'Enter a whole number of guests greater than zero.';
  if (values.customerName.length < 2 || values.customerName.length > 100) errors.customerName = 'Enter your name (2 to 100 characters).';
  if (!/^[6-9]\d{9}$/.test(values.customerPhone)) errors.customerPhone = 'Enter a valid 10-digit Indian mobile number.';
  if (!isValidEmail(values.customerEmail) || values.customerEmail.length > 254) errors.customerEmail = 'Enter a valid email address, or leave this optional field blank.';
  if (values.specialRequests.length > 1500) errors.specialRequests = 'Keep special requests under 1,500 characters.';

  return { values, errors };
}

app.get('/api/availability', limitAvailabilityRequests, (request, response) => {
  const hallId = typeof request.query.hallId === 'string' ? request.query.hallId.trim() : '';
  const month = typeof request.query.month === 'string' ? request.query.month : '';

  if (!hallId || hallId.length > 100) {
    response.status(400).json({ error: 'Choose a valid hall to check its dates.' });
    return;
  }
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || Number(month.slice(0, 4)) < 1900) {
    response.status(400).json({ error: 'Choose a valid month to check availability.' });
    return;
  }

  let database;

  try {
    database = openDatabase();
    const hall = database.prepare('SELECT id FROM halls WHERE id = ? AND is_active = 1').get(hallId);
    if (!hall) {
      response.status(404).json({ error: 'This hall could not be found.' });
      return;
    }

    const firstDate = `${month}-01`;
    const year = Number(month.slice(0, 4));
    const monthNumber = Number(month.slice(5, 7));
    const numberOfDays = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
    const lastDate = `${month}-${String(numberOfDays).padStart(2, '0')}`;
    const reservations = database.prepare(`
      SELECT booking_date, slot
      FROM bookings
      WHERE hall_id = ?
        AND booking_date BETWEEN ? AND ?
        AND status IN ('Pending', 'Approved')
    `).all(hallId, firstDate, lastDate);
    const maintenance = database.prepare(`
      SELECT start_date, end_date
      FROM maintenance_periods
      WHERE hall_id = ?
        AND start_date <= ?
        AND end_date >= ?
    `).all(hallId, lastDate, firstDate);
    const reservationsByDate = new Map();

    for (const reservation of reservations) {
      const day = reservationsByDate.get(reservation.booking_date) || {
        fullDay: false,
        morning: false,
        evening: false
      };
      if (reservation.slot === 'Full day') day.fullDay = true;
      if (reservation.slot === 'Morning') day.morning = true;
      if (reservation.slot === 'Evening') day.evening = true;
      reservationsByDate.set(reservation.booking_date, day);
    }

    const today = getKarnatakaDate();
    const days = {};
    for (let dayNumber = 1; dayNumber <= numberOfDays; dayNumber += 1) {
      const date = `${month}-${String(dayNumber).padStart(2, '0')}`;
      const isPast = date < today;
      const isMaintenance = maintenance.some((period) => date >= period.start_date && date <= period.end_date);
      const reservation = reservationsByDate.get(date) || { fullDay: false, morning: false, evening: false };
      let status = 'available';

      if (isPast) status = 'past';
      else if (isMaintenance) status = 'maintenance';
      else if (reservation.fullDay || (reservation.morning && reservation.evening)) status = 'booked';
      else if (reservation.morning || reservation.evening) status = 'partial';

      const unavailable = isPast || isMaintenance;
      const slots = {
        Morning: !unavailable && !reservation.fullDay && !reservation.morning,
        Evening: !unavailable && !reservation.fullDay && !reservation.evening,
        'Full day': !unavailable && !reservation.fullDay && !reservation.morning && !reservation.evening
      };

      days[date] = { status, slots };
    }

    response.set('Cache-Control', 'no-store');
    response.json({ hallId, month, today, days });
  } catch (error) {
    databaseUnavailable(response, error, 'check hall availability');
  } finally {
    if (database && database.open) database.close();
  }
});

app.post('/api/bookings', limitBookingRequests, requireCsrf, (request, response) => {
  const { values, errors } = getBookingInput(request.validatedBody);
  values.customerUserId = request.session?.customerId || null;

  if (Object.keys(errors).length > 0) {
    const error = errors.bookingDate?.startsWith('Past dates')
      ? errors.bookingDate
      : 'Please correct the highlighted booking details.';
    response.status(400).json({ error, fields: errors });
    return;
  }

  let database;

  try {
    database = openDatabase();
    const createBooking = database.transaction((input) => {
      const hall = database.prepare(`
        SELECT id, name, city, capacity, price_per_slot_paise
        FROM halls
        WHERE id = ? AND is_active = 1
      `).get(input.hallId);

      if (!hall) throw new ApiRequestError(404, 'This hall is no longer available. Choose another hall.');
      if (input.bookingDate < getKarnatakaDate()) {
        throw new ApiRequestError(400, 'Past dates cannot be booked. Choose today or a future date.', {
          bookingDate: 'Choose today or a future date.'
        });
      }
      if (hall.capacity !== null && input.expectedGuests > hall.capacity) {
        throw new ApiRequestError(400, `This hall can host up to ${hall.capacity} guests. Reduce the guest count or choose another hall.`, {
          expectedGuests: `The verified capacity is ${hall.capacity} guests.`
        });
      }

      const maintenance = database.prepare(`
        SELECT 1
        FROM maintenance_periods
        WHERE hall_id = ? AND ? BETWEEN start_date AND end_date
        LIMIT 1
      `).get(input.hallId, input.bookingDate);
      if (maintenance) {
        throw new ApiRequestError(409, 'This hall is unavailable for scheduled maintenance on that date. Choose another date.');
      }

      const conflict = database.prepare(`
        SELECT slot
        FROM bookings
        WHERE hall_id = ?
          AND booking_date = ?
          AND status IN ('Pending', 'Approved')
          AND (slot = 'Full day' OR ? = 'Full day' OR slot = ?)
        LIMIT 1
      `).get(input.hallId, input.bookingDate, input.slot, input.slot);
      if (conflict) {
        throw new ApiRequestError(409, 'That time is no longer available. Choose another date or time.');
      }

      const price = hall.price_per_slot_paise;
      const totalPrice = price === null ? null : price * (input.slot === 'Full day' ? 2 : 1);
      if (totalPrice !== null && !Number.isSafeInteger(totalPrice)) {
        throw new ApiRequestError(409, 'The hall price needs to be verified before an online request can be sent. Please contact the hall.');
      }

      const sequence = database.prepare(`
        SELECT seq FROM sqlite_sequence WHERE name = 'bookings'
      `).get();
      const nextId = Number(sequence?.seq || 0) + 1;
      const bookingId = `KHB-${getKarnatakaDate().slice(0, 4)}-${String(nextId).padStart(5, '0')}`;
      const configuredPaymentNote = database.prepare(`
        SELECT setting_value FROM site_settings WHERE setting_key = 'payment_note'
      `).get()?.setting_value || defaultPaymentNote;
      const inserted = database.prepare(`
        INSERT INTO bookings (
          booking_id, hall_id, booking_date, slot, event_type, expected_guests,
          customer_name, customer_phone, customer_email, customer_user_id, special_requests,
          total_price_paise, payment_note, utm_source, utm_medium, utm_campaign
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        )
      `).run(
        bookingId,
        input.hallId,
        input.bookingDate,
        input.slot,
        input.eventType,
        input.expectedGuests,
        input.customerName,
        input.customerPhone,
        input.customerEmail || null,
        input.customerUserId || null,
        input.specialRequests || null,
        totalPrice,
        configuredPaymentNote,
        input.utmSource || null,
        input.utmMedium || null,
        input.utmCampaign || null
      );

      database.prepare(`
        INSERT INTO booking_status_history (booking_id, previous_status, new_status, note)
        VALUES (?, NULL, 'Pending', 'New public booking request')
      `).run(inserted.lastInsertRowid);

      return {
        bookingId,
        hallId: hall.id,
        hallName: hall.name,
        city: hall.city,
        bookingDate: input.bookingDate,
        slot: input.slot,
        eventType: input.eventType,
        expectedGuests: input.expectedGuests,
        customerName: input.customerName,
        status: 'Pending',
        totalPricePaise: totalPrice,
        paymentNote: configuredPaymentNote
      };
    });

    const booking = createBooking.immediate(values);
    response.status(201).json({
      success: true,
      booking,
      message: 'Your booking request is recorded as Pending. The hall manager must review it before it is confirmed. No email or SMS notification is configured.'
    });
  } catch (error) {
    if (error instanceof ApiRequestError) {
      response.status(error.status).json({
        error: error.message,
        ...(error.fields ? { fields: error.fields } : {})
      });
      return;
    }

    if (error.code === 'SQLITE_CONSTRAINT_TRIGGER') {
      const message = error.message.includes('maintenance')
        ? 'This hall is unavailable for scheduled maintenance on that date. Choose another date.'
        : 'That time is no longer available. Choose another date or time.';
      response.status(409).json({ error: message });
      return;
    }

    databaseUnavailable(response, error, 'create the booking request');
  } finally {
    if (database && database.open) database.close();
  }
});

function findBooking(database, bookingId, phone) {
  return database.prepare(`
    SELECT bookings.id, bookings.booking_id, bookings.booking_date, bookings.slot,
           bookings.event_type, bookings.expected_guests, bookings.customer_name,
           bookings.customer_phone, bookings.status, bookings.status_note,
           bookings.total_price_paise, bookings.payment_note, bookings.created_at,
           halls.name AS hall_name, halls.city AS hall_city
    FROM bookings
    JOIN halls ON halls.id = bookings.hall_id
    WHERE bookings.booking_id = ? AND bookings.customer_phone = ?
  `).get(bookingId, phone);
}

function mapBookingForLookup(database, booking) {
  const cancellation = database.prepare(`
    SELECT status, created_at, review_note
    FROM booking_cancellation_requests
    WHERE booking_id = ?
  `).get(booking.id);

  return {
    bookingId: booking.booking_id,
    hallName: booking.hall_name,
    city: booking.hall_city,
    bookingDate: booking.booking_date,
    slot: booking.slot,
    eventType: booking.event_type,
    expectedGuests: booking.expected_guests,
    customerName: booking.customer_name,
    status: booking.status,
    statusNote: booking.status_note,
    totalPricePaise: booking.total_price_paise,
    paymentNote: booking.payment_note,
    createdAt: booking.created_at,
    cancellationRequest: cancellation
      ? {
        status: cancellation.status,
        createdAt: cancellation.created_at,
        reviewNote: cancellation.review_note
      }
      : null
  };
}

app.post('/api/bookings/lookup', limitLookupRequests, requireCsrf, (request, response) => {
  const body = request.validatedBody;
  const bookingId = typeof body.bookingId === 'string' ? body.bookingId.trim().toUpperCase() : '';
  const phone = typeof body.phone === 'string' ? body.phone.replace(/\s+/g, '') : '';
  const errors = {};

  if (!isValidBookingId(bookingId)) errors.bookingId = 'Enter the booking ID exactly as it appears on your receipt.';
  if (!/^[6-9]\d{9}$/.test(phone)) errors.phone = 'Enter the same 10-digit Indian mobile number used for the booking.';
  if (Object.keys(errors).length > 0) {
    response.status(400).json({ error: 'Please correct the highlighted details.', fields: errors });
    return;
  }

  let database;

  try {
    database = openDatabase();
    const booking = findBooking(database, bookingId, phone);
    if (!booking) {
      response.status(404).json({ error: 'We could not find a booking with those details. Check the booking ID and mobile number and try again.' });
      return;
    }

    response.json({ booking: mapBookingForLookup(database, booking) });
  } catch (error) {
    databaseUnavailable(response, error, 'look up the booking');
  } finally {
    if (database && database.open) database.close();
  }
});

app.post('/api/bookings/:bookingId/cancellation', limitCancellationRequests, requireCsrf, (request, response) => {
  const body = request.validatedBody;
  const bookingId = typeof request.params.bookingId === 'string' ? request.params.bookingId.trim().toUpperCase() : '';
  const phone = typeof body.phone === 'string' ? body.phone.replace(/\s+/g, '') : '';
  const note = typeof body.note === 'string' ? body.note.trim() : '';
  const errors = {};

  if (!isValidBookingId(bookingId)) errors.bookingId = 'The booking ID is not valid.';
  if (!/^[6-9]\d{9}$/.test(phone)) errors.phone = 'Enter the same 10-digit Indian mobile number used for the booking.';
  if (note.length > 1000) errors.note = 'Keep the cancellation note under 1,000 characters.';
  if (Object.keys(errors).length > 0) {
    response.status(400).json({ error: 'Please correct the highlighted details.', fields: errors });
    return;
  }

  let database;

  try {
    database = openDatabase();
    const requestCancellation = database.transaction(() => {
      const booking = findBooking(database, bookingId, phone);
      if (!booking) {
        throw new ApiRequestError(404, 'We could not find a booking with those details. Check the booking ID and mobile number and try again.');
      }
      if (!['Pending', 'Approved'].includes(booking.status)) {
        throw new ApiRequestError(409, `A cancellation request cannot be made for a booking with ${booking.status.toLowerCase()} status.`);
      }

      const existingRequest = database.prepare(`
        SELECT id FROM booking_cancellation_requests WHERE booking_id = ?
      `).get(booking.id);
      if (existingRequest) {
        throw new ApiRequestError(409, 'A cancellation request has already been sent for this booking. It has not been cancelled yet.');
      }

      database.prepare(`
        INSERT INTO booking_cancellation_requests (booking_id, customer_note)
        VALUES (?, ?)
      `).run(booking.id, note || null);
      return mapBookingForLookup(database, booking);
    });

    const booking = requestCancellation.immediate();
    response.status(201).json({
      success: true,
      booking,
      message: 'Your cancellation request has been recorded. Your booking is not cancelled yet; the hall manager must review the request. No email or SMS notification is configured.'
    });
  } catch (error) {
    if (error instanceof ApiRequestError) {
      response.status(error.status).json({ error: error.message });
      return;
    }
    databaseUnavailable(response, error, 'request a booking cancellation');
  } finally {
    if (database && database.open) database.close();
  }
});

app.post('/api/contact', limitContactRequests, requireCsrf, (request, response) => {
  const body = request.validatedBody;

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const phone = typeof body.phone === 'string' ? body.phone.replace(/\s+/g, '') : '';
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const subject = typeof body.subject === 'string' ? body.subject.trim() : '';
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  const utmSource = typeof body.utm_source === 'string' ? body.utm_source.trim().slice(0, 200) : '';
  const utmMedium = typeof body.utm_medium === 'string' ? body.utm_medium.trim().slice(0, 200) : '';
  const utmCampaign = typeof body.utm_campaign === 'string' ? body.utm_campaign.trim().slice(0, 200) : '';
  const errors = {};

  if (name.length < 2 || name.length > 100) errors.name = 'Enter your name (2 to 100 characters).';
  if (!/^[6-9]\d{9}$/.test(phone)) errors.phone = 'Enter a valid 10-digit Indian mobile number.';
  if (!isValidEmail(email) || email.length > 254) errors.email = 'Enter a valid email address, or leave this optional field blank.';
  if (subject.length < 3 || subject.length > 120) errors.subject = 'Enter a subject (3 to 120 characters).';
  if (message.length < 10 || message.length > 3000) errors.message = 'Write a message between 10 and 3,000 characters.';
  if (body.privacy !== true && body.privacy !== 'on') errors.privacy = 'Please confirm that we can use these details to respond.';

  if (Object.keys(errors).length > 0) {
    response.status(400).json({ error: 'Please correct the highlighted fields.', fields: errors });
    return;
  }

  let database;

  try {
    database = new Database(databasePath, { timeout: 5000 });
    const insertContact = database.prepare(`
      INSERT INTO contact_submissions (
        name, phone, email, subject, message, utm_source, utm_medium, utm_campaign
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const result = insertContact.run(
      name,
      phone,
      email || null,
      subject,
      message,
      utmSource || null,
      utmMedium || null,
      utmCampaign || null
    );

    response.status(201).json({
      success: true,
      message: 'Your message has been recorded. No email or SMS notification is configured, so please keep this confirmation for your records.',
      reference: `CONTACT-${result.lastInsertRowid}`
    });
  } catch (error) {
    if (error.code === 'SQLITE_CANTOPEN' || (error.code === 'SQLITE_ERROR' && error.message.includes('no such table'))) {
      response.status(503).json({
        error: 'The message service is not ready yet. Please try again later or check back after the site administrator has initialized the database.'
      });
      return;
    }

    console.error('Unable to save contact submission:', error);
    response.status(500).json({ error: 'We could not save your message just now. Please try again.' });
  } finally {
    if (database && database.open) database.close();
  }
});

const admin = createAdminRouter({
  openDatabase,
  requireCsrf,
  databaseUnavailable,
  isValidIsoDate,
  getKarnatakaDate,
  defaultPaymentNote,
  uploadsDirectory,
  isProduction
});

app.use('/api/admin', admin.router);
app.get(['/admin', '/admin.html'], admin.sessionMiddleware, (request, response) => {
  if (!request.session?.adminId) {
    response.redirect(303, '/admin-login.html');
    return;
  }
  response.set('Cache-Control', 'no-store');
  response.sendFile(resolve(publicDirectory, 'admin.html'));
});
app.get(['/account', '/account.html'], (request, response) => {
  if (!request.session?.customerId) {
    response.redirect(303, '/customer-login.html');
    return;
  }
  response.set('Cache-Control', 'no-store');
  response.sendFile(resolve(publicDirectory, 'account.html'));
});

app.use('/uploads/halls', express.static(uploadsDirectory, {
  index: false,
  maxAge: isProduction ? '1h' : 0
}));

app.use(express.static(publicDirectory, {
  extensions: ['html'],
  maxAge: isProduction ? '1h' : 0,
  setHeaders(response, path) {
    if (path.endsWith('.html')) response.setHeader('Cache-Control', 'no-cache');
  }
}));

app.use((_request, response) => {
  response.status(404).sendFile(resolve(publicDirectory, '404.html'));
});

const port = Number.parseInt(process.env.PORT || '3000', 10);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be a valid TCP port between 1 and 65535.');
}

app.listen(port, () => {
  console.log(`Shagun is ready at http://localhost:${port}`);
});
