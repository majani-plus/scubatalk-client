// Live two-step test: enable TOTP, log in through the two-step screen, then disable it again.
// SB_LOGIN=... SB_PASSWORD=... node test/live-2fa.ts <secretsFile>
// The secret and any backup codes are written to <secretsFile> (keep it out of git) until 2FA is off again.
import { createHmac } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { dom, ScubaTalk } from '../src/index.ts';

/** RFC 6238 TOTP (SHA-1, 30 s, 6 digits) from a base32 secret. */
export function totp(secret: string, at = Date.now()) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of secret.replace(/=+$/, '').toUpperCase()) bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => Number.parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / 30)));
  const h = createHmac('sha1', key).update(counter).digest();
  const o = h[h.length - 1] & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

const secretsFile = process.argv[2];
const { SB_LOGIN: login, SB_PASSWORD: password } = process.env;
if (!login || !password || !secretsFile) throw new Error('usage: SB_LOGIN=… SB_PASSWORD=… node test/live-2fa.ts <secretsFile>');

const db = new ScubaTalk({ minIntervalMs: 1000 });
await db.auth.login(login, password);
console.log('1. status before:', await db.account.twoStep.status(password));

const setup = await db.account.twoStep.setupTotp(password);
writeFileSync(
  secretsFile,
  JSON.stringify({ note: 'TOTP secret for the live 2FA test; delete once 2FA is disabled', secret: setup.secret }, null, 1),
);
console.log('2. setup: got a secret of length', setup.secret.length, '(saved to', `${secretsFile})`);

let enabled = false;
try {
  const result = await db.account.twoStep.enableTotp(totp(setup.secret));
  enabled = true;
  if (result.backupCodes.length)
    writeFileSync(secretsFile, JSON.stringify({ secret: setup.secret, backupCodes: result.backupCodes }, null, 1));
  console.log('3. enabled TOTP; backup codes issued:', result.backupCodes.length);
  console.log('   status:', await db.account.twoStep.status(password));

  // A fresh client must now go through two-step
  const fresh = new ScubaTalk({ minIntervalMs: 1000 });
  const first = await fresh.auth.login(login, password);
  console.log('4. fresh login →', first);
  if (first.status !== 'two-step') throw new Error('expected a two-step challenge');
  // wait for a fresh 30 s window so the code isn't the one just used to enable
  const wait = 30_000 - (Date.now() % 30_000) + 1000;
  console.log(`   waiting ${Math.round(wait / 1000)} s for a new code window`);
  await new Promise((r) => setTimeout(r, wait));
  // a wrong code first, to see the error
  await fresh.auth.loginTwoStep('000000', 'totp').then(
    () => console.log('   wrong code unexpectedly accepted'),
    (e) => console.log('   wrong code →', e.code, '|', e.message),
  );
  await fresh.auth.loginTwoStep(totp(setup.secret), 'totp');
  console.log('5. two-step login ok:', fresh.loggedIn, fresh.user?.name);
} finally {
  if (enabled) {
    await db.account.twoStep.disable('totp', password);
    const after = await db.account.twoStep.status(password);
    console.log('6. disabled again. status:', after);
    if (!after.some((p) => p.enabled))
      writeFileSync(secretsFile, JSON.stringify({ note: '2FA disabled again; this secret is dead' }, null, 1));
  }
}
console.log(
  'page after:',
  dom((await db.page('/account/two-step')).text)
    .querySelector('.p-body-pageContent')
    ?.text.replace(/\s+/g, ' ')
    .slice(0, 200),
);
