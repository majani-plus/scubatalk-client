// Live two-step test with email codes: enable email 2FA, log in through two-step with an emailed code, disable.
// SB_LOGIN=... SB_PASSWORD=... node test/live-2fa-email.ts <workDir>
// The script waits for <workDir>/code-1.txt (code from the "enable" email) and <workDir>/code-2.txt
// (code from the login email). Backup codes are written to <workDir>/backup-codes.json while 2FA is on.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { isScubaTalkError, ScubaTalk } from '../src/index.ts';

const dir = process.argv[2];
const { SB_LOGIN: login, SB_PASSWORD: password } = process.env;
if (!login || !password || !dir) throw new Error('usage: SB_LOGIN=… SB_PASSWORD=… node test/live-2fa-email.ts <workDir>');
const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function waitForCode(n: number) {
  const file = `${dir}/code-${n}.txt`;
  log(`WAITING for code ${n} in ${file}`);
  const deadline = Date.now() + 20 * 60_000;
  while (Date.now() < deadline) {
    if (existsSync(file)) {
      const code = readFileSync(file, 'utf8').replace(/\D/g, '');
      rmSync(file);
      if (code) return code;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`timed out waiting for code ${n}`);
}

const db = new ScubaTalk({ minIntervalMs: 1000 });
await db.auth.login(login, password);
log('status before:', (await db.account.twoStep.status(password)).map((m) => `${m.id}:${m.enabled}`).join(' '));

let enabled = false;
try {
  await db.account.twoStep.setupEmail(password);
  log('setup: the site sent an email with code 1');
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await db.account.twoStep.enableEmail(await waitForCode(1));
      enabled = true;
      if (r.backupCodes.length)
        writeFileSync(
          `${dir}/backup-codes.json`,
          JSON.stringify({ note: 'live email 2FA test; delete when 2FA is off', backupCodes: r.backupCodes }, null, 1),
        );
      log('enabled email two-step; backup codes issued:', r.backupCodes.length);
      break;
    } catch (e) {
      if (!isScubaTalkError(e, 'TWO_STEP_FAILED') || attempt >= 3) throw e;
      log('code 1 rejected:', e.message, '- send it again');
    }
  }
  log('status:', (await db.account.twoStep.status(password)).map((m) => `${m.id}:${m.enabled}`).join(' '));

  const fresh = new ScubaTalk({ minIntervalMs: 1000 });
  const first = await fresh.auth.login(login, password);
  log('fresh login →', JSON.stringify(first));
  if (first.status !== 'two-step') throw new Error('expected a two-step challenge');
  if (first.current !== 'email') {
    await fresh.auth.requestTwoStepCode('email');
    log('switched the two-step screen to email: the site sent code 2');
  } else log('the two-step screen opened on email: the site sent code 2');
  for (let attempt = 1; ; attempt++) {
    try {
      await fresh.auth.loginTwoStep(await waitForCode(2), 'email');
      break;
    } catch (e) {
      if (!isScubaTalkError(e, 'TWO_STEP_FAILED') || attempt >= 3) throw e;
      log('code 2 rejected:', e.message, '- send it again');
    }
  }
  log('two-step login with email code ok:', fresh.loggedIn, fresh.user?.name);
} catch (e) {
  log('FAILED:', isScubaTalkError(e) ? `${e.code}: ${e.message}` : (e as Error).message);
  process.exitCode = 1;
} finally {
  if (enabled) {
    await db.account.twoStep.disable('email', password);
    const after = await db.account.twoStep.status(password);
    log('disabled again. status:', after.map((m) => `${m.id}:${m.enabled}`).join(' '));
    if (!after.some((m) => m.enabled)) rmSync(`${dir}/backup-codes.json`, { force: true });
  }
  log('DONE');
}
