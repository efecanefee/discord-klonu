// Ekran paylaşımı seçici: Electron'da tarayıcının kendi seçicisi olmadığı için.
let sources = [];
let kind = 'screen';
let selectedId = null;

const list = document.getElementById('list');
const shareBtn = document.getElementById('share');

function render() {
  list.replaceChildren();
  const items = sources.filter((s) => (kind === 'screen' ? s.id.startsWith('screen:') : !s.id.startsWith('screen:')));
  if (items.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = 'Paylaşılacak bir şey bulunamadı.';
    list.appendChild(empty);
  }
  items.forEach((s, i) => {
    const btn = document.createElement('button');
    btn.className = 'src' + (s.id === selectedId ? ' selected' : '');
    const img = document.createElement('img');
    img.src = s.thumbnail;
    img.alt = '';
    const name = document.createElement('span');
    name.textContent = kind === 'screen' && items.length > 1 ? `Ekran ${i + 1}` : kind === 'screen' ? 'Tüm ekran' : s.name;
    name.title = s.name;
    btn.append(img, name);
    btn.addEventListener('click', () => { selectedId = s.id; shareBtn.disabled = false; render(); });
    btn.addEventListener('dblclick', () => share());
    list.appendChild(btn);
  });
}

function share() {
  if (!selectedId) return;
  window.picker.choose(selectedId, document.getElementById('audio').checked);
}

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === tab));
    kind = tab.dataset.kind;
    render();
  });
});
shareBtn.addEventListener('click', share);
document.getElementById('cancel').addEventListener('click', () => window.picker.cancel());
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') window.picker.cancel(); });

window.picker.getSources().then((s) => {
  sources = s;
  const firstScreen = sources.find((x) => x.id.startsWith('screen:'));
  if (firstScreen) { selectedId = firstScreen.id; shareBtn.disabled = false; }
  render();
});
