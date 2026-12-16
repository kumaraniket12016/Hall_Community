import { captureUtmParameters, escapeHtml, trackingFields } from './common.js';
import { applySampleAvailabilityPattern } from './availability-pattern.js';

const translationsUrl = '/locales/i18n.json';
const hallsUrl = '/api/halls';
const faqsUrl = '/data/faqs.json';
const searchPageEntries = [
  { title: 'Home', description: 'Shagun home and community celebrations', href: '/' },
  { title: 'Explore halls', description: 'Browse community halls by city, capacity, price or facility', href: '/halls.html' },
  { title: 'Frequently asked questions', description: 'Booking, payments, timings, rules and cancellation answers', href: '/faq.html' },
  { title: 'Contact Shagun', description: 'Ask a question or get help with a hall listing', href: '/contact.html' },
  { title: 'Request a hall booking', description: 'Choose a hall, date and time for your event', href: '/booking.html' },
  { title: 'Look up a booking', description: 'Check the status of an existing booking request', href: '/booking-lookup.html' }
];

const state = {
  halls: [],
  faqs: [],
  translations: {},
  searchItems: [],
  csrfToken: ''
};

function getTranslation(key) {
  return state.translations[key] || key;
}

function saveStorage(key, value) {
  try {
    window.localStorage.setItem(key, value);
  } catch (error) {
    console.error(`Could not save ${key} preference:`, error);
  }
}

function loadStorage(key) {
  try {
    return window.localStorage.getItem(key);
  } catch (error) {
    console.error(`Could not read ${key} preference:`, error);
    return null;
  }
}

function renderHeader() {
  const header = document.querySelector('[data-site-header]');
  header.innerHTML = `
    <a class="brand" href="/" aria-label="Shagun home">
      <img class="brand-logo" src="/images/shagun-logo.png" alt="" aria-hidden="true">
    </a>
    <form class="site-search" id="site-search" role="search" action="/halls.html">
      <label class="sr-only" for="site-search-input" data-i18n="search">${escapeHtml(getTranslation('search'))}</label>
      <span class="search-icon" aria-hidden="true">⌕</span>
      <input id="site-search-input" name="q" type="search" autocomplete="off" placeholder="${escapeHtml(getTranslation('search'))}" aria-autocomplete="list" aria-controls="search-suggestions" aria-expanded="false">
      <button class="search-submit" type="submit" aria-label="${escapeHtml(getTranslation('searchButton'))}" data-i18n="searchButton" data-i18n-aria-label="searchButton">${escapeHtml(getTranslation('searchButton'))}</button>
      <ul class="search-suggestions" id="search-suggestions" role="listbox" aria-label="Search suggestions" hidden></ul>
    </form>
    <button class="menu-toggle" type="button" aria-expanded="false" aria-controls="site-navigation" aria-label="Open menu">
      <span></span><span></span><span></span>
    </button>
    <nav class="site-nav" id="site-navigation" aria-label="Main navigation">
      <a href="/" data-i18n="home">${escapeHtml(getTranslation('home'))}</a>
      <a href="/halls.html" data-i18n="halls">${escapeHtml(getTranslation('halls'))}</a>
      <a href="/faq.html">FAQ</a>
      <a href="/contact.html" data-i18n="contact">${escapeHtml(getTranslation('contact'))}</a>
      <span data-customer-nav></span>
      <a class="nav-cta" href="/booking.html" data-i18n="bookNow">${escapeHtml(getTranslation('bookNow'))}</a>
    </nav>
    <div class="header-tools">
      <button class="icon-button language-toggle" type="button" aria-label="Switch to Kannada" title="ಕನ್ನಡ">ಕನ್ನಡ</button>
      <button class="icon-button theme-toggle" type="button" aria-pressed="false" aria-label="Turn on dark mode" title="Turn on dark mode"><span aria-hidden="true">◐</span></button>
    </div>
  `;

  header.querySelectorAll('[data-i18n]').forEach((element) => {
    const key = element.dataset.i18n;
    if (state.translations[key]) element.textContent = state.translations[key];
  });

  fetch('/api/customer/session', { headers: { Accept: 'application/json' } })
    .then((response) => response.ok ? response.json() : null)
    .then((sessionData) => {
      const placeholder = header.querySelector('[data-customer-nav]');
      if (!placeholder) return;
      if (sessionData?.authenticated) {
        placeholder.innerHTML = `
          <a class="customer-person-link" href="/account.html" aria-label="My bookings" title="My bookings">
            <svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"></circle><path d="M4.5 21c.7-4.2 3.2-6.3 7.5-6.3s6.8 2.1 7.5 6.3"></path></svg>
          </a>
          <button class="customer-logout-button" type="button">Log out</button>
        `;
        placeholder.querySelector('.customer-logout-button').addEventListener('click', async () => {
          const button = placeholder.querySelector('.customer-logout-button');
          button.disabled = true;
          try {
            const csrfToken = await getCsrfToken();
            const response = await fetch('/api/customer/logout', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
              body: JSON.stringify({ csrfToken })
            });
            if (!response.ok) throw new Error('We could not sign you out.');
            window.location.assign('/');
          } catch (error) {
            console.error('Customer logout failed:', error);
            button.disabled = false;
            alert(error.message);
          }
        });
      } else {
        placeholder.innerHTML = `
          <a href="/customer-login.html">Sign in</a>
          <a class="customer-person-link" href="/customer-signup.html" aria-label="Create an account" title="Create an account">
            <svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"></circle><path d="M4.5 21c.7-4.2 3.2-6.3 7.5-6.3s6.8 2.1 7.5 6.3"></path></svg>
          </a>
        `;
      }
    })
    .catch((error) => console.error('Could not check customer sign-in:', error));
}

