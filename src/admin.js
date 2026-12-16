import crypto from 'node:crypto';
import bcrypt from 'bcrypt';
import express from 'express';
import session from 'express-session';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const SESSION_LIFETIME_MS = 8 * 60 * 60 * 1000;
const DUMMY_BCRYPT_HASH = '$2a$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';
const BOOKING_STATUSES = new Set(['Pending', 'Approved', 'Rejected', 'Cancelled', 'Completed']);
const STATUS_TRANSITIONS = {
  Pending: new Set(['Approved', 'Rejected', 'Cancelled']),
  Approved: new Set(['Cancelled', 'Completed']),
  Rejected: new Set(),
  Cancelled: new Set(),
  Completed: new Set()
};

class AdminRequestError extends Error {
  constructor(status, message, fields = null) {
    super(message);
    this.name = 'AdminRequestError';
    this.status = status;
    this.fields = fields;
  }
}

export class SQLiteSessionStore extends session.Store {
  constructor(openDatabase) {
    super();
    this.openDatabase = openDatabase;
    this.cleanupTimer = setInterval(() => {
      let database;
      try {
        database = this.openDatabase();
        database.prepare('DELETE FROM sessions WHERE expired <= ?').run(Date.now());
      } catch (error) {
        console.error('Unable to remove expired admin sessions:', error);
      } finally {
        if (database && database.open) database.close();
      }
    }, 60 * 60 * 1000);
    this.cleanupTimer.unref();
  }

  get(sid, callback) {
    let database;
    try {
      database = this.openDatabase();
      const row = database.prepare('SELECT sess, expired FROM sessions WHERE sid = ?').get(sid);
      if (!row) {
        callback(null, null);
      } else if (row.expired <= Date.now()) {
        database.prepare('DELETE FROM sessions WHERE sid = ?').run(sid);
        callback(null, null);
      } else {
        callback(null, JSON.parse(row.sess));
      }
    } catch (error) {
      callback(error);
    } finally {
      if (database && database.open) database.close();
    }
  }

  set(sid, sessionData, callback) {
    let database;
    try {
      database = this.openDatabase();
      const expiresAt = sessionData.cookie?.expires
        ? Date.parse(sessionData.cookie.expires)
        : Date.now() + (sessionData.cookie?.maxAge || SESSION_LIFETIME_MS);
      database.prepare(`
        INSERT INTO sessions (sid, sess, expired) VALUES (?, ?, ?)
        ON CONFLICT(sid) DO UPDATE SET sess = excluded.sess, expired = excluded.expired
      `).run(sid, JSON.stringify(sessionData), Number.isFinite(expiresAt) ? expiresAt : Date.now() + SESSION_LIFETIME_MS);
      callback?.(null);
    } catch (error) {
      callback?.(error);
    } finally {
      if (database && database.open) database.close();
    }
  }

  touch(sid, sessionData, callback) {
    let database;
    try {
      database = this.openDatabase();
      const expiresAt = sessionData.cookie?.expires
        ? Date.parse(sessionData.cookie.expires)
        : Date.now() + (sessionData.cookie?.maxAge || SESSION_LIFETIME_MS);
      database.prepare('UPDATE sessions SET expired = ? WHERE sid = ?')
        .run(Number.isFinite(expiresAt) ? expiresAt : Date.now() + SESSION_LIFETIME_MS, sid);
      callback?.(null);
    } catch (error) {
      callback?.(error);
    } finally {
      if (database && database.open) database.close();
    }
  }

  destroy(sid, callback) {
    let database;
    try {
      database = this.openDatabase();
      database.prepare('DELETE FROM sessions WHERE sid = ?').run(sid);
      callback?.(null);
    } catch (error) {
      callback?.(error);
    } finally {
      if (database && database.open) database.close();
    }
  }
}

function isValidMonth(value) {
  return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value)
    && Number(value.slice(0, 4)) >= 1900;
}

function parseHall(row) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    city: row.city,
    address: row.address,
    capacity: row.capacity,
    facilities: JSON.parse(row.facilities_json),
    history: row.history,
    pricePerSlotRupees: row.price_per_slot_paise === null ? null : row.price_per_slot_paise / 100,
    imagePaths: JSON.parse(row.image_paths_json),
    contactPhone: row.contact_phone,
    contactEmail: row.contact_email,
    imageCredit: row.image_credit,
    imageLicense: row.image_license,
    verificationNote: row.verification_note,
    active: Boolean(row.is_active)
  };
}

function slugify(value) {
  return value.normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 100);
}

function optionalText(value, field, maxLength) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.trim().length > maxLength) {
    throw new AdminRequestError(400, `${field} must be no more than ${maxLength} characters.`, { [field]: `Use no more than ${maxLength} characters.` });
  }
  return value.trim();
}

