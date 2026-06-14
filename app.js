/* ============================================================
   CrossBorder Pay — Onboarding App
   app.js
   ============================================================

   Table of contents
   -----------------
   1.  State store
   2.  Screen registry
   3.  Router / screen transitions
   4.  Progress nav
   5.  Toast notifications
   6.  DOM helpers
   7.  Boot
   ============================================================ */


/* ── 1. State store ─────────────────────────────────────── */

/**
 * Central application state.
 * Screens read from and write to this object via the provided helpers.
 * Nothing touches state directly from the DOM layer.
 */
const state = {
  /** Which screen is currently rendered */
  currentScreen: null,

  /** Tracks onboarding step completion */
  flow: {
    /** Total named steps in the onboarding flow */
    steps: [],
    /** Index of the active step (header progress bar, 0-based) */
    activeStep: 0,
    /** Index of the active sidebar stage (0-based); 2 = Director verification */
    activeStageIndex: 2,
  },

  /** Business entity data collected during onboarding */
  business: {
    type: null,          // 'limited' | 'sole-trader' | 'partnership'
    name: null,
    country: null,
    registrationNumber: null,
    website: null,
  },

  /** Primary contact / representative */
  contact: {
    firstName: null,
    lastName: null,
    email: null,
    phone: null,
    role: null,
  },

  /** Document upload state */
  documents: {
    certOfIncorporation: null,   // { name, size, status }
    proofOfAddress: null,
    directorId: null,
  },

  /** Account preferences */
  account: {
    baseCurrency: 'GBP',
    corridors: [],               // e.g. ['GBP-NGN', 'GBP-GHS']
    monthlyVolume: null,
  },
};

/**
 * Merge a partial update into state at a given top-level key.
 * @param {keyof typeof state} key
 * @param {object} patch
 */
function patchState(key, patch) {
  if (!(key in state)) {
    console.warn(`[state] Unknown key: ${key}`);
    return;
  }
  if (typeof state[key] === 'object' && state[key] !== null) {
    Object.assign(state[key], patch);
  } else {
    state[key] = patch;
  }
}


/* ── 1b. Flow stage data ────────────────────────────────── */

/**
 * Ordered stages in the onboarding flow.
 * Drive both the sidebar stage list and the mobile progress strip.
 */
const STAGES = [
  { id: 'business-details',      label: 'Business details',      estimate: '~3 min' },
  { id: 'company-documents',     label: 'Company documents',     estimate: '~4 min' },
  { id: 'director-verification', label: 'Director verification', estimate: '~2 min' },
  { id: 'proof-of-address',      label: 'Proof of address',      estimate: '~2 min' },
  { id: 'banking-details',       label: 'Banking details',       estimate: '~2 min' },
  { id: 'review-and-submit',     label: 'Review & submit',       estimate: '~1 min' },
];


/* ── 2. Screen registry ─────────────────────────────────── */

/**
 * All screens are registered here before use.
 * Each entry describes a screen:
 *
 * {
 *   id: string          — unique identifier, used in router calls
 *   title: string       — used in <title> and sr announcements
 *   render: () => Node  — returns a mounted DOM subtree
 *   onEnter?: () => void  — called after the screen enters the DOM
 *   onExit?:  () => void  — called before the screen leaves the DOM
 * }
 */
const screens = {};

/**
 * Register a screen definition.
 * @param {object} def
 */
function registerScreen(def) {
  if (!def.id || typeof def.render !== 'function') {
    throw new Error('[screens] Each screen needs an id and a render function.');
  }
  screens[def.id] = def;
}


/* ── 3. Router / screen transitions ────────────────────────*/

const TRANSITION_DURATION_MS = 220; // matches --duration-base in CSS

let _transitionLock = false;

/**
 * Navigate to a screen by id.
 * Handles exit animation on the current screen, then renders and
 * enter-animates the next screen.
 *
 * @param {string} screenId
 * @param {object} [params]  — optional data passed to the screen's render fn
 */
