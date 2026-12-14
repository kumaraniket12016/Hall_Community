# Shagun

Shagun is a mobile-first community hall booking platform for Karnataka. Visitors can explore halls, check availability, submit a booking request without an account, and look up or request cancellation of a booking. Hall managers use a protected dashboard to review requests, manage hall information and maintenance, and export records.

The interface uses a warm pink-and-gold wedding theme, vanilla JavaScript ES modules, Express, and SQLite (`better-sqlite3`). It does not process online payments or send email/SMS messages.

## What is included

- Public home, hall listing/detail, booking, lookup, FAQ, contact, and not-found pages.
- Kannada toggle for the main interface labels; English is the default.
- Four-step booking request with server-side validation, availability checks, and transaction-protected conflict prevention.
- Private admin dashboard for bookings, cancellations, halls, image uploads, maintenance, availability, exports, audit history, payment instructions, and password changes.
- Eight seed hall records. Their prices, capacities, addresses, contact details, history, and facilities are intentionally unverified; the records say **Sample data - verify before publishing**. The supplied illustration is a project-created placeholder, not a venue photograph.

## Requirements

- Node.js 22 or newer and npm.
- A writable local directory for the SQLite database and uploaded images.
- A single running app instance when using SQLite. Do not horizontally scale this app or share one SQLite file across app instances.

## Run locally

From the project directory in PowerShell:

```powershell
Copy-Item .env.example .env
npm install
```

Edit `.env` before starting the app:

1. Replace `CSRF_SECRET` and `SESSION_SECRET` with different, private random values of at least 32 characters. For example, generate each independently with Node:

   ```powershell
   node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
   ```

2. Set `ADMIN_INITIAL_USERNAME` and `ADMIN_INITIAL_PASSWORD` for the first hall manager. Use at least 14 characters and no more than 72 UTF-8 bytes for the password. These values create an account only when the database has no admin; they do not reset an existing password.
3. Keep `.env` private and do not commit it.

Initialize the database and seed halls, then run the server:

```powershell
npm run db:init
npm start
```

Open `http://localhost:3000`. To use automatic server restarts during development, run `npm run dev`.

The default database and upload paths are `./data/shagun.sqlite` and `./data/uploads`. Set `DATABASE_PATH` and `UPLOADS_DIRECTORY` to writable absolute paths when needed. Uploaded hall images are served from `/uploads/halls/`; the original placeholder remains in the public assets.

For an existing database, run `npm run db:init` after deploying a schema update. Initialization applies the cancellation-review migration, adds missing seed records without overwriting existing halls, and does not reset admin passwords.

## Tests and verification

Run the API and bootstrap integration tests with:

```powershell
npm test
```

The test suite covers simultaneous same-slot booking requests, maintenance/past-date/capacity rejection, booking lookup and cancellation, admin login/session protection, CSRF, booking and cancellation review, audit and CSV output, payment settings, hall CRUD and image serving, maintenance conflicts, availability, and first-admin password preservation.

Before launch, also verify these user-facing acceptance checks:

1. At a 360px viewport, complete a booking without horizontal scrolling.
2. Complete the booking using only a keyboard, including date selection, confirmation, and receipt printing.
3. Confirm a printed receipt excludes navigation, banners, and action buttons.
4. Confirm unauthenticated requests are redirected from `/admin` and receive `401` from protected admin APIs.
5. Test the home, halls, hall detail, booking, lookup, FAQ, contact, login, and dashboard pages with the browser console open and the backend running.
6. Confirm two concurrent requests for the same hall, date, and slot yield one success and one conflict.

## Feature implementation map

| # | Required feature | Implementation |
|---|---|---|
| 1 | Dark mode, persisted and system-aware | `public/js/site.js`: `initializeTheme`, `applyTheme`; early theme setup in `public/js/theme.js` |
| 2 | Remembered cookie choice | `public/js/site.js`: `initializeCookieBanner`; banner markup in public page templates |
| 3 | Instant site search for halls, FAQs, and pages | `public/js/site.js`: `buildSearchItems`, `updateSearchSuggestions`, `handleSearchKeys`; hall and FAQ data from `src/server.js` and `public/data/faqs.json` |
| 4 | Back-to-top control | `public/js/site.js`: `initializeScrollControls`; `.back-to-top` in `public/css/site.css` |
| 5 | Accessible mobile menu | `public/js/site.js`: `initializeNavigation`; `.menu-toggle` and `.site-nav` styles in `public/css/site.css` |
| 6 | Page and button loading states | `public/js/site.js`: `initializeLoader`; `public/js/booking.js`, `public/js/admin-login.js`, `public/js/admin.js`; loader/spinner styles in `public/css/site.css` and `public/css/admin.css` |
| 7 | Hover and keyboard-focus styles | `public/css/design-system.css`, `public/css/site.css`, `public/css/admin.css`, `public/css/booking.css` |
| 8 | Scroll progress indicator | `public/js/site.js`: `initializeScrollControls`; `.scroll-progress` in `public/css/site.css` |
| 9 | Copy booking ID, phone, and address | `public/js/site.js`: `initializeCopyButtons`; `public/js/booking.js`: `renderReceipt`; `public/js/booking-lookup.js`: `renderBookingReceipt` |
| 10 | Clean receipt printing | `public/css/site.css` and `public/css/booking.css`: print rules; print actions in `public/js/booking.js` and `public/js/booking-lookup.js` |
| 11 | Sticky header | `public/css/design-system.css`: `.site-header` |
| 12 | Skip-to-content links | `public/index.html`, other public page templates, and `public/admin.html` |
| 13 | Admin password visibility toggle | `public/js/admin-login.js`: `#toggle-admin-password` handler |
| 14 | Session UTM capture and record storage | `public/js/common.js`: `captureUtmParameters`, `trackingFields`; booking/contact API handlers in `src/server.js` |
| 15 | Form success states | `public/js/booking.js`: `showSuccess`; `public/js/site.js`: `submitContactForm`; admin actions in `public/js/admin.js` |
| 16 | Specific inline validation and first-error focus | `public/js/booking.js`: `showFieldErrors`; `public/js/site.js`: `setContactFieldError`; `public/js/admin.js`: `showApiFieldErrors` |
| 17 | Booking, cancellation, and destructive-action confirmation | Native `<dialog>` elements in `public/booking.html`, `public/booking-lookup.html`, and `public/admin.html`; handlers in `public/js/booking.js`, `public/js/booking-lookup.js`, and `public/js/admin.js` |
| 18 | Automatically generated footer date | `public/js/site.js`: `renderFooter` |
| 19 | Keyboard-operable FAQ accordion and 10+ questions | `public/js/site.js`: `renderFaqs`; `public/data/faqs.json` |
| 20 | Floating contact shortcut | `.floating-contact` in public page templates; styles in `public/css/site.css`; opens the contact form. Call/WhatsApp links are intentionally omitted until verified hall-office numbers are configured. |

