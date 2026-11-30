/*
 * Small frontend for the URL Shortener API. Plain JavaScript, no libraries, no build step.
 *
 * How it talks to the API:
 *   - register / login   -> POST /api/auth/register, POST /api/auth/login
 *   - every other call   -> sends the header  Authorization: Bearer <accessToken>
 *   - when the access token expires (401) it silently calls POST /api/auth/refresh and retries once
 *
 * Note for learners: tokens are kept in sessionStorage so a page refresh keeps you logged in.
 * In a production app the refresh token would live in an httpOnly cookie instead,
 * because JavaScript-readable storage can be stolen by an XSS attack.
 */
(function () {
  'use strict';

  // ---------- small helpers ----------

  const $ = (id) => document.getElementById(id);

  // Builds DOM elements safely. Text is always inserted as text (never as HTML), which prevents XSS.
  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs || {})) {
      if (value == null || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
      else node.setAttribute(key, value);
    }
    for (const child of children.flat()) {
      if (child == null || child === false) continue;
      node.append(child.nodeType ? child : document.createTextNode(String(child)));
    }
    return node;
  }

  function formatDate(iso) {
    return new Date(iso).toLocaleString();
  }

  let toastTimer;
  function toast(message) {
    const node = $('toast');
    node.textContent = message;
    node.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => node.classList.remove('show'), 2200);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      toast('Copied to clipboard');
    } catch {
      toast('Could not copy. Select the text and press Ctrl+C.');
    }
  }

  function showError(id, message) {
    const node = $(id);
    node.textContent = message;
    node.hidden = !message;
  }

  // ---------- session (tokens) ----------

  const state = { accessToken: null, refreshToken: null, user: null, nextCursor: null };

  function saveSession() {
    try {
      sessionStorage.setItem('session', JSON.stringify(state));
    } catch { /* storage unavailable: the session just won't survive a refresh */ }
  }

  function loadSession() {
    try {
      const saved = JSON.parse(sessionStorage.getItem('session') || 'null');
      if (saved) Object.assign(state, saved);
    } catch { /* ignore a corrupted value */ }
  }

  function clearSession() {
    state.accessToken = state.refreshToken = state.user = state.nextCursor = null;
    try {
      sessionStorage.removeItem('session');
    } catch { /* ignore */ }
  }

  // ---------- talking to the API ----------

  class ApiError extends Error {
    constructor(status, error) {
      super((error && error.message) || 'Request failed');
      this.status = status;
      this.code = error && error.code;
      this.details = (error && error.details) || [];
    }
  }

  function messageFrom(err) {
    if (err instanceof ApiError) {
      const details = err.details.map((d) => d.message).filter(Boolean);
      return details.length ? details.join('\n') : err.message;
    }
    return 'Could not reach the server. Is it running?';
  }

  // Only ONE refresh may run at a time. Refresh tokens work once (rotation), so two
  // parallel refreshes with the same token would look like token theft and log you out.
  let refreshing = null;
  function refreshTokens() {
    if (!refreshing) {
      refreshing = (async () => {
        try {
          const res = await fetch('/api/auth/refresh', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ refreshToken: state.refreshToken }),
          });
          if (!res.ok) return false;
          const tokens = await res.json();
          state.accessToken = tokens.accessToken;
          state.refreshToken = tokens.refreshToken;
          saveSession();
          return true;
        } catch {
          return false;
        } finally {
          refreshing = null;
        }
      })();
    }
    return refreshing;
  }

  async function api(path, options = {}, canRetry = true) {
    const { method = 'GET', body, auth = false } = options;
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (auth && state.accessToken) headers.Authorization = `Bearer ${state.accessToken}`;

    const res = await fetch(path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    if (res.status === 401 && auth && canRetry && state.refreshToken) {
      if (await refreshTokens()) return api(path, options, false);
      logout(false);
      throw new ApiError(401, { message: 'Your session expired. Please log in again.' });
    }

    if (res.status === 204) return null;
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new ApiError(res.status, data && data.error);
    return data;
  }

  // ---------- screens ----------

  function updateSteps() {
    const loggedIn = Boolean(state.user);
    document.querySelectorAll('#steps li').forEach((li) => {
      const step = Number(li.dataset.step);
      li.classList.remove('done', 'current');
      if (loggedIn) li.classList.add(step < 3 ? 'done' : 'current');
      else if (step === (authMode === 'register' ? 1 : 2)) li.classList.add('current');
    });
  }

  function showAuth() {
    $('auth-view').hidden = false;
    $('app-view').hidden = true;
    $('user-box').hidden = true;
    updateSteps();
  }

  function showApp() {
    $('auth-view').hidden = true;
    $('app-view').hidden = false;
    $('user-box').hidden = false;
    $('user-email').textContent = state.user.email;
    $('user-role').textContent = state.user.role;
    updateSteps();
    loadLinks(true);
  }

  // ---------- log in / register ----------

  let authMode = 'login';

  function setAuthMode(mode) {
    authMode = mode;
    const isRegister = mode === 'register';
    $('tab-login').setAttribute('aria-selected', String(!isRegister));
    $('tab-register').setAttribute('aria-selected', String(isRegister));
    $('auth-submit').textContent = isRegister ? 'Create account' : 'Log in';
    $('password').setAttribute('autocomplete', isRegister ? 'new-password' : 'current-password');
    $('password-hint').hidden = !isRegister;
    showError('auth-error', '');
    updateSteps();
  }

  async function login(email, password) {
    const data = await api('/api/auth/login', { method: 'POST', body: { email, password } });
    state.accessToken = data.accessToken;
    state.refreshToken = data.refreshToken;
    state.user = data.user;
    saveSession();
  }

  async function onAuthSubmit(event) {
    event.preventDefault();
    showError('auth-error', '');

    const email = $('email').value.trim();
    const password = $('password').value;
    if (!email || !password) return showError('auth-error', 'Please enter your email and password.');
    if (authMode === 'register' && password.length < 8) {
      return showError('auth-error', 'Your password must be at least 8 characters.');
    }

    const button = $('auth-submit');
    button.disabled = true;
    try {
      if (authMode === 'register') {
        await api('/api/auth/register', { method: 'POST', body: { email, password } });
        toast('Account created. Logging you in...');
      }
      await login(email, password);
      $('password').value = '';
      showApp();
    } catch (err) {
      showError('auth-error', messageFrom(err));
    } finally {
      button.disabled = false;
    }
  }

  async function logout(callServer = true) {
    if (callServer && state.refreshToken) {
      try {
        await api('/api/auth/logout', { method: 'POST', body: { refreshToken: state.refreshToken } });
      } catch { /* logging out locally is enough */ }
    }
    clearSession();
    $('links-list').replaceChildren();
    $('result').hidden = true;
    showAuth();
  }

  // ---------- creating links ----------

  async function onLinkSubmit(event) {
    event.preventDefault();
    showError('link-error', '');
    $('result').hidden = true;

    const body = { url: $('url').value.trim() };
    const customCode = $('custom-code').value.trim();
    const expires = $('expires').value;
    if (customCode) body.customCode = customCode;
    if (expires) body.expiresAt = new Date(expires).toISOString();

    const button = $('link-submit');
    button.disabled = true;
    try {
      const link = await api('/api/links', { method: 'POST', body, auth: true });
      const anchor = $('result-link');
      anchor.href = link.shortUrl;
      anchor.textContent = link.shortUrl;
      $('result-copy').onclick = () => copyText(link.shortUrl);
      $('result').hidden = false;
      $('link-form').reset();
      loadLinks(true);
    } catch (err) {
      showError('link-error', messageFrom(err));
    } finally {
      button.disabled = false;
    }
  }

  // ---------- my links ----------

  function linkItem(link) {
    return el(
      'li',
      { class: 'link-item' },
      el(
        'div',
        { class: 'link-main' },
        el('a', { class: 'short', href: link.shortUrl, target: '_blank', rel: 'noopener' }, link.shortUrl),
        el('span', { class: 'orig', title: link.originalUrl }, link.originalUrl),
      ),
      el(
        'div',
        { class: 'link-meta' },
        el('span', { class: 'badge' }, `${link.clickCount} click${link.clickCount === 1 ? '' : 's'}`),
        el('span', { class: 'muted' }, `created ${formatDate(link.createdAt)}`),
        link.expiresAt ? el('span', { class: 'muted' }, `expires ${formatDate(link.expiresAt)}`) : null,
      ),
      el(
        'div',
        { class: 'link-actions' },
        el('button', { class: 'btn', type: 'button', onclick: () => copyText(link.shortUrl) }, 'Copy'),
        el('button', { class: 'btn', type: 'button', onclick: () => openStats(link) }, 'Stats'),
        el('button', { class: 'btn btn-danger', type: 'button', onclick: () => deleteLink(link) }, 'Delete'),
      ),
    );
  }

  async function loadLinks(reset) {
    try {
      if (reset) state.nextCursor = null;
      const query = new URLSearchParams({ limit: '10' });
      if (!reset && state.nextCursor) query.set('cursor', state.nextCursor);

      const page = await api(`/api/links?${query}`, { auth: true });
      const list = $('links-list');
      if (reset) list.replaceChildren();
      page.items.forEach((link) => list.append(linkItem(link)));

      state.nextCursor = page.nextCursor;
      saveSession();
      $('load-more').hidden = !page.nextCursor;
      $('links-empty').hidden = list.children.length > 0;
    } catch (err) {
      toast(messageFrom(err));
    }
  }

  async function deleteLink(link) {
    if (!confirm(`Delete ${link.shortUrl}? Its click history will be deleted too.`)) return;
    try {
      await api(`/api/links/${encodeURIComponent(link.code)}`, { method: 'DELETE', auth: true });
      toast('Link deleted');
      loadLinks(true);
    } catch (err) {
      toast(messageFrom(err));
    }
  }

  // ---------- stats dialog ----------

  async function openStats(link) {
    const dialog = $('stats-dialog');
    const body = $('stats-body');
    $('stats-title').textContent = `Stats for ${link.code}`;
    body.replaceChildren(el('p', { class: 'muted' }, 'Loading...'));
    if (!dialog.open) dialog.showModal();

    try {
      const stats = await api(`/api/links/${encodeURIComponent(link.code)}/stats`, { auth: true });
      const maxClicks = Math.max(1, ...stats.clicksByDay.map((d) => d.clicks));

      const bars = stats.clicksByDay.length
        ? stats.clicksByDay.map((day) => {
            const fill = el('div', { class: 'bar-fill' });
            fill.style.width = `${(day.clicks / maxClicks) * 100}%`;
            return el(
              'div',
              { class: 'bar-row' },
              el('span', {}, day.date),
              el('div', { class: 'bar-track' }, fill),
              el('span', { class: 'bar-num' }, day.clicks),
            );
          })
        : el('p', { class: 'muted' }, 'No clicks in the last 30 days.');

      const referrers = stats.topReferrers.length
        ? el('ul', { class: 'ref-list' }, stats.topReferrers.map((r) => el('li', {}, `${r.referrer}: ${r.clicks}`)))
        : el('p', { class: 'muted' }, 'No clicks yet.');

      body.replaceChildren(
        el('div', { class: 'stat-big' }, stats.totalClicks),
        el('div', { class: 'muted' }, 'total clicks'),
        el('div', { class: 'stats-section' }, el('h3', {}, 'Clicks per day (last 30 days)'), bars),
        el('div', { class: 'stats-section' }, el('h3', {}, 'Top referrers'), referrers),
      );
    } catch (err) {
      body.replaceChildren(el('p', { class: 'error' }, messageFrom(err)));
    }
  }

  // ---------- start ----------

  async function init() {
    $('tab-login').addEventListener('click', () => setAuthMode('login'));
    $('tab-register').addEventListener('click', () => setAuthMode('register'));
    $('auth-form').addEventListener('submit', onAuthSubmit);
    $('link-form').addEventListener('submit', onLinkSubmit);
    $('logout-btn').addEventListener('click', () => logout(true));
    $('refresh-list').addEventListener('click', () => loadLinks(true));
    $('load-more').addEventListener('click', () => loadLinks(false));
    $('stats-close').addEventListener('click', () => $('stats-dialog').close());
    $('stats-dialog').addEventListener('click', (event) => {
      if (event.target === $('stats-dialog')) $('stats-dialog').close(); // click on the backdrop
    });

    setAuthMode('login');
    loadSession();

    if (state.accessToken || state.refreshToken) {
      try {
        const data = await api('/api/auth/me', { auth: true });
        state.user = data.user;
        saveSession();
        showApp();
        return;
      } catch {
        clearSession();
      }
    }
    showAuth();
  }

  init();
})();
