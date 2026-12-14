export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character]);
}

export function captureUtmParameters() {
  const query = new URLSearchParams(window.location.search);
  let tracking = {};

  try {
    tracking = JSON.parse(window.sessionStorage.getItem('shagun-utm') || '{}');
  } catch (error) {
    console.error('Could not read session campaign tracking:', error);
  }

  for (const key of ['utm_source', 'utm_medium', 'utm_campaign']) {
    const value = query.get(key);
    if (value) tracking[key] = value.slice(0, 200);
  }

  try {
    window.sessionStorage.setItem('shagun-utm', JSON.stringify(tracking));
  } catch (error) {
    console.error('Could not save session campaign tracking:', error);
  }

  return tracking;
}

export function trackingFields() {
  let tracking = {};
  try {
    tracking = JSON.parse(window.sessionStorage.getItem('shagun-utm') || '{}');
  } catch (error) {
    console.error('Could not load campaign tracking for this form:', error);
  }

  return {
    utm_source: typeof tracking.utm_source === 'string' ? tracking.utm_source : '',
    utm_medium: typeof tracking.utm_medium === 'string' ? tracking.utm_medium : '',
    utm_campaign: typeof tracking.utm_campaign === 'string' ? tracking.utm_campaign : ''
  };
}

export async function getCsrfToken() {
  const response = await fetch('/api/csrf-token', {
    headers: { Accept: 'application/json' }
  });
  if (!response.ok) throw new Error(`CSRF token request returned ${response.status}`);
  const tokenData = await response.json();
  if (typeof tokenData.token !== 'string') throw new Error('CSRF token response is invalid.');
  return tokenData.token;
}