async function goTo(screenId, params = {}) {
  if (_transitionLock) return;
  if (!screens[screenId]) {
    console.error(`[router] Screen not found: "${screenId}"`);
    return;
  }

  _transitionLock = true;

  const root = document.getElementById('screen-root');
  const current = root.querySelector('.screen');

  // ── Exit current screen
  if (current) {
    const outgoing = screens[state.currentScreen];
    outgoing?.onExit?.();

    current.setAttribute('data-exiting', '');
    await wait(TRANSITION_DURATION_MS);
    current.remove();
  }

  // ── Update state
  state.currentScreen = screenId;
  document.title = `${screens[screenId].title} — CrossBorder Pay`;

  // ── Render next screen
  const def = screens[screenId];
  const node = def.render(params);

  // Ensure it has the .screen class for animation
  if (!node.classList.contains('screen')) {
    node.classList.add('screen');
  }

  root.appendChild(node);
  def.onEnter?.();

  // Update progress nav to reflect new active step
  renderProgressNav();

  _transitionLock = false;
}


/* ── 4. Progress nav ────────────────────────────────────── */

/**
 * Define the ordered steps shown in the header progress nav.
 * Call this once at boot (or when the flow is known).
 *
 * @param {Array<{ id: string, label: string }>} steps
 */
function setFlowSteps(steps) {
  state.flow.steps = steps;
  renderProgressNav();
}

/**
 * Mark a step as active by its id or index.
 * @param {string|number} stepIdOrIndex
 */
function setActiveStep(stepIdOrIndex) {
  const idx = typeof stepIdOrIndex === 'number'
    ? stepIdOrIndex
    : state.flow.steps.findIndex(s => s.id === stepIdOrIndex);

  if (idx < 0) return;
  state.flow.activeStep = idx;
  renderProgressNav();
}

/**
 * Re-render the progress nav from current state.
 */
function renderProgressNav() {
  const nav = document.getElementById('progress-nav');
  if (!nav) return;

  const { steps, activeStep } = state.flow;

  if (!steps.length) {
    nav.hidden = true;
    return;
  }

  nav.hidden = false;
  nav.innerHTML = '';

  const list = el('ol', { class: 'progress-nav__steps', role: 'list' });

  steps.forEach((step, i) => {
    const stateAttr =
      i < activeStep  ? 'complete' :
      i === activeStep ? 'active'   :
                         'upcoming';

    const stepEl = el('li', {
      class:        'progress-step',
      'data-state': stateAttr,
      'aria-current': i === activeStep ? 'step' : null,
    });

    // Dot
    const dot = el('span', {
      class:       'progress-step__dot',
      'aria-hidden': 'true',
    });

    if (i < activeStep) {
      // Checkmark for completed steps
      dot.textContent = '✓';
    } else {
      dot.textContent = String(i + 1);
    }

    // Label
    const label = el('span', {
      class: 'progress-step__label',
    });
    label.textContent = step.label;

    // Screen-reader text
    const sr = el('span', { class: 'sr-only' });
    sr.textContent = `Step ${i + 1} of ${steps.length}: ${step.label} — ${stateAttr}`;

    stepEl.append(dot, label, sr);

    // Connector line (between steps, not after the last)
    if (i < steps.length - 1) {
      const connector = el('span', {
        class:       'progress-step__connector',
        role:        'presentation',
        'aria-hidden': 'true',
      });
      stepEl.appendChild(connector);
    }

    list.appendChild(stepEl);
  });

  nav.appendChild(list);
}


/* ── 5. Toast notifications ─────────────────────────────── */

/**
 * Show a toast notification.
 *
 * @param {object} options
 * @param {'info'|'success'|'error'} [options.type='info']
 * @param {string}  options.title
 * @param {string}  [options.description]
 * @param {number}  [options.duration=4000]  ms before auto-dismiss; 0 = sticky
 */
