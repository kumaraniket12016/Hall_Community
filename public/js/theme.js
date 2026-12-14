const themeToggle = document.querySelector('.theme-toggle');
const themeLabel = document.querySelector('.theme-toggle-label');
const themeIcon = document.querySelector('.theme-toggle-icon');
const savedTheme = window.localStorage.getItem('shagun-theme');
const systemPrefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;

function applyTheme(theme) {
  const isDark = theme === 'dark';
  document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
  themeToggle.setAttribute('aria-pressed', String(isDark));
  themeLabel.textContent = isDark ? 'Use light theme' : 'Use dark theme';
  themeIcon.textContent = isDark ? '☼' : '◐';
  document.querySelector('meta[name="theme-color"]').content = isDark ? '#1b1418' : '#fff5f7';
}

applyTheme(savedTheme || (systemPrefersDark ? 'dark' : 'light'));

themeToggle.addEventListener('click', () => {
  const nextTheme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  window.localStorage.setItem('shagun-theme', nextTheme);
  applyTheme(nextTheme);
});
