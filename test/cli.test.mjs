import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync, rmSync, readFileSync, mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const cli=fileURLToPath(new URL('../src/cli.mjs',import.meta.url));
const run=(args,cwd)=>spawnSync(process.execPath,[cli,...args],{encoding:'utf8',cwd,timeout:6000});
function pair(fn){
  const d=mkdtempSync(join(tmpdir(),'shape-fence-test-'));
  try { fn(d,join(d,'a.json'),join(d,'b.json')); } finally { rmSync(d,{recursive:true,force:true}); }
}
test('CLI success exit 0 without altering files',()=>pair((d,a,b)=>{
  writeFileSync(a,'{"k":"A"}');writeFileSync(b,'{"k":"B"}');
  const r=run([a,b],d);assert.equal(r.status,0);assert.match(r.stdout,/MATCH/);assert.equal(r.stderr,'');
  assert.equal(readFileSync(a,'utf8'),'{"k":"A"}');assert.equal(readFileSync(b,'utf8'),'{"k":"B"}');
}));
test('CLI drift exit 1, JSON report and no scalar values or full filenames',()=>pair((d,a,b)=>{
  writeFileSync(a,'{"sensitive-prop":"PRIVATE_OLD"}');writeFileSync(b,'{"sensitive-prop":42}');
  const r=run(['--format=json',a,b],d);
  assert.equal(r.status,1);assert.equal(JSON.parse(r.stdout).total,1);
  assert.ok(!r.stdout.includes('PRIVATE_OLD')&&!r.stdout.includes(d)&&!r.stderr);
}));
test('CLI hide-paths works for differences and duplicate-key errors',()=>pair((d,a,b)=>{
  writeFileSync(a,'{"PRIVATE_KEY":"SECRET_VALUE"}');writeFileSync(b,'{}');
  let r=run(['--format=json','--hide-paths',a,b],d);
  assert.equal(r.status,1);assert.equal(JSON.parse(r.stdout).differences[0].path,undefined);
  assert.ok(!r.stdout.includes('PRIVATE_KEY')&&!r.stdout.includes('SECRET_VALUE'));
  writeFileSync(a,'{"PRIVATE_KEY":1,"PRIVATE_KEY":2}');
  r=run(['--format=json','--hide-paths',a,b],d);
  assert.equal(r.status,2);assert.equal(JSON.parse(r.stdout).code,'duplicate-key');
  assert.ok(!r.stdout.includes('PRIVATE_KEY'));
}));
test('CLI invalid UTF-8 is rejected',()=>pair((d,a,b)=>{
  writeFileSync(a,Buffer.from([0x22,0xc0,0xaf,0x22]));writeFileSync(b,'{}');
  const r=run(['--format=json',a,b],d);assert.equal(r.status,2);assert.equal(JSON.parse(r.stdout).code,'encoding');
}));
test('CLI unreadable input omits filenames',()=>pair((d,a,b)=>{
  writeFileSync(b,'{}');
  const r=run(['--format=json',a,b],d);assert.equal(r.status,2);
  assert.equal(JSON.parse(r.stdout).code,'input-file');assert.ok(!r.stdout.includes(d));
}));
test('CLI rejects directories',()=>pair((d,a,b)=>{
  mkdirSync(a);writeFileSync(b,'{}');
  const r=run(['--format=json',a,b],d);assert.equal(r.status,2);assert.equal(JSON.parse(r.stdout).code,'input-file');
}));
test('CLI JSONC opt-in',()=>pair((d,a,b)=>{
  writeFileSync(a,'{"a":1,}');writeFileSync(b,'// comment\n {"a":2}');
  assert.equal(run([a,b],d).status,2);
  assert.equal(run(['--jsonc',a,b],d).status,0);
}));
test('CLI rejects malformed candidate and identifies side',()=>pair((d,a,b)=>{
  writeFileSync(a,'{}');writeFileSync(b,'{');
  const r=run(['--format=json',a,b],d);assert.equal(r.status,2);assert.equal(JSON.parse(r.stdout).input,'candidate');
}));
test('CLI --limit works',()=>pair((d,a,b)=>{
  writeFileSync(a,'[1,2,3]');writeFileSync(b,'[]');
  const r=run(['--format=json','--limit=1',a,b],d);
  assert.equal(r.status,1);
  assert.equal(JSON.parse(r.stdout).total,3);assert.equal(JSON.parse(r.stdout).differences.length,1);
}));
test('CLI -- protects paths starting with hyphen',()=>pair((d,a,b)=>{
  writeFileSync(join(d,'-a.json'),'{}');writeFileSync(b,'{}');
  assert.equal(run(['--','-a.json','b.json'],d).status,0);
}));
test('CLI options and usage fail safely',()=>{
  for(const x of [[],['--unknown-private-example'],['--limit=0','x','y'],['--limit=1e2','x','y'],['--limit=1001','x','y']]){
    const r=run(x);assert.equal(r.status,2);assert.ok(!r.stderr.includes('private-example'));
  }
  assert.equal(run(['--help']).status,0);
  assert.equal(run(['--version']).stdout.trim(),'0.1.0');
});
test('CLI syntax errors do not echo offending source fragments',()=>pair((d,a,b)=>{
  writeFileSync(a,'{}');writeFileSync(b,'{"key":REDACT_ME}');
  const r=run(['--format=json',a,b],d);
  assert.equal(r.status,2);assert.equal(JSON.parse(r.stdout).code,'syntax');
  assert.ok(!r.stdout.includes('REDACT_ME')&&!r.stderr.includes('REDACT_ME'));
}));
test('CLI oversize file fails before processing',()=>pair((d,a,b)=>{
  writeFileSync(a,'x'.repeat(5*1024*1024+1));writeFileSync(b,'{}');
  const r=run(['--format=json',a,b],d);
  assert.equal(r.status,2);assert.equal(JSON.parse(r.stdout).code,'size-limit');
}));

test('CLI JSON format returns structured usage errors independent of option order',()=>{
  for(const args of [
    ['--format=json'],
    ['--unknown-SYNTHETIC_PRIVATE','--format=json'],
    ['--format=json','--limit=NaN','a','b'],
    ['--limit=0','a','b','--format=json'],
    ['--format=json','a','b','c']
  ]){
    const r=run(args);
    assert.equal(r.status,2);
    assert.equal(r.stderr,'');
    const result=JSON.parse(r.stdout);
    assert.equal(result.status,'error');
    assert.equal(result.input,'arguments');
    assert.equal(result.code,'usage');
    assert.ok(!r.stdout.includes('SYNTHETIC_PRIVATE'));
  }
});
test('CLI format flag after end of options is a literal path',()=>pair((d,a,b)=>{
  writeFileSync(join(d,'--format=json'),'{}');writeFileSync(b,'{}');
  const r=run(['--','--format=json','b.json'],d);
  assert.equal(r.status,0);assert.match(r.stdout,/^MATCH:/);
  const invalid=run(['--','--format=json'],d);
  assert.equal(invalid.status,2);assert.equal(invalid.stdout,'');
  assert.match(invalid.stderr,/^ERROR:/);
}));