function renderFooter() {
  const footer = document.querySelector('[data-site-footer]');
  const updatedDate = new Intl.DateTimeFormat(document.documentElement.lang === 'kn' ? 'kn-IN' : 'en-IN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  }).format(new Date());

  footer.innerHTML = `
    <div class="footer-main">
      <div class="footer-brand"><a class="brand" href="/" aria-label="Shagun home"><img class="brand-logo" src="/images/shagun-logo.png" alt="" aria-hidden="true"></a><p>A place for Karnataka’s people, traditions and celebrations.</p></div>
      <div class="footer-links"><strong>${escapeHtml(getTranslation('explore'))}</strong><a href="/halls.html">${escapeHtml(getTranslation('halls'))}</a><a href="/booking.html">${escapeHtml(getTranslation('bookNow'))}</a><a href="/booking-lookup.html">${escapeHtml(getTranslation('bookingLookup'))}</a><a href="/faq.html">${escapeHtml(getTranslation('faq'))}</a><a href="/contact.html">${escapeHtml(getTranslation('contact'))}</a></div>
      <div class="footer-note"><strong>${escapeHtml(getTranslation('aboutHallInformation'))}</strong><p>Confirm prices, venue rules and availability directly with the hall before making plans.</p></div>
    </div>
    <div class="footer-bottom"><span>© ${new Date().getFullYear()} Shagun</span><span>${escapeHtml(getTranslation('lastUpdated'))}: <time datetime="${new Date().toISOString().slice(0, 10)}">${escapeHtml(updatedDate)}</time></span><a href="/design-system.html">Design preview</a><a href="/admin-login.html">Hall manager sign in</a></div>
  `;
}

function applyLanguage(language) {
  const selectedLanguage = language === 'kn' ? 'kn' : 'en';
  const translations = window.__shagunTranslations || {};
  state.translations = translations[selectedLanguage] || translations.en || {};
  document.documentElement.lang = selectedLanguage;
  const button = document.querySelector('.language-toggle');

  if (button) {
    const isKannada = selectedLanguage === 'kn';
    button.textContent = isKannada ? 'English' : 'ಕನ್ನಡ';
    button.setAttribute('aria-label', isKannada ? 'Switch to English' : 'Switch to Kannada');
    button.title = button.getAttribute('aria-label');
  }

  document.querySelectorAll('[data-i18n]').forEach((element) => {
    const translation = getTranslation(element.dataset.i18n);
    if (translation !== element.dataset.i18n) element.textContent = translation;
  });

  const searchInput = document.querySelector('#site-search-input');
  if (searchInput) searchInput.placeholder = getTranslation('search');
  document.querySelectorAll('[data-i18n-aria-label]').forEach((element) => {
    element.setAttribute('aria-label', getTranslation(element.dataset.i18nAriaLabel));
  });
  const calendar = document.querySelector('#availability-calendar');
  if (calendar && calendar.dataset.month) {
    const [year, month] = calendar.dataset.month.split('-').map(Number);
    renderAvailabilityCalendar(calendar, new Date(year, month - 1, 1));
  }
  if (document.body.dataset.page === 'hall' && state.halls.length) renderHallDetail();
  renderFooter();
  saveStorage('shagun-language', selectedLanguage);
}

function applyTheme(theme) {
  const dark = theme === 'dark';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  const button = document.querySelector('.theme-toggle');
  if (!button) return;

  button.setAttribute('aria-pressed', String(dark));
  button.setAttribute('aria-label', dark ? 'Turn on light mode' : 'Turn on dark mode');
  button.title = button.getAttribute('aria-label');
  button.firstElementChild.textContent = dark ? '☼' : '◐';
  const themeColor = document.querySelector('meta[name="theme-color"]');
  if (themeColor) themeColor.content = dark ? '#1b1418' : '#fff5f7';
}

function initializeTheme() {
  const savedTheme = loadStorage('shagun-theme');
  const preference = window.matchMedia('(prefers-color-scheme: dark)');
  applyTheme(savedTheme || (preference.matches ? 'dark' : 'light'));
  preference.addEventListener('change', (event) => {
    if (!loadStorage('shagun-theme')) applyTheme(event.matches ? 'dark' : 'light');
  });
}

function initializeNavigation() {
  const menuButton = document.querySelector('.menu-toggle');
  const navigation = document.querySelector('.site-nav');
  const searchForm = document.querySelector('#site-search');

  menuButton.addEventListener('click', () => {
    const isOpen = menuButton.getAttribute('aria-expanded') === 'true';
    menuButton.setAttribute('aria-expanded', String(!isOpen));
    menuButton.setAttribute('aria-label', isOpen ? 'Open menu' : 'Close menu');
    navigation.classList.toggle('is-open', !isOpen);
  });

  navigation.addEventListener('click', (event) => {
    if (event.target.closest('a')) {
      menuButton.setAttribute('aria-expanded', 'false');
      menuButton.setAttribute('aria-label', 'Open menu');
      navigation.classList.remove('is-open');
    }
  });

  searchForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const query = searchForm.querySelector('input').value.trim();
    if (!query) return;
    const normalizedQuery = query.toLocaleLowerCase();
    const matchingItem = state.searchItems.find((item) =>
      `${item.title} ${item.description} ${item.searchText || ''}`.toLocaleLowerCase().includes(normalizedQuery)
    );
    window.location.assign(matchingItem?.href || `/halls.html?q=${encodeURIComponent(query)}`);
  });

  document.addEventListener('click', (event) => {
    if (!event.target.closest('#site-search')) closeSearchSuggestions();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closeSearchSuggestions();
      menuButton.setAttribute('aria-expanded', 'false');
      menuButton.setAttribute('aria-label', 'Open menu');
      navigation.classList.remove('is-open');
      searchForm.querySelector('input').blur();
    }
  });

  searchForm.querySelector('input').addEventListener('input', updateSearchSuggestions);
  searchForm.querySelector('input').addEventListener('keydown', handleSearchKeys);

  document.querySelector('.theme-toggle').addEventListener('click', () => {
    const nextTheme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    saveStorage('shagun-theme', nextTheme);
    applyTheme(nextTheme);
  });

  document.querySelector('.language-toggle').addEventListener('click', () => {
    const nextLanguage = document.documentElement.lang === 'kn' ? 'en' : 'kn';
    applyLanguage(nextLanguage);
  });
}

