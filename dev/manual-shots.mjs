// ถ่ายภาพหน้าจอสำหรับคู่มือ: node --no-warnings dev/manual-shots.mjs → public/manual-img/
// รันโค้ดจริงกับฐานจำลองในหน่วยความจำ ไม่ส่งแจ้งเตือนจริง ชื่อทั้งหมดเป็นชื่อสมมติ
import worker from "../src/index.js";
import { fixture } from "../scripts/chat-fixture.mjs";
import { openBrowser, serve, assetsFrom, MOBILE, DESKTOP } from "./manual-shots-lib.mjs";

const PUB = new URL("../public", import.meta.url).pathname, PORT = 8804, BASE = `http://localhost:${PORT}`;
const { db, env, token } = await fixture(); env.ASSETS = assetsFrom(PUB);
const t = Date.now() - 3600000;
db.prepare("INSERT INTO notifications(title,body,url,roles,send_at,status,source,created_at,updated_at,actions) VALUES(?,?,NULL,'all',?,'done','system',?,?,NULL)").run("ประชุมครูประจำเดือน", "วันจันทร์ 15.30 น. ห้องประชุม", t, t, t);
const server = await serve((r, c) => /^\/(api|internal|sso|manifest)/.test(new URL(r.url).pathname) ? worker.fetch(r, env, c) : env.ASSETS.fetch(r), PORT);
const b = await openBrowser(`${PUB}/manual-img`);
const noPush = { fn: () => { Object.defineProperty(Notification, "permission", { value: "default" }); const reg = { update: async () => {}, pushManager: { getSubscription: async () => null } }; Object.defineProperty(navigator, "serviceWorker", { value: { register: async () => reg, ready: Promise.resolve(reg), addEventListener() {}, getRegistration: async () => reg } }); } };
let p = await b.page(MOBILE, [], noPush); await p.goto(`${BASE}/setup?t=${token("u:1")}`); await p.waitForTimeout(900);
await b.shot(p, "setup", ["#linked", "#btnSub"], { clipTo: ".card:visible >> nth=-1" });
p = await b.page(MOBILE); await p.goto(`${BASE}/?t=${token("u:1")}`); await p.waitForTimeout(1200); await p.fill("#draft", "สอบถามเวลาประชุม"); await b.shot(p, "chat", ["#messages", "#draft", "#send", "#threadSettings"]);
p = await b.page(DESKTOP, [], { fn: (k) => { if (location.hostname === "localhost") sessionStorage.setItem("notifyToken", k); }, arg: env.API_KEY });
await p.goto(`${BASE}/admin`); await p.waitForTimeout(1200); await p.locator('[data-tab="compose"]').first().click();
await p.fill("#title", "แจ้งกำหนดประชุมผู้ปกครอง"); await p.fill("#body", "วันศุกร์ เวลา 09.00 น. ณ หอประชุมโรงเรียน"); await p.evaluate(() => document.activeElement.blur());
await p.locator("#btnSend").evaluate((e) => e.scrollIntoView({ block: "end" })); await p.mouse.wheel(0, 60);
await b.shot(p, "compose", ["#title", "#body", "#roles", "#moreOptions summary", "#btnSend"], { clipTo: "#composeForm", pad: 12 });
await p.click("#btnSend"); await b.shot(p, "confirm", ["#confirmContent", "#confirmSend"], { clipTo: "#confirmDialog" }); await p.click("#closeConfirm");
await p.evaluate(() => scrollTo(0, 0)); await p.locator('[data-tab="history"]').first().click(); await p.waitForTimeout(500);
await b.shot(p, "history", ["#historySearch", "#history > *"]);
await b.close(); server.close();