function getHallInput(body, existing = null) {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const city = typeof body.city === 'string' ? body.city.trim() : '';
  const address = optionalText(body.address, 'address', 300);
  const history = typeof body.history === 'string' ? body.history.trim() : '';
  const phone = optionalText(body.contactPhone, 'contactPhone', 32);
  const email = optionalText(body.contactEmail, 'contactEmail', 254)?.toLowerCase() || null;
  const credit = optionalText(body.imageCredit, 'imageCredit', 300);
  const license = optionalText(body.imageLicense, 'imageLicense', 300);
  const verificationNote = '';
  const facilities = body.facilities;
  const errors = {};

  if (name.length < 2 || name.length > 150) errors.name = 'Enter a hall name between 2 and 150 characters.';
  if (city.length < 2 || city.length > 100) errors.city = 'Enter a city between 2 and 100 characters.';
  if ((history.length > 0 && history.length < 2) || history.length > 2000) errors.history = 'Enter a description between 2 and 2,000 characters, or leave it blank.';
  if (!Array.isArray(facilities) || facilities.length > 30
    || facilities.some((item) => typeof item !== 'string' || !item.trim() || item.trim().length > 80)) {
    errors.facilities = 'Enter up to 30 facilities, each no longer than 80 characters.';
  }
  if (phone && !/^\+?[0-9][0-9 ()-]{6,30}$/.test(phone)) errors.contactPhone = 'Enter a valid contact phone number or leave it blank.';
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.contactEmail = 'Enter a valid email address or leave it blank.';

  let capacity = null;
  if (body.capacity !== undefined && body.capacity !== null && body.capacity !== '') {
    capacity = Number(body.capacity);
    if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 1000000) {
      errors.capacity = 'Capacity must be a whole number greater than zero.';
    }
  }

  let priceInPaise = null;
  if (body.pricePerSlotRupees !== undefined && body.pricePerSlotRupees !== null && body.pricePerSlotRupees !== '') {
    const price = Number(body.pricePerSlotRupees);
    priceInPaise = Math.round(price * 100);
    if (!Number.isFinite(price) || price < 0 || !Number.isSafeInteger(priceInPaise)) {
      errors.pricePerSlotRupees = 'Enter a valid non-negative price in rupees or leave it blank.';
    }
  }

  if (Object.keys(errors).length) {
    throw new AdminRequestError(400, 'Please correct the highlighted hall details.', errors);
  }

  const slugSource = typeof body.slug === 'string' && body.slug.trim()
    ? body.slug.trim()
    : `${name}-${city}`;
  const slug = slugify(slugSource);
  if (!slug) throw new AdminRequestError(400, 'Enter a hall name and city that can be used to create its page address.');

  if (existing && existing.image_paths_json !== '[]' && (!credit || !license)) {
    throw new AdminRequestError(400, 'Add image attribution and licence details before saving a hall with images.', {
      imageCredit: 'Provide image credit.',
      imageLicense: 'Provide image licence.'
    });
  }

  return {
    slug,
    name,
    city,
    address,
    capacity,
    facilitiesJson: JSON.stringify([...new Set(facilities.map((item) => item.trim()))]),
    history,
    priceInPaise,
    imagePathsJson: existing?.image_paths_json || '[]',
    phone,
    email,
    credit,
    license,
    verificationNote
  };
}

function getBookingFilters(query) {
  const clauses = [];
  const values = [];
  const status = typeof query.status === 'string' ? query.status : '';
  const hallId = typeof query.hallId === 'string' ? query.hallId.trim() : '';
  const from = typeof query.from === 'string' ? query.from : '';
  const to = typeof query.to === 'string' ? query.to : '';
  const search = typeof query.q === 'string' ? query.q.trim().slice(0, 100) : '';

  if (status && status !== 'all') {
    if (!BOOKING_STATUSES.has(status)) throw new AdminRequestError(400, 'Choose a valid booking status.');
    clauses.push('b.status = ?');
    values.push(status);
  }
  if (hallId) {
    if (hallId.length > 100) throw new AdminRequestError(400, 'Choose a valid hall.');
    clauses.push('b.hall_id = ?');
    values.push(hallId);
  }
  if (from) {
    if (!isValidIsoDate(from)) throw new AdminRequestError(400, 'Choose a valid start date.');
    clauses.push('b.booking_date >= ?');
    values.push(from);
  }
  if (to) {
    if (!isValidIsoDate(to)) throw new AdminRequestError(400, 'Choose a valid end date.');
    clauses.push('b.booking_date <= ?');
    values.push(to);
  }
  if (from && to && from > to) throw new AdminRequestError(400, 'The start date must be on or before the end date.');
  if (search) {
    const escaped = search.replace(/[\\%_]/g, '\\$&');
    clauses.push(`(
      b.booking_id LIKE ? ESCAPE '\\'
      OR b.customer_name LIKE ? ESCAPE '\\'
      OR b.customer_phone LIKE ? ESCAPE '\\'
      OR h.name LIKE ? ESCAPE '\\'
    )`);
    values.push(`%${escaped}%`, `%${escaped}%`, `%${escaped}%`, `%${escaped}%`);
  }
  return { where: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', values };
}

function bookingSelect(database, filters, limit = null, offset = 0) {
  const limitClause = limit === null ? '' : 'LIMIT ? OFFSET ?';
  const parameters = limit === null ? filters.values : [...filters.values, limit, offset];
  return database.prepare(`
    SELECT b.id, b.booking_id, b.hall_id, b.booking_date, b.slot, b.event_type,
           b.expected_guests, b.customer_name, b.customer_phone, b.customer_email,
           b.special_requests, b.status, b.status_note, b.advance_received,
           b.total_price_paise, b.payment_note, b.utm_source, b.utm_medium,
           b.utm_campaign, b.created_at, b.updated_at, h.name AS hall_name,
           h.city AS hall_city, c.status AS cancellation_status,
           c.customer_note AS cancellation_customer_note,
           c.review_note AS cancellation_review_note
    FROM bookings b
    JOIN halls h ON h.id = b.hall_id
    LEFT JOIN booking_cancellation_requests c ON c.booking_id = b.id
    ${filters.where}
    ORDER BY b.booking_date DESC, b.created_at DESC
    ${limitClause}
  `).all(...parameters);
}

function csvCell(value) {
  const text = String(value ?? '').replace(/^[\s]*[=+\-@]/, (prefix) => `'${prefix}`);
  return `"${text.replace(/"/g, '""')}"`;
}

function respondError(response, error, action, databaseUnavailable) {
  if (error instanceof AdminRequestError) {
    response.status(error.status).json({
      error: error.message,
      ...(error.fields ? { fields: error.fields } : {})
    });
    return;
  }
  if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
    response.status(409).json({ error: 'That hall page address is already in use. Change the name or slug and try again.' });
    return;
  }
  if (error.code === 'SQLITE_CONSTRAINT_TRIGGER') {
    response.status(409).json({ error: error.message.includes('maintenance')
      ? 'This maintenance period overlaps a pending or approved booking.'
      : 'This change conflicts with an existing booking. Refresh the records and try again.' });
    return;
  }
  databaseUnavailable(response, error, action);
}

