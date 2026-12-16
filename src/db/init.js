import 'dotenv/config';
import bcrypt from 'bcrypt';
import Database from 'better-sqlite3';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const configuredDatabasePath = process.env.DATABASE_PATH || './data/shagun.sqlite';
const databasePath = isAbsolute(configuredDatabasePath)
  ? configuredDatabasePath
  : resolve(projectRoot, configuredDatabasePath);
const schemaPath = resolve(projectRoot, 'src/db/schema.sql');
const hallSeedPath = resolve(projectRoot, 'src/data/halls.json');

const schema = await readFile(schemaPath, 'utf8');
const halls = JSON.parse(await readFile(hallSeedPath, 'utf8'));

if (!Array.isArray(halls) || halls.length < 1 || halls.length > 10) {
  throw new Error('Hall seed data must contain between 1 and 10 entries.');
}

for (const hall of halls) {
  if (!hall.id || !hall.slug || !hall.name || !hall.city || typeof hall.history !== 'string' || !hall.image_paths) {
    throw new Error(`Hall seed entry is missing a required field: ${hall.id || hall.name || 'unknown'}`);
  }
}

await mkdir(dirname(databasePath), { recursive: true });
const database = new Database(databasePath);

try {
  database.pragma('foreign_keys = ON');
  database.pragma('journal_mode = WAL');
  database.pragma('busy_timeout = 5000');
  database.exec(schema);
  const cancellationColumns = database.pragma('table_info(booking_cancellation_requests)');
  if (!cancellationColumns.some((column) => column.name === 'review_note')) {
    database.exec('ALTER TABLE booking_cancellation_requests ADD COLUMN review_note TEXT');
  }
  const bookingColumns = database.pragma('table_info(bookings)');
  if (!bookingColumns.some((column) => column.name === 'customer_user_id')) {
    database.exec('ALTER TABLE bookings ADD COLUMN customer_user_id INTEGER REFERENCES customer_users(id) ON DELETE SET NULL');
  }
  database.exec('CREATE INDEX IF NOT EXISTS idx_bookings_customer_user ON bookings (customer_user_id, created_at)');
  database.prepare(`
    INSERT OR IGNORE INTO site_settings (setting_key, setting_value)
    VALUES ('payment_note', ?)
  `).run(process.env.PAYMENT_NOTE
    || 'Any advance is payable directly at the venue or via UPI to the hall office. Confirm payment instructions with the hall. Shagun does not process online payments.');
  const adminCount = database.prepare('SELECT COUNT(*) AS count FROM admin_users').get().count;
  const initialUsername = process.env.ADMIN_INITIAL_USERNAME?.trim().toLowerCase() || '';
  const initialPassword = process.env.ADMIN_INITIAL_PASSWORD || '';
  if (adminCount === 0 && (initialUsername || initialPassword)) {
    if (!/^[a-z0-9._@-]{3,50}$/.test(initialUsername)) {
      throw new Error('ADMIN_INITIAL_USERNAME must contain 3–50 letters, numbers, dots, @ signs, underscores or hyphens.');
    }
    if (initialPassword.trim().length < 14 || Buffer.byteLength(initialPassword, 'utf8') > 72) {
      throw new Error('ADMIN_INITIAL_PASSWORD must contain at least 14 characters and no more than 72 UTF-8 bytes.');
    }
    const passwordHash = await bcrypt.hash(initialPassword, 12);
    database.prepare(`
      INSERT INTO admin_users (username, password_hash) VALUES (?, ?)
    `).run(initialUsername, passwordHash);
    console.log(`Created the initial admin account for "${initialUsername}".`);
  } else if (adminCount === 0) {
    console.warn('No admin account created. Set ADMIN_INITIAL_USERNAME and ADMIN_INITIAL_PASSWORD in .env, then run db:init again.');
  }
  const insertHall = database.prepare(`
    INSERT OR IGNORE INTO halls (
      id, slug, name, city, address, capacity, facilities_json, history,
      price_per_slot_paise, image_paths_json, contact_phone, contact_email,
      image_credit, image_license, verification_note
    ) VALUES (
      @id, @slug, @name, @city, @address, @capacity, @facilities_json, @history,
      @price_per_slot_paise, @image_paths_json, @contact_phone, @contact_email,
      @image_credit, @image_license, @verification_note
    )
  `);

  const insertSeedHalls = database.transaction((hallRecords) => {
    for (const hall of hallRecords) {
      insertHall.run({
        ...hall,
        facilities_json: JSON.stringify(hall.facilities),
        image_paths_json: JSON.stringify(hall.image_paths),
        verification_note: hall.verification_note || ''
      });
    }
  });

  insertSeedHalls(halls);
  console.log(`Database initialized at ${databasePath} with ${halls.length} hall records.`);
} finally {
  database.close();
}
