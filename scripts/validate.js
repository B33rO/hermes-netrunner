// Checks the curriculum and the build-command grader in src/hermes-netrunner.html without opening a window.
// Run with: npm run validate
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(ROOT, 'src', 'hermes-netrunner.html'), 'utf8');
const pkg = require('../package.json');

const errors = [];
const fail = m => errors.push(m);
const cut = (from, to) => {
  const a = src.indexOf(from), b = src.indexOf(to, a);
  if (a < 0 || b < 0) throw new Error('marker not found: ' + from);
  return src.slice(a, b);
};

// Pull the data and the grader out of the page and run them in a sandbox.
const box = {};
vm.createContext(box);
vm.runInContext(
  cut('const UNITS=[', '/* ---------- state ---------- */') +
  cut('/* grader:start */', '/* grader:end */') +
  ';this.UNITS=UNITS;this.GROUP=GROUP;this.buildOk=buildOk;', box);
const { UNITS, GROUP, buildOk } = box;

// Section ids are the keys of saved progress. They must never be renamed or reordered.
const IDS = ['files', 'models', 'logs', 'cron', 'skills', 'plugins', 'mcp', 'channels', 'webhooks', 'pairing', 'profiles', 'config', 'keys', 'system'];
if (UNITS.map(u => u.id).join() !== IDS.join()) fail('section ids changed or reordered: ' + UNITS.map(u => u.id).join());
if (!src.includes("const KEY='hermes-netrunner-v1'")) fail('storage key changed');

const text = h => String(h).replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const isFlag = t => t[0] === '-';
const count = { mc: 0, tf: 0, build: 0, match: 0 };
let longest = 0, tfTrue = 0;

for (const u of UNITS) {
  const at = (k, m) => fail(`${u.id} #${k}: ${m}`);
  if (!GROUP[u.id]) fail(`${u.id}: no group`);
  for (const f of ['name', 'what', 'rig', 'pay']) if (!u[f]) fail(`${u.id}: missing ${f}`);
  if (!Array.isArray(u.cmds) || !u.cmds.length) fail(`${u.id}: no command table`);
  for (const c of u.cmds || []) if (!Array.isArray(c) || c.length !== 2 || !c[0] || !c[1]) fail(`${u.id}: bad command row ${JSON.stringify(c)}`);
  if (!Array.isArray(u.qs) || u.qs.length < 5) fail(`${u.id}: fewer than 5 challenges`);
  u.qs.forEach((q, k) => {
    if (!(q.t in count)) return at(k, 'unknown type ' + q.t);
    count[q.t]++;
    if (!q.q) at(k, 'no question text');
    if (q.t !== 'match' && !q.why) at(k, 'no why');
    if (q.t === 'mc') {
      if (!Array.isArray(q.o) || q.o.length !== 4) return at(k, 'mc needs 4 options');
      if (!Number.isInteger(q.a) || q.a < 0 || q.a > 3) at(k, 'mc answer out of range');
      if (new Set(q.o.map(text)).size !== 4) at(k, 'mc options are not unique');
      const len = q.o.map(o => text(o).length);
      if (len.every((n, j) => j === q.a || n < len[q.a])) longest++;
    }
    if (q.t === 'tf') {
      if (typeof q.a !== 'boolean') at(k, 'tf answer must be true or false');
      if (q.a === true) tfTrue++;
    }
    if (q.t === 'build') {
      if (!Array.isArray(q.ans) || !q.ans.length) return at(k, 'build needs ans');
      const bank = [...q.ans, ...(q.x || [])];
      if (new Set(bank).size !== bank.length) at(k, 'build tokens must be unique across ans and x');
      const cw = q.cw || 2;
      for (const a of [q.ans, ...(q.alt || [])]) {
        if (a.some(t => !bank.includes(t))) at(k, 'answer uses a token that is not in the bank: ' + a.join(' '));
        if (a.slice(0, cw).some(isFlag)) at(k, 'a flag sits inside the first ' + cw + ' command words: ' + a.join(' '));
        if (!buildOk(q, a)) at(k, 'grader rejects its own answer: ' + a.join(' '));
      }
      // No decoy may be accepted when it is simply added to the answer.
      for (const d of q.x || []) {
        if ((q.alt || []).some(a => a.includes(d))) continue;
        if (buildOk(q, [...q.ans, d])) at(k, 'answer plus decoy "' + d + '" is accepted');
      }
      if (buildOk(q, q.ans.slice(0, -1))) at(k, 'answer with its last token missing is accepted');
    }
    if (q.t === 'match') {
      if (!Array.isArray(q.p) || q.p.length !== 4) return at(k, 'match needs 4 pairs');
      if (q.p.some(p => !Array.isArray(p) || p.length !== 2 || !p[0] || !p[1])) at(k, 'bad pair');
      // Left labels must be unique. Right labels may repeat: the grader compares the right-hand text.
      if (new Set(q.p.map(p => p[0])).size !== 4) at(k, 'match left labels are not unique');
    }
  });
}

