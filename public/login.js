const form = document.querySelector('form'), error = form.querySelector('.error'), button = form.querySelector('button');
const { setup } = await (await fetch('/api/login')).json();

form.querySelector('h1').textContent = setup ? 'Create your login' : 'Log in';
button.textContent = setup ? 'Create login' : 'Log in';
form.password.autocomplete = setup ? 'new-password' : 'current-password';
form.again.required = setup;
document.getElementById('again').hidden = document.getElementById('intro').hidden = !setup;
form.hidden = false;
form.username.focus();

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
    if (res.ok) return location.replace('/');
    error.textContent = (await res.json()).error;
  } catch { error.textContent = 'Fast Fleet could not be reached. Check that it is running.'; }
  button.disabled = false;
});