function buildSearchItems() {
  state.searchItems = [
    ...searchPageEntries,
    ...state.halls.map((hall) => ({
      title: hall.name,
      description: hall.city,
      href: `/hall.html?slug=${encodeURIComponent(hall.slug)}`,
      searchText: `${hall.name} ${hall.city} ${hall.address || ''} ${(hall.facilities || []).join(' ')}`
    })),
    ...state.faqs.map((faq) => ({
      title: faq.question,
      description: faq.category,
      href: `/faq.html?q=${encodeURIComponent(faq.question)}`,
      searchText: `${faq.question} ${faq.answer} ${faq.category}`
    }))
  ];
}

function closeSearchSuggestions() {
  const list = document.querySelector('#search-suggestions');
  const input = document.querySelector('#site-search-input');
  if (!list || !input) return;
  list.hidden = true;
  input.setAttribute('aria-expanded', 'false');
  input.removeAttribute('aria-activedescendant');
  list.querySelectorAll('[aria-selected="true"]').forEach((item) => item.setAttribute('aria-selected', 'false'));
}

function updateSearchSuggestions() {
  const input = document.querySelector('#site-search-input');
  const list = document.querySelector('#search-suggestions');
  const query = input.value.trim().toLocaleLowerCase();
  list.replaceChildren();

  if (query.length < 2) {
    closeSearchSuggestions();
    return;
  }

  const matches = state.searchItems
    .filter((item) => `${item.title} ${item.description} ${item.searchText || ''}`.toLocaleLowerCase().includes(query))
    .slice(0, 7);

  if (!matches.length) {
    const empty = document.createElement('li');
    empty.className = 'search-empty';
    empty.textContent = 'No matching halls, questions or pages.';
    list.append(empty);
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    return;
  }

  for (const [index, item] of matches.entries()) {
    const listItem = document.createElement('li');
    listItem.setAttribute('role', 'option');
    listItem.id = `search-option-${index}`;
    listItem.innerHTML = `<a href="${escapeHtml(item.href)}"><strong>${escapeHtml(item.title)}</strong><small>${escapeHtml(item.description)}</small></a>`;
    list.append(listItem);
  }

  list.hidden = false;
  input.setAttribute('aria-expanded', 'true');
}

function handleSearchKeys(event) {
  const list = document.querySelector('#search-suggestions');
  if (list.hidden) return;
  const options = [...list.querySelectorAll('[role="option"]')];
  if (!options.length) return;

  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const activeIndex = options.findIndex((option) => option.getAttribute('aria-selected') === 'true');
    const increment = event.key === 'ArrowDown' ? 1 : -1;
    const nextIndex = (activeIndex + increment + options.length) % options.length;
    options.forEach((option, index) => option.setAttribute('aria-selected', String(index === nextIndex)));
    event.currentTarget.setAttribute('aria-activedescendant', options[nextIndex].id);
  } else if (event.key === 'Enter') {
    const activeOption = options.find((option) => option.getAttribute('aria-selected') === 'true');
    if (activeOption) {
      event.preventDefault();
      activeOption.querySelector('a').click();
    }
  }
}

function formatPrice(priceInPaise) {
  if (!Number.isSafeInteger(priceInPaise) || priceInPaise < 0) return 'Price not listed';
  return `${new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(priceInPaise / 100)} per slot`;
}

function renderHallCard(hall) {
  const image = Array.isArray(hall.image_paths) && hall.image_paths[0]
    ? hall.image_paths[0]
    : '/images/halls/hall-placeholder.svg';
  const imageAlt = image.endsWith('hall-placeholder.svg')
    ? `Illustrated image placeholder for ${hall.name}; a venue photograph has not been supplied`
    : `${hall.name}, a community hall in ${hall.city}`;
  const capacity = Number.isSafeInteger(hall.capacity) ? `${hall.capacity.toLocaleString('en-IN')} guests` : 'Capacity not listed';

  return `
    <article class="hall-card">
      <a class="hall-card-image-link" href="/hall.html?slug=${encodeURIComponent(hall.slug)}" aria-label="View ${escapeHtml(hall.name)} details">
        <img src="${escapeHtml(image)}" alt="${escapeHtml(imageAlt)}" loading="lazy" decoding="async">
        <span class="hall-city-tag">${escapeHtml(hall.city)}</span>
      </a>
      <div class="hall-card-content">
        <p class="hall-card-location"><span aria-hidden="true">⌖</span> ${escapeHtml(hall.city)}, Karnataka</p>
        <h3><a href="/hall.html?slug=${encodeURIComponent(hall.slug)}">${escapeHtml(hall.name)}</a></h3>
        <div class="hall-card-facts"><span>${escapeHtml(capacity)}</span><span>${escapeHtml(formatPrice(hall.price_per_slot_paise))}</span></div>
        <a class="button button-outline button-full" href="/hall.html?slug=${encodeURIComponent(hall.slug)}">View hall details</a>
        <a class="button button-primary button-full" href="/booking.html?hallId=${encodeURIComponent(hall.id)}">Check dates &amp; request</a>
      </div>
    </article>
  `;
}

async function fetchHalls() {
  const response = await fetch(hallsUrl, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`Hall list request returned ${response.status}`);
  const halls = await response.json();
  if (!Array.isArray(halls)) throw new Error('Hall list response was not a list.');
  state.halls = halls;
  buildSearchItems();
  return halls;
}

