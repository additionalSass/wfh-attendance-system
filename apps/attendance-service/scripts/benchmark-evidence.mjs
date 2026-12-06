// Run after build, uses only private temporary files and non-sensitive committed fixtures.
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir, cpus, release } from 'node:os';
import { resolve, join } from 'node:path';
import { generateKeyPairSync, encapsulate, decapsulate, randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
import { PhotoProcessor } from '../dist/evidence/image.js';
import { EvidenceCrypto } from '../dist/evidence/crypto.js';
import { PrivateStorage } from '../dist/evidence/storage.js';
const root = await mkdtemp(join(tmpdir(),'wfh-evidence-bench-')), storage = new PrivateStorage(root);
const photo = await readFile(resolve('test/fixtures/astronaut.png'));
const start = performance.now(), detector = await PhotoProcessor.create(resolve('models/ultraface-rfb-320.onnx'));
const coldMs = performance.now()-start, pair = generateKeyPairSync('ml-kem-768'), crypto = new EvidenceCrypto('benchmark'); crypto.add('benchmark', pair.publicKey, pair.privateKey);
const measurements = Object.fromEntries(['decode','inference','kemEncapsulate','kemDecapsulate','aesEncrypt','aesDecrypt','envelopeEncrypt','envelopeDecrypt','storageWrite','storageRead'].map(k => [k,[]]));
const measure = async (name, fn) => { const t = performance.now(), r = await fn(); measurements[name].push(performance.now()-t); return r; };
let storedBytes, sanitizedBytes;
const cpu = process.cpuUsage();
try {
  await storage.initialize(); await detector.process(photo); // warmup
  for (let i=0;i<40;i++) {
    const image = await detector.process(photo); measurements.decode.push(image.decodedMs); measurements.inference.push(image.inferenceMs);
    const kem = await measure('kemEncapsulate', () => encapsulate(pair.publicKey));
    await measure('kemDecapsulate', () => decapsulate(pair.privateKey,kem.ciphertext));
    const key = randomBytes(32), nonce = randomBytes(12);
    let tag;
    const cipher = await measure('aesEncrypt', () => { const c=createCipheriv('aes-256-gcm',key,nonce); const b=Buffer.concat([c.update(image.bytes),c.final()]);tag=c.getAuthTag();return b; });
    await measure('aesDecrypt', () => { const c=createDecipheriv('aes-256-gcm',key,nonce);c.setAuthTag(tag);return Buffer.concat([c.update(cipher),c.final()]); });
    const id = randomBytes(16).toString('hex'), context = { source:'MANUAL',digest:'a'.repeat(64),mediaType:image.mediaType,byteSize:photo.length,width:image.inputWidth,height:image.inputHeight };
    const object = await measure('envelopeEncrypt', () => crypto.encrypt(id, context, image));
    await measure('storageWrite', () => storage.put(id,object));
    const read = await measure('storageRead', () => storage.read(id));
    await measure('envelopeDecrypt', () => crypto.decrypt(id,read,{...context,keyId:'benchmark',envelopeVersion:1}));
    storedBytes=object.length;sanitizedBytes=image.bytes.length;
  }
  const result = Object.fromEntries(Object.entries(measurements).map(([k,a]) => {a.sort((x,y)=>x-y);return [k,{count:a.length,p50:a[20],p95:a[38],p99:a[39]}];}));
  console.log(JSON.stringify({node:process.version,openssl:process.versions.openssl,cpu:cpus()[0].model,logicalCpus:cpus().length,os:release(),inputBytes:photo.length,sanitizedBytes,storedBytes,coldMs,cpuMicroseconds:process.cpuUsage(cpu),rssBytes:process.memoryUsage().rss,measurements:result},null,2));
} finally { await detector.close(); await rm(root,{recursive:true,force:true}); }
