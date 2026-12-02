import * as store from './store.js';

document.getElementById('clear').addEventListener('click', async () => {
  await store.clear();
  document.getElementById('cleared').textContent = 'Cleared. Nothing from the finder is left on this phone.';
});
