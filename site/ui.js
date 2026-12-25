const paths = {
  mark:'M3 10v4M7.5 6v12M12 3v18M16.5 7v10M21 10v4',
  queue:'M3 5h18M3 12h11M3 19h9m5-4 5 3-5 3z',
  plus:'M5 12h14M12 5v14',
  help:'M22 12a10 10 0 1 0-20 0 10 10 0 1 0 20 0M9 9a3 3 0 1 1 4 2.8c-1 .4-1 1.2-1 2.2M12 17h.01',
  upload:'M5 18v3h14v-3M12 16V3m-5 5 5-5 5 5',
  download:'M4 17v4h16v-4M12 3v12m-5-5 5 5 5-5',
  more:'M5 12h.01M12 12h.01M19 12h.01',
  move:'M4 12h16m-6-6 6 6-6 6',
  delete:'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  edit:'M3 21l4.5-1L21 6.5 17.5 3 4 16.5zM14.5 6l3.5 3.5',
  copy:'M9 9h12v12H9zM5 15H3V3h12v2',
  arrow:'M5 14l7-7 7 7',
  check:'M4 12l5 5L20 6',
  repeat:'M4 11V9c0-2 1-3 3-3h13m-3-3 3 3-3 3M20 13v2c0 2-1 3-3 3H4m3-3-3 3 3 3',
  shuffle:'M3 6h2c5 0 8 12 13 12h3m-3-3 3 3-3 3M3 18h2c2 0 3-1 5-3m4-6c2-2 3-3 5-3h2m-3-3 3 3-3 3',
};
const svgNS = 'http://www.w3.org/2000/svg';
export function glyph(name) {
  const svg = document.createElementNS(svgNS,'svg'), path = document.createElementNS(svgNS,'path');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('aria-hidden','true');
  svg.setAttribute('class','glyph');
  path.setAttribute('d',paths[name]);
  path.setAttribute('stroke-width',name==='more' ? 4 : name==='mark' ? 2.7 : 1.9);
  svg.append(path);
  return svg;
}
for (const el of document.querySelectorAll('[data-glyph]')) el.append(glyph(el.dataset.glyph));

export const desktop = Boolean(window.desktop);
export const local = !desktop && location.origin === 'http://127.0.0.1:32749';
export const web = !desktop && !local;
export const $ = id => document.getElementById(id);
export const preference = {
  get(key, fallback = '') { try {return localStorage.getItem(key) ?? fallback;} catch {return fallback;} },
  set(key,value) { try {localStorage.setItem(key,value);} catch { /* storage disabled */ } },
};

// The web service binds its session to a browser identifier. It is not needed by either local client.
export function browserID() {
  const key = 'fonoteka-client';
  let value = preference.get(key);
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(value)) {
    value = crypto.randomUUID().replaceAll('-','');
    preference.set(key,value);
  }
  return value;
}
