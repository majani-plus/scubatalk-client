// Run: SB_LOGIN=… SB_PASSWORD=… node examples/node-basic.ts
import { isScubaTalkError, ScubaTalk } from '../src/index.ts';

const db = new ScubaTalk();
db.on('retry', (e) => console.log(`retrying ${e.operation} in ${e.delayMs} ms (${e.code})`));

try {
  await db.auth.login(process.env.SB_LOGIN!, process.env.SB_PASSWORD!);
  console.log('logged in as', db.user?.name, '| unread:', db.visitor);

  const forums = await db.forums.list();
  console.log(forums.map((c) => `${c.title}: ${c.forums.length} forums`).join('\n'));

  const latest = await db.feeds.newPosts();
  for (const t of latest.items.slice(0, 5)) console.log(`- ${t.title} (${t.replies} replies)`);
} catch (e) {
  if (isScubaTalkError(e)) console.error(`${e.code}: ${e.message}`);
  else throw e;
}
