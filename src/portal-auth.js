// แอดมิน School Notify เข้าผ่าน portal (system.banpadengschool.ac.th) เท่านั้น — ไม่มีรหัสผ่านแอดมิน/หน้าล็อกอินของตัวเองแล้ว
// portal ออกรหัสใช้ครั้งเดียว (notify_sso_codes ในฐานกลาง REGISTRY_DB, อายุ 60 วินาที) ผูกกับ session portal (sso_code_parents)
// /sso แลกเป็น session แอดมิน (token ps_… เก็บ sessionStorage เหมือนเดิม) ที่ผูก session portal และบัญชีผู้ดูแลระบบ
// ทุกคำขอตรวจว่า session portal ยังไม่ถูกยกเลิก + บัญชียังเป็นผู้ดูแล → ออกจาก portal = ออกจาก notify ด้วย
import { portalSessionActive, takeParentSid } from './lib/portal-session.js';

export const PORTAL_NOTIFY_SSO = 'https://system.banpadengschool.ac.th/api/notify-sso';
const ADMIN_ROLES = ['superadmin', 'executive']; // ตรงกับ isAdmin ของ system
const SESSION_MS = 12 * 3600_000;
const TOKEN_RE = /^ps_[A-Za-z0-9_-]{43}$/;

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const b64u = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const ready = new WeakMap();
function schema(env) {
  let p = ready.get(env.DB);
  if (!p) {
    p = env.DB.prepare(`CREATE TABLE IF NOT EXISTS notify_portal_sessions (
      token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, parent_sid TEXT NOT NULL, expires_at INTEGER NOT NULL)`).run()
      .catch((e) => { ready.delete(env.DB); throw e; });
    ready.set(env.DB, p);
  }
  return p;
}

async function activeAdmin(env, userId) {
  const u = await env.REGISTRY_DB.prepare('SELECT role, status FROM users WHERE id = ? AND deleted_at IS NULL').bind(userId).first().catch(() => null);
  return !!u && u.status === 'active' && ADMIN_ROLES.includes(u.role);
}

const page = (body, status = 200) => new Response(`<!doctype html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>School Notify</title></head><body style="font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#f2f6fb;color:#183451;text-align:center;padding:20px">${body}</body></html>`, {
  status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }
});

// GET /sso?code= — แลกรหัสจาก portal เป็น session แอดมิน
export async function handlePortalSso(req, env) {
  const code = String(new URL(req.url).searchParams.get('code') || '');
  const fail = (msg = 'เข้าสู่ระบบไม่สำเร็จ (ลิงก์หมดอายุหรือใช้ไปแล้ว)', status = 400) =>
    page(`<div><p>${msg}</p><p><a href="https://system.banpadengschool.ac.th/portal.html">กลับหน้า portal</a></p></div>`, status);
  if (!env.REGISTRY_DB || !/^[0-9a-f]{64}$/.test(code)) return fail();
  const hash = await sha256Hex(code);
  const row = await env.REGISTRY_DB.prepare('DELETE FROM notify_sso_codes WHERE code_hash = ? AND expires_at >= ? RETURNING user_id, session_version')
    .bind(hash, Math.floor(Date.now() / 1000)).first().catch(() => null);
  if (!row) return fail();
  const parentSid = await takeParentSid(env.REGISTRY_DB, hash);
  if (!parentSid) return fail();
  const user = await env.REGISTRY_DB.prepare('SELECT id, role, status, session_version FROM users WHERE id = ? AND deleted_at IS NULL').bind(row.user_id).first();
  if (!user || user.status !== 'active' || Number(user.session_version || 1) !== Number(row.session_version)) return fail();
  if (!ADMIN_ROLES.includes(user.role)) return fail('School Notify ใช้ได้เฉพาะผู้ดูแลระบบ', 403);
  await schema(env);
  const token = 'ps_' + b64u(crypto.getRandomValues(new Uint8Array(32)));
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM notify_portal_sessions WHERE expires_at < ?').bind(now),
    env.DB.prepare('INSERT INTO notify_portal_sessions (token_hash, user_id, parent_sid, expires_at) VALUES (?, ?, ?, ?)')
      .bind(await sha256Hex(token), user.id, parentSid, now + SESSION_MS),
  ]);
  const js = JSON.stringify(token).replace(/</g, '\\u003c');
  return page(`<p>กำลังเข้าสู่ School Notify…</p><script>try{sessionStorage.setItem('notifyToken',${js});sessionStorage.removeItem('notifySsoTried');}catch(e){}location.replace('/admin');</script>`);
}

// Authorization: Bearer ps_… → session แอดมินที่ยังผูก session portal ที่ใช้งานอยู่
export async function portalAdminSession(req, env) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!TOKEN_RE.test(token) || !env.REGISTRY_DB) return false;
  await schema(env);
  const s = await env.DB.prepare('SELECT user_id, parent_sid FROM notify_portal_sessions WHERE token_hash = ? AND expires_at > ?')
    .bind(await sha256Hex(token), Date.now()).first();
  if (!s) return false;
  return await portalSessionActive(env.REGISTRY_DB, s.parent_sid, s.user_id) && await activeAdmin(env, s.user_id);
}

// POST /api/portal-logout — ลบ session แอดมินของเครื่องนี้ (หน้าเว็บพาไปออกจาก portal ต่อ)
export async function portalLogout(req, env) {
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (TOKEN_RE.test(token)) {
    await schema(env);
    await env.DB.prepare('DELETE FROM notify_portal_sessions WHERE token_hash = ?').bind(await sha256Hex(token)).run();
  }
  return new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}