function renderHomeHalls() {
  const container = document.querySelector('#home-halls');
  if (!container) return;

  if (!state.halls.length) {
    container.innerHTML = '<p class="empty-state">No hall listings are available just now.</p>';
    return;
  }

  container.innerHTML = state.halls.slice(0, 3).map(renderHallCard).join('');
}

function renderHallList() {
  const container = document.querySelector('#halls-list');
  if (!container) return;

  const query = new URLSearchParams(window.location.search);
  const searchQuery = (query.get('q') || '').trim().toLocaleLowerCase();
  const city = query.get('city') || '';
  const capacity = Number(query.get('capacity')) || 0;
  const price = Number(query.get('price')) || 0;
  const facility = (query.get('facility') || '').trim().toLocaleLowerCase();
  const searchInput = document.querySelector('#site-search-input');
  if (searchQuery && searchInput) searchInput.value = query.get('q');

  const citySelect = document.querySelector('#filter-city');
  for (const optionCity of [...new Set(state.halls.map((hall) => hall.city).filter(Boolean))].sort()) {
    const option = document.createElement('option');
    option.value = optionCity;
    option.textContent = optionCity;
    citySelect.append(option);
  }

  const filterForm = document.querySelector('#hall-filters');
  filterForm.elements.city.value = city;
  filterForm.elements.capacity.value = capacity ? String(capacity) : '';
  filterForm.elements.price.value = price ? String(price) : '';
  filterForm.elements.facility.value = query.get('facility') || '';

  const results = state.halls.filter((hall) => {
    if (city && hall.city !== city) return false;
    if (capacity && (!Number.isSafeInteger(hall.capacity) || hall.capacity < capacity)) return false;
    if (price && (!Number.isSafeInteger(hall.price_per_slot_paise) || hall.price_per_slot_paise > price)) return false;
    if (facility && !(hall.facilities || []).some((entry) => entry.toLocaleLowerCase().includes(facility))) return false;
    if (searchQuery && !`${hall.name} ${hall.city} ${hall.address || ''} ${(hall.facilities || []).join(' ')}`.toLocaleLowerCase().includes(searchQuery)) return false;
    return true;
  });

  container.innerHTML = results.map(renderHallCard).join('');
  document.querySelector('#results-count').textContent = `${results.length} ${results.length === 1 ? 'hall' : 'halls'} shown`;
  document.querySelector('#no-halls').hidden = results.length !== 0;

  filterForm.addEventListener('change', updateHallFilters);
  filterForm.addEventListener('input', (event) => {
    if (event.target.name === 'facility') updateHallFilters();
  });
  document.querySelector('#clear-filters').addEventListener('click', () => {
    filterForm.reset();
    updateHallFilters();
  });
}

function updateHallFilters() {
  const form = document.querySelector('#hall-filters');
  const params = new URLSearchParams();
  const query = new URLSearchParams(window.location.search).get('q');
  if (query) params.set('q', query);
  for (const key of ['city', 'capacity', 'price', 'facility']) {
    const value = form.elements[key].value.trim();
    if (value) params.set(key, value);
  }
  const nextUrl = params.size ? `/halls.html?${params}` : '/halls.html';
  window.history.replaceState(null, '', nextUrl);
  document.querySelector('#results-count').textContent = '';
  renderHallListWithoutListeners();
}

function renderHallListWithoutListeners() {
  const form = document.querySelector('#hall-filters');
  const params = new URLSearchParams(window.location.search);
  const query = (params.get('q') || '').toLocaleLowerCase();
  const city = params.get('city') || '';
  const capacity = Number(params.get('capacity')) || 0;
  const price = Number(params.get('price')) || 0;
  const facility = (params.get('facility') || '').toLocaleLowerCase();
  const halls = state.halls.filter((hall) =>
    (!city || hall.city === city)
    && (!capacity || (Number.isSafeInteger(hall.capacity) && hall.capacity >= capacity))
    && (!price || (Number.isSafeInteger(hall.price_per_slot_paise) && hall.price_per_slot_paise <= price))
    && (!facility || (hall.facilities || []).some((entry) => entry.toLocaleLowerCase().includes(facility)))
    && (!query || `${hall.name} ${hall.city} ${hall.address || ''} ${(hall.facilities || []).join(' ')}`.toLocaleLowerCase().includes(query))
  );
  document.querySelector('#halls-list').innerHTML = halls.map(renderHallCard).join('');
  document.querySelector('#results-count').textContent = `${halls.length} ${halls.length === 1 ? 'hall' : 'halls'} shown`;
  document.querySelector('#no-halls').hidden = halls.length !== 0;
}

