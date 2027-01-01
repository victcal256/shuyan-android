const assert = require('node:assert/strict');
const qr = require('../app/qr_sync.js');
const pako = require('../app/pako_inflate.min.js');
const codec = {
  pako, unb64u: s=>Buffer.from(s,'base64url'),
  bytesToStr: b=>new TextDecoder('utf-8',{fatal:true}).decode(b)
};
function pack(obj) {
  return 'KM1.' + Buffer.from(pako.deflateRaw(JSON.stringify(obj))).toString('base64url');
}
const valid = {v:1,p:{'math1-2026#0':[-1,'A',42]},f:['math1-2026#0']};
assert.deepEqual(qr.verifyPayload(pack(valid),codec),valid);
assert.deepEqual(qr.verifyText(pack(valid).slice(4)+'\n',codec),valid);
const old = pack({p:{'p#2':[1,null,null]}});
assert.deepEqual(qr.verifyText(old,codec),{v:1,p:{'p#2':[1,'',0]},f:[]});
assert.throws(()=>qr.verifyPayload(old,codec));
for (const obj of [{...valid,v:2},{...valid,f:['bad']},{...valid,p:{'p#1':[2,'',42]}},
  {...valid,p:{'p#1':[1,'',-42]}}, {...valid,extra:'z'.repeat(2*1024*1024)}]) {
  const code = pack(obj);
  assert.throws(()=>qr.verifyText(code,codec));
  assert.throws(()=>qr.verifyPayload(code,codec));
}
console.log('PASS: shared sync validation, legacy codes, versions and decompression limit');
