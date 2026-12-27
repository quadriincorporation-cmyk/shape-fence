/**
 * Parse and compare JSON document structure without retaining scalar values.
 * Object member names are necessarily retained to detect duplicate keys and drift.
 * No network, dependencies, logging of source text, or filesystem mutations.
 */
export const MAX_BYTES = 5 * 1024 * 1024;
export const MAX_DEPTH = 128;
export const MAX_NODES = 100_000;
const pointer = parts => parts.map(x => '/' + String(x).replaceAll('~', '~0').replaceAll('/', '~1')).join('');
const leaf = kind => ({ kind });

export class InputError extends Error {
  constructor(code, message, position, details = {}) {
    super(message);
    this.name = 'InputError';
    this.code = code;
    this.position = position;
    this.details = details;
  }
}

export function parseShape(text, {jsonc = false} = {}) {
  if (typeof text !== 'string') throw new TypeError('Input must be text');
  if (Buffer.byteLength(text, 'utf8') > MAX_BYTES) {
    throw new InputError('size-limit', 'Input exceeds the 5 MiB limit', {line: 1, column: 1});
  }
  let i = 0;
  // A leading BOM is tolerated; it counts as a UTF-16 input column.
  if (text.charCodeAt(0) === 0xfeff) i++;
  const lineStarts = [0];
  for (let j = 0; j < text.length; j++) {
    if (text[j] === '\r') {
      if (text[j+1] === '\n') j++;
      lineStarts.push(j+1);
    } else if (text[j] === '\n') lineStarts.push(j+1);
  }
  function position(at) {
    let lo = 0, hi = lineStarts.length;
    while (lo + 1 < hi) {
      const m = (lo + hi) >>> 1;
      if (lineStarts[m] <= at) lo = m; else hi = m;
    }
    return {line: lo+1, column: at-lineStarts[lo]+1};
  }
  function fail(code, message, at = i, details = {}) {
    throw new InputError(code, message, position(at), details);
  }
  function skip() {
    while (i < text.length) {
      if (' \t\r\n'.includes(text[i])) { i++; continue; }
      if (jsonc && text.startsWith('//', i)) {
        i += 2;
        while (i < text.length && text[i] !== '\r' && text[i] !== '\n') i++;
        continue;
      }
      if (jsonc && text.startsWith('/*', i)) {
        const end = text.indexOf('*/', i+2);
        if (end === -1) fail('syntax', 'Unterminated block comment');
        i = end + 2;
        continue;
      }
      break;
    }
  }
  function string(decode) {
    const start = i++;
    while (i < text.length) {
      const char = text[i++];
      if (char === '"') {
        // We only decode property names, not scalar values.
        if (decode) return JSON.parse(text.slice(start, i));
        return;
      }
      if (char.charCodeAt(0) < 0x20) fail('syntax','Unescaped control character in string',i-1);
      if (char === '\\') {
        if (i >= text.length) fail('syntax','Unterminated string escape');
        const esc = text[i++];
        if (esc === 'u') {
          for (let k=0; k<4; k++) {
            if (i >= text.length || !/[0-9a-fA-F]/.test(text[i])) {
              fail('syntax','Invalid Unicode escape');
            }
            i++;
          }
        } else if (!'"\\/bfnrt'.includes(esc)) {
          fail('syntax','Invalid string escape',i-1);
        }
      }
    }
    fail('syntax','Unterminated string',start);
  }
  function number() {
    const start = i;
    if (text[i] === '-') i++;
    if (text[i] === '0') i++;
    else if (i < text.length && /[1-9]/.test(text[i])) {
      while (i < text.length && /[0-9]/.test(text[i])) i++;
    } else fail('syntax','Invalid number',start);
    if (text[i] === '.') {
      i++;
      if (i >= text.length || !/[0-9]/.test(text[i])) fail('syntax','Invalid fractional number');
      while (i < text.length && /[0-9]/.test(text[i])) i++;
    }
    if (text[i] === 'e' || text[i] === 'E') {
      i++;
      if (text[i] === '+' || text[i] === '-') i++;
      if (i >= text.length || !/[0-9]/.test(text[i])) fail('syntax','Invalid exponent');
      while (i < text.length && /[0-9]/.test(text[i])) i++;
    }
    return leaf('number');
  }
  const path = [];
  let nodes = 0;
  function value(depth) {
    skip();
    if (depth > MAX_DEPTH) fail('depth-limit','Nesting exceeds the supported limit');
    if (++nodes > MAX_NODES) fail('node-limit','Document exceeds the supported node limit');
    const char = text[i];
    if (char === '{') {
      i++; skip();
      const entries = new Map();
      const locations = new Map();
      if (text[i] === '}') { i++; return {kind:'object', entries}; }
      while (true) {
        skip();
        if (text[i] !== '"') fail('syntax','Expected an object member name');
        const start = i;
        const key = string(true);
        path.push(key);
        if (locations.has(key)) {
          fail('duplicate-key','Duplicate object member',start,{path:pointer(path),first:position(locations.get(key))});
        }
        locations.set(key,start);
        skip();
        if (text[i] !== ':') fail('syntax','Expected a colon');
        i++;
        entries.set(key,value(depth+1));
        path.pop();
        skip();
        if (text[i] === '}') { i++; break; }
        if (text[i] !== ',') fail('syntax','Expected a comma or closing brace');
        i++; skip();
        if (text[i] === '}' && jsonc) { i++; break; }
      }
      return {kind:'object', entries};
    }
    if (char === '[') {
      i++; skip();
      const items = [];
      if (text[i] === ']') { i++; return {kind:'array',items}; }
      while (true) {
        path.push(items.length);
        items.push(value(depth+1));
        path.pop();
        skip();
        if (text[i] === ']') { i++; break; }
        if (text[i] !== ',') fail('syntax','Expected a comma or closing bracket');
        i++; skip();
        if (text[i] === ']' && jsonc) { i++; break; }
      }
      return {kind:'array',items};
    }
    if (char === '"') { string(false); return leaf('string'); }
    if (char === '-' || (char !== undefined && /[0-9]/.test(char))) return number();
    for (const [word,kind] of [['true','boolean'],['false','boolean'],['null','null']]) {
      if (text.startsWith(word,i)) { i += word.length; return leaf(kind); }
    }
    fail('syntax','Expected a JSON value');
  }
  const root = value(0);
  skip();
  if (i !== text.length) fail('syntax','Unexpected content after the document');
  return root;
}