function renderHallDetail() {
  const slug = new URLSearchParams(window.location.search).get('slug');
  const hall = state.halls.find((item) => item.slug === slug);
  const container = document.querySelector('#hall-detail-content');

  if (!hall || !container) {
    document.querySelector('#hall-not-found').hidden = false;
    return;
  }

  const image = Array.isArray(hall.image_paths) && hall.image_paths[0]
    ? hall.image_paths[0]
    : '/images/halls/hall-placeholder.svg';
  const isPlaceholder = image.endsWith('hall-placeholder.svg');
  const imageAlt = isPlaceholder
    ? `Illustrated placeholder for ${hall.name}; no venue photograph has been supplied`
    : `${hall.name} in ${hall.city}, Karnataka`;
  const facilities = (hall.facilities || []).length
    ? `<ul class="facility-list">${hall.facilities.map((facility) => `<li>${escapeHtml(facility)}</li>`).join('')}</ul>`
    : '<p>No facilities are listed. Contact the venue to ask what is available.</p>';
  const history = hall.history
    ? `<section class="detail-section card"><p class="eyebrow">A little about the space</p><h2>History</h2><p>${escapeHtml(hall.history)}</p></section>`
    : '';
  const address = hall.address
    ? `<p>${escapeHtml(hall.address)} <button class="copy-button" type="button" data-copy="${escapeHtml(hall.address)}" data-copy-kind="address">${escapeHtml(getTranslation('copyAddress'))}</button></p>`
    : '<p>Address not listed.</p>';
  const phone = hall.contact_phone
    ? `<p><a href="tel:${escapeHtml(hall.contact_phone)}">${escapeHtml(hall.contact_phone)}</a> <button class="copy-button" type="button" data-copy="${escapeHtml(hall.contact_phone)}" data-copy-kind="phone">${escapeHtml(getTranslation('copyPhone'))}</button></p>`
    : '<p>Phone number not listed.</p>';
  const email = hall.contact_email
    ? `<p><a href="mailto:${escapeHtml(hall.contact_email)}">${escapeHtml(hall.contact_email)}</a></p>`
    : '';
  const contactSubject = encodeURIComponent(`Question about ${hall.name}`);
  const contactMessage = encodeURIComponent(`I have a question about ${hall.name} in ${hall.city}.`);

  document.title = `${hall.name} — Shagun`;
  document.querySelector('meta[name="description"]').content = `Details, history, facilities and image information for ${hall.name} in ${hall.city}.`;
  document.querySelector('#hall-breadcrumb').textContent = hall.name;
  container.innerHTML = `
    <section class="hall-detail-hero panel">
      <div class="detail-image-wrap"><img class="detail-image" src="${escapeHtml(image)}" alt="${escapeHtml(imageAlt)}" loading="lazy" decoding="async"><p class="image-credit">${escapeHtml(hall.image_credit || 'Image credit not recorded.')}</p></div>
      <div class="detail-heading"><p class="eyebrow">${escapeHtml(hall.city)} · Karnataka</p><h1>${escapeHtml(hall.name)}</h1><p class="detail-price">${escapeHtml(formatPrice(hall.price_per_slot_paise))}</p><a class="button button-primary" href="/booking.html?hallId=${encodeURIComponent(hall.id)}">Check dates &amp; request</a><a class="button button-outline" href="/contact.html?subject=${contactSubject}&message=${contactMessage}">Ask about this hall</a></div>
    </section>
    <div class="hall-detail-grid">
      <div class="detail-main-column">
        ${history}
        <section class="detail-section card"><p class="eyebrow">Plan for your gathering</p><h2>Facilities</h2>${facilities}</section>
        <section class="detail-section card"><p class="eyebrow">Good to know</p><h2>Venue rules</h2><p>Contact the venue to ask about decorations, catering, timings, music, accessibility and event clean-up.</p></section>
        <section class="availability-panel card"><p class="eyebrow">Choose a date with confidence</p><h2>Date availability</h2><p>Red and yellow dates show an illustrative sample pattern only; they do not create actual booking blocks.</p><div class="availability-calendar" id="availability-calendar" aria-live="polite"></div></section>
      </div>
      <aside class="detail-sidebar card" aria-label="Hall information"><h2>At a glance</h2><dl class="hall-facts"><div><dt>City</dt><dd>${escapeHtml(hall.city)}</dd></div><div><dt>Address</dt><dd>${address}</dd></div><div><dt>Capacity</dt><dd>${Number.isSafeInteger(hall.capacity) ? `${hall.capacity.toLocaleString('en-IN')} guests` : 'Not listed'}</dd></div><div><dt>Price per slot</dt><dd>${escapeHtml(formatPrice(hall.price_per_slot_paise))}</dd></div><div><dt>Contact</dt><dd>${phone}${email}</dd></div></dl><a class="button button-primary button-full" href="/booking.html?hallId=${encodeURIComponent(hall.id)}">Check dates &amp; request</a><a class="button button-outline button-full" href="/contact.html?subject=${contactSubject}&message=${contactMessage}">Ask about this hall</a><a class="button button-outline button-full" href="/halls.html">Back to all halls</a></aside>
    </div>
  `;

  const detailImage = container.querySelector('.detail-image');
  detailImage.addEventListener('error', () => {
    detailImage.src = '/images/halls/hall-placeholder.svg';
    detailImage.alt = `Illustrated placeholder for ${hall.name}; the hall photograph could not be loaded`;
  }, { once: true });

  renderAvailabilityCalendar(
    container.querySelector('#availability-calendar'),
    new Date(new Date().getFullYear(), new Date().getMonth(), 1),
    hall.id
  );
}