// The grader must accept every valid ordering of options and reject mixed-up values.
const find = (id, first) => UNITS.find(u => u.id === id).qs.find(q => q.t === 'build' && q.ans.join(' ').startsWith(first));
const cases = [
  ['logs', 'hermes logs gateway', 'hermes logs -f gateway', true],
  ['logs', 'hermes logs gateway', 'hermes logs gateway -f', true],
  ['logs', 'hermes logs gateway', 'hermes logs errors -f', false],
  ['logs', 'hermes logs --component', 'hermes logs --component cron', true],
  ['logs', 'hermes logs --component', 'hermes logs --level cron', false],
  ['cron', 'hermes cron create', 'hermes cron create "0 16 * * 5" --no-agent --script weekly.sh --deliver telegram', true],
  ['cron', 'hermes cron create', 'hermes cron create --deliver telegram --no-agent --script weekly.sh "0 16 * * 5"', true],
  ['cron', 'hermes cron create', 'hermes cron create "0 16 * * 5" --script telegram --no-agent --deliver weekly.sh', false],
  ['cron', 'hermes cron create', 'hermes cron create "0 4 * * 5" --script weekly.sh --no-agent --deliver telegram', false],
  ['cron', 'hermes cron create', 'hermes cron --no-agent create "0 16 * * 5" --script weekly.sh --deliver telegram', false],
  ['cron', 'hermes cron create', 'hermes cron create "0 16 * * 5" --script weekly.sh --deliver telegram', false],
  ['channels', 'hermes send', 'hermes send "backup done" -t telegram', true],
  ['channels', 'hermes send', 'hermes send telegram -t "backup done"', false],
  ['plugins', 'hermes plugins install', 'hermes plugins install --enable owner/repo', true],
  ['plugins', 'hermes plugins install', 'hermes plugins install owner/repo --no-enable', false],
  ['profiles', 'hermes profile create', 'hermes profile create --clone lab', true],
  ['profiles', 'hermes profile create', 'hermes profile create lab --clone-all', false],
  ['webhooks', 'hermes webhook subscribe', 'hermes webhook subscribe --deliver telegram deploys', true],
  ['system', 'hermes security', 'hermes security', true],
  ['system', 'hermes security', 'hermes security audit', true],
  ['system', 'hermes security', 'hermes security --fix', false],
  ['system', 'hermes security', 'hermes doctor', false],
  ['pairing', 'hermes pairing revoke', 'hermes pairing revoke 4821093 telegram', false],
  ['files', 'hermes backup', '-q hermes backup', false],
];
// Tokens are split on spaces, except that a "quoted string" is one token.
const toks = line => line.match(/"[^"]*"|\S+/g);
for (const [id, first, line, want] of cases) {
  const q = find(id, first);
  if (!q) { fail(`grader case: no build question "${first}" in ${id}`); continue; }
  if (buildOk(q, toks(line)) !== want) fail(`grader case: "${line}" should be ${want ? 'accepted' : 'rejected'}`);
}

// Answer-pattern checks: the right option must not be guessable from its length, and true/false should be balanced.
if (longest > count.mc / 3) fail(`${longest} of ${count.mc} multiple-choice questions have the correct option as the longest one (limit: a third)`);
if (Math.abs(tfTrue - (count.tf - tfTrue)) > 3) fail(`true/false is unbalanced: ${tfTrue} true, ${count.tf - tfTrue} false`);

// No emoji anywhere in the shipped page or the docs.
for (const f of ['src/hermes-netrunner.html', 'README.md', 'main.js']) {
  const m = fs.readFileSync(path.join(ROOT, f), 'utf8').match(/\p{Extended_Pictographic}/u);
  if (m) fail(`${f}: contains an emoji or pictograph (U+${m[0].codePointAt(0).toString(16).toUpperCase()})`);
}

// The version shown in the sidebar must match package.json.
const ver = (src.match(/id="ver">v([^<]+)</) || [])[1];
if (ver !== pkg.version) fail(`sidebar version v${ver} does not match package.json ${pkg.version}`);

const total = count.mc + count.tf + count.build + count.match;
console.log(`${UNITS.length} sections, ${total} challenges (mc ${count.mc}, tf ${count.tf}, build ${count.build}, match ${count.match})`);
console.log(`multiple choice with the correct option longest: ${longest}/${count.mc} · true/false: ${tfTrue} true, ${count.tf - tfTrue} false · grader cases: ${cases.length}`);
if (errors.length) { console.error('\nFAILED\n- ' + errors.join('\n- ')); process.exit(1); }
console.log('validate: OK');
