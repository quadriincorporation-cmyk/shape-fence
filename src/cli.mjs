#!/usr/bin/env node
import {openSync, fstatSync, readSync, closeSync, writeSync, constants} from 'node:fs';
import {TextDecoder} from 'node:util';
import {parseShape, compareShapes, InputError, MAX_BYTES} from './shape.mjs';

const VERSION = '0.1.0';
const HELP = `ShapeFence ${VERSION}
Usage: node src/cli.mjs [--jsonc] [--format=json] [--hide-paths] [--limit=N] baseline candidate
  --jsonc       Allow comments and trailing commas in both documents.
  --format=json Write a machine-readable result to stdout.
  --hide-paths  Omit property names and JSON pointers from diagnostics.
  --limit=N     Maximum recorded differences (1-1000, default 100).
  --            End options before paths starting with a dash.
Exit 0 = matching shapes; 1 = drift; 2 = invalid input or usage.
Scalar values are never included in report output. File paths are not printed.`;

function readUtf8(path) {
  let fd;
  try {
    fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new InputError('input-file','Input must be a regular file');
    if (stat.size > MAX_BYTES) throw new InputError('size-limit','Input exceeds the 5 MiB limit');
    const buffer = Buffer.alloc(MAX_BYTES+1);
    let count=0;
    while (count < buffer.length) {
      const size=readSync(fd,buffer,count,buffer.length-count,null);
      if (!size) break;
      count+=size;
    }
    if (count > MAX_BYTES) throw new InputError('size-limit','Input exceeds the 5 MiB limit');
    try { return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(buffer.subarray(0,count)); }
    catch { throw new InputError('encoding','Input is not valid UTF-8'); }
  } catch (error) {
    if (error instanceof InputError) throw error;
    throw new InputError('input-file','Unable to read input file');
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
function issue(error, input, hidePaths) {
  if (!(error instanceof InputError)) return {status:'error',input,code:'internal',message:'Unexpected internal failure'};
  const result = {status:'error',input,code:error.code,message:error.message};
  if (error.position) result.position=error.position;
  if (error.details.first) result.first=error.details.first;
  if (!hidePaths && error.details.path !== undefined) result.path=error.details.path;
  return result;
}
function report(result, json) {
  if (json) {
    console.log(JSON.stringify(result));
    return;
  }
  if (result.status === 'error') {
    const position = result.position ? ' at '+result.position.line+':'+result.position.column : '';
    const path = result.path !== undefined ? ' ('+JSON.stringify(result.path || '(root)')+')' : '';
    const first = result.first ? '; first occurrence '+result.first.line+':'+result.first.column : '';
    console.log('ERROR '+result.input+': '+result.message+position+path+first);
    return;
  }
  console.log(result.status==='match'?'MATCH: document structures are identical.':'DRIFT: '+result.total+' structural difference(s).');
  for (const d of result.differences) {
    const path = d.path === undefined ? '' : ' '+JSON.stringify(d.path || '(root)');
    console.log(d.kind.toUpperCase()+path+': '+(d.expected??'(absent)')+' -> '+(d.actual??'(absent)'));
  }
  if (result.truncated) console.log('Showing '+result.differences.length+' of '+result.total+' differences.');
}
function main(args) {
  const end = args.indexOf('--');
  const json = args.slice(0, end === -1 ? args.length : end).includes('--format=json');
  let jsonc=false, hidePaths=false, endOptions=false, limit=100;
  const files=[];
  function usageError(message) {
    if (json) report({status:'error',input:'arguments',code:'usage',message},true);
    else console.error('ERROR: '+message);
    return 2;
  }
  for (const arg of args) {
    if (!endOptions && arg==='--') { endOptions=true; continue; }
    if (!endOptions && arg==='--help') { console.log(HELP); return 0; }
    if (!endOptions && arg==='--version') { console.log(VERSION); return 0; }
    if (!endOptions && arg==='--jsonc') { jsonc=true; continue; }
    if (!endOptions && arg==='--hide-paths') { hidePaths=true; continue; }
    if (!endOptions && arg==='--format=json') { continue; }
    if (!endOptions && arg.startsWith('--limit=')) {
      if (!/^[0-9]+$/.test(arg.slice(8))) { return usageError('invalid difference limit.'); }
      limit=Number(arg.slice(8)); continue;
    }
    if (!endOptions && arg.startsWith('-')) { return usageError('unknown option; use --help.'); }
    files.push(arg);
  }
  if (files.length !== 2 || !Number.isSafeInteger(limit) || limit<1 || limit>1000) {
    return usageError('expected two file paths and a valid limit; use --help.');
  }
  const shapes=[];
  for (let i=0;i<2;i++) {
    const input=i===0?'baseline':'candidate';
    try { shapes.push(parseShape(readUtf8(files[i]),{jsonc})); }
    catch(error) { report(issue(error,input,hidePaths),json); return 2; }
  }
  const result=compareShapes(...shapes,{limit,hidePaths});
  report(result,json);
  return result.total?1:0;
}
try { process.exitCode=main(process.argv.slice(2)); }
catch { try { writeSync(2,'ERROR: unexpected internal failure.\n'); } catch {} process.exitCode=2; }