export function createAdminRouter({
  openDatabase,
  requireCsrf,
  databaseUnavailable,
  isValidIsoDate,
  getKarnatakaDate,
  defaultPaymentNote,
  uploadsDirectory,
  isProduction
}) {
  const sessionSecret = process.env.SESSION_SECRET;
  if (!sessionSecret || sessionSecret.length < 32 || sessionSecret.startsWith('replace-with-')) {
    throw new Error('Set SESSION_SECRET to a private random value of at least 32 characters in .env.');
  }

  const router = express.Router();
  const store = new SQLiteSessionStore(openDatabase);
  const sessionMiddleware = session({
    name: 'shagun-admin.sid',
    secret: sessionSecret,
    store,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    proxy: isProduction,
    cookie: {
      httpOnly: true,
      secure: isProduction,
      sameSite: 'strict',
      path: '/',
      maxAge: SESSION_LIFETIME_MS
    }
  });
  const limitLoginAttempts = createLoginLimiter();
  router.use(sessionMiddleware);
  router.use((_request, response, next) => {
    response.set('Cache-Control', 'no-store');
    next();
  });

  function requireAdmin(request, response, next) {
    if (!request.session?.adminId) {
      response.status(401).json({ error: 'Please sign in as an administrator to continue.' });
      return;
    }
    request.admin = { id: request.session.adminId, username: request.session.adminUsername };
    next();
  }

  router.get('/session', (request, response) => {
    response.set('Cache-Control', 'no-store');
    response.json({
      authenticated: Boolean(request.session?.adminId),
      username: request.session?.adminUsername || null
    });
  });

  router.use((error, _request, response, next) => {
    if (response.headersSent) {
      next(error);
      return;
    }
    if (error.type === 'entity.too.large') {
      response.status(413).json({ error: 'The image is larger than 5 MB. Choose a smaller image and try again.' });
      return;
    }
    if (error.code === 'SQLITE_CANTOPEN'
      || (error.code === 'SQLITE_ERROR' && error.message.includes('no such table'))) {
      databaseUnavailable(response, error, 'access the admin service');
      return;
    }
    console.error('Admin request failed before it could be handled:', error);
    response.status(500).json({ error: 'We could not complete this admin request. Please try again.' });
  });

  router.post('/login', limitLoginAttempts.middleware, requireCsrf, (request, response) => {
    const body = request.validatedBody;
    const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!/^[a-z0-9._@-]{3,50}$/.test(username) || password.length < 1 || Buffer.byteLength(password, 'utf8') > 72) {
      response.status(401).json({ error: 'The username or password is not correct.' });
      return;
    }

    let database;
    try {
      database = openDatabase();
      const admin = database.prepare(`
        SELECT id, username, password_hash FROM admin_users WHERE username = ?
      `).get(username);

      bcrypt.compare(password, admin?.password_hash || DUMMY_BCRYPT_HASH)
        .then((passwordMatches) => {
          if (!admin || !passwordMatches) {
            const lockout = limitLoginAttempts.recordFailure(request);
            if (lockout) {
              response.set('Retry-After', String(lockout.retryAfterSeconds));
              response.status(429).json({
                error: 'Too many incorrect password attempts. Please wait 2 minutes before trying again.',
                retryAfterSeconds: lockout.retryAfterSeconds,
                locked: true
              });
              return;
            }
            response.status(401).json({
              error: 'The username or password is not correct.',
              failedAttemptsRemaining: lockout?.failedAttemptsRemaining
                ?? Math.max(0, 3 - limitLoginAttempts.getFailureCount(request))
            });
            return;
          }
          limitLoginAttempts.reset(request);
          request.session.regenerate((regenerateError) => {
            if (regenerateError) {
              console.error('Unable to rotate the admin session after login:', regenerateError);
              response.status(500).json({ error: 'We could not start a secure admin session. Please try again.' });
              return;
            }
            request.session.adminId = admin.id;
            request.session.adminUsername = admin.username;
            request.session.save((saveError) => {
              if (saveError) {
                console.error('Unable to save the admin session:', saveError);
                response.status(500).json({ error: 'We could not save the admin session. Please try again.' });
                return;
              }
              response.set('Cache-Control', 'no-store');
              response.json({ success: true, username: admin.username });
            });
          });
        })
        .catch((error) => {
          console.error('Unable to verify admin credentials:', error);
          response.status(500).json({ error: 'We could not verify the sign-in details. Please try again.' });
        });
    } catch (error) {
      respondError(response, error, 'verify the admin sign-in', databaseUnavailable);
    } finally {
      if (database && database.open) database.close();
    }
  });

  router.post('/logout', requireAdmin, requireCsrf, (request, response) => {
    request.session.destroy((error) => {
      if (error) {
        console.error('Unable to end the admin session:', error);
        response.status(500).json({ error: 'We could not sign you out securely. Please try again.' });
        return;
      }
      response.clearCookie('shagun-admin.sid', {
        httpOnly: true,
        secure: isProduction,
        sameSite: 'strict',
        path: '/'
      });
      response.json({ success: true });
    });
  });

  router.get('/dashboard', requireAdmin, (request, response) => {
    let database;
    try {
      database = openDatabase();
      const today = getKarnatakaDate();
      const month = today.slice(0, 7);
      const monthLastDate = `${month}-${String(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()).padStart(2, '0')}`;
      const todayEvents = database.prepare(`
        SELECT b.booking_id AS bookingId, b.booking_date AS bookingDate, b.slot,
               b.event_type AS eventType, b.expected_guests AS expectedGuests,
               b.customer_name AS customerName, b.customer_phone AS customerPhone,
               b.status, h.name AS hallName, h.city
        FROM bookings b JOIN halls h ON h.id = b.hall_id
        WHERE b.booking_date = ? AND b.status IN ('Pending', 'Approved', 'Completed')
        ORDER BY b.slot, h.name
      `).all(today);
      const pendingBookings = database.prepare(`
        SELECT b.booking_id AS bookingId, b.booking_date AS bookingDate, b.slot,
               b.customer_name AS customerName, b.status, h.name AS hallName,
               h.city, b.created_at AS createdAt
        FROM bookings b JOIN halls h ON h.id = b.hall_id
        WHERE b.status = 'Pending'
        ORDER BY b.created_at ASC LIMIT 10
      `).all();
      const stats = database.prepare(`
        SELECT COUNT(*) AS total,
          SUM(CASE WHEN status = 'Pending' THEN 1 ELSE 0 END) AS pending,
          SUM(CASE WHEN status = 'Approved' THEN 1 ELSE 0 END) AS approved,
          SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END) AS completed
        FROM bookings WHERE booking_date BETWEEN ? AND ?
      `).get(`${month}-01`, monthLastDate);
      const pendingCancellations = database.prepare(`
        SELECT COUNT(*) AS count FROM booking_cancellation_requests WHERE status = 'Requested'
      `).get().count;

      response.set('Cache-Control', 'no-store');
      response.json({
        today,
        todayEvents,
        pendingBookings,
        pendingCancellations,
        month,
        monthlyStats: {
          total: stats.total || 0,
          pending: stats.pending || 0,
          approved: stats.approved || 0,
          completed: stats.completed || 0
        }
      });
    } catch (error) {
      respondError(response, error, 'load the admin dashboard', databaseUnavailable);
    } finally {
      if (database && database.open) database.close();
    }
  });

  router.get('/halls', requireAdmin, (_request, response) => {
    let database;
    try {
      database = openDatabase();
      const halls = database.prepare(`
        SELECT id, slug, name, city, address, capacity, facilities_json, history,
               price_per_slot_paise, image_paths_json, contact_phone, contact_email,
               image_credit, image_license, verification_note, is_active
        FROM halls ORDER BY is_active DESC, city, name
      `).all();
      response.set('Cache-Control', 'no-store');
      response.json({ halls: halls.map(parseHall) });
    } catch (error) {
      respondError(response, error, 'load the hall records', databaseUnavailable);
    } finally {
      if (database && database.open) database.close();
    }
  });

  router.post('/halls', requireAdmin, requireCsrf, (request, response) => {
    let database;
    try {
      const input = getHallInput(request.validatedBody);
      database = openDatabase();
      const id = `hall-${crypto.randomBytes(10).toString('hex')}`;
      database.prepare(`
        INSERT INTO halls (
          id, slug, name, city, address, capacity, facilities_json, history,
          price_per_slot_paise, contact_phone, contact_email, image_credit,
          image_license, verification_note
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id, input.slug, input.name, input.city, input.address, input.capacity,
        input.facilitiesJson, input.history, input.priceInPaise, input.phone,
        input.email, input.credit, input.license, input.verificationNote
      );
      const hall = database.prepare(`
        SELECT id, slug, name, city, address, capacity, facilities_json, history,
               price_per_slot_paise, image_paths_json, contact_phone, contact_email,
               image_credit, image_license, verification_note, is_active
        FROM halls WHERE id = ?
      `).get(id);
      response.status(201).json({ success: true, hall: parseHall(hall) });
    } catch (error) {
      respondError(response, error, 'create the hall', databaseUnavailable);
    } finally {
      if (database && database.open) database.close();
    }
  });

  router.put('/halls/:hallId', requireAdmin, requireCsrf, (request, response) => {
    let database;
    try {
      database = openDatabase();
      const existing = database.prepare('SELECT * FROM halls WHERE id = ?').get(request.params.hallId);
      if (!existing) throw new AdminRequestError(404, 'This hall could not be found.');
      const input = getHallInput(request.validatedBody, existing);
      database.prepare(`
        UPDATE halls SET slug = ?, name = ?, city = ?, address = ?, capacity = ?,
          facilities_json = ?, history = ?, price_per_slot_paise = ?,
          contact_phone = ?, contact_email = ?, image_credit = ?, image_license = ?,
          verification_note = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(
        input.slug, input.name, input.city, input.address, input.capacity,
        input.facilitiesJson, input.history, input.priceInPaise, input.phone,
        input.email, input.credit, input.license, input.verificationNote,
        request.params.hallId
      );
      const hall = database.prepare(`
        SELECT id, slug, name, city, address, capacity, facilities_json, history,
               price_per_slot_paise, image_paths_json, contact_phone, contact_email,
               image_credit, image_license, verification_note, is_active
        FROM halls WHERE id = ?
      `).get(request.params.hallId);
      response.json({ success: true, hall: parseHall(hall) });
    } catch (error) {
      respondError(response, error, 'update the hall', databaseUnavailable);
    } finally {
      if (database && database.open) database.close();
    }
  });

  router.delete('/halls/:hallId', requireAdmin, requireCsrf, (request, response) => {
    let database;
    try {
      database = openDatabase();
      const hall = database.prepare('SELECT id FROM halls WHERE id = ? AND is_active = 1').get(request.params.hallId);
      if (!hall) throw new AdminRequestError(404, 'This active hall could not be found.');
      const booking = database.prepare(`
        SELECT 1 FROM bookings WHERE hall_id = ? AND status IN ('Pending', 'Approved') LIMIT 1
      `).get(hall.id);
      if (booking) throw new AdminRequestError(409, 'This hall has pending or approved bookings. Resolve those bookings before removing the hall.');
      database.prepare(`
        UPDATE halls SET is_active = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?
      `).run(hall.id);
      response.json({ success: true, message: 'The hall is no longer listed publicly. Its historical booking records have been kept.' });
    } catch (error) {
      respondError(response, error, 'remove the hall', databaseUnavailable);
    } finally {
      if (database && database.open) database.close();
    }
  });

  router.post('/halls/:hallId/images', requireAdmin, requireCsrf,
    express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '5mb' }),
    async (request, response) => {
      let database;
      let savedPath = '';
      try {
        const contentType = request.get('content-type')?.split(';')[0].trim().toLowerCase();
        const signatures = {
          'image/jpeg': (buffer) => buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff,
          'image/png': (buffer) => buffer.length > 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
          'image/webp': (buffer) => buffer.length > 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP'
        };
        const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[contentType];
        if (!Buffer.isBuffer(request.body) || !extension || !signatures[contentType](request.body)) {
          throw new AdminRequestError(400, 'Upload a valid JPEG, PNG or WebP image no larger than 5 MB.');
        }
        database = openDatabase();
        const hall = database.prepare('SELECT id, image_paths_json, image_credit, image_license FROM halls WHERE id = ? AND is_active = 1')
          .get(request.params.hallId);
        if (!hall) throw new AdminRequestError(404, 'This active hall could not be found.');
        if (!hall.image_credit?.trim() || !hall.image_license?.trim()) {
          throw new AdminRequestError(400, 'Enter the image credit and licence on the hall form before uploading an image.');
        }
        const paths = JSON.parse(hall.image_paths_json);
        if (paths.length >= 12) throw new AdminRequestError(400, 'A hall can have up to 12 images.');
        const filename = `${crypto.randomBytes(16).toString('hex')}.${extension}`;
        savedPath = join(uploadsDirectory, filename);
        await mkdir(uploadsDirectory, { recursive: true });
        await writeFile(savedPath, request.body, { flag: 'wx' });
        paths.push(`/uploads/halls/${filename}`);
        database.prepare('UPDATE halls SET image_paths_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
          .run(JSON.stringify(paths), hall.id);
        response.status(201).json({ success: true, imagePath: `/uploads/halls/${filename}`, images: paths });
      } catch (error) {
        if (savedPath) {
          try {
            await unlink(savedPath);
          } catch (cleanupError) {
            if (cleanupError.code !== 'ENOENT') console.error('Unable to remove an unlinked hall image:', cleanupError);
          }
        }
        respondError(response, error, 'upload the hall image', databaseUnavailable);
      } finally {
        if (database && database.open) database.close();
      }
    });

  router.get('/bookings', requireAdmin, (request, response) => {
    let database;
    try {
      const filters = getBookingFilters(request.query);
      const page = Number(request.query.page || 1);
      const requestedLimit = Number(request.query.limit || 50);
      if (!Number.isSafeInteger(page) || page < 1 || page > 100000 || !Number.isSafeInteger(requestedLimit)
        || requestedLimit < 1 || requestedLimit > 100) {
        throw new AdminRequestError(400, 'Choose a valid booking records page.');
      }
      database = openDatabase();
      const total = database.prepare(`
        SELECT COUNT(*) AS count FROM bookings b JOIN halls h ON h.id = b.hall_id ${filters.where}
      `).get(...filters.values).count;
      const pageSize = requestedLimit;
      const bookings = bookingSelect(database, filters, pageSize, (page - 1) * pageSize);
      response.set('Cache-Control', 'no-store');
      response.json({
        total,
        page,
        pageSize,
        bookings: bookings.map((booking) => ({
        bookingId: booking.booking_id,
        hallId: booking.hall_id,
        hallName: booking.hall_name,
        city: booking.hall_city,
        bookingDate: booking.booking_date,
        slot: booking.slot,
        eventType: booking.event_type,
        expectedGuests: booking.expected_guests,
        customerName: booking.customer_name,
        customerPhone: booking.customer_phone,
        customerEmail: booking.customer_email,
        specialRequests: booking.special_requests,
        status: booking.status,
        statusNote: booking.status_note,
        advanceReceived: Boolean(booking.advance_received),
        totalPricePaise: booking.total_price_paise,
        createdAt: booking.created_at,
        cancellationRequest: booking.cancellation_status ? {
          status: booking.cancellation_status,
          customerNote: booking.cancellation_customer_note,
          reviewNote: booking.cancellation_review_note
        } : null,
        utm: {
          source: booking.utm_source,
          medium: booking.utm_medium,
          campaign: booking.utm_campaign
        }
        }))
      });
    } catch (error) {
      respondError(response, error, 'load booking records', databaseUnavailable);
    } finally {
      if (database && database.open) database.close();
    }
  });

  router.get('/bookings/export.csv', requireAdmin, (request, response) => {
    let database;
    try {
      const filters = getBookingFilters(request.query);
      database = openDatabase();
      const rows = bookingSelect(database, filters, 10000);
      const headings = [
        'Booking ID', 'Hall', 'City', 'Date', 'Slot', 'Event type', 'Guests',
        'Customer', 'Phone', 'Email', 'Status', 'Status note', 'Advance received',
        'Total price paise', 'UTM source', 'UTM medium', 'UTM campaign', 'Created at'
      ];
      const values = rows.map((row) => [
        row.booking_id, row.hall_name, row.hall_city, row.booking_date, row.slot,
        row.event_type, row.expected_guests, row.customer_name, row.customer_phone,
        row.customer_email, row.status, row.status_note, row.advance_received ? 'Yes' : 'No',
        row.total_price_paise, row.utm_source, row.utm_medium, row.utm_campaign, row.created_at
      ]);
      const csv = [headings, ...values].map((row) => row.map(csvCell).join(',')).join('\r\n');
      response.set({
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="shagun-bookings.csv"',
        'Cache-Control': 'no-store'
      });
      response.send(`\uFEFF${csv}`);
    } catch (error) {
      respondError(response, error, 'export booking records', databaseUnavailable);
    } finally {
      if (database && database.open) database.close();
    }
  });

  router.patch('/bookings/:bookingId/status', requireAdmin, requireCsrf, (request, response) => {
    const status = request.validatedBody.status;
    const note = typeof request.validatedBody.note === 'string' ? request.validatedBody.note.trim() : '';
    if (!BOOKING_STATUSES.has(status)) {
      response.status(400).json({ error: 'Choose a valid booking status.' });
      return;
    }
    if (note.length > 1000) {
      response.status(400).json({ error: 'Keep the note under 1,000 characters.', fields: { note: 'Keep the note under 1,000 characters.' } });
      return;
    }
    if (['Rejected', 'Cancelled'].includes(status) && note.length < 2) {
      response.status(400).json({ error: `Add a short note for the customer before changing the status to ${status.toLowerCase()}.`, fields: { note: 'A customer-facing note is required.' } });
      return;
    }

    let database;
    try {
      database = openDatabase();
      const updateStatus = database.transaction(() => {
        const booking = database.prepare('SELECT id, status FROM bookings WHERE booking_id = ?')
          .get(request.params.bookingId.trim().toUpperCase());
        if (!booking) throw new AdminRequestError(404, 'This booking could not be found.');
        if (!STATUS_TRANSITIONS[booking.status]?.has(status)) {
          throw new AdminRequestError(409, `A booking cannot be changed from ${booking.status} to ${status}.`);
        }
        database.prepare(`
          UPDATE bookings SET status = ?, status_note = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?
        `).run(status, note || null, booking.id);
        database.prepare(`
          INSERT INTO booking_status_history (booking_id, previous_status, new_status, note, changed_by)
          VALUES (?, ?, ?, ?, ?)
        `).run(booking.id, booking.status, status, note || null, request.admin.id);
        if (status === 'Cancelled') {
          database.prepare(`
            UPDATE booking_cancellation_requests
            SET status = 'Accepted', review_note = ?, reviewed_at = CURRENT_TIMESTAMP
            WHERE booking_id = ? AND status = 'Requested'
          `).run(note || null, booking.id);
        } else if (['Rejected', 'Completed'].includes(status)) {
          database.prepare(`
            UPDATE booking_cancellation_requests
            SET status = 'Declined', review_note = ?, reviewed_at = CURRENT_TIMESTAMP
            WHERE booking_id = ? AND status = 'Requested'
          `).run(note || null, booking.id);
        }
        return { previousStatus: booking.status, status, note: note || null };
      });
      const result = updateStatus.immediate();
      response.json({ success: true, ...result });
    } catch (error) {
      respondError(response, error, 'update the booking status', databaseUnavailable);
    } finally {
      if (database && database.open) database.close();
    }
  });

  router.patch('/bookings/:bookingId/advance', requireAdmin, requireCsrf, (request, response) => {
    const value = request.validatedBody.advanceReceived;
    if (typeof value !== 'boolean') {
      response.status(400).json({ error: 'Choose whether the advance has been received.' });
      return;
    }
    let database;
    try {
      database = openDatabase();
      const result = database.prepare(`
        UPDATE bookings SET advance_received = ?, updated_at = CURRENT_TIMESTAMP WHERE booking_id = ?
      `).run(value ? 1 : 0, request.params.bookingId.trim().toUpperCase());
      if (!result.changes) throw new AdminRequestError(404, 'This booking could not be found.');
      response.json({ success: true, advanceReceived: value });
    } catch (error) {
      respondError(response, error, 'update the advance payment record', databaseUnavailable);
    } finally {
      if (database && database.open) database.close();
    }
  });

  router.get('/audit-log', requireAdmin, (request, response) => {
    const bookingId = typeof request.query.bookingId === 'string' ? request.query.bookingId.trim().toUpperCase() : '';
    const limit = Number(request.query.limit || 100);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) {
      response.status(400).json({ error: 'Choose a valid audit-log page size.' });
      return;
    }
    let database;
    try {
      database = openDatabase();
      const values = [];
      let where = '';
      if (bookingId) {
        where = 'WHERE b.booking_id = ?';
        values.push(bookingId);
      }
      values.push(limit);
      const entries = database.prepare(`
        SELECT b.booking_id AS bookingId, h.previous_status AS previousStatus,
               h.new_status AS newStatus, h.note, h.changed_at AS changedAt,
               a.username AS changedBy
        FROM booking_status_history h
        JOIN bookings b ON b.id = h.booking_id
        LEFT JOIN admin_users a ON a.id = h.changed_by
        ${where}
        ORDER BY h.changed_at DESC, h.id DESC LIMIT ?
      `).all(...values);
      response.json({ entries });
    } catch (error) {
      respondError(response, error, 'load the booking audit log', databaseUnavailable);
    } finally {
      if (database && database.open) database.close();
    }
  });

  router.get('/cancellations', requireAdmin, (request, response) => {
    const status = typeof request.query.status === 'string' ? request.query.status : 'Requested';
    if (!['Requested', 'Accepted', 'Declined', 'all'].includes(status)) {
      response.status(400).json({ error: 'Choose a valid cancellation status.' });
      return;
    }
    let database;
    try {
      database = openDatabase();
      const rows = database.prepare(`
        SELECT c.id, c.status, c.customer_note AS customerNote,
               c.review_note AS reviewNote, c.created_at AS createdAt,
               b.booking_id AS bookingId, b.booking_date AS bookingDate,
               b.slot, b.status AS bookingStatus, b.customer_name AS customerName,
               b.customer_phone AS customerPhone, h.name AS hallName
        FROM booking_cancellation_requests c
        JOIN bookings b ON b.id = c.booking_id
        JOIN halls h ON h.id = b.hall_id
        WHERE (? = 'all' OR c.status = ?)
        ORDER BY CASE c.status WHEN 'Requested' THEN 0 ELSE 1 END, c.created_at DESC
        LIMIT 200
      `).all(status, status);
      response.json({ cancellations: rows });
    } catch (error) {
      respondError(response, error, 'load cancellation requests', databaseUnavailable);
    } finally {
      if (database && database.open) database.close();
    }
  });

  router.post('/cancellations/:id/review', requireAdmin, requireCsrf, (request, response) => {
    const decision = request.validatedBody.decision;
    const note = typeof request.validatedBody.note === 'string' ? request.validatedBody.note.trim() : '';
    const cancellationId = Number(request.params.id);
    if (!Number.isSafeInteger(cancellationId) || cancellationId < 1) {
      response.status(400).json({ error: 'Choose a valid cancellation request.' });
      return;
    }
    if (!['Accepted', 'Declined'].includes(decision)) {
      response.status(400).json({ error: 'Choose whether to accept or decline the cancellation request.' });
      return;
    }
    if (note.length < 2 || note.length > 1000) {
      response.status(400).json({ error: 'Enter a customer-facing note between 2 and 1,000 characters.', fields: { note: 'Enter a note between 2 and 1,000 characters.' } });
      return;
    }
    let database;
    try {
      database = openDatabase();
      const reviewCancellation = database.transaction(() => {
        const row = database.prepare(`
          SELECT c.id, c.status, c.booking_id, b.status AS booking_status
          FROM booking_cancellation_requests c JOIN bookings b ON b.id = c.booking_id
          WHERE c.id = ?
        `).get(cancellationId);
        if (!row) throw new AdminRequestError(404, 'This cancellation request could not be found.');
        if (row.status !== 'Requested') throw new AdminRequestError(409, 'This cancellation request has already been reviewed.');
        if (decision === 'Accepted' && !['Pending', 'Approved'].includes(row.booking_status)) {
          throw new AdminRequestError(409, `This booking is ${row.booking_status.toLowerCase()} and can no longer be cancelled from this request.`);
        }
        database.prepare(`
          UPDATE booking_cancellation_requests
          SET status = ?, review_note = ?, reviewed_at = CURRENT_TIMESTAMP WHERE id = ?
        `).run(decision, note, row.id);
        if (decision === 'Accepted') {
          database.prepare(`
            UPDATE bookings SET status = 'Cancelled', status_note = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
          `).run(note, row.booking_id);
          database.prepare(`
            INSERT INTO booking_status_history (booking_id, previous_status, new_status, note, changed_by)
            VALUES (?, ?, 'Cancelled', ?, ?)
          `).run(row.booking_id, row.booking_status, note, request.admin.id);
        } else {
          database.prepare('UPDATE bookings SET status_note = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
            .run(note, row.booking_id);
        }
        return { decision, bookingStatus: decision === 'Accepted' ? 'Cancelled' : row.booking_status };
      });
      response.json({ success: true, ...reviewCancellation.immediate() });
    } catch (error) {
      respondError(response, error, 'review the cancellation request', databaseUnavailable);
    } finally {
      if (database && database.open) database.close();
    }
  });

  router.patch('/settings/payment-note', requireAdmin, requireCsrf, (request, response) => {
    const note = typeof request.validatedBody.paymentNote === 'string'
      ? request.validatedBody.paymentNote.trim()
      : '';
    if (note.length < 5 || note.length > 1000) {
      response.status(400).json({ error: 'Enter payment instructions between 5 and 1,000 characters.', fields: { paymentNote: 'Enter 5 to 1,000 characters.' } });
      return;
    }
    let database;
    try {
      database = openDatabase();
      database.prepare(`
        INSERT INTO site_settings (setting_key, setting_value, updated_at)
        VALUES ('payment_note', ?, CURRENT_TIMESTAMP)
        ON CONFLICT(setting_key) DO UPDATE
        SET setting_value = excluded.setting_value, updated_at = CURRENT_TIMESTAMP
      `).run(note);
      response.json({ success: true, paymentNote: note });
    } catch (error) {
      respondError(response, error, 'save the payment instructions', databaseUnavailable);
    } finally {
      if (database && database.open) database.close();
    }
  });

  router.get('/settings', requireAdmin, (request, response) => {
    let database;
    try {
      database = openDatabase();
      const setting = database.prepare(`
        SELECT setting_value FROM site_settings WHERE setting_key = 'payment_note'
      `).get();
      response.json({ paymentNote: setting?.setting_value || defaultPaymentNote });
    } catch (error) {
      respondError(response, error, 'load the admin settings', databaseUnavailable);
    } finally {
      if (database && database.open) database.close();
    }
  });

  router.patch('/password', requireAdmin, requireCsrf, async (request, response) => {
    const currentPassword = typeof request.validatedBody.currentPassword === 'string'
      ? request.validatedBody.currentPassword
      : '';
    const newPassword = typeof request.validatedBody.newPassword === 'string'
      ? request.validatedBody.newPassword
      : '';
    const errors = {};
    if (!currentPassword || Buffer.byteLength(currentPassword, 'utf8') > 72) {
      errors.currentPassword = 'Enter your current password.';
    }
    if (newPassword.trim().length < 14 || Buffer.byteLength(newPassword, 'utf8') > 72) {
      errors.newPassword = 'Use at least 14 characters and no more than 72 UTF-8 bytes.';
    }
    if (currentPassword && currentPassword === newPassword) {
      errors.newPassword = 'Choose a new password that is different from your current password.';
    }
    if (Object.keys(errors).length) {
      response.status(400).json({ error: 'Please correct the password details.', fields: errors });
      return;
    }

    let database;
    try {
      database = openDatabase();
      const admin = database.prepare('SELECT password_hash FROM admin_users WHERE id = ?')
        .get(request.admin.id);
      if (!admin) throw new AdminRequestError(401, 'This admin account is no longer available. Sign in again.');
      const currentPasswordMatches = await bcrypt.compare(currentPassword, admin.password_hash);
      if (!currentPasswordMatches) {
        response.status(400).json({
          error: 'The current password is not correct.',
          fields: { currentPassword: 'Check the current password and try again.' }
        });
        return;
      }

      const passwordHash = await bcrypt.hash(newPassword, 12);
      database.transaction(() => {
        database.prepare(`
          UPDATE admin_users SET password_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?
        `).run(passwordHash, request.admin.id);
        const sessions = database.prepare('SELECT sid, sess FROM sessions').all();
        const deleteSession = database.prepare('DELETE FROM sessions WHERE sid = ?');
        for (const storedSession of sessions) {
          let sessionData;
          try {
            sessionData = JSON.parse(storedSession.sess);
          } catch (error) {
            console.error('Removing an unreadable stored admin session:', error);
            deleteSession.run(storedSession.sid);
            continue;
          }
          if (sessionData.adminId === request.admin.id && storedSession.sid !== request.sessionID) {
            deleteSession.run(storedSession.sid);
          }
        }
      }).immediate();
      response.json({ success: true, message: 'Your password was changed. Other sessions for this admin account were signed out.' });
    } catch (error) {
      if (error instanceof AdminRequestError) {
        response.status(error.status).json({ error: error.message });
      } else {
        respondError(response, error, 'change the admin password', databaseUnavailable);
      }
    } finally {
      if (database && database.open) database.close();
    }
  });

  router.get('/maintenance', requireAdmin, (request, response) => {
    const month = typeof request.query.month === 'string' ? request.query.month : '';
    if (month && !isValidMonth(month)) {
      response.status(400).json({ error: 'Choose a valid maintenance month.' });
      return;
    }
    let database;
    try {
      database = openDatabase();
      const rows = database.prepare(`
        SELECT m.id, m.hall_id AS hallId, h.name AS hallName, h.city,
               m.start_date AS startDate, m.end_date AS endDate, m.reason,
               m.created_at AS createdAt, a.username AS createdBy
        FROM maintenance_periods m
        JOIN halls h ON h.id = m.hall_id
        LEFT JOIN admin_users a ON a.id = m.created_by
        WHERE (? = '' OR (m.start_date <= ? AND m.end_date >= ?))
        ORDER BY m.start_date, h.name LIMIT 500
      `).all(month, `${month}-31`, `${month}-01`);
      response.json({ maintenance: rows });
    } catch (error) {
      respondError(response, error, 'load maintenance dates', databaseUnavailable);
    } finally {
      if (database && database.open) database.close();
    }
  });

  router.post('/maintenance', requireAdmin, requireCsrf, (request, response) => {
    const hallId = typeof request.validatedBody.hallId === 'string' ? request.validatedBody.hallId.trim() : '';
    const startDate = typeof request.validatedBody.startDate === 'string' ? request.validatedBody.startDate : '';
    const endDate = typeof request.validatedBody.endDate === 'string' ? request.validatedBody.endDate : '';
    const reason = typeof request.validatedBody.reason === 'string' ? request.validatedBody.reason.trim() : '';
    const errors = {};
    if (!hallId || hallId.length > 100) errors.hallId = 'Choose a hall.';
    if (!isValidIsoDate(startDate)) errors.startDate = 'Choose a valid start date.';
    if (!isValidIsoDate(endDate)) errors.endDate = 'Choose a valid end date.';
    if (isValidIsoDate(startDate) && isValidIsoDate(endDate) && endDate < startDate) {
      errors.endDate = 'The end date must be on or after the start date.';
    }
    if (reason.length < 3 || reason.length > 500) errors.reason = 'Enter a reason between 3 and 500 characters.';
    if (Object.keys(errors).length) {
      response.status(400).json({ error: 'Please correct the maintenance details.', fields: errors });
      return;
    }
    let database;
    try {
      database = openDatabase();
      const hall = database.prepare('SELECT id FROM halls WHERE id = ? AND is_active = 1').get(hallId);
      if (!hall) throw new AdminRequestError(404, 'Choose an active hall for the maintenance period.');
      const result = database.prepare(`
        INSERT INTO maintenance_periods (hall_id, start_date, end_date, reason, created_by)
        VALUES (?, ?, ?, ?, ?)
      `).run(hallId, startDate, endDate, reason, request.admin.id);
      response.status(201).json({ success: true, maintenanceId: result.lastInsertRowid });
    } catch (error) {
      respondError(response, error, 'schedule maintenance', databaseUnavailable);
    } finally {
      if (database && database.open) database.close();
    }
  });

  router.delete('/maintenance/:id', requireAdmin, requireCsrf, (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isSafeInteger(id) || id < 1) {
      response.status(400).json({ error: 'Choose a valid maintenance record.' });
      return;
    }
    let database;
    try {
      database = openDatabase();
      const result = database.prepare('DELETE FROM maintenance_periods WHERE id = ?').run(id);
      if (!result.changes) throw new AdminRequestError(404, 'This maintenance record could not be found.');
      response.json({ success: true });
    } catch (error) {
      respondError(response, error, 'remove the maintenance period', databaseUnavailable);
    } finally {
      if (database && database.open) database.close();
    }
  });

  router.get('/availability', requireAdmin, (request, response) => {
    const month = typeof request.query.month === 'string' ? request.query.month : '';
    if (!isValidMonth(month)) {
      response.status(400).json({ error: 'Choose a valid availability month.' });
      return;
    }
    let database;
    try {
      database = openDatabase();
      const [year, monthNumber] = month.split('-').map(Number);
      const daysInMonth = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
      const firstDate = `${month}-01`;
      const lastDate = `${month}-${String(daysInMonth).padStart(2, '0')}`;
      const halls = database.prepare(`
        SELECT id, name, city FROM halls WHERE is_active = 1 ORDER BY city, name LIMIT 100
      `).all();
      const reservations = database.prepare(`
        SELECT hall_id, booking_date, slot FROM bookings
        WHERE booking_date BETWEEN ? AND ? AND status IN ('Pending', 'Approved')
      `).all(firstDate, lastDate);
      const maintenance = database.prepare(`
        SELECT hall_id, start_date, end_date FROM maintenance_periods
        WHERE start_date <= ? AND end_date >= ?
      `).all(lastDate, firstDate);
      const reservationsByHallAndDate = new Map();
      for (const reservation of reservations) {
        const key = `${reservation.hall_id}|${reservation.booking_date}`;
        const entries = reservationsByHallAndDate.get(key) || [];
        entries.push(reservation.slot);
        reservationsByHallAndDate.set(key, entries);
      }
      const maintenanceByHall = new Map();
      for (const period of maintenance) {
        const periods = maintenanceByHall.get(period.hall_id) || [];
        periods.push(period);
        maintenanceByHall.set(period.hall_id, periods);
      }
      const days = [];
      for (let dayNumber = 1; dayNumber <= daysInMonth; dayNumber += 1) {
        const date = `${month}-${String(dayNumber).padStart(2, '0')}`;
        const entries = {};
        for (const hall of halls) {
          const reserved = reservationsByHallAndDate.get(`${hall.id}|${date}`) || [];
          const hallMaintenance = maintenanceByHall.get(hall.id) || [];
          const isMaintenance = hallMaintenance.some((item) =>
            date >= item.start_date && date <= item.end_date);
          const slots = {
            Morning: reserved.some((slot) => slot === 'Morning' || slot === 'Full day'),
            Evening: reserved.some((slot) => slot === 'Evening' || slot === 'Full day'),
            'Full day': reserved.some((slot) => slot === 'Full day')
              || (reserved.includes('Morning') && reserved.includes('Evening'))
          };
          const status = isMaintenance ? 'maintenance'
            : slots['Full day'] ? 'booked'
              : slots.Morning || slots.Evening ? 'partial' : 'available';
          entries[hall.id] = { status, slots };
        }
        days.push({ date, entries });
      }
      response.json({ month, halls, days });
    } catch (error) {
      respondError(response, error, 'load the availability overview', databaseUnavailable);
    } finally {
      if (database && database.open) database.close();
    }
  });

  return {
    router,
    sessionMiddleware,
    requireAdmin
  };
}