function showToast({ type = 'info', title, description, duration = 4000 }) {
  const region = document.getElementById('toast-region');
  if (!region) return;

  const icons = { info: 'ℹ️', success: '✅', error: '❌' };

  const toast = el('div', {
    class: `toast toast--${type}`,
    role:  'alert',
  });

  const iconEl = el('span', { class: 'toast__icon', 'aria-hidden': 'true' });
  iconEl.textContent = icons[type] ?? icons.info;

  const body = el('div', { class: 'toast__body' });

  const titleEl = el('span', { class: 'toast__title' });
  titleEl.textContent = title;
  body.appendChild(titleEl);

  if (description) {
    const descEl = el('span', { class: 'toast__desc' });
    descEl.textContent = description;
    body.appendChild(descEl);
  }

  toast.append(iconEl, body);
  region.appendChild(toast);

  if (duration > 0) {
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transition = `opacity ${TRANSITION_DURATION_MS}ms`;
      setTimeout(() => toast.remove(), TRANSITION_DURATION_MS);
    }, duration);
  }
}


/* ── 6. DOM helpers ─────────────────────────────────────── */

/**
 * Terse element factory.
 *
 * @param {string} tag
 * @param {Record<string, string|null>} [attrs]
 * @param {...(Node|string)} [children]
 * @returns {HTMLElement}
 *
 * @example
 * el('button', { class: 'btn btn--primary', type: 'button' }, 'Save & continue')
 */
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined) continue;
    node.setAttribute(k, v);
  }
  for (const child of children) {
    if (child == null) continue;
    node.append(typeof child === 'string' ? child : child);
  }
  return node;
}

/**
 * Simple promise-based delay.
 * @param {number} ms
 */
function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Find an element and throw clearly if it doesn't exist.
 * Useful inside render functions.
 * @param {string} selector
 * @param {Element} [scope=document]
 */
function qs(selector, scope = document) {
  const node = scope.querySelector(selector);
  if (!node) throw new Error(`[dom] Element not found: "${selector}"`);
  return node;
}


/* ── 6b. Flow screen helpers ────────────────────────────── */

/**
 * Handle a stage click from either the strip or the sidebar.
 * Updates state and syncs both UIs in-place (no DOM tear-down).
 * @param {number} newIndex
 */
function _handleStageChange(newIndex) {
  if (newIndex === state.flow.activeStageIndex) return;
  state.flow.activeStageIndex = newIndex;

  const strip     = document.querySelector('.flow-strip');
  const stageList = document.querySelector('.stage-list');
  const contentEl = document.getElementById('flow-content');

  if (strip)     _syncStripStates(strip);
  if (stageList) _syncStageListStates(stageList);
  if (contentEl) _renderContentPlaceholder(contentEl);
}

/** Re-sync every strip step's data-state from current state.flow.activeStageIndex */
function _syncStripStates(strip) {
  strip.querySelectorAll('.strip-step').forEach((step, i) => {
    const s = i < state.flow.activeStageIndex  ? 'complete'
            : i === state.flow.activeStageIndex ? 'active' : 'upcoming';
    step.setAttribute('data-state', s);
    step.setAttribute(
      'aria-label',
      `${STAGES[i].label}${i === state.flow.activeStageIndex ? ' (current step)' : ''}`,
    );

    const dot = step.querySelector('.strip-step__dot');
    if (dot) dot.textContent = i < state.flow.activeStageIndex ? '✓' : String(i + 1);

    // Label: visible only on the active step
    let label = step.querySelector('.strip-step__label');
    if (i === state.flow.activeStageIndex) {
      if (!label) {
        label = el('span', { class: 'strip-step__label', 'aria-hidden': 'true' });
        label.textContent = STAGES[i].label;
        step.appendChild(label);
      }
    } else {
      label?.remove();
    }
  });
}

/** Re-sync every sidebar stage item's data-state from current state.flow.activeStageIndex */
function _syncStageListStates(list) {
  list.querySelectorAll('.stage-item').forEach((item, i) => {
    const s = i < state.flow.activeStageIndex  ? 'complete'
            : i === state.flow.activeStageIndex ? 'active' : 'upcoming';
    item.setAttribute('data-state', s);

    if (i === state.flow.activeStageIndex) {
      item.setAttribute('aria-current', 'step');
    } else {
      item.removeAttribute('aria-current');
    }

    const icon = item.querySelector('.stage-item__icon');
    if (icon) icon.textContent = i < state.flow.activeStageIndex ? '✓' : String(i + 1);
  });
}

