// แอดมิน notify เข้าผ่าน portal เท่านั้น: รหัส SSO ผูก session portal · เฉพาะผู้ดูแลระบบ · ออกจาก portal = ใช้ไม่ได้ · รหัสผ่าน/passkey เดิมปิดแล้ว
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import worker from '../src/index.js';
import { fixture } from './chat-fixture.mjs';
import { clearPortalSessionCache } from '../src/lib/portal-session.js';

const { env } = await fixture();
const reg = new DatabaseSync(':memory:');
reg.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, role TEXT, status TEXT, session_version INTEGER, deleted_at TEXT);
  INSERT INTO users VALUES (1,'superadmin','active',1,NULL),(2,'teacher','active',1,NULL);
  CREATE TABLE auth_sessions (id TEXT PRIMARY KEY, user_id INTEGER, revoked_at TEXT);
  INSERT INTO auth_sessions VALUES ('p1',1,NULL),('p2',2,NULL);
  CREATE TABLE notify_sso_codes (code_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, session_version INTEGER NOT NULL, expires_at INTEGER NOT NULL);
  CREATE TABLE sso_code_parents (code_hash TEXT PRIMARY KEY, parent_sid TEXT NOT NULL, expires_at INTEGER NOT NULL);`);
const st = (sql, a = []) => ({ bind: (...n) => st(sql, n), first: async () => reg.prepare(sql).get(...a) ?? null, all: async () => ({ results: reg.prepare(sql).all(...a) }), run: async () => { reg.prepare(sql).run(...a); return { meta: {} }; } });
env.REGISTRY_DB = { prepare: (sql) => st(sql), batch: async (l) => { for (const x of l) await x.run(); } };
const O = 'https://notify.banpadengschool.ac.th', ctx = { waitUntil() {} };
const issue = (userId, parent) => {
  const code = randomBytes(32).toString('hex'), h = createHash('sha256').update(code).digest('hex'), exp = Math.floor(Date.now() / 1000) + 60;
  reg.prepare('INSERT INTO notify_sso_codes VALUES (?, ?, 1, ?)').run(h, userId, exp);
  if (parent) reg.prepare('INSERT INTO sso_code_parents VALUES (?, ?, ?)').run(h, parent, exp);
  return code;
};
const sso = async (code) => { const r = await worker.fetch(new Request(`${O}/sso?code=${code}`), env, ctx); return { status: r.status, token: ((await r.text()).match(/"(ps_[A-Za-z0-9_-]{43})"/) || [])[1] }; };
const auth = async (token) => (await worker.fetch(new Request(`${O}/api/auth`, { headers: { authorization: 'Bearer ' + token } }), env, ctx)).status;

assert.equal((await sso(issue(1, null))).token, undefined, 'ไม่ผูก session portal = ไม่ได้ session');
assert.equal((await sso(issue(2, 'p2'))).status, 403, 'ครูทั่วไปไม่ใช่ผู้ดูแล');
const ok = await sso(issue(1, 'p1'));
assert.ok(ok.token);
const code = issue(1, 'p1'); await sso(code); assert.equal((await sso(code)).token, undefined, 'รหัสใช้ครั้งเดียว');
assert.equal(await auth(ok.token), 200);
assert.equal(await auth('test-admin'), 401, 'รหัสผ่านแอดมินเดิมใช้ไม่ได้');
assert.equal((await worker.fetch(new Request(`${O}/api/passkeys/login/options`, { method: 'POST' }), env, ctx)).status, 410);
reg.exec("UPDATE users SET role = 'teacher' WHERE id = 1"); assert.equal(await auth(ok.token), 401, 'ถูกถอดสิทธิ์ผู้ดูแล = ใช้ไม่ได้');
reg.exec("UPDATE users SET role = 'superadmin' WHERE id = 1"); assert.equal(await auth(ok.token), 200);
reg.exec("UPDATE auth_sessions SET revoked_at = 'x' WHERE id = 'p1'"); clearPortalSessionCache();
assert.equal(await auth(ok.token), 401, 'ออกจาก portal = ออกจาก notify');
const t2 = (await sso(issue(1, 'p3'))).token; // session portal ที่ไม่มีอยู่จริง
assert.equal(await auth(t2), 401);
reg.exec("INSERT INTO auth_sessions VALUES ('p4',1,NULL)"); const t4 = (await sso(issue(1, 'p4'))).token;
await worker.fetch(new Request(`${O}/api/portal-logout`, { method: 'POST', headers: { authorization: 'Bearer ' + t4 } }), env, ctx);
assert.equal(await auth(t4), 401, 'ออกจากระบบที่ notify ลบ session ของเครื่องนี้');
console.log('✓ Portal-only admin: SSO bound to portal session, admins only, one-time codes, revocation, no legacy password/passkey');
