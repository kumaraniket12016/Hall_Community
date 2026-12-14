import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import Database from 'better-sqlite3';
import test from 'node:test';

test('database initialization securely creates the first admin once without resetting its password', async () => {
  const projectRoot = resolve('.');
  const temporaryDirectory = mkdtempSync(join(tmpdir(), 'shagun-admin-bootstrap-'));
  const databasePath = join(temporaryDirectory, 'shagun-test.sqlite');
  const firstPassword = 'test-only-first-password-2026';

  function initialize(password) {
    execFileSync(process.execPath, ['src/db/init.js'], {
      cwd: projectRoot,
      env: {
        ...process.env,
        DATABASE_PATH: databasePath,
        ADMIN_INITIAL_USERNAME: 'First.Manager@example',
        ADMIN_INITIAL_PASSWORD: password
      },
      stdio: 'pipe'
    });
  }

  try {
    initialize(firstPassword);
    const database = new Database(databasePath);
    try {
      const admins = database.prepare('SELECT username, password_hash FROM admin_users').all();
      assert.equal(admins.length, 1);
      assert.equal(admins[0].username, 'first.manager@example');
      assert.equal(await bcrypt.compare(firstPassword, admins[0].password_hash), true);
    } finally {
      database.close();
    }

    initialize('test-only-second-password-2026');
    const databaseAfterRerun = new Database(databasePath);
    try {
      const admins = databaseAfterRerun.prepare('SELECT username, password_hash FROM admin_users').all();
      assert.equal(admins.length, 1);
      assert.equal(await bcrypt.compare(firstPassword, admins[0].password_hash), true);
      assert.equal(await bcrypt.compare('test-only-second-password-2026', admins[0].password_hash), false);
    } finally {
      databaseAfterRerun.close();
    }
  } finally {
    rmSync(temporaryDirectory, { recursive: true, force: true });
  }
});