/** Build the mobile horizontal progress strip */
function _buildFlowStrip() {
  const strip = el('nav', {
    class:        'flow-strip',
    'aria-label': 'Onboarding stages',
  });
  const inner = el('div', { class: 'flow-strip__inner' });

  STAGES.forEach((stage, i) => {
    const s = i < state.flow.activeStageIndex  ? 'complete'
            : i === state.flow.activeStageIndex ? 'active' : 'upcoming';

    const step = el('div', {
      class:        'strip-step',
      'data-state': s,
      'data-index': String(i),
      role:         'button',
      tabindex:     '0',
      'aria-label': `${stage.label}${i === state.flow.activeStageIndex ? ' (current step)' : ''}`,
    });

    const dot = el('span', { class: 'strip-step__dot', 'aria-hidden': 'true' });
    dot.textContent = i < state.flow.activeStageIndex ? '✓' : String(i + 1);
    step.appendChild(dot);

    // Show the stage name only for the active step
    if (i === state.flow.activeStageIndex) {
      const label = el('span', { class: 'strip-step__label', 'aria-hidden': 'true' });
      label.textContent = stage.label;
      step.appendChild(label);
    }

    step.addEventListener('click', () => _handleStageChange(i));
    step.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); _handleStageChange(i); }
    });

    inner.appendChild(step);

    // Connector line between steps (not after the last one)
    if (i < STAGES.length - 1) {
      inner.appendChild(el('span', { class: 'strip-connector', 'aria-hidden': 'true' }));
    }
  });

  strip.appendChild(inner);
  return strip;
}

/** Build the sidebar vertical stage list */
function _buildStageList() {
  const list = el('ol', {
    class:        'stage-list',
    'aria-label': 'Application stages',
  });

  STAGES.forEach((stage, i) => {
    const s = i < state.flow.activeStageIndex  ? 'complete'
            : i === state.flow.activeStageIndex ? 'active' : 'upcoming';
    const stateLabel =
      s === 'complete' ? ', completed' :
      s === 'active'   ? ', current step' : '';

    const item = el('li', {
      class:          'stage-item',
      'data-state':   s,
      'data-index':   String(i),
      role:           'button',
      tabindex:       '0',
      'aria-current': i === state.flow.activeStageIndex ? 'step' : null,
      'aria-label':   `${stage.label}${stateLabel}`,
    });

    // Step number badge / checkmark
    const icon = el('span', { class: 'stage-item__icon', 'aria-hidden': 'true' });
    icon.textContent = i < state.flow.activeStageIndex ? '✓' : String(i + 1);

    // Text column
    const body     = el('div',  { class: 'stage-item__body' });
    const name     = el('span', { class: 'stage-item__name' });
    const estimate = el('span', { class: 'stage-item__estimate' });
    name.textContent     = stage.label;
    estimate.textContent = stage.estimate;
    body.append(name, estimate);

    item.append(icon, body);
    list.appendChild(item);

    item.addEventListener('click', () => _handleStageChange(i));
    item.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); _handleStageChange(i); }
    });
  });

  return list;
}

/** Render (or re-render) the content-area placeholder for the active stage */
function _renderContentPlaceholder(contentEl) {
  contentEl.innerHTML = '';

  const stage = STAGES[state.flow.activeStageIndex];
  const idx   = state.flow.activeStageIndex;

  const ph = el('div', { class: 'content-placeholder' });

  const badge = el('span', { class: 'content-placeholder__badge' });
  badge.textContent = `Step ${idx + 1} of ${STAGES.length}`;

  const title = el('h2', { class: 'content-placeholder__title' });
  title.textContent = stage.label;

  const desc = el('p', { class: 'content-placeholder__desc' });
  desc.textContent =
    `The "${stage.label}" screen will be built here. `
    + `Estimated time: ${stage.estimate}.`;

  ph.append(badge, title, desc);
  contentEl.appendChild(ph);
}


