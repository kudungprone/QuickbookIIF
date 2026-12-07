import { createRequire } from 'module';
import { isItemMode, collapseSplits } from './parser.js';
import { invoicePdfBuffer } from './invoice-pdf.js';
const require = createRequire(import.meta.url);
const archiver = require('archiver');
import { createWriteStream } from 'fs';

const bills = [
  {invNo:'1001',invCustomer:'Cantho Import Export Seafood JSC',date:'01/09/2026',container:'EMCU5388112',parentClass:'CSM Service',item:'Freight Cost',lineItems:[{description:'OCEAN FREIGHT',qty:1,rate:500,amount:500}]},
];
const por='POR23';
const parentOf = b => (b.parentClass!==undefined&&b.parentClass!==null)?b.parentClass:por;
const list = bills.filter(b=>isItemMode(parentOf(b)));
console.log('list.length =', list.length, '| isItemMode("CSM Service") =', isItemMode('CSM Service'));

const out = createWriteStream('/tmp/t.zip');
const zip = archiver('zip');
zip.on('error', e=>console.log('zip err', e.message));
zip.pipe(out);
for (const b of list) {
  const buf = await invoicePdfBuffer({invNo:b.invNo,customer:b.invCustomer,date:b.date,container:b.container,cls:'x',item:b.item,lines:[{description:'OCEAN',qty:1,rate:500,amount:500}],total:500});
  zip.append(buf, {name:`CSM - ${b.invNo} - ${b.container}.pdf`});
  console.log('appended', b.invNo, buf.length);
}
await zip.finalize();
out.on('close', ()=>{ import('fs').then(fs=>console.log('zip size', fs.statSync('/tmp/t.zip').size)); });
