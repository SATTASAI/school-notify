let roomRead=null;
const $ = id => document.getElementById(id);
const admin = document.body.dataset.admin === 'true';
const qs = new URLSearchParams(location.search);
// ระบบโรงเรียนที่ฝังห้องข้อความได้: system (Portal) และ office (ระบบบริหารโรงเรียนที่ย้ายไปโดเมนใหม่)
const schoolOrigins = ['https://system.banpadengschool.ac.th','https://office.banpadengschool.ac.th'];
// ส่งให้ทุกโดเมนที่อนุญาต — เบราว์เซอร์ส่งถึงเฉพาะโดเมนที่ตรงกับหน้าที่ฝังอยู่จริง ที่ไม่ตรงจะถูกทิ้งเงียบ ๆ
function postSchool(data){if(window.parent!==window)for(const o of schoolOrigins)window.parent.postMessage(data,o);}
const embedded = !admin && qs.get('embedded') === '1' && window.parent !== window;
let embeddedVisible = !embedded;
function notifySchool(type){if(embedded)postSchool({type});}
if(embedded){
  document.body.classList.add('embedded-chat');
  window.addEventListener('message',event=>{
    if(!schoolOrigins.includes(event.origin) || event.source!==window.parent)return;
    if(event.data?.type==='school-chat-tabs'){paneSwitch(event.data);return;}
    if(event.data?.type!=='school-chat-visibility')return;
    embeddedVisible=event.data.visible===true;
    if(!embeddedVisible){saveDraft();$('draft').blur();}
    else if(active){load();refreshUI();}
  });
}
// สวิตช์ ข้อความ | ข้อเสนอแนะ ใต้ชื่อห้อง (เฉพาะแอดมินของระบบโรงเรียน — ระบบโรงเรียนส่ง school-chat-tabs มาเปิดใช้)
// กดสวิตช์ → แจ้งระบบโรงเรียน (school-chat-pane) ให้สลับหน้า · ส่งตำแหน่งขอบล่างหัวห้อง (school-chat-header) ให้วางหน้าข้อเสนอแนะต่อจากหัวห้อง
function paneSwitch(data){
  const box=$('paneSwitch');if(!box)return;
  box.hidden=data.enabled!==true;
  for(const b of box.querySelectorAll('[data-pane]')){
    b.setAttribute('aria-selected',String(b.dataset.pane===data.pane));
    b.querySelector('.ps-dot').hidden=!(b.dataset.pane==='chat'?data.chatDot:data.feedbackDot);
  }
  reportHeader();
}
function reportHeader(){
  if(!embedded)return;
  const header=document.querySelector('.thread-header');
  if(header)postSchool({type:'school-chat-header',bottom:Math.round(header.getBoundingClientRect().bottom)});
}
if(embedded){
  document.getElementById('paneSwitch')?.addEventListener('click',e=>{const b=e.target.closest('[data-pane]');if(b)postSchool({type:'school-chat-pane',pane:b.dataset.pane});});
  const header=document.querySelector('.thread-header');
  if(header&&typeof ResizeObserver==='function')new ResizeObserver(reportHeader).observe(header);
  window.addEventListener('resize',reportHeader);
}
let token = admin ? sessionStorage.getItem('notifyToken') || '' : '';
let ref = '', rooms = [], messages = [], before = null, more = false, busy = false, active = false, pendingId = null, loading = false;
const cache = new Map(), readThrough = new Map();
const messageId = qs.get('message');
let focused = false, optimistic = null, unreadOnly=false,lastRoomSignature='';
const max = admin ? 1000 : 2000;
const fmtTime = t => new Date(t).toLocaleTimeString('th-TH',{hour:'2-digit',minute:'2-digit'});
const fmtDate = t => new Date(t).toLocaleDateString('th-TH',{day:'numeric',month:'short',year:'numeric'});
async function api(path, options = {}) {
  const res = await fetch('/api/chat/' + (admin?'admin/':'') + path, { ...options, headers:{'content-type':'application/json',...(admin?{authorization:'Bearer '+token}:{}),...(embedded&&qs.get('t')?{'x-chat-token':qs.get('t')}:{}),...options.headers} });
  const data = await res.json();
  if (!res.ok) { const e = new Error(data.error || 'โหลดข้อมูลไม่สำเร็จ'); e.status=res.status; throw e; }
  return data;
}
function state(text,error=false){ $('connection').textContent=text; $('connection').classList.toggle('error',error); $('connection').classList.toggle('quiet',!error && active && !loading); }
function saveDraft(){if(!ref)return;try{sessionStorage.setItem('notifyDraft:'+ref,$('draft').value);}catch{}}
function storedDraft(){try{return sessionStorage.getItem('notifyDraft:'+ref)||'';}catch{return '';}}
function dateLabel(t){if(admin)return fmtDate(t);const date=new Date(t),today=new Date(),yesterday=new Date();yesterday.setDate(today.getDate()-1);return date.toDateString()===today.toDateString()?'วันนี้':date.toDateString()===yesterday.toDateString()?'เมื่อวาน':fmtDate(t);}
function gate(){ if(admin)document.body.classList.remove('admin-authenticated');active=false; notifySchool('school-chat-error'); $('connectAccount')?.classList.remove('hidden'); $('logout')?.classList.add('hidden'); $('gate').classList.remove('hidden'); $('composer').classList.add('hidden'); state('ยังไม่ได้เชื่อมบัญชี'); }
function nearBottom(){return $('timeline').scrollHeight - $('timeline').scrollTop - $('timeline').clientHeight < 100;}
function safeLink(value){try{const u=new URL(value,location.origin);return ['http:','https:'].includes(u.protocol)?u.href:null;}catch{return null;}}
function node(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;}
const renewalUrl='https://selfservice.ksp.or.th/';
const isRenewalMessage=message=>message.kind==='school'&&message.source==='system'&&message.title==='ต่ออายุใบประกอบวิชาชีพ';
function appendMessageBody(bubble,message){
  let body=String(message.body||'');
  if(isRenewalMessage(message)){
    body=body.replace(/ต่ออายุ:\s*https:\/\/selfservice\.ksp\.or\.th\//g,'').replace(/https:\/\/selfservice\.ksp\.or\.th\/(?=$|\s)/g,'').trim();
    bubble.append(document.createTextNode(body));return new Set();
  }
  // Link only approved school work and renewal destinations in system messages.
  // Keep user text and other URLs as text; never parse message HTML.
  const matches=message.kind==='school'&&message.source==='system'
    ? [...body.matchAll(/https:\/\/(?:selfservice\.ksp\.or\.th\/|system\.banpadengschool\.ac\.th\/dmcreport\/\?view=notices)(?=$|\s)/g)] : [];
  let offset=0;const linked=new Set();
  for(const match of matches){
    bubble.append(document.createTextNode(body.slice(offset,match.index)));
    if(!linked.has(match[0])){
      const link=node('a','message-link',match[0]);link.href=match[0];link.target='_blank';link.rel='noopener noreferrer';
      bubble.append(link);linked.add(match[0]);
    }
    offset=match.index+match[0].length;
  }
  bubble.append(document.createTextNode(body.slice(offset)));
  return linked;
}
function appendMessageActions(bubble,message,linked){
  if(isRenewalMessage(message)){
    const link=node('a','detail-link','ต่ออายุใบประกอบวิชาชีพ ↗');
    link.href=renewalUrl;link.target='_blank';link.rel='noopener noreferrer';bubble.append(link);return;
  }
  let actions=[];try{const parsed=JSON.parse(message.actions||'[]');if(Array.isArray(parsed))actions=parsed;}catch{}
  const detailsUrl=message.source==='system'&&message.url&&safeLink(message.url);
  if(detailsUrl&&/^https:\/\/system\.banpadengschool\.ac\.th\/notification\.html\?key=leave(?:%3a|:)\d+(?:%3a|:)[a-z]+$/i.test(detailsUrl)){
    // Older leave messages used short-lived summary links. The school inbox resolves the current work link.
    actions=actions.map(action=>/^https:\/\/system\.banpadengschool\.ac\.th\/leave-view\.html\?token=/.test(action?.url||'')
      ? {title:'เปิดคำขอลา',url:detailsUrl} : action);
  }
  for(const action of [...actions,...(message.url?[{title:'ดูรายละเอียด ↗',url:message.url}]:[])]){
    if(!action?.url)continue;
    const href=safeLink(action.url);if(!href||linked.has(href))continue;
    const label=String(action.title||'').trim()||'เปิดลิงก์ ↗';const link=node('a','detail-link',admin?label:label.replace(/\s*↗$/,''));
    link.href=href;link.target='_blank';link.rel='noopener noreferrer';bubble.append(link);linked.add(href);
  }
}
function revealMessage(row){
  if(matchMedia('(prefers-reduced-motion: reduce)').matches || typeof row.animate!=='function')return;
  const direction=row.classList.contains('outgoing')?1:-1;
  row.animate([{opacity:.35,transform:`translate3d(${direction*10}px,6px,0)`},{opacity:1,transform:'translate3d(0,0,0)'}],{duration:180,easing:'cubic-bezier(.22,.8,.25,1)'});
}
function render(scroll=false){
  const fragment=document.createDocumentFragment(),existingIds=new Set([...$('messages').children].map(el=>el.id)),newRows=[];let day='', previous=null, previousRow=null;
  for(const m of [...messages,...(optimistic?[optimistic]:[])]){
    const date=dateLabel(m.created_at); if(date!==day){const sep=node('div','day');if(admin)sep.textContent=date;else sep.append(node('b','',date),' '+fmtTime(m.created_at));fragment.append(sep);day=date;}
    const outgoing=admin?m.kind==='school':m.kind==='user';
    const grouped=!admin && previous && previous.kind===m.kind && m.created_at-previous.created_at<300000 && dateLabel(previous.created_at)===date;
    const row=node('article','message'+(outgoing?' outgoing':'')+(grouped?' grouped':'')+(m.pending?' pending':''));row.id='message-'+m.kind+'-'+m.id;if(grouped&&previousRow)previousRow.classList.add('has-next');previousRow=row;if(scroll&&existingIds.size&&!existingIds.has(row.id)&&!(m.kind==='user'&&existingIds.has('message-user-pending')))newRows.push(row);
    if(!outgoing)row.append(node('span','mini-avatar',admin?'ผู้ใช้':'บปด'));
    const content=node('div','message-content');
    if(!outgoing)content.append(node('div','sender',admin?(rooms.find(r=>r.ref===ref)?.label||'ผู้ใช้'):(m.source==='admin-reply'||m.source?.startsWith('reply:'))?'แอดมินโรงเรียน':'โรงเรียนบ้านป่าเด็ง'));
    const bubble=node('div','bubble');
    if(m.title&&!(m.source==='admin-reply'||m.source?.startsWith('reply:')))bubble.append(node('strong','',m.title));
    const linked=appendMessageBody(bubble,m);
    if(m.kind==='school')appendMessageActions(bubble,m,linked);
    if(admin&&m.kind==='school'&&!isRenewalMessage(m)){const report=node('a','detail-link','ตรวจผลการส่งรายเครื่อง ↗');report.href='/admin?notification='+encodeURIComponent(m.id);report.target='_blank';report.rel='noopener noreferrer';bubble.append(report);}
    const seen=outgoing&&!m.pending&&roomRead&&m.created_at<=(admin?roomRead.user_read_at:roomRead.admin_read_at);
    content.append(bubble,node('time',seen?'read':'',m.pending?'กำลังส่ง…':fmtTime(m.created_at)+(outgoing?(seen?' · อ่านแล้ว ✓✓':admin?' · ส่งแล้ว':' · ส่งแล้ว ✓'):'')));row.append(content);fragment.append(row);previous=m;
  }
  $('messages').replaceChildren(fragment);if(admin)filterMessages();for(const row of newRows)revealMessage(row);$('welcome').classList.toggle('hidden',messages.length>0||Boolean(optimistic));$('older').classList.toggle('hidden',!more);
  if(!admin && $('preview')){const last=messages.at(-1);$('preview').textContent=last?(last.kind==='user'?'คุณ: ':'')+(last.body||last.title):'ประกาศและข้อความจากโรงเรียน';}
  if(scroll){$('timeline').scrollTop=$('timeline').scrollHeight;$('newMessages').classList.add('hidden');}
  if(messageId&&!focused){const target=$('message-school-'+messageId);if(target){target.scrollIntoView({block:'center'});target.classList.add('highlight');focused=true;}}
}
async function markRead(){
  if(!active||document.hidden||!embeddedVisible||(!admin&&$('personalSettings')?.open)||(matchMedia('(max-width:700px)').matches&&!$('messenger').classList.contains('room-open'))||!nearBottom())return;
  const at=messages.at(-1)?.created_at;if(!at)return;
  const key=(admin?'admin:':'user:')+ref, previous=readThrough.get(key)||0;
  if(previous>=at)return;
  readThrough.set(key,at);
  try{await api('read'+(admin?'?ref='+encodeURIComponent(ref):''),{method:'POST',body:JSON.stringify({at})});}
  catch(error){if(readThrough.get(key)===at)readThrough.set(key,previous);throw error;}
  $('unread')?.classList.add('hidden');
  notifySchool('school-chat-read');
}
async function load(older=false){
  if(loading||!active||(admin&&!ref))return;loading=true;
  const selected=ref;
  try{
    const params=new URLSearchParams();if(admin)params.set('ref',ref);if(older&&before)params.set('before',before);
    const data=await api('messages?'+params);
    if(admin&&selected!==ref)return;
    if(!admin){
      if(!ref){ref=data.room.ref;$('draft').value=storedDraft();updateDraft();}
      $('accountName').textContent=data.room.label;$('accountInitial').textContent=data.room.label.slice(0,2);
      $('accountRole').textContent=({teacher:'ครู / บุคลากร',parent:'ผู้ปกครอง',student:'นักเรียน'})[data.room.role]||'บัญชีโรงเรียน';
      $('connectAccount').classList.add('hidden');$('logout').classList.remove('hidden');
    }
    const stick=nearBottom(), oldHeight=$('timeline').scrollHeight, oldTop=$('timeline').scrollTop;
    let changed=!roomRead||roomRead.user_read_at!==data.room.user_read_at||roomRead.admin_read_at!==data.room.admin_read_at;
    roomRead={user_read_at:data.room.user_read_at||0,admin_read_at:data.room.admin_read_at||0};
    for(const m of data.messages){const key=m.kind+'-'+m.id;const old=cache.get(key);if(!old||['created_at','body','title','url','actions','source'].some(key=>old[key]!==m[key])){changed=true;}cache.set(key,m);}
    messages=[...cache.values()].sort((a,b)=>a.created_at-b.created_at||a.kind.localeCompare(b.kind)||a.id-b.id);
    if(older||!before){before=data.before;more=data.more;}
    if(changed||!messages.length){render(!older&&stick);if(older)$('timeline').scrollTop=oldTop+$('timeline').scrollHeight-oldHeight;else if(!stick){$('timeline').scrollTop=oldTop;$('newMessages').classList.remove('hidden');}}
    if(!admin&&$('unread'))$('unread').classList.toggle('hidden',!messages.some(m=>m.kind==='school'&&m.created_at>data.room.user_read_at));
    state(admin?'ข้อความส่วนตัวกับผู้ใช้ · อัปเดตอัตโนมัติ':'ข้อความอัปเดตแล้ว');
    await markRead();
  }catch(e){state(e.message+' · จะลองเชื่อมต่ออีกครั้ง',true);if(e.status===401)gate();}finally{loading=false;if(!admin&&active&&!$('connection').classList.contains('error'))$('connection').classList.add('quiet');if(admin&&selected!==ref)load();}
}
function renderRooms(){
  const search=$('search').value.toLowerCase(),role=$('roomRole')?.value;
  const signature=JSON.stringify([rooms,ref,search,role,unreadOnly]);if(signature===lastRoomSignature)return;lastRoomSignature=signature;
  const list=$('roomList');list.replaceChildren();
  const visible=rooms.filter(r=>(r.label+' '+r.ref+' '+(r.preview||'')).toLowerCase().includes(search)&&(!unreadOnly||r.unread>0)&&(!role||r.role===role));
  document.querySelectorAll('[data-nav-unread]').forEach(b=>{const count=rooms.filter(r=>r.unread>0).length;b.textContent=count>99?'99+':String(count);b.classList.toggle('hidden',!count);});
  if($('roomSummary'))$('roomSummary').textContent=visible.length+' จาก '+rooms.length+' ห้อง · ยังไม่อ่าน '+rooms.filter(r=>r.unread>0).length+' ห้อง';
  for(const room of visible){
    const row=node('button','conversation'+(ref===room.ref?' active':''));row.append(node('span','avatar',room.label.slice(0,2)));
    const text=node('span','conversation-copy');text.append(node('span','conversation-title',room.label),node('span','preview',room.preview||'ยังไม่มีข้อความตอบกลับ'),node('span','room-meta',({teacher:'ครู',parent:'ผู้ปกครอง',student:'นักเรียน'})[room.role]+' · '+(room.last_message_at?fmtDate(room.last_message_at)+' '+fmtTime(room.last_message_at):'ยังไม่มีข้อความ')));
    row.append(text);if(room.unread)row.append(node('span','unread',String(room.unread)));row.onclick=()=>selectRoom(room);list.append(row);
  }
  if(!list.children.length)list.append(node('p','section-label',search||unreadOnly||role?'ไม่พบห้องตามตัวกรอง':'ยังไม่มีผู้ใช้เปิดห้องข้อความ'));
}
function filterMessages(){
 const query=$('messageSearch')?.value.trim().toLowerCase()||'';let shown=0;
 document.querySelectorAll('#messages .message').forEach(el=>{const match=el.textContent.toLowerCase().includes(query);el.classList.toggle('no-match',!match);if(match)shown++;});
 if($('messageMatches'))$('messageMatches').textContent=query?'พบ '+shown+' ข้อความในประวัติที่โหลดแล้ว · กดดูข้อความก่อนหน้าเพื่อค้นหาเพิ่มเติม':'';
}
function roomDetails(room){
 if(!$('roomDetails'))return;
 const dl=node('dl');for(const [label,value] of [['ชื่อผู้ใช้',room.label],['รหัสบัญชี',room.ref],['บทบาท',({teacher:'ครู',parent:'ผู้ปกครอง',student:'นักเรียน'})[room.role]||room.role],['เริ่มใช้ห้อง',fmtDate(room.created_at)],['จุดอ่านของผู้ใช้',room.user_read_at?fmtDate(room.user_read_at)+' '+fmtTime(room.user_read_at):'ยังไม่มีบันทึก'],['จุดอ่านของแอดมิน',room.admin_read_at?fmtDate(room.admin_read_at)+' '+fmtTime(room.admin_read_at):'ยังไม่มีบันทึก']]){dl.append(node('dt','',label),node('dd','',value));}
 $('roomDetails').replaceChildren(dl);
}
async function loadRooms(){const data=await api('conversations');rooms=data.conversations;renderRooms();if(ref){const selected=rooms.find(r=>r.ref===ref);if(selected)roomDetails(selected);}}
async function selectRoom(room){
  // Preserve each unsent draft while switching rooms.
  if(ref)sessionStorage.setItem('notifyDraft:'+ref,$('draft').value);
  ref=room.ref;cache.clear();messages=[];roomRead=null;before=null;more=false;pendingId=null;
  document.querySelector('.header-copy h2').textContent=room.label;
  const headerNote=document.querySelector('.header-copy p');if(headerNote)headerNote.textContent=room.ref+' · ห้องข้อความส่วนตัว';
  roomDetails(room);if($('showRoomDetails'))$('showRoomDetails').disabled=false;if($('findMessages'))$('findMessages').disabled=false;
  if($('messageSearch'))$('messageSearch').value='';
  $('draft').value=sessionStorage.getItem('notifyDraft:'+ref)||'';updateDraft();
  const wasOpen=$('messenger').classList.contains('room-open');$('messenger').classList.add('room-open');if(!wasOpen&&admin)window.NotifyAdminUI?.reveal(document.querySelector('.thread'),1);$('welcome').classList.remove('hidden');$('messages').replaceChildren();
  await load();await loadRooms();
}
function updateDraft(){const d=$('draft');d.style.height='auto';d.style.height=Math.min(140,d.scrollHeight)+'px';$('count').textContent=d.value.length+'/'+max;$('count').classList.toggle('near-limit',d.value.length>=max-200);$('send').disabled=!active||busy||(admin&&!ref)||!d.value.trim();}
$('draft').addEventListener('input',()=>{pendingId=null;saveDraft();updateDraft();});
// Tell the school app when the keyboard opens for the composer so it can give the room the visible area.
$('draft').addEventListener('focus',()=>notifySchool('school-chat-focus'));$('draft').addEventListener('blur',()=>notifySchool('school-chat-blur'));
$('draft').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&!matchMedia('(pointer:coarse)').matches){e.preventDefault();$('composer').requestSubmit();}});
$('composer').onsubmit=async e=>{
  e.preventDefault();const body=$('draft').value.trim();if(!body||busy||!active||(admin&&!ref))return;busy=true;updateDraft();const selected=ref;
  pendingId ||= crypto.randomUUID();
  $('draft').readOnly=true;
  if(!admin){optimistic={id:'pending',kind:'user',body,created_at:Date.now(),pending:true};render(true);}
  try{const result=await api('messages'+(admin?'?ref='+encodeURIComponent(ref):''),{method:'POST',body:JSON.stringify({body,requestId:pendingId})});
    if(selected===ref){
      if(!admin){const saved={...optimistic,id:result.id,pending:false};cache.set('user-'+result.id,saved);messages=[...cache.values()].sort((a,b)=>a.created_at-b.created_at||a.kind.localeCompare(b.kind)||a.id-b.id);optimistic=null;render(true);}
      $('draft').value='';pendingId=null;saveDraft();$('timeline').scrollTop=$('timeline').scrollHeight;await load();
    }
  }catch(err){optimistic=null;if(!admin)render(true);state(err.message+' · ข้อความยังอยู่ กดส่งเพื่อลองใหม่',true);}finally{busy=false;$('draft').readOnly=false;updateDraft();}
};
$('older').onclick=()=>load(true);
$('newMessages').onclick=()=>{$('timeline').scrollTop=$('timeline').scrollHeight;$('newMessages').classList.add('hidden');markRead().catch(()=>{});};
let readTimer;
$('timeline').onscroll=()=>{if(nearBottom()){$('newMessages').classList.add('hidden');clearTimeout(readTimer);readTimer=setTimeout(()=>markRead().catch(()=>{}),300);}};
if($('back'))$('back').onclick=()=>{$('messenger').classList.remove('room-open');if(admin)loadRooms().catch(()=>{});};
$('openRoom')?.addEventListener('click',()=>{$('messenger').classList.add('room-open');markRead().catch(()=>{});});
$('logout').onclick=async()=>{if(admin){const t=sessionStorage.getItem('notifyToken')||'';await fetch('/api/portal-logout',{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+t},body:'{}'}).catch(()=>{});sessionStorage.removeItem('notifyToken');location.href='https://system.banpadengschool.ac.th/logout.html';}else{await fetch('/api/chat/logout',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});location.href='/';}};
$('search')?.addEventListener('input',renderRooms);
if(admin){
 document.querySelector('[data-admin-route=messages]')?.addEventListener('click',e=>{e.preventDefault();$('messenger').classList.remove('room-open');loadRooms().catch(error=>state(error.message,true));});
 $('allRooms')?.addEventListener('click',()=>{unreadOnly=false;$('allRooms').classList.add('active');$('unreadRooms').classList.remove('active');renderRooms();});
 $('unreadRooms')?.addEventListener('click',()=>{unreadOnly=true;$('allRooms').classList.remove('active');$('unreadRooms').classList.add('active');renderRooms();});
 $('roomRole')?.addEventListener('change',renderRooms);
 $('messageSearch')?.addEventListener('input',filterMessages);
 $('showRoomDetails')?.addEventListener('click',()=>{$('roomDetails').classList.toggle('hidden');});
 $('findMessages')?.addEventListener('click',()=>{$('messageFilter').classList.toggle('hidden');if(!$('messageFilter').classList.contains('hidden'))$('messageSearch').focus();else{$('messageSearch').value='';filterMessages();}});
}