/* ── 7. Boot ────────────────────────────────────────────── */

/**
 * Application entry point.
 * Called once the DOM is ready.
 */
function boot() {
  console.info('[app] CrossBorder Pay onboarding — booting');

  // Register all screens (imported below; stubs for now)
  registerAllScreens();

  // Navigate to the first screen
  goTo('splash');
}

/**
 * Screen registrations will live here.
 * Each screen gets its own section as the flow is built out.
 */
function registerAllScreens() {
  // ── Splash / landing
  registerScreen({
    id:    'splash',
    title: 'Welcome',
    render() {
      const wrapper = el('div', { class: 'screen center stack stack-8' });
      wrapper.style.paddingTop = 'var(--space-16)';

      const hero = el('div', { class: 'stack stack-4' });

      const eyebrow = el('p', { class: 'text-sm font-semi text-blue' });
      eyebrow.textContent = 'Business Onboarding';

      const heading = el('h1', { class: 'text-3xl' });
      heading.innerHTML = 'Open your<br>cross-border account';

      const sub = el('p', { class: 'text-lg' });
      sub.textContent =
        'Send and receive payments across Africa and the UK. '
        + 'Get set up in under 10 minutes.';

      hero.append(eyebrow, heading, sub);

      // Placeholder CTA — will wire to real screen in next phase
      const cta = el('button', {
        class:  'btn btn--primary',
        type:   'button',
        style: [
          'display:inline-flex',
          'align-items:center',
          'gap:var(--space-2)',
          'background:var(--blue)',
          'color:var(--white)',
          'font-weight:var(--weight-semi)',
          'font-size:var(--text-base)',
          'padding:var(--space-3) var(--space-6)',
          'border-radius:var(--radius-md)',
          'border:none',
          'cursor:pointer',
          'transition:background var(--duration-fast)',
          'width:100%',
          'justify-content:center',
        ].join(';'),
      });
      cta.textContent = 'Start application →';

      cta.addEventListener('click', () => {
        goTo('flow');
      });

      const trust = el('p', {
        class: 'text-xs text-muted',
        style: 'text-align:center',
      });
      trust.textContent = '🔒 FCA-regulated · 256-bit encryption · GDPR compliant';

      wrapper.append(hero, cta, trust);
      return wrapper;
    },
  });

  // ── Flow — main two-column onboarding shell
  registerScreen({
    id:    'flow',
    title: 'Onboarding',
    render() {
      const screen = el('div', { class: 'screen flow-screen', 'data-screen': 'flow' });

      // Mobile progress strip — sticky below the header on small viewports
      const strip = _buildFlowStrip();

      // Two-column body: sidebar + content
      const body = el('div', { class: 'flow-body' });

      // Sidebar
      const sidebar = el('aside', {
        class:        'flow-sidebar',
        'aria-label': 'Onboarding stages',
      });
      const sidebarInner  = el('div', { class: 'flow-sidebar__inner' });
      const sidebarLabel  = el('p',   { class: 'sidebar-heading', 'aria-hidden': 'true' });
      sidebarLabel.textContent = 'Your application';

      const stageList = _buildStageList();
      sidebarInner.append(sidebarLabel, stageList);
      sidebar.appendChild(sidebarInner);

      // Content area — placeholder until individual step screens are injected
      const contentEl = el('div', { class: 'flow-content', id: 'flow-content' });
      _renderContentPlaceholder(contentEl);

      body.append(sidebar, contentEl);
      screen.append(strip, body);
      return screen;
    },
  });
}

// ── Start the app when the DOM is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}


/* ── Public API (available to screen modules) ──────────── */
/*
   Screens added in future files can call:
     goTo(id)               — navigate
     patchState(key, obj)   — update state
     setActiveStep(id|idx)  — update progress nav
     showToast({...})       — notify user
     el(tag, attrs, ...ch)  — create DOM nodes
     qs(sel, scope)         — query DOM
     registerScreen(def)    — add a screen
*/
