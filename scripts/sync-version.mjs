import { readFileSync, writeFileSync } from 'node:fs';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const write = (path, data) => writeFileSync(path, JSON.stringify(data, null, 2) + '\n');
const { name, version } = read('package.json');
const path = 'plugins/danielbyon-skills/plugin.json';
const manifest = read(path);
const lock = read('package-lock.json');
if (name !== 'danielbyon-skills' || manifest.name !== name || lock.name !== name) {
  throw new Error('Expected the private Skills package, lock and plugin');
}
manifest.version = lock.version = lock.packages[''].version = version;
write(path, manifest);
write('package-lock.json', lock);
