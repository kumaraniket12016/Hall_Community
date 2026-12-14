import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import test from 'node:test';
import Database from 'better-sqlite3';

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
    if (child.exitCode !== null) throw new Error('Booking API server exited before starting.');
    try {
      const response = await fetch(`${url}/api/halls`);
      if (response.ok) return;
      lastError = new Error(`Booking API server returned ${response.status} while starting.`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 100));
  }
  throw lastError || new Error('Booking API server did not start.');
}

test('booking API prevents overlaps and validates dates, capacity, lookup and cancellation', async (t) => {
  const projectRoot = resolve('.');
  const temporaryDirectory = mkdtempSync(join(tmpdir(), 'shagun-booking-api-'));
  const databasePath = join(temporaryDirectory, 'shagun-test.sqlite');
  const database = new Database(databasePath);
  database.pragma('foreign_keys = ON');
  database.exec(readFileSync(resolve(projectRoot, 'src/db/schema.sql'), 'utf8'));
  database.prepare(`
    INSERT INTO halls (id, slug, name, city, capacity, history)
    VALUES ('test-hall', 'test-hall', 'Test Hall', 'Bengaluru', 100, 'Test history')
  `).run();
  database.prepare(`
    INSERT INTO site_settings (setting_key, setting_value)
    VALUES ('payment_note', 'Test payment note from the editable site setting.')
  `).run();

  const port = await getAvailablePort();
  const child = spawn(process.execPath, ['src/server.js'], {
    cwd: projectRoot,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: String(port),
      DATABASE_PATH: databasePath,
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
  const csrfResponse = await fetch(`${baseUrl}/api/csrf-token`);
  assert.equal(csrfResponse.status, 200);
  const { token } = await csrfResponse.json();
  const cookie = csrfResponse.headers.get('set-cookie')?.split(';', 1)[0];
  assert.ok(cookie);
  const sharedBookingDate = getKarnatakaDate(3);

  async function submitBooking(overrides = {}) {
    return fetch(`${baseUrl}/api/bookings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie
      },
      body: JSON.stringify({
        hallId: 'test-hall',
        bookingDate: sharedBookingDate,
        slot: 'Morning',
        eventType: 'Wedding',
        expectedGuests: 50,
        customerName: 'Test Guest',
        customerPhone: '9876543210',
        customerEmail: '',
        specialRequests: '',
        utm_source: 'test-source',
        utm_medium: 'test-medium',
        utm_campaign: 'test-campaign',
        csrfToken: token,
        ...overrides
      })
    });
  }

  const simultaneous = await Promise.all([submitBooking(), submitBooking()]);
  const simultaneousResults = await Promise.all(simultaneous.map(async (response) => ({
    status: response.status,
    body: await response.json()
  })));
  assert.equal(simultaneousResults.filter((result) => result.status === 201).length, 1);
  assert.equal(simultaneousResults.filter((result) => result.status === 409).length, 1);
  const createdBooking = simultaneousResults.find((result) => result.status === 201).body.booking;
  assert.equal(createdBooking.status, 'Pending');
  assert.equal(createdBooking.paymentNote, 'Test payment note from the editable site setting.');
  const savedTracking = database.prepare(`
    SELECT utm_source, utm_medium, utm_campaign FROM bookings WHERE booking_id = ?
  `).get(createdBooking.bookingId);
  assert.deepEqual(savedTracking, {
    utm_source: 'test-source',
    utm_medium: 'test-medium',
    utm_campaign: 'test-campaign'
  });

  assert.throws(() => database.prepare(`
    INSERT INTO bookings (
      booking_id, hall_id, booking_date, slot, event_type, expected_guests,
      customer_name, customer_phone
    ) VALUES ('KHB-9999-99999', 'test-hall', ?, 'Morning', 'Wedding', 10, 'Another Guest', '9876543211')
  `).run(createdBooking.bookingDate), /no longer available/i);

  const otherSlot = await submitBooking({ slot: 'Evening' });
  assert.equal(otherSlot.status, 201);

  const maintenanceDate = getKarnatakaDate(5);
  database.prepare(`
    INSERT INTO maintenance_periods (hall_id, start_date, end_date, reason)
    VALUES ('test-hall', ?, ?, 'Test maintenance')
  `).run(maintenanceDate, maintenanceDate);
  const maintenance = await submitBooking({ bookingDate: maintenanceDate });
  assert.equal(maintenance.status, 409);
  assert.match((await maintenance.json()).error, /maintenance/i);

  const pastDate = await submitBooking({ bookingDate: getKarnatakaDate(-1) });
  assert.equal(pastDate.status, 400);
  assert.match((await pastDate.json()).error, /past dates/i);

  const overCapacity = await submitBooking({ bookingDate: getKarnatakaDate(6), expectedGuests: 101 });
  assert.equal(overCapacity.status, 400);
  assert.match((await overCapacity.json()).fields.expectedGuests, /capacity/i);

  const lookup = await fetch(`${baseUrl}/api/bookings/lookup`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: cookie
    },
    body: JSON.stringify({
      bookingId: createdBooking.bookingId,
      phone: '9876543210',
      csrfToken: token
    })
  });
  assert.equal(lookup.status, 200);
  assert.equal((await lookup.json()).booking.bookingId, createdBooking.bookingId);

  const cancellation = await fetch(`${baseUrl}/api/bookings/${createdBooking.bookingId}/cancellation`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: cookie
    },
    body: JSON.stringify({ phone: '9876543210', note: 'Plans changed', csrfToken: token })
  });
  assert.equal(cancellation.status, 201);
  const cancellationResult = await cancellation.json();
  assert.equal(cancellationResult.booking.status, 'Pending');
  assert.equal(cancellationResult.booking.cancellationRequest.status, 'Requested');
  assert.match(cancellationResult.message, /not cancelled yet/i);
});
