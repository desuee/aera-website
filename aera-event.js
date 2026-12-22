/* AERA events – sign-up (players) and roster manager (/aera/event with Discord admin, /admin/event with the admin login) */
(function(){
  const en=()=>(document.documentElement.lang||'de')==='en';const T=(de,e)=>en()?e:de;
  const esc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const TK='aera.webtok';
  const tok=()=>{try{return localStorage.getItem(TK)||'';}catch(_){return '';}};
  const setTok=t=>{try{t?localStorage.setItem(TK,t):localStorage.removeItem(TK);}catch(_){}};
  // sign-in comes back as #login=<token>
  (function(){const h=location.hash.slice(1);if(/^login=/.test(h)){setTok(h.slice(6));history.replaceState(null,'',location.pathname);}else if(h==='e=1'){history.replaceState(null,'',location.pathname);}})();
  const api=(p,o)=>fetch(p,Object.assign({cache:'no-store',credentials:'same-origin'},o||{},{headers:Object.assign({'X-Dsue':'1','Content-Type':'application/json'},!ADMIN&&tok()?{Authorization:'Bearer '+tok()}:{},(o&&o.headers)||{})})).then(r=>{if(ADMIN&&r.status===401){location.href='/admin/';throw new Error('login');}return r;});
  const root=document.getElementById('root');
  const ADMIN=document.body.dataset.mode==='admin';   // /admin/event: admin login, no Discord admin id needed
  const EV=ADMIN?'/api/admin/event':'/api/aera/event';
  if(ADMIN){let L=(navigator.language||'de').slice(0,2)==='de'?'de':'en';try{const v=localStorage.getItem('lang');if(v==='de'||v==='en')L=v;}catch(_){}document.documentElement.lang=L;
    document.querySelectorAll('[data-lang]').forEach(b=>b.classList.toggle('on',b.dataset.lang===L));
    document.querySelectorAll('[data-de]').forEach(el=>{el.textContent=el.dataset[L]||el.dataset.de;});}
  let REDRAW=null;   // redraws the current view in the other language
  document.addEventListener('click',e=>{const b=e.target.closest('[data-lang]');if(!b)return;
    if(ADMIN){try{localStorage.setItem('lang',b.dataset.lang);}catch(_){}document.documentElement.lang=b.dataset.lang;
      document.querySelectorAll('[data-lang]').forEach(x=>x.classList.toggle('on',x===b));document.querySelectorAll('[data-de]').forEach(el=>{el.textContent=el.dataset[b.dataset.lang]||el.dataset.de;});}
    setTimeout(()=>{if(REDRAW)REDRAW();},30);});
  // positions per airport – multiplayer split seats (Frankfurt N/S tower, W/E ground · Heathrow 1/2/3 GND, INT, FIN, TC · München N/S tower, N/S ground, apron 1/2/3)
  const APTS={EDDF:'Frankfurt (EDDF)',EDDK:'Köln/Bonn (EDDK)',EDDL:'Düsseldorf (EDDL)',EDDM:'München (EDDM)',EGLL:'London Heathrow (EGLL)',LFLL:'Lyon Saint-Exupéry (LFLL)',LKPR:'Praha (LKPR)'};
  const POSL={
    EDDF:{DEL:['DEL','Delivery'],GND:['GND','Ground'],GNDW:['W_GND','West Ground'],GNDE:['E_GND','East Ground'],TWR:['TWR','Tower'],TWRN:['N_TWR','Tower North 25R/07L'],TWRS:['S_TWR','Tower South 25L/07R/18'],
      APP:['APP','Approach'],ARR:['ARR','Arrival'],DEP:['DEP','Departure'],CTR:['CTR','Langen Radar'],RHN:['RHN','Rhein Radar']},
    EGLL:{DEL:['DEL','Delivery 121.980'],GND:['GND','Ground'],GNDE:['1_GND','Ground 1 · 121.905'],GNDC:['2_GND','Ground 2 · 121.705'],GNDW:['3_GND','Ground 3 · 121.855'],TWR:['TWR','Tower'],
      TWRN:['N_TWR','Tower North 118.705'],TWRS:['S_TWR','Tower South 118.505'],APP:['INT','Director INT 119.730'],ARR:['FIN','Director FIN 120.400'],CTR:['TC','London Control TC']},
    EDDM:{DEL:['DEL','Delivery'],GND:['GND','Ground'],GNDW:['N_GND','Ground North'],GNDE:['S_GND','Ground South'],GNDA1:['1_GND','Apron 1'],GNDA2:['2_GND','Apron 2'],GNDA3:['3_GND','Apron 3'],TWR:['TWR','Tower'],TWRN:['N_TWR','Tower North 26R/08L'],TWRS:['S_TWR','Tower South 26L/08R'],
      APP:['APP','Approach'],ARR:['ARR','Arrival'],DEP:['DEP','Departure'],CTR:['CTR','München Radar']},
    EDDK:{DEL:['DEL','Delivery'],GND:['GND','Ground'],TWR:['TWR','Tower'],APP:['APP','Approach'],ARR:['ARR','Arrival'],DEP:['DEP','Departure'],CTR:['CTR','Langen Radar']},
    EDDL:{DEL:['DEL','Delivery'],GND:['GND','Ground'],TWR:['TWR','Tower'],APP:['APP','Approach'],ARR:['ARR','Arrival'],DEP:['DEP','Departure'],CTR:['CTR','Langen Radar']},
    LFLL:{DEL:['DEL','Delivery'],GND:['GND','Ground'],TWR:['TWR','Tower'],APP:['APP','Approach'],ARR:['ARR','Arrival'],DEP:['DEP','Departure']},
    LKPR:{DEL:['DEL','Delivery'],GND:['GND','Ground'],TWR:['TWR','Tower'],APP:['APP','Approach'],ARR:['ARR','Arrival'],DEP:['DEP','Departure'],CTR:['CTR','Praha Radar']}};
  const aptOf=ev=>(ev&&APTS[ev.apt])?ev.apt:'EDDF';
  const POSOF=apt=>Object.keys(POSL[apt]||POSL.EDDF);
  const sh=(apt,p)=>((POSL[apt]||POSL.EDDF)[p]||[p])[0];
  const ln=(apt,p)=>((POSL[apt]||POSL.EDDF)[p]||[p,p])[1];
  const login=()=>`<a class="btn" href="/aera/auth/login?web=event"><svg width="20" height="15" viewBox="0 0 127.14 96.36" fill="#fff"><path d="M107.7 8.07A105.15 105.15 0 0 0 81.47 0a72.06 72.06 0 0 0-3.36 6.83 97.68 97.68 0 0 0-29.11 0A72.37 72.37 0 0 0 45.64 0a105.89 105.89 0 0 0-26.25 8.09C2.79 32.65-1.71 56.6.54 80.21a105.73 105.73 0 0 0 32.17 16.15 77.7 77.7 0 0 0 6.89-11.11 68.42 68.42 0 0 1-10.85-5.18c.91-.66 1.8-1.34 2.66-2a75.57 75.57 0 0 0 64.32 0c.87.71 1.76 1.39 2.66 2a68.68 68.68 0 0 1-10.87 5.19 77 77 0 0 0 6.89 11.1 105.25 105.25 0 0 0 32.19-16.14c2.64-27.38-4.51-51.11-18.9-72.15ZM42.45 65.69C36.18 65.69 31 60 31 53s5-12.74 11.43-12.74S54 46 53.89 53s-5.05 12.69-11.44 12.69Zm42.24 0C78.41 65.69 73.25 60 73.25 53s5-12.74 11.44-12.74S96.23 46 96.12 53s-5.04 12.69-11.43 12.69Z"/></svg>${T('Mit Discord anmelden','Sign in with Discord')}</a>`;
  const fmtTime=ms=>ms?new Date(ms).toLocaleString(en()?'en-GB':'de-DE',{weekday:'short',day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'}):'';

  function gate(msg){REDRAW=()=>gate(msg);root.innerHTML=`<h1>AERA Event</h1><p class="lead">${T('Melde dich mit Discord an, um dich für das Event anzumelden und deine Positionen zu wählen.','Sign in with Discord to join the event and pick your positions.')}</p>${msg?`<p class="msg err">${esc(msg)}</p>`:''}${login()}`;}

  let ME=null,VIEW='';   // team members with manager rights can switch to their own sign-up
  async function boot(){
    if(ADMIN){manager();return;}
    if(!tok()){gate();return;}
    let d;try{d=await api('/api/aera/event/me').then(r=>r.json());}catch(_){gate(T('Verbindung fehlgeschlagen.','Connection failed.'));return;}
    if(d&&d.error==='Not signed in'){setTok('');gate();return;}
    ME=d;
    if(d&&d.admin&&VIEW!=='player'){manager();return;}
    player(d);
  }

  // ---------------- PLAYER ----------------
  function player(d){
    REDRAW=()=>player(d);
    const ev=d&&d.event;
    if(!ev&&d.admin){root.innerHTML=`<h1>AERA Event</h1><p class="lead">${T('Gerade ist kein Event geplant.','No event is scheduled right now.')}</p><p><button class="btn b" id="pMgr">${T('Zum Event-Manager','Open event manager')}</button></p>`;document.getElementById('pMgr').onclick=()=>{VIEW='';manager();};return;}
    if(!ev){root.innerHTML=`<h1>AERA Event</h1><p class="lead">${T('Gerade ist kein Event geplant. Schau später wieder vorbei oder halte den Discord im Blick.','No event is scheduled right now. Check back later or watch the Discord.')}</p>`;return;}
    const su=d.signup;const mine=d.mine;const open=d.signupOpen;
    let pos=su?su.pos.slice():[];let note=su?su.note:'';let lang=su?su.lang:(en()?'en':'de');
    const h=[];
    h.push(`<h1>${esc(ev.name)}</h1>`);
    h.push(`<p class="lead">${ev.start?esc(fmtTime(ev.start)):''} · ${APTS[aptOf(ev)]} · ${T('Multiplayer-Event','Multiplayer event')}</p>`);
    if(mine){
      h.push(`<div class="card"><h2>${T('Du bist eingeteilt','You are rostered')}</h2>`);
      h.push(`<p class="muted">${T('Gruppe','Group')} ${esc(mine.n)} · ${T('Code','Code')} <b>${esc(mine.code)}</b>${mine.host?' · '+T('du bist Host','you are host'):''}</p>`);
      h.push(`<p class="muted">${T('Deine Position','Your position')}: <b>${(mine.pos||[]).map(p=>ln(aptOf(ev),p)).join(', ')||'–'}</b></p>`);
      h.push(`<p class="muted">${T('Mit dabei','Team')}: ${(mine.mates||[]).map(m=>esc(m.name)+(m.pos&&m.pos.length?' ('+m.pos.map(p=>sh(aptOf(ev),p)).join('/')+')':'')).join(', ')}</p>`);
      h.push(`<p class="muted" style="margin-top:10px">${T('Öffne AERA, melde dich mit Discord an – dein Raum und deine Position stehen zum Event automatisch bereit.','Open AERA, sign in with Discord – your room and position are ready automatically at event time.')}</p></div>`);
    }
    h.push(`<div class="card"><h2>${su?T('Deine Anmeldung','Your sign-up'):T('Für das Event anmelden','Sign up for the event')}</h2>`);
    if(!open&&!su)h.push(`<p class="muted">${T('Die Anmeldung ist geschlossen.','Sign-ups are closed.')}</p></div>`);
    else{
      h.push(`<p class="muted">${T('Wähle alle Positionen, die du arbeiten kannst. Der Event-Manager stellt daraus die Teams zusammen.','Pick every position you can work. The event manager builds the teams from this.')}</p>`);
      h.push(`<label class="f">${T('Positionen','Positions')}</label><div class="pos" id="pPos">${POSOF(aptOf(ev)).map(p=>`<button data-p="${p}" class="${pos.includes(p)?'on':''}">${sh(aptOf(ev),p)} <span style="opacity:.6;font-weight:400">${ln(aptOf(ev),p)}</span></button>`).join('')}</div>`);
      h.push(`<div class="row" style="margin-top:4px"><div><label class="f">${T('Sprache','Language')}</label><select id="pLang"><option value="de"${lang==='de'?' selected':''}>Deutsch</option><option value="en"${lang==='en'?' selected':''}>English</option><option value=""${!lang?' selected':''}>${T('egal','either')}</option></select></div></div>`);
      h.push(`<label class="f">${T('Wunsch-Mitspieler / Anmerkung','Preferred teammates / note')}</label><textarea id="pNote" placeholder="${T('Mit wem möchtest du zusammenspielen? Namen reinschreiben.','Who would you like to play with? Add names.')}">${esc(note)}</textarea>`);
      h.push(`<div class="act"><button class="btn b" id="pSave">${su?T('Anmeldung aktualisieren','Update sign-up'):T('Anmelden','Sign up')}</button>${su?`<button class="btn r" id="pDel">${T('Abmelden','Withdraw')}</button>`:''}</div><div class="msg" id="pMsg"></div></div>`);
    }
    h.push(`<p class="muted">${d.admin?`<button class="btn b" id="pMgr">${T('Zum Event-Manager','Open event manager')}</button> `:''}<button class="btn gh" id="pOut">${T('Abmelden (Discord)','Sign out')}</button></p>`);
    root.innerHTML=h.join('');
    const posEl=document.getElementById('pPos');
    if(posEl)posEl.addEventListener('click',e=>{const b=e.target.closest('button[data-p]');if(!b)return;const p=b.dataset.p;const i=pos.indexOf(p);if(i<0)pos.push(p);else pos.splice(i,1);b.classList.toggle('on');});
    const msg=(t,err)=>{const m=document.getElementById('pMsg');if(m){m.textContent=t;m.className='msg'+(err?' err':'');}};
    const sv=document.getElementById('pSave');
    if(sv)sv.onclick=async()=>{if(!pos.length){msg(T('Wähle mindestens eine Position.','Pick at least one position.'),1);return;}
      sv.disabled=true;try{const r=await api('/api/aera/event/signup',{method:'POST',body:JSON.stringify({pos,lang:document.getElementById('pLang').value,note:document.getElementById('pNote').value})}).then(r=>r.json());
        if(r.ok){msg(T('Gespeichert! Du stehst auf der Liste.','Saved! You are on the list.'));setTimeout(boot,700);}else msg(r.error||'Fehler',1);}catch(_){msg(T('Fehler beim Speichern.','Could not save.'),1);}sv.disabled=false;};
    const del=document.getElementById('pDel');
    if(del)del.onclick=async()=>{del.disabled=true;await api('/api/aera/event/signup',{method:'DELETE'});boot();};
    document.getElementById('pOut').onclick=()=>{setTok('');VIEW='';boot();};
    const mg=document.getElementById('pMgr');if(mg)mg.onclick=()=>{VIEW='';manager();};
  }

  // ---------------- MANAGER ----------------
  let M={ev:null,groups:[],signups:[],status:null,drag:null,rev:0};
  async function manager(){
    let d;try{d=await api(EV+'/roster').then(r=>r.json());}catch(_){gate(T('Verbindung fehlgeschlagen.','Connection failed.'));return;}
    M.ev=d.event;M.signups=d.signups||[];M.status=d.status;M.rev=d.event?d.event.rev||0:0;
    M.groups=(d.status&&d.status.groups||[]).map(g=>({n:g.n,lang:g.lang||'',members:g.members.map(m=>({id:m.id,name:m.name,pos:(m.pos||[]).slice()}))}));
    renderManager();
  }
  const sById=id=>M.signups.find(s=>String(s.id)===String(id))||{};
  function renderManager(){
    REDRAW=()=>{if(document.getElementById('mName'))readMeta();renderManager();};
    const ev=M.ev;const st=M.status&&M.status.event;const state=st?st.state:'none';
    const assigned=new Set(M.groups.flatMap(g=>g.members.map(m=>String(m.id))));
    const unassigned=M.signups.filter(s=>!assigned.has(String(s.id)));
    const h=[];
    h.push(`<h1>${T('Event-Manager','Event manager')}</h1>`);
    h.push(`<div class="ev-bar"><span class="ev-state ${state}">${state==='live'?T('Läuft','Live'):state==='scheduled'?T('Geplant','Scheduled'):T('Kein Event','No event')}</span>`);
    h.push(`<button class="btn gh" id="mReload">${T('Neu laden','Reload')}</button>`);
    if(!ev)h.push(`<button class="btn b" id="mSave">${T('Event anlegen','Create event')}</button>`);
    if(ev){h.push(`<button class="btn b" id="mSave">${T('Roster speichern','Save roster')}</button>`);
      if(state==='live')h.push(`<button class="btn r" id="mStop">${T('Event stoppen','Stop event')}</button>`);
      else h.push(`<button class="btn y" id="mStart">${T('Event starten','Start event')}</button>`);
      h.push(`<button class="btn gh" id="mNew">${T('Neues Event','New event')}</button>`);}
    h.push(ADMIN?`<span style="flex:1"></span><a class="btn gh" href="/aera/event" target="_blank" rel="noopener">${T('Anmeldeseite \u2197','Sign-up page \u2197')}</a></div>`:`<span style="flex:1"></span>${ev?`<button class="btn b" id="mMe">${ME&&ME.signup?T('Meine Anmeldung','My sign-up'):T('Selbst anmelden','Sign myself up')}</button>`:''}<button class="btn gh" id="mOut">${T('Abmelden','Sign out')}</button></div>`);

    // event meta
    h.push(`<div class="card"><h2>${ev?T('Event','Event'):T('Neues Event anlegen','Create event')}</h2>`);
    h.push(`<div class="ev-meta"><div><label class="f">${T('Name','Name')}</label><input id="mName" value="${esc(ev?ev.name:'AERA Event')}"></div>`);
    h.push(`<div><label class="f">${T('Start','Start')}</label><input id="mStartT" type="datetime-local" value="${ev&&ev.start?toLocal(ev.start):''}"></div>`);
    h.push(`<div><label class="f">${T('Schichtlänge (Min)','Shift length (min)')}</label><input id="mLen" type="number" min="30" max="180" value="${ev?ev.len:120}"></div>`);
    h.push(`<div><label class="f">${T('Flughafen','Airport')}</label><select id="mApt">${Object.keys(APTS).map(k=>`<option value="${k}"${aptOf(ev)===k?' selected':''}>${APTS[k]}</option>`).join('')}</select></div>`);
    h.push(`<div><label class="f">${T('Verkehr','Traffic')}</label><select id="mLvl"><option value="0"${ev&&ev.lvl===0?' selected':''}>${T('Ruhig','Light')}</option><option value="1"${!ev||ev.lvl===1?' selected':''}>${T('Normal','Normal')}</option><option value="2"${ev&&ev.lvl===2?' selected':''}>${T('Dicht','Busy')}</option><option value="3"${ev&&ev.lvl===3?' selected':''}>Rush</option></select></div>`);
    h.push(`<div><label class="f">${T('Anmeldung','Sign-ups')}</label><select id="mOpen"><option value="1"${!ev||ev.signupOpen!==false?' selected':''}>${T('offen','open')}</option><option value="0"${ev&&ev.signupOpen===false?' selected':''}>${T('geschlossen','closed')}</option></select></div></div></div>`);

    if(ev){
      h.push(`<div class="muted" style="margin:0 0 10px">${T('Ziehe Spieler in die Gruppen. Klicke in einer Gruppe die Positionen an. Gelb umrandet = Wunschposition.','Drag players into the groups. Click the positions inside a group. Yellow outline = requested position.')}</div>`);
      h.push(`<div class="ev-board" id="mBoard">`);
      // unassigned
      h.push(col('un',-1,`${T('Nicht eingeteilt','Unassigned')} (${unassigned.length})`,unassigned.map(s=>pcard(s,null)).join('')||`<p class="cap">${T('alle eingeteilt','all assigned')}</p>`,false));
      M.groups.forEach((g,gi)=>{
        const body=g.members.map(m=>pcard(Object.assign({id:m.id,name:m.name},sById(m.id)),m)).join('')||`<p class="cap">${T('leer – Spieler hierher ziehen','empty – drag players here')}</p>`;
        h.push(col('',gi,`${T('Gruppe','Group')} ${g.n}`,body,true));
      });
      h.push(`<div class="ev-col" style="flex:0 0 160px;text-align:center;border-style:dashed"><button class="btn gh" id="mAddG" style="margin-top:30px">+ ${T('Gruppe','Group')}</button></div>`);
      h.push(`</div><div class="msg" id="mMsg" style="margin-top:14px"></div>`);
    }
    root.innerHTML=h.join('');
    wire();
  }
  function col(cls,gi,title,body,del){
    return `<div class="ev-col ${cls}" data-g="${gi}"><h3>${esc(title)}${del?`<button class="x" data-del="${gi}">✕</button>`:''}</h3><div class="cap">${gi>=0?T('Gruppe','Group'):T('Pool','Pool')}</div>${body}</div>`;
  }
  function pcard(s,m){
    const pos=m?m.pos:[];const want=s.pos||[];
    const A=aptOf(M.ev);
    const chips=m?`<div class="chips">${POSOF(A).map(p=>`<button data-pos="${p}" title="${esc(ln(A,p))}" class="${pos.includes(p)?'on':''} ${want.includes(p)?'want':''}">${sh(A,p)}</button>`).join('')}</div>`:
      `<div class="wish">${T('kann','can')}: ${(s.pos||[]).map(p=>sh(A,p)).join(', ')||'–'}</div>`;
    const wish=s.note?`<div class="wish">“${esc(s.note)}”</div>`:'';
    const host=m&&M.groups.length?'':''; // host marker computed below
    return `<div class="ev-pcard" draggable="true" data-id="${esc(s.id)}"><div class="nm">${s.avatar?`<img src="${esc(s.avatar)}" alt="">`:''}${esc(s.name||s.id)}${s.lang?` <span style="font-size:10px;color:#7f8ea6">${esc(s.lang.toUpperCase())}</span>`:''}</div>${chips}${m?wish:(s.note?wish:'')}</div>`;
  }
  function toLocal(ms){const d=new Date(ms-d0());return d.toISOString().slice(0,16);}
  function d0(){return new Date().getTimezoneOffset()*60000;}
  function fromLocal(v){return v?new Date(v).getTime():0;}

  function readMeta(){const ev=M.ev||{};ev.name=val('mName')||'AERA Event';ev.start=fromLocal(val('mStartT'));ev.len=+val('mLen')||120;ev.lvl=+val('mLvl');ev.signupOpen=val('mOpen')==='1';ev.id=ev.id||'ev-'+Date.now();ev.apt=val('mApt')||ev.apt||'EDDF';M.ev=ev;}
  const val=id=>{const e=document.getElementById(id);return e?e.value:'';};
  function payload(){readMeta();const ev=M.ev;return{id:ev.id,name:ev.name,apt:ev.apt,start:ev.start,meet:ev.start,end:0,lvl:ev.lvl,len:ev.len,split:true,signupOpen:ev.signupOpen,
    groups:M.groups.map((g,i)=>({n:g.n||i+1,lang:g.lang||'',members:g.members.map(m=>({id:m.id,name:m.name,pos:m.pos}))})),
    rev:M.ev?M.rev:undefined,
    pool:M.signups.filter(x=>!M.groups.some(g=>g.members.some(m=>String(m.id)===String(x.id)))).map(x=>({id:x.id,name:x.name,pos:x.pos||[]}))};}

  function wire(){
    const g=id=>document.getElementById(id);
    if(g('mReload'))g('mReload').onclick=()=>manager();
    if(g('mNew'))g('mNew').onclick=async()=>{
      if(!confirm(T('Neues Event anlegen?\n\nDas aktuelle Event wird komplett gelöscht: alle Gruppen, alle Anmeldungen und die Event-Lobbys. Danach legst du das neue Event an und die Anmeldung auf der Website startet frisch.',
                    'Create a new event?\n\nThe current event is deleted completely: all groups, all sign-ups and the event lobbies. Then you create the new event and sign-ups on the website start fresh.')))return;
      clearTimeout(AS);await api(EV+'/roster',{method:'POST',body:JSON.stringify({clear:true})});M={ev:null,groups:[],signups:[],status:null,drag:null,rev:0};manager();};
    if(g('mApt'))g('mApt').onchange=()=>{readMeta();renderManager();};
    if(g('mOut'))g('mOut').onclick=()=>{setTok('');VIEW='';boot();};
    if(g('mMe'))g('mMe').onclick=async()=>{clearTimeout(AS);if(PEND)await PEND;VIEW='player';boot();};
    if(g('mAddG'))g('mAddG').onclick=()=>{readMeta();const n=(M.groups.reduce((a,x)=>Math.max(a,x.n),0)||0)+1;M.groups.push({n,lang:'',members:[]});renderManager();autosave();};
    if(g('mSave'))g('mSave').onclick=async()=>{const isNew=!M.ev;if(isNew&&!M.groups.length)M.groups=[{n:1,lang:'',members:[]}];const r=await save(false);if(isNew&&r&&r.ok)manager();};
    if(g('mStart'))g('mStart').onclick=async()=>{await save(true);const delay=prompt(T('Start in wie vielen Sekunden?','Start in how many seconds?'),'60');if(delay===null)return;const r=await api(EV+'/start',{method:'POST',body:JSON.stringify({delay:+delay||60})}).then(r=>r.json());msg(r.ok?T('Event gestartet.','Event started.'):r.error,!r.ok);setTimeout(manager,800);};
    if(g('mStop'))g('mStop').onclick=async()=>{if(!confirm(T('Event wirklich stoppen?','Really stop the event?')))return;await api(EV+'/stop',{method:'POST'});manager();};
    // delete group
    root.querySelectorAll('[data-del]').forEach(b=>b.onclick=()=>{readMeta();const gi=+b.dataset.del;const g2=M.groups[gi];if(g2&&g2.members.length&&!confirm(T('Gruppe mit Spielern löschen? Spieler wandern zurück in den Pool.','Delete group with players? They move back to the pool.')))return;
      for(const m of (g2?g2.members:[]))if(!M.signups.some(x=>String(x.id)===String(m.id)))M.signups.push({id:m.id,name:m.name,avatar:'',pos:(m.pos||[]).slice(),mates:[],lang:'',note:'',t:Date.now(),group:null});
      M.groups.splice(gi,1);renderManager();autosave();});
    // position chips
    root.querySelectorAll('.ev-pcard .chips button').forEach(b=>b.onclick=e=>{e.stopPropagation();readMeta();const card=b.closest('.ev-pcard');const id=card.dataset.id;const gi=+card.closest('.ev-col').dataset.g;const g2=M.groups[gi];if(!g2)return;const m=g2.members.find(x=>String(x.id)===String(id));if(!m)return;const p=b.dataset.pos;const i=m.pos.indexOf(p);if(i<0)m.pos.push(p);else m.pos.splice(i,1);b.classList.toggle('on');autosave();});
    // drag & drop
    root.querySelectorAll('.ev-pcard').forEach(c=>{
      c.addEventListener('dragstart',e=>{M.drag=c.dataset.id;c.classList.add('drag');e.dataTransfer.effectAllowed='move';});
      c.addEventListener('dragend',()=>{c.classList.remove('drag');M.drag=null;root.querySelectorAll('.ev-col').forEach(x=>x.classList.remove('over'));});
    });
    root.querySelectorAll('.ev-col[data-g]').forEach(col=>{
      col.addEventListener('dragover',e=>{e.preventDefault();col.classList.add('over');});
      col.addEventListener('dragleave',()=>col.classList.remove('over'));
      col.addEventListener('drop',e=>{e.preventDefault();col.classList.remove('over');if(M.drag==null)return;moveTo(M.drag,+col.dataset.g);});
    });
  }
  function moveTo(id,gi){
    readMeta();
    let moved=null;
    M.groups.forEach(g=>{const i=g.members.findIndex(m=>String(m.id)===String(id));if(i>=0){moved=g.members.splice(i,1)[0];}});
    if(!moved){const s=sById(id);moved={id:s.id,name:s.name,pos:(s.pos||[]).slice()};}
    if(gi>=0&&M.groups[gi])M.groups[gi].members.push(moved);
    else if(!M.signups.some(x=>String(x.id)===String(moved.id)))M.signups.push({id:moved.id,name:moved.name,avatar:'',pos:(moved.pos||[]).slice(),mates:[],lang:'',note:'',t:Date.now(),group:null});
    renderManager();autosave();
  }
  // every change is saved right away (the button stays for peace of mind)
  let AS=null;
  function autosave(){if(!M.ev||!M.ev.id)return;clearTimeout(AS);msg(T('Speichert …','Saving …'));AS=setTimeout(async()=>{const r=await save(true);if(r&&r.conflict)return;msg(r&&r.ok?T('Gespeichert ✓','Saved ✓'):T('Speichern fehlgeschlagen','Save failed'),!(r&&r.ok));},500);}
  const msg=(t,err)=>{const m=document.getElementById('mMsg');if(m){m.textContent=t;m.className='msg'+(err?' err':'');}};
  let PEND=null;
  function save(quiet){const run=async()=>{try{const resp=await api(EV+'/roster',{method:'POST',body:JSON.stringify(payload())});const r=await resp.json();
    if(resp.status===409&&r.error==='conflict'){await manager();msg(T('Ein anderer Event-Manager hat gerade gespeichert. Board neu geladen – bitte die letzte Änderung wiederholen.','Another event manager just saved. Board reloaded – please redo your last change.'),1);return{conflict:1};}
    if(r.ok&&r.rev!=null)M.rev=r.rev;
    if(!quiet)msg(r.ok?T('Roster gespeichert.','Roster saved.'):(r.error||'Fehler'),!r.ok);
    if(r.groups)M.status={event:M.ev,groups:r.groups};return r;}catch(_){msg(T('Speichern fehlgeschlagen.','Save failed.'),1);return{};}};
    const p=(PEND||Promise.resolve()).then(run);PEND=p.finally(()=>{if(PEND===q)PEND=null;});const q=PEND;return p;}
  // other managers' changes and new sign-ups show up without a manual reload
  setInterval(async()=>{if(ADMIN?false:VIEW==='player')return;if(!document.getElementById('mBoard')||PEND||M.drag!=null||document.hidden)return;
    const a=document.activeElement;if(a&&/INPUT|SELECT|TEXTAREA/.test(a.tagName))return;
    try{const d=await api(EV+'/roster').then(r=>r.json());if(PEND||M.drag!=null)return;const rv=d.event?d.event.rev||0:0;
      if(rv!==M.rev||(d.signups||[]).length!==M.signups.length||JSON.stringify(d.signups)!==JSON.stringify(M.signups))manager();}catch(_){}},15000);

  boot();
})();
