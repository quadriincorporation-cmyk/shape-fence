import test from 'node:test';
import assert from 'node:assert/strict';
import {parseShape, compareShapes, InputError, MAX_BYTES, MAX_DEPTH, MAX_NODES} from '../src/shape.mjs';

const diff=(a,b,opts={})=>compareShapes(parseShape(a),parseShape(b),opts);
function error(input, code, options) {
  let caught;
  try { parseShape(input,options); } catch (e) { caught=e; }
  assert.ok(caught instanceof InputError);
  assert.equal(caught.code,code);
  return caught;
}
test('matching shapes ignore values and object order',()=>{
  assert.equal(diff('{"a":true,"b":{"x":2}}','{"b":{"x":9},"a":false}').status,'match');
});
test('root primitive types and null stay distinct',()=>{
  assert.equal(diff('1','1e2000').total,0);
  assert.deepEqual(diff('null','false').differences,[{kind:'type',expected:'null',actual:'boolean',path:''}]);
});
test('nested missing extra and type differences',()=>{
  const r=diff('{"a":{"p":1},"b":null}', '{"a":{"q":false},"b":[]}');
  assert.deepEqual(r.counts,{missing:1,extra:1,type:1});
  assert.deepEqual(r.differences.map(x=>x.path),['/a/p','/a/q','/b']);
});
test('missing subtree is counted once',()=>{
  assert.equal(diff('{"a":{"b":[1,2,3]}}','{}').total,1);
});
test('positional arrays and length changes',()=>{
  assert.deepEqual(diff('[1,"x"]','["y",2,true]').differences,[
    {kind:'type',expected:'number',actual:'string',path:'/0'},
    {kind:'type',expected:'string',actual:'number',path:'/1'},
    {kind:'extra',expected:null,actual:'boolean',path:'/2'}]);
});
test('RFC 6901 escaped paths',()=>{
  assert.equal(diff('{"a/b":{"~":1}}','{"a/b":{"~":false}}').differences[0].path,'/a~1b/~0');
});
test('duplicate key defined by decoded name',()=>{
  const e=error('{"a":1,"\\u0061":2}','duplicate-key');
  assert.equal(e.details.path,'/a');
  assert.deepEqual(e.details.first,{line:1,column:2});
  assert.deepEqual(e.position,{line:1,column:8});
});
test('duplicate key nested under array and CRLF location',()=>{
  const e=error('{\r\n "a":[{\r\n "b":1,\r\n "b":2}]}','duplicate-key');
  assert.equal(e.details.path,'/a/0/b');
  assert.deepEqual(e.details.first,{line:3,column:2});
  assert.deepEqual(e.position,{line:4,column:2});
});
test('same key different sibling objects is legal',()=>{
  assert.equal(parseShape('{"a":{"x":1},"b":{"x":2}}').kind,'object');
});
test('prototype-related names are ordinary Map keys',()=>{
  const r=diff('{"__proto__":1,"constructor":false}','{"__proto__":2,"constructor":true}');
  assert.equal(r.total,0);
  assert.equal({}.polluted,undefined);
});
test('empty member name has a valid JSON pointer',()=>{
  assert.equal(diff('{"":1}','{}').differences[0].path,'/');
});
test('JSONC supports comments and trailing commas',()=>{
  const x=parseShape('/* x */ {"a": [1, // y\r\n 2,],}',{jsonc:true});
  assert.equal(compareShapes(x,parseShape('{"a":[0,0]}')).total,0);
});
test('JSONC duplicate keys remain invalid',()=>{
  assert.equal(error('{"a":1, /* c */ "a":2,}','duplicate-key',{jsonc:true}).details.path,'/a');
});
test('strict JSON rejects comments and trailing commas',()=>{
  for(const x of ['//a\n{}','{"a":1,}','[1,]','/*a*/{}']) error(x,'syntax');
});
test('JSONC rejects unterminated comments and missing values',()=>{
  for(const x of ['/*a','{"a":/* k */}','[1,,]','[1 /* a */ 2]']) error(x,'syntax',{jsonc:true});
});
test('numbers include valid decimal, exponent and negative zero',()=>{
  for(const x of ['0','-0','12.34','0.5','1E-4','9e+99','999999999999999999999999999999999999']) assert.equal(parseShape(x).kind,'number');
});
test('invalid numbers fail',()=>{
  for(const x of ['01','-','-.1','1.','1e','1e+','+1','NaN','Infinity','-01']) error(x,'syntax');
});
test('malformed JSON and literal suffixes fail',()=>{
  for(const x of ['','{','[','{"x":1','{"x" 2}','{"x":}','{x:1}','[true false]','truefalse','nullx','[] {}','undefined','TRUE']) error(x,'syntax');
});
test('strict character escapes and unescaped controls',()=>{
  for(const x of ['"\\x"','"\\u12z4"','"\\u123"','"abc','"abc\n"','"\\']) error(x,'syntax');
  for(const x of ['"\\u1234"','"hello\\nworld"','"\\\\\/\\\""', '"🌍"','"//not a comment"']) assert.equal(parseShape(x).kind,'string');
});
test('BOM accepted and Unicode key equality decoded',()=>{
  assert.equal(parseShape('\ufeff{}').kind,'object');
  assert.equal(error('{"🌍":1,"\\ud83c\\udf0d":2}','duplicate-key').details.path,'/🌍');
});
test('depth and node limits fail closed',()=>{
  assert.equal(parseShape('['.repeat(MAX_DEPTH)+'0'+']'.repeat(MAX_DEPTH)).kind,'array');
  error('['.repeat(MAX_DEPTH+1)+'0'+']'.repeat(MAX_DEPTH+1),'depth-limit');
  error('['+'0,'.repeat(MAX_NODES-1)+'0]','node-limit');
});
test('input size guard',()=>{
  error('"'+ 'x'.repeat(MAX_BYTES)+'"','size-limit');
});
test('difference cap preserves complete counts',()=>{
  const r=diff('[1,2,3]', '["a","b",false,true]', {limit:2});
  assert.equal(r.total,4); assert.equal(r.differences.length,2); assert.equal(r.truncated,true);
  assert.deepEqual(r.counts,{missing:0,extra:1,type:3});
});
test('hidden paths are omitted, not replaced with reversible values',()=>{
  const r=diff('{"sensitive-key":"secret-value"}','{}',{hidePaths:true});
  assert.deepEqual(r.differences,[{kind:'missing',expected:'string',actual:null}]);
  assert.equal(JSON.stringify(r).includes('sensitive-key'),false);
  assert.equal(JSON.stringify(r).includes('secret-value'),false);
});
test('deterministic output across object ordering',()=>{
  assert.deepEqual(diff('{"b":1,"a":true}','{}'),diff('{"a":true,"b":1}','{}'));
});
test('seeded generated valid JSON agrees with native parser type model',()=>{
  let state=0x12345678;
  function rand(n){state=(Math.imul(state,1664525)+1013904223)>>>0;return Math.floor(state/2**32*n);}
  function make(depth){
    const k=rand(depth ? 7 : 5);
    if(k===0) return null;
    if(k===1) return Boolean(rand(2));
    if(k===2) return (rand(200)-100)/10;
    if(k===3) return ['','\\','\n','😀','"','x'][rand(6)];
    if(k===4) return 'scalar';
    if(k===5) return Array.from({length:rand(4)},()=>make(depth-1));
    const o={};
    for(let i=0;i<rand(5);i++) o['k'+i+'/'+rand(20)]=make(depth-1);
    return o;
  }
  function nativeShape(v){
    if(v===null)return {kind:'null'};
    if(Array.isArray(v)) return {kind:'array',items:v.map(nativeShape)};
    if(typeof v==='object')return {kind:'object',entries:new Map(Object.entries(v).map(([k,x])=>[k,nativeShape(x)]))};
    return {kind:typeof v};
  }
  for(let i=0;i<1000;i++){
    const text=JSON.stringify(make(4),null,rand(3));
    assert.deepEqual(parseShape(text),nativeShape(JSON.parse(text)));
  }
});
test('seeded mutation differential test rejects invalid strict JSON',()=>{
  let seed=12345;
  function pick(n){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return Math.floor(seed/2**32*n);}
  const base='{"a":[1,-0.1e2,{"b":"escaped \\u0061 \\t text"}],"c":false,"d":null}';
  const chars=['{','}',']','[',':',',','\\','"',' ','.','0','A','\n','\t','u','é','/'];
  for(let i=0;i<1000;i++){
    const at=pick(base.length+1), method=pick(3), ch=chars[pick(chars.length)];
    const input=method===0?base.slice(0,at)+ch+base.slice(at):method===1?base.slice(0,at)+base.slice(at+1):base.slice(0,at)+ch+base.slice(at+1);
    let nativeValid=true;
    try { JSON.parse(input); } catch { nativeValid=false; }
    let parserValid=true, error;
    try { parseShape(input); } catch(e){parserValid=false;error=e;}
    if(nativeValid && !parserValid) assert.equal(error.code,'duplicate-key');
    if(!nativeValid) assert.equal(parserValid,false);
  }
});
