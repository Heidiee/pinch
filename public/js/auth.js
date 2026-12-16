(() => {
  // Log in and sign up (Figma "Flow_1_login" / "Flow_1_signup"), and the welcome screen shown after
  // either one ("landing"). Accounts live in Supabase Auth: supabase-js (loaded in index.html) checks
  // passwords, stores users and keeps the login in the browser. These screens only collect the details.

  // Connects to Supabase using the project URL and public anon key from /api/config (set in .env or on
  // Vercel). Returns null when they aren't set, so the app still runs, just without login.
  window.pinchAuthClient = async function pinchAuthClient() {
    if (!window.supabase || typeof window.supabase.createClient !== 'function') return null;
    try {
      const response = await fetch('/api/config');
      const { supabaseUrl, supabaseAnonKey } = await response.json();
      if (!supabaseUrl || !supabaseAnonKey) return null;
      return window.supabase.createClient(supabaseUrl, supabaseAnonKey);
    } catch {
      return null;
    }
  };

  // The name typed at sign up is stored on the Supabase user as user_metadata.name.
  window.pinchUserName = (user) => (user && user.user_metadata && user.user_metadata.name) || '';

  // Supabase's messages, reworded to match the app.
  function friendly(error) {
    const message = String((error && error.message) || '');
    if (/invalid login credentials/i.test(message)) return 'Email or password is incorrect.';
    if (/email not confirmed/i.test(message)) return 'Please confirm your email first. Check your inbox for the link.';
    if (/already registered|already exists/i.test(message)) return 'An account with this email already exists. Try logging in.';
    if (/valid email|invalid.*email/i.test(message)) return 'Please enter a valid email.';
    if (/password/i.test(message) && /least|short|weak/i.test(message)) return 'Use 8 or more characters.';
    if (/rate limit|too many/i.test(message)) return 'Too many tries. Please wait a minute and try again.';
    if (/fetch|network/i.test(message)) return 'Could not connect. Check your connection and try again.';
    return message || 'Something went wrong. Please try again.';
  }
  const FIELDS = {
    name: { label: 'Name', type: 'text', placeholder: 'What should we call you?', autocomplete: 'name' },
    email: { label: 'Email', type: 'email', placeholder: 'you@email.com', autocomplete: 'email' },
    password: { label: 'Password', type: 'password', placeholder: 'Enter your password', autocomplete: 'current-password' },
    newPassword: { label: 'Password', type: 'password', placeholder: 'At least 8 characters', autocomplete: 'new-password', hint: 'Use 8 or more characters.' }
  };

  const SCREENS = {
    login: {
      title: 'Welcome back', subtitle: 'Log in to pick up where your wishlist left off.',
      fields: ['email', 'password'], submit: 'Log in', busy: 'Logging in…',
      switchText: 'New to Pinch?', switchLink: 'Create an account', switchTo: 'signup'
    },
    signup: {
      title: 'Create your account', subtitle: 'Start a wishlist that waits before it spends.',
      fields: ['name', 'email', 'newPassword'], submit: 'Create account', busy: 'Creating account…',
      switchText: 'Already have an account?', switchLink: 'Log in', switchTo: 'login'
    }
  };

  function field(key) {
    const f = FIELDS[key];
    const name = key === 'newPassword' ? 'password' : key;
    const id = `au-${key}`;
    const isPassword = f.type === 'password';
    return `<div class="au-field">
      <label for="${id}">${f.label}</label>
      <div class="au-input">
        <input id="${id}" name="${name}" type="${f.type}" placeholder="${f.placeholder}" autocomplete="${f.autocomplete}"
          ${key === 'email' ? 'inputmode="email" autocapitalize="off" spellcheck="false"' : ''} required
          ${key === 'newPassword' ? 'minlength="8"' : ''} ${f.hint ? `aria-describedby="${id}-hint"` : ''}>
        ${isPassword ? `<button type="button" class="au-show" aria-controls="${id}" aria-pressed="false">Show</button>` : ''}
      </div>
      ${f.hint ? `<p class="au-hint" id="${id}-hint">${f.hint}</p>` : ''}
    </div>`;
  }

  // onDone(user, isNewAccount) runs after a successful log in or sign up. `client` is from pinchAuthClient().
  window.mountAuth = function mountAuth(root, { client, mode = 'login', onDone } = {}) {
    function render(current, keep = {}) {
      const s = SCREENS[current];
      root.innerHTML = `<section class="au-screen au-${current}" aria-labelledby="au-title">
        <header class="ob-header"><img src="./assets/onboarding/logo.svg" alt=""><span>Pinch</span></header>
        <form class="au-form" novalidate>
          <h1 id="au-title">${s.title}</h1>
          <p class="au-subtitle">${s.subtitle}</p>
          <div class="au-fields">${s.fields.map(field).join('')}</div>
          ${current === 'login' ? '<button type="button" class="au-forgot">Forgot password?</button>' : ''}
          <p class="au-error" role="alert" hidden></p>
          <div class="au-actions">
            <button type="submit" class="au-submit">${s.submit}</button>
            <p class="au-switch">${s.switchText}&nbsp; <button type="button" class="au-switch-link">${s.switchLink}</button></p>
          </div>
        </form>
      </section>`;

      const form = root.querySelector('.au-form');
      const error = root.querySelector('.au-error');
      const submit = root.querySelector('.au-submit');
      const showError = (message, notice = false) => {
        error.textContent = message;
        error.hidden = !message;
        error.classList.toggle('is-notice', notice);
      };

      // Carry the email over when switching between log in and sign up.
      if (keep.email) form.elements.email.value = keep.email;

      root.querySelectorAll('.au-show').forEach((button) => button.addEventListener('click', () => {
        const input = document.getElementById(button.getAttribute('aria-controls'));
        const showing = input.type === 'text';
        input.type = showing ? 'password' : 'text';
        button.textContent = showing ? 'Show' : 'Hide';
        button.setAttribute('aria-pressed', String(!showing));
        input.focus();
      }));

      const forgot = root.querySelector('.au-forgot');
      if (forgot) forgot.addEventListener('click', () => showError('Password reset isn’t available yet. Create a new account or try another password.'));

      root.querySelector('.au-switch-link').addEventListener('click', () => {
        render(s.switchTo, { email: form.elements.email.value });
        root.querySelector('input').focus();
      });

      form.addEventListener('input', () => showError(''));
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const body = Object.fromEntries(new FormData(form));
        // Quick checks so people don't wait on Supabase for obvious mistakes; Supabase checks again.
        if (current === 'signup' && !String(body.name).trim()) return showError('Please enter your name.');
        if (!String(body.email).trim()) return showError('Please enter your email.');
        if (!body.password) return showError('Please enter your password.');
        if (current === 'signup' && body.password.length < 8) return showError('Use 8 or more characters.');

        submit.disabled = true;
        submit.textContent = s.busy;
        const reset = () => { submit.disabled = false; submit.textContent = s.submit; };
        try {
          const email = String(body.email).trim();
          const { data, error: failure } = current === 'login'
            ? await client.auth.signInWithPassword({ email, password: body.password })
            : await client.auth.signUp({ email, password: body.password, options: { data: { name: String(body.name).trim() }, emailRedirectTo: window.location.origin } });
          if (failure) throw failure;
          // With "Confirm email" on, Supabase hides whether an email is taken: it returns a user with no
          // identities instead of an error.
          if (current === 'signup' && data.user && Array.isArray(data.user.identities) && !data.user.identities.length) {
            throw new Error('User already registered');
          }
          if (!data.session) {
            // Sign up worked but Supabase wants the email confirmed before the first log in.
            reset();
            render('login', { email });
            root.querySelector('.au-error').textContent = 'Check your email to confirm your account, then log in.';
            root.querySelector('.au-error').classList.add('is-notice');
            root.querySelector('.au-error').hidden = false;
            return;
          }
          if (typeof onDone === 'function') onDone(data.user, current === 'signup');
        } catch (err) {
          showError(friendly(err));
          reset();
        }
      });
    }
    render(mode);
  };

  // "Welcome back, Jamie" after logging in; "Welcome to Pinch, Jamie" + a prompt after signing up.
  window.mountWelcome = function mountWelcome(root, { name = '', isNew = false, onDone, duration = 2200 } = {}) {
    const first = String(name).trim().split(/\s+/)[0];
    root.innerHTML = `<section class="au-welcome" role="status">
      <img class="au-welcome-logo" src="./assets/auth/purse-logo.svg" alt="" width="92" height="92">
      <h1>${isNew ? 'Welcome to Pinch,' : 'Welcome back,'}<br><span class="au-welcome-name"></span></h1>
      ${isNew ? '<p>Let’s set up your first wish.</p>' : ''}
    </section>`;
    root.querySelector('.au-welcome-name').textContent = first; // textContent: the name is user input
    window.setTimeout(() => { if (typeof onDone === 'function') onDone(); }, duration);
  };
})();