function createLoginLimiter() {
  const requestsByIp = new Map();
  const lockoutMs = 2 * 60 * 1000;
  const maxFailures = 3;

  function getClientState(request) {
    const now = Date.now();
    const current = requestsByIp.get(request.ip);
    if (!current || (current.lockedUntil && current.lockedUntil <= now)) {
      requestsByIp.delete(request.ip);
      return null;
    }
    return current;
  }

  function recordFailure(request) {
    const now = Date.now();
    const current = getClientState(request) || { failures: 0, lockedUntil: 0 };
    current.failures += 1;
    if (current.failures >= maxFailures) {
      current.lockedUntil = now + lockoutMs;
      current.failures = maxFailures;
      requestsByIp.set(request.ip, current);
      return { retryAfterSeconds: 120 };
    }
    requestsByIp.set(request.ip, current);
    return null;
  }

  function getFailureCount(request) {
    return getClientState(request)?.failures || 0;
  }

  function reset(request) {
    requestsByIp.delete(request.ip);
  }

  const middleware = (request, response, next) => {
    const now = Date.now();
    const current = getClientState(request);
    if (current?.lockedUntil && current.lockedUntil > now) {
      const retryAfterSeconds = Math.max(1, Math.ceil((current.lockedUntil - now) / 1000));
      response.set('Retry-After', String(retryAfterSeconds));
      response.status(429).json({
        error: 'Too many incorrect password attempts. Please wait before trying again.',
        retryAfterSeconds,
        locked: true
      });
      return;
    }
    if (requestsByIp.size > 1000) {
      for (const [ip, entry] of requestsByIp) {
        if (entry.lockedUntil && entry.lockedUntil <= now) requestsByIp.delete(ip);
      }
    }
    next();
  };

  return { middleware, recordFailure, getFailureCount, reset };
}
