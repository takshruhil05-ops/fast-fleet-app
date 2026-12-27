const form = document.querySelector('form'), error = form.querySelector('.error'), button = form.querySelector('button'), NAME = 'name';
const UNREACHABLE = 'Fast Fleet could not be reached. Start it, then reload.';
const { setup } = await fetch('/api/login').then(res => res.json()).catch(() => {
  document.querySelector('.name').after(Object.assign(document.createElement('p'), { className: 'error', textContent: UNREACHABLE }));
  throw new Error(UNREACHABLE);
});

form.querySelector('h1').textContent = setup ? 'Create your login' : 'Log in';
button.textContent = setup ? 'Create login' : 'Log in';
form.password.autocomplete = setup ? 'new-password' : 'current-password';
form.again.required = setup;
document.getElementById('again').hidden = !setup;
form.hidden = false;
form.username.value = localStorage.getItem(NAME) ?? '';
form.keep.checked = Boolean(form.username.value);
(form.username.value ? form.password : form.username).focus();
form.show.addEventListener('change', () => { for (const box of [form.password, form.again]) box.type = form.show.checked ? 'text' : 'password'; });

form.addEventListener('submit', async event => {
  event.preventDefault();
  error.textContent = '';
  if (setup && form.password.value !== form.again.value) return void (error.textContent = 'The two passwords are different.');
  button.disabled = true;
  try {
    const res = await fetch(setup ? '/api/setup' : '/api/login', {
      method: 'POST', headers: { 'x-fast-fleet': '1' },
      body: JSON.stringify({ username: form.username.value, password: form.password.value })
    });
    if (res.ok) {
      // Only the name is kept, never the password.
      if (form.keep.checked) localStorage.setItem(NAME, form.username.value); else localStorage.removeItem(NAME);
      return location.replace('/');
    }
    error.textContent = (await res.json()).error;
  } catch { error.textContent = UNREACHABLE; }
  button.disabled = false;
});