/** Compare exact shapes. Arranged object keys are order-independent; arrays are positional. */
export function compareShapes(baseline, candidate, {limit = 100, hidePaths = false} = {}) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) throw new RangeError('Invalid difference limit');
  const differences = [], counts = {missing:0, extra:0, type:0};
  let total = 0;
  const path = [];
  function record(kind, expected, actual) {
    counts[kind]++; total++;
    if (differences.length < limit) {
      const item = {kind,expected,actual};
      if (!hidePaths) item.path = pointer(path);
      differences.push(item);
    }
  }
  function visit(a,b) {
    if (!a) { record('extra',null,b.kind); return; }
    if (!b) { record('missing',a.kind,null); return; }
    if (a.kind !== b.kind) { record('type',a.kind,b.kind); return; }
    if (a.kind === 'object') {
      const keys = [...new Set([...a.entries.keys(), ...b.entries.keys()])].sort();
      for (const key of keys) {
        path.push(key); visit(a.entries.get(key),b.entries.get(key)); path.pop();
      }
    } else if (a.kind === 'array') {
      for (let k=0; k<Math.max(a.items.length,b.items.length); k++) {
        path.push(k); visit(a.items[k],b.items[k]); path.pop();
      }
    }
  }
  visit(baseline,candidate);
  return {status:total?'drift':'match',total,counts,differences,truncated:total>differences.length};
}