async function renderAvailabilityCalendar(calendar, monthDate, hallId = calendar.dataset.hallId) {
  const requestId = Number(calendar.dataset.requestId || 0) + 1;
  calendar.dataset.requestId = String(requestId);
  const year = monthDate.getFullYear();
  const month = monthDate.getMonth();
  const monthLabel = new Intl.DateTimeFormat(document.documentElement.lang === 'kn' ? 'kn-IN' : 'en-IN', {
    month: 'long',
    year: 'numeric'
  }).format(monthDate);
  const firstWeekday = new Date(year, month, 1).getDay();
  const numberOfDays = new Date(year, month + 1, 0).getDate();
  const monthKey = `${year}-${String(month + 1).padStart(2, '0')}`;
  calendar.dataset.month = monthKey;
  calendar.dataset.hallId = hallId;
  calendar.innerHTML = `
    <div class="calendar-heading"><button class="calendar-month-button" type="button" data-month-shift="-1" aria-label="Previous month">‹</button><h3>${escapeHtml(monthLabel)}</h3><button class="calendar-month-button" type="button" data-month-shift="1" aria-label="Next month">›</button></div>
    <p class="loading-message" role="status">Checking dates…</p>
  `;
  calendar.dataset.month = `${year}-${String(month + 1).padStart(2, '0')}`;
  calendar.querySelectorAll('[data-month-shift]').forEach((button) => {
    button.addEventListener('click', () => {
      const nextMonth = new Date(year, month + Number(button.dataset.monthShift), 1);
      if (nextMonth < new Date(new Date().getFullYear(), new Date().getMonth(), 1)) return;
      renderAvailabilityCalendar(calendar, nextMonth, hallId);
    });
  });

  try {
    const response = await fetch(`/api/availability?hallId=${encodeURIComponent(hallId)}&month=${monthKey}`, {
      headers: { Accept: 'application/json' }
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `Availability request returned ${response.status}`);
    if (calendar.dataset.requestId !== String(requestId)) return;
    const weekdayNames = Array.from({ length: 7 }, (_, index) =>
      new Intl.DateTimeFormat(document.documentElement.lang === 'kn' ? 'kn-IN' : 'en-IN', { weekday: 'short' })
        .format(new Date(2023, 0, 1 + index))
    );
    const spaces = Array.from({ length: firstWeekday }, () => '<span class="calendar-gap" aria-hidden="true"></span>').join('');
    const labels = {
      available: 'Available',
      partial: 'Some slots booked',
      booked: 'Booked',
      maintenance: 'Maintenance',
      past: 'Past date'
    };
    const displayDays = applySampleAvailabilityPattern(data.days);
    const days = Array.from({ length: numberOfDays }, (_, index) => {
      const dayNumber = index + 1;
      const dateKey = `${monthKey}-${String(dayNumber).padStart(2, '0')}`;
      const dayAvailability = displayDays[dateKey];
      const status = dayAvailability?.status || 'booked';
      const dayLabel = new Intl.DateTimeFormat(document.documentElement.lang === 'kn' ? 'kn-IN' : 'en-IN', {
        weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
      }).format(new Date(year, month, dayNumber));
      const canChoose = ['available', 'partial'].includes(status);
      const sampleLabel = dayAvailability?.isSamplePattern ? ' (sample pattern)' : '';
      const content = `<span class="calendar-date-number">${dayNumber}</span><span class="calendar-date-status">${escapeHtml(labels[status])}</span>`;
      return `<button class="calendar-day availability-${status}" type="button" data-booking-date="${dateKey}" aria-label="${escapeHtml(`${dayLabel}: ${labels[status]}${sampleLabel}${canChoose ? ', choose this date' : ''}`)}"${canChoose ? '' : ' disabled'}>${content}</button>`;
    }).join('');
    const legend = `
      <ul class="availability-legend" aria-label="Date availability legend">
        <li><span class="legend-swatch status-available"></span>Available</li>
        <li><span class="legend-swatch status-partial"></span>Some slots booked</li>
        <li><span class="legend-swatch status-booked"></span>Booked</li>
        <li><span class="legend-swatch status-maintenance"></span>Maintenance</li>
        <li><span class="legend-swatch status-past"></span>Past date</li>
      </ul>`;
    calendar.innerHTML = `
      <div class="calendar-heading"><button class="calendar-month-button" type="button" data-month-shift="-1" aria-label="Previous month">‹</button><h3>${escapeHtml(monthLabel)}</h3><button class="calendar-month-button" type="button" data-month-shift="1" aria-label="Next month">›</button></div>
      <div class="booking-calendar-weekdays" aria-hidden="true">${weekdayNames.map((day) => `<span>${escapeHtml(day)}</span>`).join('')}</div>
      <div class="booking-calendar-grid" role="group" aria-label="Availability for ${escapeHtml(monthLabel)}">${spaces}${days}</div>
      ${legend}<p class="field-hint">Choose an available date to continue with your request. The hall must still review it.</p>
    `;
    calendar.querySelectorAll('[data-month-shift]').forEach((button) => {
      button.addEventListener('click', () => {
        const nextMonth = new Date(year, month + Number(button.dataset.monthShift), 1);
        if (nextMonth < new Date(new Date().getFullYear(), new Date().getMonth(), 1)) return;
        renderAvailabilityCalendar(calendar, nextMonth, hallId);
      });
    });
    calendar.querySelectorAll('[data-booking-date]').forEach((button) => {
      button.addEventListener('click', () => {
        window.location.assign(`/booking.html?hallId=${encodeURIComponent(hallId)}&date=${encodeURIComponent(button.dataset.bookingDate)}`);
      });
    });
  } catch (error) {
    if (calendar.dataset.requestId !== String(requestId)) return;
    console.error('Live hall availability could not be loaded:', error);
    calendar.innerHTML = `
      <div class="calendar-heading"><button class="calendar-month-button" type="button" data-month-shift="-1" aria-label="Previous month">‹</button><h3>${escapeHtml(monthLabel)}</h3><button class="calendar-month-button" type="button" data-month-shift="1" aria-label="Next month">›</button></div>
      <p class="error-state" role="alert">Live availability could not be checked. Please retry or contact the hall before making plans.</p>
    `;
    calendar.querySelectorAll('[data-month-shift]').forEach((button) => {
      button.addEventListener('click', () => {
        const nextMonth = new Date(year, month + Number(button.dataset.monthShift), 1);
        if (nextMonth < new Date(new Date().getFullYear(), new Date().getMonth(), 1)) return;
        renderAvailabilityCalendar(calendar, nextMonth, hallId);
      });
    });
  }
}

async function renderFaqs() {
  const list = document.querySelector('#faq-list');
  if (!list) return;
  if (!state.faqs.length) {
    list.innerHTML = '<p class="error-state" role="alert">We couldn’t load the answers. Please refresh the page to try again.</p>';
    return;
  }

  list.innerHTML = state.faqs.map((faq, index) => `
    <details class="faq-item" id="faq-${index + 1}">
      <summary><span class="faq-category">${escapeHtml(faq.category)}</span><span class="faq-question">${escapeHtml(faq.question)}</span><span class="faq-expand" aria-hidden="true">+</span></summary>
      <div class="faq-answer"><p>${escapeHtml(faq.answer)}</p></div>
    </details>
  `).join('');

  const query = (new URLSearchParams(window.location.search).get('q') || '').trim().toLocaleLowerCase();
  const result = document.querySelector('#faq-search-result');
  if (query) {
    let matches = 0;
    list.querySelectorAll('.faq-item').forEach((item) => {
      const visible = item.textContent.toLocaleLowerCase().includes(query);
      item.hidden = !visible;
      if (visible) matches += 1;
    });
    result.textContent = matches ? `${matches} answer${matches === 1 ? '' : 's'} match “${new URLSearchParams(window.location.search).get('q')}”.` : `No FAQ answers match “${new URLSearchParams(window.location.search).get('q')}”.`;
    result.hidden = false;
  }

  if (!state.halls.length) {
    try {
      await fetchHalls();
    } catch (error) {
      console.error('Hall suggestions are unavailable on the FAQ page:', error);
    }
  }
  buildSearchItems();
}

function clearContactErrors() {
  for (const field of ['name', 'phone', 'email', 'subject', 'message']) {
    document.querySelector(`#error-${field}`).textContent = '';
    document.querySelector(`#contact-${field}`).removeAttribute('aria-invalid');
  }
  document.querySelector('#contact-error-summary').hidden = true;
  document.querySelector('#contact-status').hidden = true;
}

function setContactFieldError(field, message) {
  const input = document.querySelector(`#contact-${field}`);
  const error = document.querySelector(`#error-${field}`);
  input.setAttribute('aria-invalid', 'true');
  error.textContent = message;
}

function validateContactForm(form) {
  clearContactErrors();
  const errors = {};
  const values = Object.fromEntries(new FormData(form).entries());
  const name = String(values.name || '').trim();
  const phone = String(values.phone || '').replace(/\s+/g, '');
  const email = String(values.email || '').trim();
  const subject = String(values.subject || '').trim();
  const message = String(values.message || '').trim();

  if (name.length < 2 || name.length > 100) errors.name = 'Enter your name (2 to 100 characters).';
  if (!/^[6-9]\d{9}$/.test(phone)) errors.phone = 'Enter a valid 10-digit Indian mobile number.';
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = 'Enter a valid email address, or leave this optional field blank.';
  if (subject.length < 3 || subject.length > 120) errors.subject = 'Enter a subject (3 to 120 characters).';
  if (message.length < 10 || message.length > 3000) errors.message = 'Write a message between 10 and 3,000 characters.';
  if (!values.privacy) errors.privacy = 'Please confirm that we can use these details to respond.';

  for (const [field, error] of Object.entries(errors)) {
    if (field !== 'privacy') setContactFieldError(field, error);
  }

  if (errors.privacy) {
    const checkbox = form.elements.privacy;
    checkbox.setAttribute('aria-invalid', 'true');
    document.querySelector('#contact-error-summary').textContent = errors.privacy;
    document.querySelector('#contact-error-summary').hidden = false;
  }

  if (Object.keys(errors).length) {
    const firstInvalid = form.querySelector('[aria-invalid="true"]');
    if (firstInvalid) firstInvalid.focus();
    return null;
  }

  return { name, phone, email, subject, message };
}

async function getCsrfToken() {
  const response = await fetch('/api/csrf-token', { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`CSRF token request returned ${response.status}`);
  const tokenData = await response.json();
  if (typeof tokenData.token !== 'string') throw new Error('CSRF token response is invalid.');
  return tokenData.token;
}

async function submitContactForm(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const values = validateContactForm(form);
  if (!values) return;

  const submitButton = form.querySelector('[type="submit"]');
  const status = document.querySelector('#contact-status');
  const summary = document.querySelector('#contact-error-summary');
  submitButton.disabled = true;
  submitButton.classList.add('is-loading');
  submitButton.setAttribute('aria-busy', 'true');
  summary.hidden = true;
  status.hidden = true;

  try {
    if (!state.csrfToken) state.csrfToken = await getCsrfToken();
    const payload = { ...values, privacy: true, ...trackingFields(), csrfToken: state.csrfToken };
    const response = await fetch('/api/contact', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload)
    });
    const responseBody = await response.json();

    if (!response.ok) {
      if (response.status === 403) state.csrfToken = '';
      if (responseBody.fields) {
        for (const [field, message] of Object.entries(responseBody.fields)) {
          if (['name', 'phone', 'email', 'subject', 'message'].includes(field)) setContactFieldError(field, message);
        }
        const firstInvalid = form.querySelector('[aria-invalid="true"]');
        if (firstInvalid) firstInvalid.focus();
      }
      throw new Error(responseBody.error || 'We could not save your message. Please try again.');
    }

    form.reset();
    const reference = responseBody.reference ? ` Reference: ${escapeHtml(responseBody.reference)}.` : '';
    status.innerHTML = `<strong>Message recorded.</strong> ${escapeHtml(responseBody.message || 'Your message has been recorded.')}${reference}`;
    status.classList.remove('is-error');
    status.classList.add('is-success');
    status.hidden = false;
    status.focus?.();
  } catch (error) {
    summary.textContent = error.message || 'We could not save your message. Please try again.';
    summary.hidden = false;
    summary.focus();
  } finally {
    submitButton.disabled = false;
    submitButton.classList.remove('is-loading');
    submitButton.removeAttribute('aria-busy');
  }
}