async function init(){
  if(admin){if(!token){gate();return;}await loadRooms();active=true;document.body.classList.add('admin-authenticated');state('เลือกผู้ใช้เพื่ออ่านและตอบข้อความ');if(qs.get('ref')){const selected=rooms.find(r=>r.ref===qs.get('ref'));if(selected)await selectRoom(selected);else state('ผู้ใช้นี้ยังไม่ได้เปิดห้องข้อความ',true);}}
  else{
    if(!qs.has('t')&&['role','ref','label'].some(k=>qs.has(k))){location.replace('/setup?'+qs);return;}
    const link=qs.get('t');if(link){$('manifestLink').href='/manifest.webmanifest?t='+encodeURIComponent(link);await api('session',{method:'POST',body:JSON.stringify({token:link})});const clean=new URL(location.href);clean.searchParams.delete('t');history.replaceState(null,'',clean.pathname+clean.search);}
    active=true;$('messenger').classList.add('room-open');await load();
    if('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js',{updateViaCache:'none'}).then(reg=>reg.update()).catch(()=>{});
  }
  $('draft').disabled=false;updateDraft();
  if(active)notifySchool('school-chat-ready');
}
if(!admin) initPersonalSettings();
window.NotifyChat={refresh:async()=>{if(!active)return;if(admin)await loadRooms();if(ref)await load();}};
init().catch(e=>{gate();state(e.message,true);});
setInterval(()=>{if(document.hidden||!active||!embeddedVisible)return;if(admin)loadRooms().catch(e=>state(e.message,true));load();},15000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&active&&embeddedVisible){if(admin)loadRooms().catch(()=>{});load();}});
window.addEventListener('online',()=>{if(embeddedVisible)load();});
window.addEventListener('offline',()=>state('ออฟไลน์ · ข้อความร่างของคุณยังอยู่',true));

