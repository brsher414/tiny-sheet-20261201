// A tiny spreadsheet: make.fun's formula subset (the kit's SPEC.md), parsed to trees, cycles found on the static
// reference graph, every other formula cell evaluated lazily and cached.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input', O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const E = {};
for (const c of ['#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#N/A', '#NUM!', '#CIRC!']) E[c] = { e: c };
const VAL = E['#VALUE!'], NA = E['#N/A'], NUM = E['#NUM!'];
const isE = v => v?.e !== undefined;

// ---- parsing: nodes are ['l', value], ['g', c1, r1, c2, r2, single], ['n'], ['f', name, args], ['u', op, a],
// ['p', a] and ['b', op, a, b]
const TOK = /\s*(?:(\d+(?:\.\d+)?)|("(?:[^"]|"")*")|(\$?[A-Z]\$?[1-9]\d{0,2}(?::\$?[A-Z]\$?[1-9]\d{0,2})?)(?![\w.(])|([A-Za-z_][\w.]*)|(<>|<=|>=|[-+*/^&=<>%(),]))/y;
function parse(src) {
  const ts = [];
  let m, i = 0;
  TOK.lastIndex = 0;
  while ((m = TOK.exec(src))) ts.push(m);
  const op = v => ts[i]?.[5] === v;
  const bin = (next, ops) => () => {
    let a = next();
    while (ops.includes(ts[i]?.[5])) a = ['b', ts[i++][5], a, next()];
    return a;
  };
  const prim = () => {
    const t = ts[i++];
    if (t[1]) return ['l', +t[1]];
    if (t[2]) return ['l', t[2].slice(1, -1).replaceAll('""', '"')];
    if (t[3]) {
      const [p, q = p] = t[3].replaceAll('$', '').split(':').map(s => [s.charCodeAt(0) - 64, +s.slice(1)]);
      return ['g', Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1]), p === q];
    }
    if (t[4]) {
      const w = t[4].toUpperCase(), args = [];
      if (!op('(')) return w == 'TRUE' ? ['l', true] : w == 'FALSE' ? ['l', false] : ['n'];
      i++;
      if (!op(')')) for (args.push(cmp()); op(','); ) i++, args.push(cmp());
      i++;
      return ['f', w, args];
    }
    const e = cmp();
    i++;
    return e;
  };
  const un = () => (op('-') || op('+') ? ['u', ts[i++][5], un()] : prim());
  const pct = () => {
    let a = un();
    while (op('%')) i++, (a = ['p', a]);
    return a;
  };
  const cmp = bin(bin(bin(bin(bin(pct, ['^']), ['*', '/']), ['+', '-']), ['&']), ['=', '<>', '<', '>', '<=', '>=']);
  return cmp();
}
const rects = (n, out) => (n[0] == 'g' ? out.push(n) : n.forEach(x => Array.isArray(x) && rects(x, out)), out);

// ---- coercions and comparison
const NT = /^\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)\s*(%?)\s*$/;
const num = v => {
  if (typeof v == 'number' || isE(v)) return v;
  if (v === null || v === false) return 0;
  if (v === true) return 1;
  const m = NT.exec(v);
  return m ? m[1] / (m[2] ? 100 : 1) : VAL;
};
const txt = v =>
  typeof v == 'string' || isE(v) ? v : v === null ? '' : v === true ? 'TRUE' : v === false ? 'FALSE' : v ? String(+v.toPrecision(15)) : '0';
const bool = v => {
  if (typeof v == 'boolean' || isE(v)) return v;
  if (v === null) return false;
  if (typeof v == 'number') return v != 0;
  const u = v.toUpperCase();
  return u == 'TRUE' ? true : u == 'FALSE' ? false : VAL;
};
const rk = v => (typeof v == 'number' ? 0 : typeof v == 'string' ? 1 : 2);
const ord = (a, b) => {
  if (a === null && b === null) return 0;
  if (a === null) a = [0, '', false][rk(b)];
  if (b === null) b = [0, '', false][rk(a)];
  const d = rk(a) - rk(b);
  if (d) return Math.sign(d);
  if (typeof a == 'string') (a = a.toLowerCase()), (b = b.toLowerCase());
  return a < b ? -1 : a > b ? 1 : 0;
};
// The 0-based position of v in list by match type t (0, 1 or -1), -1 for none.
const look = (v, list, t) => {
  let f = -1;
  for (let k = 0; k < list.length; k++) {
    const x = list[k];
    if (x === null || isE(x) || rk(x) != rk(v)) continue;
    const o = ord(x, v);
    if (!t) {
      if (!o) return k;
    } else if (t * o <= 0) f = k;
    else break;
  }
  return f;
};
const fin = x => (Number.isFinite(x) ? x : NUM);
const whole = v => (isE(v) ? v : Math.trunc(v));

