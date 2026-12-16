import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import Database from 'better-sqlite3';
import test from 'node:test';

function getKarnatakaDate(offsetDays = 0) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());
  const part = (type) => parts.find((entry) => entry.type === type).value;
  const date = new Date(`${part('year')}-${part('month')}-${part('day')}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

async function getAvailablePort() {
  const probe = createServer();
  await new Promise((resolveListen, reject) => {
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', resolveListen);
  });
  const port = probe.address().port;
  await new Promise((resolveClose, reject) => probe.close((error) => error ? reject(error) : resolveClose()));
  return port;
}

async function waitForServer(url, child) {
  let lastError;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (child.exitCode !== null) throw new Error('Admin API server exited before starting.');
    try {
      const response = await fetch(`${url}/api/halls`);
      if (response.ok) return;
      lastError = new Error(`Admin API server returned ${response.status} while starting.`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 100));
  }
  throw lastError || new Error('Admin API server did not start.');
}

test('admin routes require login and support booking, hall, maintenance and settings management', async (t) => {
  const projectRoot = resolve('.');
  const temporaryDirectory = mkdtempSync(join(tmpdir(), 'shagun-admin-api-'));
  const databasePath = join(temporaryDirectory, 'shagun-test.sqlite');
  const uploadsDirectory = join(temporaryDirectory, 'uploads');
  const database = new Database(databasePath);
  database.pragma('foreign_keys = ON');
  database.exec(readFileSync(resolve(projectRoot, 'src/db/schema.sql'), 'utf8'));
  database.prepare(`
    INSERT INTO halls (id, slug, name, city, capacity, history)
    VALUES ('test-hall', 'test-hall', 'Test Hall', 'Bengaluru', 100, 'Test history')
  `).run();
  database.prepare(`
    INSERT INTO site_settings (setting_key, setting_value)
    VALUES ('payment_note', 'Test payment note for admin checks.')
  `).run();
  const passwordHash = await bcrypt.hash('correct horse battery staple 2025', 10);
  database.prepare(`
    INSERT INTO admin_users (username, password_hash) VALUES ('manager@example', ?)
  `).run(passwordHash);
  const firstBookingDate = getKarnatakaDate(3);
  const overlapDate = getKarnatakaDate(5);
  database.prepare(`
    INSERT INTO bookings (
      booking_id, hall_id, booking_date, slot, event_type, expected_guests,
      customer_name, customer_phone, status, utm_source
    ) VALUES
      ('KHB-2026-00001', 'test-hall', ?, 'Morning', 'Wedding', 50, 'Test Guest', '9876543210', 'Pending', '=SUM(1,2)'),
      ('KHB-2026-00002', 'test-hall', ?, 'Evening', 'Meeting', 20, 'Second Guest', '9876543211', 'Pending', NULL)
  `).run(firstBookingDate, overlapDate);
  database.prepare(`
    INSERT INTO booking_cancellation_requests (booking_id, customer_note)
    SELECT id, 'Plans have changed' FROM bookings WHERE booking_id = 'KHB-2026-00001'
  `).run();
  database.prepare(`
    INSERT INTO booking_status_history (booking_id, previous_status, new_status, note)
    SELECT id, NULL, 'Pending', 'New public booking request'
    FROM bookings WHERE booking_id = 'KHB-2026-00001'
  `).run();

  const port = await getAvailablePort();
  const child = spawn(process.execPath, ['src/server.js'], {
    cwd: projectRoot,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: String(port),
      DATABASE_PATH: databasePath,
      UPLOADS_DIRECTORY: uploadsDirectory,
      CSRF_SECRET: 'test-only-secret-that-is-long-enough-for-csrf',
      SESSION_SECRET: 'test-only-session-secret-that-is-long-enough'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let serverOutput = '';
  child.stdout.on('data', (chunk) => { serverOutput += chunk.toString(); });
  child.stderr.on('data', (chunk) => { serverOutput += chunk.toString(); });

  t.after(async () => {
    if (child.exitCode === null) child.kill();
    if (child.exitCode === null) {
      await new Promise((resolveExit) => {
        child.once('exit', resolveExit);
        setTimeout(resolveExit, 2000);
      });
    }
    database.close();
    rmSync(temporaryDirectory, { recursive: true, force: true });
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  await waitForServer(baseUrl, child).catch((error) => {
    throw new Error(`${error.message}\n${serverOutput}`);
  });

  const deniedPage = await fetch(`${baseUrl}/admin.html`, { redirect: 'manual' });
  assert.equal(deniedPage.status, 303);
  assert.equal(deniedPage.headers.get('location'), '/admin-login.html');
  const deniedApi = await fetch(`${baseUrl}/api/admin/dashboard`);
  assert.equal(deniedApi.status, 401);

  const csrfResponse = await fetch(`${baseUrl}/api/csrf-token`);
  const { token } = await csrfResponse.json();
  const csrfCookie = csrfResponse.headers.get('set-cookie')?.split(';', 1)[0];
  assert.ok(csrfCookie);

  const wrongLogin = await fetch(`${baseUrl}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: csrfCookie },
    body: JSON.stringify({ username: 'manager@example', password: 'not-the-password', csrfToken: token })
  });
  assert.equal(wrongLogin.status, 401);

  const login = await fetch(`${baseUrl}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: csrfCookie },
    body: JSON.stringify({ username: 'MANAGER@EXAMPLE', password: 'correct horse battery staple 2025', csrfToken: token })
  });
  assert.equal(login.status, 200);
  let sessionCookie = login.headers.get('set-cookie')?.split(';', 1)[0];
  assert.match(login.headers.get('set-cookie') || '', /HttpOnly/i);
  assert.ok(sessionCookie);
  let cookies = `${csrfCookie}; ${sessionCookie}`;

  async function adminRequest(path, { method = 'GET', body } = {}) {
    const headers = { Accept: 'application/json', Cookie: cookies };
    const options = { method, headers };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify({ ...body, csrfToken: token });
    }
    return fetch(`${baseUrl}${path}`, options);
  }

  const protectedPage = await fetch(`${baseUrl}/admin.html`, {
    headers: { Cookie: cookies }
  });
  assert.equal(protectedPage.status, 200);
  assert.match(await protectedPage.text(), /Manager dashboard/);

  const secondLogin = await fetch(`${baseUrl}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: csrfCookie },
    body: JSON.stringify({ username: 'manager@example', password: 'correct horse battery staple 2025', csrfToken: token })
  });
  assert.equal(secondLogin.status, 200);
  const secondSessionCookie = secondLogin.headers.get('set-cookie')?.split(';', 1)[0];
  const secondCookies = `${csrfCookie}; ${secondSessionCookie}`;

  const noCsrf = await fetch(`${baseUrl}/api/admin/settings/payment-note`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: cookies },
    body: JSON.stringify({ paymentNote: 'Unsafe update without a token.' })
  });
  assert.equal(noCsrf.status, 403);

  const invalidTransition = await adminRequest('/api/admin/bookings/KHB-2026-00001/status', {
    method: 'PATCH',
    body: { status: 'Completed', note: '' }
  });
  assert.equal(invalidTransition.status, 409);

  const approved = await adminRequest('/api/admin/bookings/KHB-2026-00001/status', {
    method: 'PATCH',
    body: { status: 'Approved', note: 'Please confirm setup details with the hall office.' }
  });
  assert.equal(approved.status, 200);

  const cancellationReview = await adminRequest('/api/admin/cancellations/1/review', {
    method: 'POST',
    body: { decision: 'Accepted', note: 'Your cancellation has been accepted.' }
  });
  assert.equal(cancellationReview.status, 200);
  assert.equal((await cancellationReview.json()).bookingStatus, 'Cancelled');
  const cancelledBooking = database.prepare(`
    SELECT status, status_note FROM bookings WHERE booking_id = 'KHB-2026-00001'
  `).get();
  assert.deepEqual(cancelledBooking, {
    status: 'Cancelled',
    status_note: 'Your cancellation has been accepted.'
  });

  const lookup = await fetch(`${baseUrl}/api/bookings/lookup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: csrfCookie },
    body: JSON.stringify({ bookingId: 'KHB-2026-00001', phone: '9876543210', csrfToken: token })
  });
  assert.equal(lookup.status, 200);
  const lookedUpBooking = (await lookup.json()).booking;
  assert.equal(lookedUpBooking.status, 'Cancelled');
  assert.equal(lookedUpBooking.statusNote, 'Your cancellation has been accepted.');
  assert.equal(lookedUpBooking.cancellationRequest.reviewNote, 'Your cancellation has been accepted.');

  const history = await adminRequest('/api/admin/audit-log?bookingId=KHB-2026-00001');
  assert.equal(history.status, 200);
  assert.equal((await history.json()).entries.length, 3);

  const filteredBookings = await adminRequest('/api/admin/bookings?status=Pending&page=1&limit=1');
  const filteredData = await filteredBookings.json();
  assert.equal(filteredData.total, 1);
  assert.equal(filteredData.bookings.length, 1);
  const csv = await adminRequest('/api/admin/bookings/export.csv');
  assert.equal(csv.status, 200);
  assert.match(await csv.text(), /"'=SUM\(1,2\)"/);

  const paymentNote = await adminRequest('/api/admin/settings/payment-note', {
    method: 'PATCH',
    body: { paymentNote: 'Advance is paid at the hall office after confirmation.' }
  });
  assert.equal(paymentNote.status, 200);
  const publicSettings = await fetch(`${baseUrl}/api/booking-settings`);
  assert.equal((await publicSettings.json()).paymentNote, 'Advance is paid at the hall office after confirmation.');

  const maintenanceStart = getKarnatakaDate(20);
  const maintenance = await adminRequest('/api/admin/maintenance', {
    method: 'POST',
    body: {
      hallId: 'test-hall',
      startDate: maintenanceStart,
      endDate: getKarnatakaDate(21),
      reason: 'Electrical maintenance'
    }
  });
  assert.equal(maintenance.status, 201);
  const blockedBooking = await fetch(`${baseUrl}/api/bookings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: csrfCookie },
    body: JSON.stringify({
      hallId: 'test-hall',
      bookingDate: maintenanceStart,
      slot: 'Morning',
      eventType: 'Wedding',
      expectedGuests: 30,
      customerName: 'Future Guest',
      customerPhone: '9876543212',
      csrfToken: token
    })
  });
  assert.equal(blockedBooking.status, 409);
  assert.match((await blockedBooking.json()).error, /maintenance/i);

  const overlappingMaintenance = await adminRequest('/api/admin/maintenance', {
    method: 'POST',
    body: {
      hallId: 'test-hall',
      startDate: overlapDate,
      endDate: overlapDate,
      reason: 'Should conflict with a pending event'
    }
  });
  assert.equal(overlappingMaintenance.status, 409);

  const newHall = await adminRequest('/api/admin/halls', {
    method: 'POST',
    body: {
      name: 'Test Community Hall',
      city: 'Mysuru',
      address: '',
      capacity: '',
      pricePerSlotRupees: '',
      facilities: ['Parking', 'Stage'],
      history: 'Sample history for admin API tests.',
      contactPhone: '',
      contactEmail: '',
      imageCredit: 'Test image owner',
      imageLicense: 'CC BY 4.0'
    }
  });
  assert.equal(newHall.status, 201);
  const newHallData = (await newHall.json()).hall;
  assert.equal(newHallData.verificationNote, '');

  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/rWQAAAAASUVORK5CYII=', 'base64');
  const upload = await fetch(`${baseUrl}/api/admin/halls/${newHallData.id}/images`, {
    method: 'POST',
    headers: {
      Cookie: cookies,
      'Content-Type': 'image/png',
      'X-CSRF-Token': token
    },
    body: png
  });
  assert.equal(upload.status, 201);
  const uploadData = await upload.json();
  assert.equal(uploadData.imagePath.startsWith('/uploads/halls/'), true);
  const uploadedImage = await fetch(`${baseUrl}${uploadData.imagePath}`);
  assert.equal(uploadedImage.status, 200);
  assert.match(uploadedImage.headers.get('content-type') || '', /image\/png/);
  assert.deepEqual(Buffer.from(await uploadedImage.arrayBuffer()), png);

  const updatedHall = await adminRequest(`/api/admin/halls/${newHallData.id}`, {
    method: 'PUT',
    body: {
      name: 'Test Community Hall Updated',
      slug: 'test-community-hall-updated',
      city: 'Mysuru',
      capacity: 250,
      pricePerSlotRupees: 12000.5,
      facilities: ['Parking', 'Stage', 'Kitchen'],
      history: 'Updated sample history.',
      contactPhone: '',
      contactEmail: '',
      imageCredit: 'Test image owner',
      imageLicense: 'CC BY 4.0'
    }
  });
  assert.equal(updatedHall.status, 200);
  const updatedHallData = (await updatedHall.json()).hall;
  assert.equal(updatedHallData.capacity, 250);
  assert.equal(updatedHallData.verificationNote, '');
  const removedHall = await adminRequest(`/api/admin/halls/${newHallData.id}`, {
    method: 'DELETE',
    body: {}
  });
  assert.equal(removedHall.status, 200);

  const availabilityMonth = maintenanceStart.slice(0, 7);
  const overview = await adminRequest(`/api/admin/availability?month=${availabilityMonth}`);
  assert.equal(overview.status, 200);
  assert.ok((await overview.json()).days.length >= 28);

  const passwordChange = await adminRequest('/api/admin/password', {
    method: 'PATCH',
    body: {
      currentPassword: 'correct horse battery staple 2025',
      newPassword: 'test-only-new-password-2026'
    }
  });
  assert.equal(passwordChange.status, 200);
  const revokedSession = await fetch(`${baseUrl}/api/admin/dashboard`, {
    headers: { Cookie: secondCookies }
  });
  assert.equal(revokedSession.status, 401);
  const oldPasswordLogin = await fetch(`${baseUrl}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: csrfCookie },
    body: JSON.stringify({ username: 'manager@example', password: 'correct horse battery staple 2025', csrfToken: token })
  });
  assert.equal(oldPasswordLogin.status, 401);
  const newPasswordLogin = await fetch(`${baseUrl}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: csrfCookie },
    body: JSON.stringify({ username: 'manager@example', password: 'test-only-new-password-2026', csrfToken: token })
  });
  assert.equal(newPasswordLogin.status, 200);
  sessionCookie = newPasswordLogin.headers.get('set-cookie')?.split(';', 1)[0];
  cookies = `${csrfCookie}; ${sessionCookie}`;

  const logout = await adminRequest('/api/admin/logout', { method: 'POST', body: {} });
  assert.equal(logout.status, 200);
  const afterLogout = await fetch(`${baseUrl}/api/admin/dashboard`, {
    headers: { Cookie: cookies }
  });
  assert.equal(afterLogout.status, 401);

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const failedLogin = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: csrfCookie },
      body: JSON.stringify({
        username: 'manager@example',
        password: 'definitely-wrong-password',
        csrfToken: token
      })
    });
    assert.equal(failedLogin.status, attempt === 3 ? 429 : 401);
  }
  const blockedLogin = await fetch(`${baseUrl}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: csrfCookie },
    body: JSON.stringify({
      username: 'manager@example',
      password: 'test-only-new-password-2026',
      csrfToken: token
    })
  });
  assert.equal(blockedLogin.status, 429);
  const blockedBody = await blockedLogin.json();
  assert.equal(blockedBody.locked, true);
  assert.ok(blockedBody.retryAfterSeconds >= 119);
});