async function initializeContactPage() {
  const form = document.querySelector('#contact-form');
  if (!form) return;

  const query = new URLSearchParams(window.location.search);
  if (query.has('subject')) form.elements.subject.value = query.get('subject').slice(0, 120);
  if (query.has('message')) form.elements.message.value = query.get('message').slice(0, 3000);
  form.addEventListener('submit', submitContactForm);
  form.addEventListener('input', (event) => {
    const name = event.target.name;
    if (['name', 'phone', 'email', 'subject', 'message'].includes(name)) {
      event.target.removeAttribute('aria-invalid');
      document.querySelector(`#error-${name}`).textContent = '';
      document.querySelector('#contact-error-summary').hidden = true;
    }
  });
  form.elements.privacy.addEventListener('change', (event) => {
    event.target.removeAttribute('aria-invalid');
    document.querySelector('#contact-error-summary').hidden = true;
  });

  try {
    state.csrfToken = await getCsrfToken();
  } catch (error) {
    console.error('Contact form security token could not be loaded:', error);
    const summary = document.querySelector('#contact-error-summary');
    summary.textContent = 'The secure form could not be loaded. Please refresh this page to try again.';
    summary.hidden = false;
  }
}

function initializeCopyButtons() {
  document.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-copy]');
    if (!button) return;
    const text = button.dataset.copy;
    const copyLabel = button.dataset.copyLabel
      || (button.dataset.copyKind === 'phone' ? getTranslation('copyPhone') : getTranslation('copyAddress'));
    let copied = false;

    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const input = document.createElement('textarea');
        input.value = text;
        input.setAttribute('readonly', '');
        input.style.position = 'fixed';
        input.style.opacity = '0';
        document.body.append(input);
        input.select();
        copied = document.execCommand('copy');
        input.remove();
        if (!copied) throw new Error('Clipboard access is unavailable in this browser.');
      }
      button.textContent = 'Copied';
      copied = true;
    } catch (error) {
      console.error('Copy action failed:', error);
      button.textContent = 'Could not copy';
    }

    const status = document.querySelector('#copy-status') || document.body.appendChild(document.createElement('span'));
    status.id = 'copy-status';
    status.className = 'sr-only';
    status.setAttribute('role', 'status');
    status.textContent = copied ? 'Copied to clipboard.' : 'Could not copy this information.';
    window.setTimeout(() => {
      button.textContent = copyLabel;
    }, 1800);
  });
}

