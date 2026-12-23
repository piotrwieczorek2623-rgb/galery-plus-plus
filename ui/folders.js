// Okna wyboru: folder w galerii i folder na komputerze.
import { h, api, dialog, fail } from './dom.js';

const same = (a, b) => a.trim().toLocaleLowerCase('pl') === b.trim().toLocaleLowerCase('pl');
function nameForm(taken, value, label, done) {
  const name = h('input', { class: 'field', value, maxLength: 80, placeholder: 'np. Elektronika', 'aria-label': 'Nazwa folderu' }), err = h('p', { class: 'err', role: 'alert', hidden: true });
  const form = h('form', { onsubmit: (e) => {
    e.preventDefault();
    const v = name.value.trim(), bad = !v ? 'Wpisz nazwę folderu.' : taken.some((f) => same(f.name, v)) ? 'Masz już folder o takiej nazwie.' : '';
    err.textContent = bad; err.hidden = !bad;
    if (!bad) done(v);
  } }, name, err, h('div', { class: 'end' }, h('button', { type: 'button', class: 'btn', onclick: (e) => e.target.closest('dialog').close() }, 'Anuluj'), h('button', { class: 'btn main' }, label)));
  return { form, name };
}
export function newFolder(taken, value = '') {
  return new Promise((ok) => {
    let out = null;
    const { form, name } = nameForm(taken, value, value ? 'Zapisz' : 'Utwórz', (v) => { out = v; d.close(); });
    const d = dialog('', h('div', { class: 'stack' }, h('h2', {}, value ? 'Zmień nazwę folderu' : 'Nowy folder'), form));
    name.focus(); name.select();
    d.addEventListener('close', () => ok(out));
  });
}
export function pickFolder(folders, what, size) { // { id } istniejącego albo { name } nowego
  return new Promise((ok) => {
    let out = null;
    const list = [...folders].sort((a, b) => a.name.localeCompare(b.name, 'pl', { numeric: true }));
    const { form, name } = nameForm(folders, '', 'Utwórz i dodaj', (v) => { out = { name: v }; d.close(); });
    const d = dialog('', h('div', { class: 'stack' }, h('h2', {}, `Dodaj do folderu (${what})`),
      list.length ? h('div', { class: 'pick' }, list.map((f) => h('button', { class: 'btn', onclick: () => { out = { id: f.id }; d.close(); } }, h('span', {}, f.name), h('small', {}, size(f))))) : null,
      h('p', { class: 'dim' }, list.length ? 'Albo nowy folder:' : 'Nazwij swój pierwszy folder:'), form));
    if (!list.length) name.focus();
    d.addEventListener('close', () => ok(out));
  });
}
export async function copyDialog(what) { // ścieżka folderu na komputerze albo null
  const dirs = await api('copyDirs');
  if (!dirs.length) return api('pickDir');
  return new Promise((ok) => {
    let out = null;
    const d = dialog('', h('div', { class: 'stack' }, h('h2', {}, `Przekopiuj do… (${what})`),
      h('div', { class: 'pick' }, dirs.map((p) => h('button', { class: 'btn', title: p, onclick: () => { out = p; d.close(); } }, h('span', {}, h('b', {}, p.split('/').pop() || p), h('br'), h('small', {}, p))))),
      h('div', { class: 'end' }, h('button', { class: 'btn', onclick: () => d.close() }, 'Anuluj'), h('button', { class: 'btn main', onclick: async () => { try { out = await api('pickDir'); if (out) d.close(); } catch (e) { fail(e); } } }, 'Inny folder…'))));
    d.addEventListener('close', () => ok(out));
  });
}