// ---- the sheet: at maps r*32+c to {v} (a constant) or {a, v} (a formula and its cached value)
let at, circ;
const cell = (c, r) => {
  const x = at.get(r * 32 + c);
  if (!x) return null;
  if (!x.a) return x.v;
  if (circ.has(x)) return E['#CIRC!'];
  if (x.v === undefined) {
    const v = ev(x.a);
    x.v = v === null ? 0 : v === undefined ? VAL : v;
  }
  return x.v;
};
const cells = g => {
  const out = [];
  for (let r = g[2]; r <= g[4]; r++) for (let c = g[1]; c <= g[3]; c++) out.push(cell(c, r));
  return out;
};
const ev = n => {
  switch (n[0]) {
    case 'l':
      return n[1];
    case 'g':
      return n[5] ? cell(n[1], n[2]) : VAL;
    case 'n':
      return E['#NAME?'];
    case 'u': {
      const v = ev(n[2]);
      if (n[1] == '+') return v;
      const x = num(v);
      return isE(x) ? x : x ? -x : 0;
    }
    case 'p': {
      const x = num(ev(n[1]));
      return isE(x) ? x : x / 100;
    }
    case 'f':
      return call(n[1], n[2]);
  }
  return op2(n[1], ev(n[2]), ev(n[3]));
};
const op2 = (o, a, b) => {
  if (o == '&') {
    const s = txt(a), t = txt(b);
    return isE(s) ? s : isE(t) ? t : s + t;
  }
  if (/[=<>]/.test(o)) {
    if (isE(a)) return a;
    if (isE(b)) return b;
    const d = ord(a, b);
    return o == '=' ? !d : o == '<>' ? !!d : o == '<' ? d < 0 : o == '>' ? d > 0 : o == '<=' ? d <= 0 : d >= 0;
  }
  const x = num(a);
  if (isE(x)) return x;
  const y = num(b);
  if (isE(y)) return y;
  if (o == '/' && !y) return E['#DIV/0!'];
  if (o == '^' && !x) {
    if (!y) return NUM;
    if (y < 0) return E['#DIV/0!'];
  }
  return fin(o == '+' ? x + y : o == '-' ? x - y : o == '*' ? x * y : o == '/' ? x / y : Math.pow(x, y));
};