function initializeHallRetry() {
  const retryButton = document.querySelector('#retry-halls');
  if (!retryButton) return;

  retryButton.addEventListener('click', async () => {
    retryButton.disabled = true;
    try {
      await fetchHalls();
      document.querySelector('#halls-error').hidden = true;
      renderHallList();
    } catch (error) {
      console.error('Retrying the hall list failed:', error);
    } finally {
      retryButton.disabled = false;
    }
  });
}

function initializeCookieBanner() {
  const banner = document.querySelector('[data-cookie-banner]');
  if (!banner || loadStorage('shagun-cookie-choice')) return;
  banner.hidden = false;
  banner.querySelectorAll('[data-cookie-choice]').forEach((button) => {
    button.addEventListener('click', () => {
      saveStorage('shagun-cookie-choice', button.dataset.cookieChoice);
      banner.hidden = true;
    });
  });
}

function initializeScrollControls() {
  const progress = document.querySelector('.scroll-progress span');
  const backToTop = document.querySelector('.back-to-top');
  const updateScroll = () => {
    const scrollable = document.documentElement.scrollHeight - window.innerHeight;
    const percent = scrollable > 0 ? Math.min(100, (window.scrollY / scrollable) * 100) : 0;
    progress.style.width = `${percent}%`;
    backToTop.hidden = window.scrollY < 450;
  };

  window.addEventListener('scroll', updateScroll, { passive: true });
  window.addEventListener('resize', updateScroll);
  updateScroll();
  backToTop.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
}

function initializeLoader() {
  const loader = document.querySelector('#page-loader');
  if (!loader) return;
  window.setTimeout(() => {
    loader.classList.add('is-hidden');
    window.setTimeout(() => loader.remove(), 300);
  }, 180);
}

async function initialize() {
  captureUtmParameters();
  renderHeader();
  renderFooter();
  initializeTheme();
  applyLanguage(loadStorage('shagun-language') || 'en');
  initializeNavigation();
  initializeCookieBanner();
  initializeScrollControls();
  initializeCopyButtons();
  initializeHallRetry();

  const translationsPromise = fetch(translationsUrl)
    .then((response) => {
      if (!response.ok) throw new Error(`Translation request returned ${response.status}`);
      return response.json();
    })
    .then((translations) => {
      window.__shagunTranslations = translations;
      applyLanguage(loadStorage('shagun-language') || 'en');
    })
    .catch((error) => {
      console.error('Translations could not be loaded:', error);
    });

  const faqPromise = fetch(faqsUrl)
    .then((response) => {
      if (!response.ok) throw new Error(`FAQ request returned ${response.status}`);
      return response.json();
    })
    .then((faqs) => {
      if (!Array.isArray(faqs)) throw new Error('FAQ response was not a list.');
      state.faqs = faqs;
      buildSearchItems();
      return faqs;
    })
    .catch((error) => {
      console.error('FAQ data could not be loaded:', error);
      return [];
    });

  try {
    if (document.body.dataset.page === 'contact') {
      await initializeContactPage();
    }

    if (['home', 'halls', 'hall'].includes(document.body.dataset.page)) {
      try {
        await fetchHalls();
        renderHomeHalls();
        if (document.body.dataset.page === 'halls') renderHallList();
        if (document.body.dataset.page === 'hall') renderHallDetail();
      } catch (error) {
        console.error('Hall data could not be loaded:', error);
        const homeContainer = document.querySelector('#home-halls');
        const listContainer = document.querySelector('#halls-list');
        if (homeContainer) homeContainer.innerHTML = '<p class="empty-state">Community spaces could not be loaded right now. Please try again shortly.</p>';
        if (listContainer) {
          listContainer.innerHTML = '';
          document.querySelector('#halls-error').hidden = false;
        }
        if (document.body.dataset.page === 'hall') document.querySelector('#hall-not-found').hidden = false;
      }
    }

    await faqPromise;
    if (document.body.dataset.page === 'faq') await renderFaqs();
    await translationsPromise;
  } catch (error) {
    console.error('Page initialization failed:', error);
  } finally {
    initializeLoader();
  }
}

document.addEventListener('DOMContentLoaded', initialize, { once: true });
