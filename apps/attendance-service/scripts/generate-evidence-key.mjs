import { generateKeyPairSync } from 'node:crypto';
import { mkdir, writeFile, readFile, rename, lstat } from 'node:fs/promises';
import { resolve, join } from 'node:path';
const [directory, id] = process.argv.slice(2);
if (!directory || !/^[A-Za-z0-9_-]{1,64}$/u.test(id ?? '')) throw new Error('Usage: evidence:keygen -- /private/absolute/directory key-id');
const dir = resolve(directory);
await mkdir(dir, { recursive: true, mode: 0o700 });
const s = await lstat(dir);
if (!s.isDirectory() || s.isSymbolicLink() || s.mode & 0o077) throw new Error('Key directory must be private (0700)');
let manifest = {};
try { manifest = JSON.parse(await readFile(join(dir, 'keys.json'), 'utf8')); }
catch (e) { if (e.code !== 'ENOENT') throw e; }
if (manifest[id]) throw new Error('Key ID already exists; no overwrite');
const keys = generateKeyPairSync('ml-kem-768', { publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
await writeFile(join(dir, id + '.public.pem'), keys.publicKey, { flag: 'wx', mode: 0o600 });
await writeFile(join(dir, id + '.private.pem'), keys.privateKey, { flag: 'wx', mode: 0o600 });
manifest[id] = [id + '.public.pem', id + '.private.pem'];
await writeFile(join(dir, 'keys.json.new'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
await rename(join(dir, 'keys.json.new'), join(dir, 'keys.json'));
console.log('Generated ML-KEM-768 key; manifest:', join(dir, 'keys.json'), 'ID:', id);