// ---- functions: the 'reference' arguments read a ['g', ...] node's cells, anything else is a value
const nums = args => {
  const out = [];
  for (const a of args) {
    if (a[0] == 'g') {
      for (const v of cells(a)) {
        if (isE(v)) return v;
        if (typeof v == 'number') out.push(v);
      }
    } else {
      const v = num(ev(a));
      if (isE(v)) return v;
      out.push(v);
    }
  }
  return out;
};
const SERIAL = n => n >= 61 && n <= 2958465;
const call = (f, a) => {
  const n = a.length, arg = k => ev(a[k]), int = k => whole(num(arg(k)));
  const bad = (lo, hi) => n < lo || n > hi;
  switch (f) {
    case 'SUM':
    case 'AVERAGE':
    case 'MIN':
    case 'MAX': {
      const xs = nums(a);
      if (isE(xs)) return xs;
      if (f == 'MIN' || f == 'MAX') return xs.length ? Math[f.toLowerCase()](...xs) : 0;
      let s = 0;
      for (const x of xs) s += x;
      if (f == 'SUM') return fin(s);
      return xs.length ? fin(s / xs.length) : E['#DIV/0!'];
    }
    case 'COUNT': {
      let c = 0;
      for (const x of a) {
        if (x[0] == 'g') for (const v of cells(x)) c += typeof v == 'number';
        else {
          const v = ev(x);
          c += typeof v == 'number' || typeof v == 'boolean' || (typeof v == 'string' && !isE(num(v)));
        }
      }
      return c;
    }
    case 'IF': {
      if (bad(2, 3)) return VAL;
      const c = bool(arg(0));
      return isE(c) ? c : c ? arg(1) : n == 3 ? arg(2) : false;
    }
    case 'VLOOKUP': {
      if (bad(3, 4)) return VAL;
      const v = arg(0);
      if (isE(v)) return v;
      if (v === null) return NA;
      const g = a[1];
      if (g[0] != 'g') return VAL;
      const col = int(2);
      if (isE(col)) return col;
      const ap = n == 4 ? bool(arg(3)) : true;
      if (isE(ap)) return ap;
      if (col < 1) return VAL;
      if (col > g[3] - g[1] + 1) return E['#REF!'];
      const k = look(v, cells(['g', g[1], g[2], g[1], g[4]]), ap ? 1 : 0);
      return k < 0 ? NA : cell(g[1] + col - 1, g[2] + k);
    }
    case 'INDEX': {
      if (bad(2, 3)) return VAL;
      const g = a[0];
      if (g[0] != 'g') return VAL;
      let row = int(1), col = 1;
      if (isE(row)) return row;
      if (n == 3) {
        col = int(2);
        if (isE(col)) return col;
      } else if (g[2] == g[4] && g[3] > g[1]) (col = row), (row = 1);
      if (row < 1 || col < 1) return VAL;
      if (row > g[4] - g[2] + 1 || col > g[3] - g[1] + 1) return E['#REF!'];
      return cell(g[1] + col - 1, g[2] + row - 1);
    }
    case 'MATCH': {
      if (bad(2, 3)) return VAL;
      const v = arg(0);
      if (isE(v)) return v;
      if (v === null) return NA;
      const g = a[1];
      if (g[0] != 'g') return VAL;
      let t = 1;
      if (n == 3) {
        t = int(2);
        if (isE(t)) return t;
        t = Math.sign(t);
      }
      if (g[2] != g[4] && g[1] != g[3]) return NA;
      const k = look(v, cells(g), t);
      return k < 0 ? NA : k + 1;
    }
    case 'CONCAT': {
      let s = '';
      for (const x of a)
        for (const v of x[0] == 'g' ? cells(x) : [ev(x)]) {
          const t = txt(v);
          if (isE(t)) return t;
          s += t;
        }
      return s;
    }
    case 'LEFT':
    case 'RIGHT': {
      if (bad(1, 2)) return VAL;
      const t = txt(arg(0));
      if (isE(t)) return t;
      const k = n == 2 ? int(1) : 1;
      if (isE(k)) return k;
      if (k < 0) return VAL;
      return f == 'LEFT' ? t.slice(0, k) : k ? t.slice(-k) : '';
    }
    case 'LEN': {
      if (bad(1, 1)) return VAL;
      const t = txt(arg(0));
      return isE(t) ? t : t.length;
    }
    case 'DATE': {
      if (bad(3, 3)) return VAL;
      const p = [];
      for (let k = 0; k < 3; k++) {
        const x = int(k);
        if (isE(x)) return x;
        p.push(x);
      }
      if (p[0] < 1900 || p[0] > 9999) return NUM;
      // Serial 25569 is 1 January 1970; Date.UTC rolls months and days over like DATE does.
      const s = Date.UTC(p[0], p[1] - 1, p[2]) / 864e5 + 25569;
      return SERIAL(s) ? s : NUM;
    }
    case 'YEAR':
    case 'MONTH':
    case 'DAY': {
      if (bad(1, 1)) return VAL;
      let x = num(arg(0));
      if (isE(x)) return x;
      x = Math.floor(x);
      if (!SERIAL(x)) return NUM;
      const d = new Date((x - 25569) * 864e5);
      return f == 'YEAR' ? d.getUTCFullYear() : f == 'MONTH' ? d.getUTCMonth() + 1 : d.getUTCDate();
    }
  }
  return E['#NAME?'];
};

const show = v =>
  isE(v) ? v.e : v === true ? 'TRUE' : v === false ? 'FALSE' : typeof v == 'string' ? JSON.stringify(v) : String(v || 0);

for (const id of readdirSync(I).sort()) {
  at = new Map();
  const fs = [];
  for (const line of readFileSync(join(I, id, 'workbook.txt'), 'utf8').split('\n')) {
    const tab = line.indexOf('\t');
    if (tab < 0) continue;
    const ref = line.slice(0, tab), s = line.slice(tab + 1), x = { ref, c: ref.charCodeAt(0) - 64, r: +ref.slice(1) };
    if (s[0] == '=') (x.a = parse(s.slice(1))), fs.push(x);
    else x.v = s[0] == "'" ? s.slice(1) : s == 'TRUE' ? true : s == 'FALSE' ? false : /^-?\d+(\.\d+)?$/.test(s) ? +s : s;
    at.set(x.r * 32 + x.c, x);
  }
  // A formula cell is circular when it can reach itself through the formula cells its references and ranges name.
  for (const f of fs)
    f.d = fs.filter(g => rects(f.a, []).some(q => g.c >= q[1] && g.c <= q[3] && g.r >= q[2] && g.r <= q[4]));
  circ = new Set();
  for (const f of fs) {
    const seen = new Set(), todo = [...f.d];
    while (todo.length) {
      const g = todo.pop();
      if (g == f) {
        circ.add(f);
        break;
      }
      if (!seen.has(g)) seen.add(g), todo.push(...g.d);
    }
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'values.txt'), fs.map(f => f.ref + '\t' + show(cell(f.c, f.r)) + '\n').join(''));
}