function initPersonalSettings(){
  const dialog=$('personalSettings'),theme=$('themePreference'),text=$('textPreference');
  let saved={};try{saved=JSON.parse(localStorage.getItem('notifyAppearance')||'{}')||{};}catch{}
  theme.value=['system','light','dark'].includes(saved.theme)?saved.theme:'system';
  text.value=saved.text==='large'?'large':'normal';
  const dark=matchMedia('(prefers-color-scheme: dark)');
  function apply(){
    const mode=theme.value==='system'?(dark.matches?'dark':'light'):theme.value;
    document.body.dataset.theme=mode;document.body.dataset.textSize=text.value;
    document.querySelector('meta[name="theme-color"]').content=mode==='dark'?'#162132':'#ffffff';
    try{localStorage.setItem('notifyAppearance',JSON.stringify({theme:theme.value,text:text.value}));}catch{}
  }
  theme.onchange=text.onchange=apply;dark.addEventListener?.('change',apply);apply();
  function openSettings(){dialog.showModal();}
  $('threadSettings').onclick=$('connectSettings').onclick=openSettings;
  $('closeSettings').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>markRead().catch(()=>{}));
  dialog.addEventListener('click',e=>{if(e.target===dialog){const rect=dialog.getBoundingClientRect();if(e.clientX<rect.left||e.clientX>rect.right||e.clientY<rect.top||e.clientY>rect.bottom)dialog.close();}});
  $('send').addEventListener('pointerdown',e=>{if(document.activeElement===$('draft'))e.preventDefault();});
  const viewport=window.visualViewport;
  function resize(){const stick=nearBottom();document.documentElement.style.setProperty('--app-height',(embedded?window.innerHeight:(viewport?.height||window.innerHeight))+'px');if(stick)requestAnimationFrame(()=>{$('timeline').scrollTop=$('timeline').scrollHeight;});}
  viewport?.addEventListener('resize',resize);window.addEventListener('resize',resize);resize();
  if(typeof ResizeObserver!=='undefined')new ResizeObserver(()=>{$('messenger').style.setProperty('--composer-height',$('composer').offsetHeight+'px');}).observe($('composer'));
}


// Both standalone Notify and the System frame load this same release.
// Defer updates while composing, sending, reading history or viewing settings.
const uiVersion = document.querySelector('meta[name="notify-ui-version"]')?.content;
let checkingUI = false;
async function refreshUI() {
  if (!uiVersion || checkingUI || document.hidden || !embeddedVisible || !active || busy || loading || optimistic ||
      $('draft').value || document.activeElement === $('draft') || $('personalSettings')?.open || !nearBottom()) return;
  checkingUI = true;
  try {
    const response = await fetch('/api/ui-version', {cache:'no-store', signal:AbortSignal.timeout(10000)});
    if (!response.ok) return;
    const data = await response.json();
    if (typeof data.version === 'string' && data.version && data.version !== uiVersion) {
      saveDraft();
      location.reload();
    }
  } catch { /* A failed release check must not interrupt the conversation. */ }
  finally { checkingUI = false; }
}
setInterval(refreshUI, 60000);
window.addEventListener('online', refreshUI);
window.addEventListener('pageshow', refreshUI);
document.addEventListener('visibilitychange', refreshUI);
