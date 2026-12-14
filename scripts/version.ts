// Runs after `changeset version` (release.yml): dates the new CHANGELOG heading and keeps jsr.json's
// version in step with package.json. Changesets does neither.
import { readFileSync, writeFileSync } from 'node:fs';

const today = new Date().toISOString().slice(0, 10);
const log = readFileSync('CHANGELOG.md', 'utf8');
// Only the newest heading (the one just written); older milestones keep theirs.
const newest = log.match(/^## \d+\.\d+\.\d+.*$/m)?.[0];
if (newest && !newest.includes('(')) writeFileSync('CHANGELOG.md', log.replace(newest, `${newest} (${today})`));

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
// Edit the version in place so the file keeps Biome's formatting.
const jsr = readFileSync('jsr.json', 'utf8');
writeFileSync('jsr.json', jsr.replace(/"version": "[^"]*"/, `"version": "${version}"`));