## Data, privacy, and operations

- Hall seed data is in `src/data/halls.json`; FAQ copy is in `public/data/faqs.json`; Kannada and English labels are in `public/locales/i18n.json`.
- No booking account is required. Booking lookup requires the booking ID and the phone number used for the request.
- Admin credentials are bcrypt-hashed. Admin cookies are HttpOnly and SameSite strict; production cookies use the Secure flag. CSRF tokens, login rate limits, Helmet headers, parameterized SQLite queries, and server-side validation protect state-changing routes.
- The contact and booking forms store records locally. No email, SMS, WhatsApp, online payment gateway, or external analytics integration is configured.
- Keep the SQLite database and upload directory private, persistent, and regularly backed up. Test restoring a backup before accepting live bookings. Do not copy a live SQLite database file by itself while it is being written; use SQLite's backup facility or stop the app cleanly first.
- The app uses a local SQLite database and local uploads. A hosting plan must preserve both directories across restarts and deployments for real bookings.

## Deployment

### Free preview deployment on Render

Render's free web service is suitable for a temporary preview, not for real bookings. Its free services have an ephemeral filesystem: SQLite changes and uploaded images are lost on service restarts, spin-down, or redeploy. Free services also spin down after inactivity, so the first visit may be delayed. Render explicitly advises against using free instances for production.

For a disposable preview:

1. Push the project to a Git provider and connect it as a new Render **Web Service**.
2. Use Node, build command `npm install`, and start command `npm run db:init && npm start`.
3. Set `NODE_ENV=production`, `CSRF_SECRET`, `SESSION_SECRET`, `ADMIN_INITIAL_USERNAME`, and `ADMIN_INITIAL_PASSWORD` in the Render environment settings. Use separate random secrets, not the example values. Set `DATABASE_PATH=./data/shagun.sqlite` and `UPLOADS_DIRECTORY=./data/uploads`.
4. Deploy and visit the service URL. Treat all stored booking data as disposable; never advertise this preview for live event bookings.

See Render's [free service limitations](https://render.com/docs/free) and [persistent disk documentation](https://render.com/docs/disks).

### Persistent deployment

Use a single-instance Node host with a durable writable disk, or another setup that preserves SQLite and uploads. On Render, a persistent disk is available for paid services, not free web services:

1. Attach a disk mounted at `/var/data`.
2. Set `DATABASE_PATH=/var/data/shagun.sqlite` and `UPLOADS_DIRECTORY=/var/data/uploads`.
3. Use build command `npm install` and start command `npm run db:init && npm start`. Initialization runs at startup, after the disk is mounted, and is safe to repeat.
4. Set `NODE_ENV=production`, distinct strong `CSRF_SECRET` and `SESSION_SECRET` values, and the first admin username/password in the host's private environment settings. Never expose these in frontend code or a public repository.
5. Configure a custom domain and HTTPS, verify the host reports healthy deployment, test an admin login and a full booking, then make and restore a database backup before accepting real traffic.
6. Ensure the provider's backups cover both `/var/data/shagun.sqlite` and `/var/data/uploads`. A database backup without uploaded files can leave broken hall galleries.

Free hosting plans change. Before going live, verify the current provider plan actually provides durable storage, HTTPS, enough service uptime, and backups. If it does not, use a paid persistent disk or move to infrastructure that supports the required SQLite storage model.

## Before going live

- [ ] Replace or verify every hall name, address, capacity, facility, history, price, rule, and contact detail in `src/data/halls.json`; remove the sample-data warning only after verification.
- [ ] Replace the placeholder illustration only with supplied or openly licensed images; record attribution and licence for each image and provide descriptive alt text.
- [ ] Confirm payment wording and UPI/advance instructions with each hall. Shagun does not collect payments.
- [ ] Set and test a strong unique admin password; keep `CSRF_SECRET` and `SESSION_SECRET` private and distinct.
- [ ] Choose a host with durable storage for both SQLite and uploaded images; do not use an ephemeral free instance for live bookings.
- [ ] Configure the domain, HTTPS, production environment variables, and a single app instance.
- [ ] Create automated backups, restrict access to them, and test a restore.
- [ ] Verify cancellation, approval, rejection, maintenance, contact-form, and booking-lookup procedures with the hall managers.
- [ ] Confirm the privacy notice and data-retention policy for customer names, phone numbers, email addresses, booking records, and contact submissions.
