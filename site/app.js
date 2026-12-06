// ═══ CONFIG ═══════════════════════════════════════════════════════════════
// The anon key below is meant to be public. What actually protects each
// student's data is Row Level Security in the database (supabase-setup.sql).
// Never put the service_role key in this file.
const SUPA_URL="https://didqcucmssilrvypaikq.supabase.co";
const SUPA_KEY="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRpZHFjdWNtc3NpbHJ2eXBhaWtxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODMwMTYzOTAsImV4cCI6MjA5ODU5MjM5MH0.dmk4SixJBR6yZDiZR1rKFaguowvXJpy6LjsQg83_EMs";
const OFFLINE_MODE=false;               // true = no sign-in, data stays in this browser only
const ALLOWED_DOMAIN="studenti.uniroma1.it";
const LOCAL_KEY="acsai_offline_v1";     // storage key used by offline mode
const CACHE_PREFIX="acsai_cache_";      // per-user local copy used by online mode

// ── LEGAL DETAILS: fill these in before launch (shown in the privacy policy and terms)
const OWNER_NAME="Owes Mehboob";      // e.g. your full name
const CONTACT_EMAIL="owesmehboob05@gmail.com";   // an email address people can write to about their data
const HOSTING_REGION="EU";  // your Supabase project's region, e.g. "EU (Frankfurt)"
const LEGAL_UPDATED="22 November 2026";

let sb=null;
function initSupabase(){
  if(typeof supabase==="undefined"||!supabase.createClient)throw new Error("Sign-in library failed to load");
  sb=supabase.createClient(SUPA_URL,SUPA_KEY,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
}
let currentUser=null;
let recoveryMode=false;

// ═══ AUTH HELPERS ═════════════════════════════════════════════════════════
function appURL(){return location.origin+location.pathname;}
function cleanEmail(e){return String(e||"").trim().toLowerCase();}
async function signUp(email,password){
  email=cleanEmail(email);
  // Quick check for a nicer message; the real block is the database hook in supabase-setup.sql
  if(!email.endsWith("@"+ALLOWED_DOMAIN))return{error:{message:"Use your @"+ALLOWED_DOMAIN+" email address."}};
  return await sb.auth.signUp({email,password,options:{emailRedirectTo:appURL()}});
}
async function signIn(email,password){return await sb.auth.signInWithPassword({email:cleanEmail(email),password});}
async function resetPassword(email){return await sb.auth.resetPasswordForEmail(cleanEmail(email),{redirectTo:appURL()});}
async function signOut(){
  if(OFFLINE_MODE)return;
  await flushSave();
  if(saveDirty&&!confirm("Some changes have not reached the cloud yet. Sign out anyway and lose them?"))return;
  clearCache();                 // never leave grades behind on a shared device
  await sb.auth.signOut();      // the SIGNED_OUT event shows the login screen
}
function friendlyAuthError(err){
  const m=(err&&err.message)||"Something went wrong. Try again.";
  if(/invalid login credentials/i.test(m))return"Wrong email or password.";
  if(/email not confirmed/i.test(m))return"Confirm your email first: open the link we sent to your inbox.";
  if(/already registered|already been registered|already exists/i.test(m))return"An account with this email already exists. Try logging in.";
  if(/rate limit|too many/i.test(m))return"Too many attempts. Wait a minute and try again.";
  if(/failed to fetch|network/i.test(m))return"Can't reach the server. Check your connection.";
  return m;
}

// ═══ LOCAL COPY (online mode) ═════════════════════════════════════════════
let localUpdatedAt=null;   // when the data on this device last changed
function cacheKey(){return currentUser?CACHE_PREFIX+currentUser.id:null;}
function writeCache(dirty){
  const k=cacheKey();if(!k||OFFLINE_MODE)return;
  try{localStorage.setItem(k,JSON.stringify({students,activeId,settings,lang,updated_at:localUpdatedAt,dirty:!!dirty}));}catch(e){}
}
function readCache(){
  const k=cacheKey();if(!k)return null;
  try{const raw=localStorage.getItem(k);return raw?JSON.parse(raw):null;}catch(e){return null;}
}
function clearCache(){const k=cacheKey();if(k){try{localStorage.removeItem(k);}catch(e){}}}
function applyData(d){
  if(Array.isArray(d.students)&&d.students.length)students=d.students;
  if(d.activeId)activeId=d.activeId;
  if(d.settings)settings=Object.assign({},settings,d.settings);
  if(d.lang)lang=d.lang;
}
function applyRow(row){
  const s=row.settings_data||{};
  applyData({students:row.grades_data,activeId:s.activeId,settings:s.settings,lang:s.lang});
  if(s.dark!=null&&!(s.settings&&s.settings.themeMode))settings.themeMode=s.dark?"dark":"light"; // old format
}
function ensureStudents(){
  if(!students.length)students=[{id:"s1",name:"My Grades",grades:blankGrades()}];
  if(!activeId||!students.find(s=>s.id===activeId))activeId=students[0].id;
}
const newer=(a,b)=>!!a&&(!b||Date.parse(a)>Date.parse(b));

// ═══ SYNC ═════════════════════════════════════════════════════════════════
let saveTimer=null, saveDirty=false, saveInFlight=false, retryMs=3000;
let syncState="saved";

function syncLabel(){
  if(OFFLINE_MODE&&syncState==="saved")return"Saved on this device";
  if(syncState==="error"&&!navigator.onLine)return"Offline. Changes are saved on this device";
  return({pending:"Unsaved changes",saving:"Syncing…",saved:"Synced",error:"Not synced"})[syncState];
}
function syncColor(){const c=C();return c.onShellSoft;}
function setSyncUI(state){
  syncState=state;
  const el=document.getElementById("sync-ind");
  if(el){el.textContent=syncLabel();el.style.color=syncColor();}
  updateNetNotice();
}
// Updated in place (never a full redraw), so it can't interrupt someone typing a grade.
function updateNetNotice(){
  const n=document.getElementById("net-notice");if(!n)return;
  const show=!OFFLINE_MODE&&syncState==="error";
  n.hidden=!show;
  if(!show)return;
  const t1=n.querySelector("[data-msg]");
  if(t1)t1.textContent=navigator.onLine
    ?"Can't reach the grades server. You're seeing the copy saved on this phone, and your changes will sync when it's back."
    :"You're offline. You're seeing the copy saved on this phone, and your changes will sync when you reconnect.";
}

async function cloudSave(){
  if(OFFLINE_MODE){
    try{localStorage.setItem(LOCAL_KEY,JSON.stringify({students,activeId,settings,lang,updated_at:new Date().toISOString()}));return true;}
    catch(e){console.error("Local save failed:",e);return false;}
  }
  if(!currentUser)return false;
  if(!students||!students.length)return true;
  if(!navigator.onLine)return false;
  const payload={user_id:currentUser.id,student_name:"main",grades_data:students,
    settings_data:{activeId,settings,lang},updated_at:localUpdatedAt||new Date().toISOString()};
  try{
    // update first, insert if there was no row yet: works with or without a unique constraint
    const {data:upd,error:e1}=await sb.from("grades").update(payload).eq("user_id",currentUser.id).select("user_id");
    if(e1)throw e1;
    if(!upd||upd.length===0){const {error:e2}=await sb.from("grades").insert(payload);if(e2)throw e2;}
    return true;
  }catch(err){
    console.error("Cloud save failed:",err);
    if(navigator.onLine&&retryMs===3000)showToast("Sync failed: "+friendlyAuthError(err),"#c62828");
    return false;
  }
}

function persist(){
  saveDirty=true;
  localUpdatedAt=new Date().toISOString();
  writeCache(true);                 // on the phone straight away
  setSyncUI("pending");
  if(saveTimer)clearTimeout(saveTimer);
  saveTimer=setTimeout(flushSave,900);
}

async function flushSave(){
  if(!currentUser)return;
  if(saveTimer){clearTimeout(saveTimer);saveTimer=null;}
  if(!saveDirty||saveInFlight)return;
  saveDirty=false;
  saveInFlight=true;
  setSyncUI("saving");
  const ok=await cloudSave();
  saveInFlight=false;
  if(ok){
    retryMs=3000;
    if(saveDirty){flushSave();}
    else{writeCache(false);setSyncUI("saved");}
  }else{
    saveDirty=true;
    setSyncUI("error");
    if(navigator.onLine){                // offline: the "online" event retries instead
      saveTimer=setTimeout(()=>{if(saveDirty)flushSave();},retryMs);
      retryMs=Math.min(retryMs*2,60000);
    }
  }
}

async function fetchCloud(){
  try{
    const {data,error}=await sb.from("grades").select("grades_data,settings_data,updated_at")
      .eq("user_id",currentUser.id).order("updated_at",{ascending:false}).limit(1);
    if(error)return{error};
    return{row:data&&data[0]||null};
  }catch(error){return{error};}
}

// Pull newer data from the cloud. Never overwrites edits that haven't synced yet.
async function cloudLoad(){
  if(OFFLINE_MODE){
    try{
      const raw=localStorage.getItem(LOCAL_KEY);
      if(!raw)return false;
      applyData(JSON.parse(raw));dark=computeDark();return true;
    }catch(e){console.error("Local load failed:",e);return false;}
  }
  if(!currentUser||saveDirty||saveInFlight)return false;
  const {row,error}=await fetchCloud();
  if(error||!row)return false;
  if(!newer(row.updated_at,localUpdatedAt))return true;
  applyRow(row);ensureStudents();localUpdatedAt=row.updated_at;writeCache(false);dark=computeDark();
  return true;
}

async function deleteCloudData(){
  if(!confirm("Delete all your grades from the cloud and sign out? This cannot be undone. Save a backup first if you want a copy."))return;
  const {error}=await sb.from("grades").delete().eq("user_id",currentUser.id);
  if(error){showToast("Could not delete: "+friendlyAuthError(error),"#c62828");return;}
  saveDirty=false;if(saveTimer)clearTimeout(saveTimer);
  clearCache();
  await sb.auth.signOut();
}

// ═══ SUBJECTS ═════════════════════════════════════════════════════════════
const SUBJECTS=[
  {id:"calc1", year:1,sem:1,name:"Calculus (Unit 1)",          nameIT:"Analisi Matematica (U.1)",  cfu:6,professor:"Pisante Adriano"},
  {id:"arch1", year:1,sem:1,name:"Computer Architecture (U.1)",nameIT:"Architettura (U.1)",         cfu:6,professor:"De Sensi Daniele"},
  {id:"linalg",year:1,sem:1,name:"Linear Algebra",             nameIT:"Algebra Lineare",            cfu:6,professor:"Tschaikowski Max"},
  {id:"prog1", year:1,sem:1,name:"Programming (Unit 1)",       nameIT:"Programmazione (U.1)",       cfu:6,professor:"Mancini Maurizio"},
  {id:"prog2u",year:1,sem:2,name:"Programming (Unit 2)",       nameIT:"Programmazione (U.2)",       cfu:6,professor:"Spognardi Angelo"},
  {id:"algo",  year:1,sem:2,name:"Algorithms",                 nameIT:"Algoritmi",                  cfu:6,professor:"Francati Danilo"},
  {id:"calc2u",year:1,sem:2,name:"Calculus (Unit 2)",          nameIT:"Analisi Matematica (U.2)",   cfu:6,professor:"Birindelli Isabella"},
  {id:"arch2", year:1,sem:2,name:"Computer Architecture (U.2)",nameIT:"Architettura (U.2)",         cfu:6,professor:"Mei Alessandro"},
  {id:"phys",  year:1,sem:2,name:"Physics",                    nameIT:"Fisica",                     cfu:6,professor:"Schleicher Dominik"},
  {id:"prog2c",year:1,sem:2,name:"Programming 2",              nameIT:"Programmazione 2",           cfu:6,professor:"Cenciarelli Pietro"},
  {id:"calc2a",year:2,sem:1,name:"Calculus 2",                 nameIT:"Analisi 2",                  cfu:6,professor:"Alla Alessandro"},
  {id:"dma1",  year:2,sem:1,name:"Data Mgmt & Analysis (U.1)", nameIT:"Gestione Dati (U.1)",        cfu:6,professor:"Perelli Giuseppe"},
  {id:"prob",  year:2,sem:1,name:"Probability",                nameIT:"Probabilità",                cfu:6,professor:"Faggionato Alessandra"},
  {id:"sn1",   year:2,sem:1,name:"Systems & Networking (U.1)", nameIT:"Sistemi e Reti (U.1)",       cfu:6,professor:"Tolomei Gabriele"},
  {id:"sn2",   year:2,sem:1,name:"Systems & Networking (U.2)", nameIT:"Sistemi e Reti (U.2)",       cfu:6,professor:"Bartolini Novella"},
  {id:"aiml1", year:2,sem:2,name:"AI & Machine Learning (U.1)",nameIT:"IA e ML (U.1)",              cfu:6,professor:"Galasso Fabio"},
  {id:"ailab", year:2,sem:2,name:"AI Lab: CV & NLP",           nameIT:"Lab IA: CV e NLP",           cfu:6,professor:"Avola Danilo"},
  {id:"aiml2", year:2,sem:2,name:"AI & Machine Learning (U.2)",nameIT:"IA e ML (U.2)",              cfu:6,professor:"Masi Iacopo"},
  {id:"dma2",  year:2,sem:2,name:"Data Mgmt & Analysis (U.2)", nameIT:"Gestione Dati (U.2)",        cfu:6,professor:"Quattrociocchi Walter"},
  {id:"stats", year:2,sem:2,name:"Statistics",                 nameIT:"Statistica",                 cfu:6,professor:"De Vito Roberta"},
  {id:"cyber", year:3,sem:1,name:"Cybersecurity",              nameIT:"Sicurezza Informatica",      cfu:6,professor:"Spognardi Angelo"},
  {id:"dl",    year:3,sem:1,name:"Deep Learning",              nameIT:"Deep Learning",              cfu:6,professor:"Galasso Fabio"},
  {id:"fcs",   year:3,sem:1,name:"Foundations of CS",          nameIT:"Fondamenti di Informatica",  cfu:6,professor:"Gorla Daniele"},
  {id:"wsa",   year:3,sem:1,name:"Web & Software Architecture",nameIT:"Architettura Web e SW",      cfu:6,professor:"Panizzi Emanuele"},
  {id:"bcs",   year:3,sem:2,name:"Business & Computer Science",nameIT:"Business e Informatica",     cfu:6,professor:"Pennesi Alice"},
  {id:"law",   year:3,sem:2,name:"Law & Computer Science",     nameIT:"Diritto e Informatica",      cfu:6,professor:"Sigismondi Irene"},
  {id:"hci",   year:3,sem:2,name:"Human Computer Interaction", nameIT:"Interazione Uomo-Macchina",  cfu:6,professor:"Panizzi Emanuele"},
  {id:"opt",   year:3,sem:2,name:"Optimization",               nameIT:"Ottimizzazione",             cfu:6,professor:"Wollan Paul Joseph"},
];
const TOTAL_CFU=SUBJECTS.reduce((s,x)=>s+x.cfu,0);

// ═══ HELPERS ══════════════════════════════════════════════════════════════
function blankGrades(){const g={};SUBJECTS.forEach(s=>{g[s.id]={grade:"",passed:false};});return g;}

function calcStats(grades){
  let ws=0,cfu=0,passed=0;
  SUBJECTS.forEach(s=>{const g=grades[s.id];const gv=parseInt(g?.grade)||0;if(g?.passed&&gv>=18&&gv<=31){const eg=Math.min(gv,30);ws+=eg*s.cfu;cfu+=s.cfu;passed++;}});
  const avg=cfu>0?ws/cfu:0;
  const base110=avg>0?avg*(110/30):0;
  return{avg,base110,passed,earnedCFU:cfu,total:SUBJECTS.length};
}

function calcSemesterAvgs(grades){
  const sems=[{y:1,s:1},{y:1,s:2},{y:2,s:1},{y:2,s:2},{y:3,s:1},{y:3,s:2}];
  return sems.map(({y,s})=>{
    const subs=SUBJECTS.filter(x=>x.year===y&&x.sem===s);
    let ws=0,cfu=0;
    subs.forEach(x=>{const g=grades[x.id];const gv=parseInt(g?.grade)||0;if(g?.passed&&gv>=18){const eg=Math.min(gv,30);ws+=eg*x.cfu;cfu+=x.cfu;}});
    return{label:(lang==="it"?"Anno "+y+", semestre "+s:"Year "+y+", semester "+s),avg:cfu>0?ws/cfu:0,passed:subs.filter(x=>grades[x.id]?.passed).length,total:subs.length};
  });
}

function gradeColor(g){const n=parseInt(g)||0;
  if(dark){if(n>=30)return"#F2C55C";if(n>=27)return"#7BD892";if(n>=24)return"#86B7F7";if(n>=18)return"#EDAA78";return"#A3ABB8";}
  if(n>=30)return"#755B00";if(n>=27)return"#1F6B2E";if(n>=24)return"#1554A8";if(n>=18)return"#8F4A1C";return"#565D69";}
function gradeBadge(g,lang){
  const n=parseInt(g)||0;
  if(lang==="it"){
    if(n>=31)return"Lode";if(n>=27)return"Ottimo";if(n>=24)return"Buono";if(n>=18)return"Sufficiente";
  }else{
    if(n>=31)return"Lode";if(n>=27)return"Excellent";if(n>=24)return"Good";if(n>=18)return"Pass";
  }
  return"";
}

// ═══ CONFETTI ═════════════════════════════════════════════════════════════
function confetti(count){
  count=count||120;
  const cv=document.createElement("canvas");
  cv.style.cssText="position:fixed;inset:0;pointer-events:none;z-index:300;";
  cv.width=innerWidth;cv.height=innerHeight;
  document.body.appendChild(cv);
  const ctx=cv.getContext("2d");
  const colors=["#8E1F2B","#B23A46","#A27F00","#F2C55C","#1F6B2E","#1554A8","#FFFFFF","#CFD3DA"];
  const ps=Array.from({length:count},()=>({
    x:Math.random()*cv.width, y:-20-Math.random()*cv.height*0.4,
    vx:(Math.random()-0.5)*3.2, vy:2.2+Math.random()*3.6,
    w:5+Math.random()*6, hgt:3+Math.random()*4,
    rot:Math.random()*Math.PI*2, vr:(Math.random()-0.5)*0.35,
    col:colors[(Math.random()*colors.length)|0]
  }));
  let frames=0;
  (function tick(){
    ctx.clearRect(0,0,cv.width,cv.height);
    ps.forEach(p=>{
      p.x+=p.vx;p.y+=p.vy;p.vy+=0.045;p.rot+=p.vr;
      ctx.save();ctx.translate(p.x,p.y);ctx.rotate(p.rot);
      ctx.fillStyle=p.col;ctx.fillRect(-p.w/2,-p.hgt/2,p.w,p.hgt);ctx.restore();
    });
    if(++frames<150)requestAnimationFrame(tick);else cv.remove();
  })();
}

// ═══ ACHIEVEMENTS ═════════════════════════════════════════════════════════
function computeAchievements(cur){
  const st=calcStats(cur.grades);
  const laude=SUBJECTS.filter(s=>{const g=cur.grades[s.id];return g?.passed&&(parseInt(g.grade)||0)>=31;}).length;
  const yearDone=y=>SUBJECTS.filter(s=>s.year===y).every(s=>cur.grades[s.id]?.passed);
  const semDone=(y,se)=>SUBJECTS.filter(s=>s.year===y&&s.sem===se).every(s=>cur.grades[s.id]?.passed);
  const anySemDone=[[1,1],[1,2],[2,1],[2,2],[3,1],[3,2]].some(p=>semDone(p[0],p[1]));
  return [
    {id:"first",  name:"First Steps",   desc:"Pass your first exam",        ok:st.passed>=1},
    {id:"five",   name:"On a Roll",     desc:"Pass 5 exams",                ok:st.passed>=5},
    {id:"ten",    name:"Double Digits", desc:"Pass 10 exams",               ok:st.passed>=10},
    {id:"laude1", name:"Con Lode",      desc:"Earn your first 30L",         ok:laude>=1},
    {id:"laude3", name:"Triple Crown",  desc:"Earn three 30L",              ok:laude>=3},
    {id:"sem",    name:"Clean Sweep",   desc:"Complete a full semester",    ok:anySemDone},
    {id:"y1",     name:"Year One Done", desc:"Pass all Year 1 exams",       ok:yearDone(1)},
    {id:"y2",     name:"Year Two Done", desc:"Pass all Year 2 exams",       ok:yearDone(2)},
    {id:"y3",     name:"Year Three Done",desc:"Pass all Year 3 exams",      ok:yearDone(3)},
    {id:"half",   name:"Halfway There", desc:"Earn 50% of your CFU",        ok:st.earnedCFU>=TOTAL_CFU/2},
    {id:"dean",   name:"Dean's List",   desc:"Weighted average ≥ 28",       ok:st.avg>=28},
    {id:"grad",   name:"Dottore!",      desc:"Pass all "+SUBJECTS.length+" exams", ok:st.passed===st.total},
  ];
}

function achMark(ok,c){
  const s=document.createElementNS("http://www.w3.org/2000/svg","svg");
  s.setAttribute("viewBox","0 0 20 20");s.setAttribute("width","20");s.setAttribute("height","20");
  s.innerHTML=ok
    ?'<circle cx="10" cy="10" r="9" fill="'+c.gold+'"/><path d="M6 10.5l2.6 2.5L14 7.5" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>'
    :'<circle cx="10" cy="10" r="8.25" fill="none" stroke="'+c.muted+'" stroke-width="1.5" stroke-dasharray="3 2.5"/>';
  return s;
}
function checkCelebrations(extraConfetti){
  const cur=getCurrent();if(!cur)return;
  const ach=computeAchievements(cur);
  if(!settings.seenAch)settings.seenAch=[];
  const fresh=ach.filter(a=>a.ok&&settings.seenAch.indexOf(a.id)===-1);
  if(fresh.length){
    fresh.forEach(a=>settings.seenAch.push(a.id));
    persist();
    confetti(170);
    if(navigator.vibrate)navigator.vibrate([40,60,40]);
    showToast("Achievement unlocked: "+fresh[0].name,"#755B00");
  }else if(extraConfetti){
    confetti(90);
    if(navigator.vibrate)navigator.vibrate(30);
  }
}

// ═══ SHAREABLE REPORT CARD ════════════════════════════════════════════════
// roundRect polyfill for older browsers
if(typeof CanvasRenderingContext2D!=="undefined"&&!CanvasRenderingContext2D.prototype.roundRect){
  CanvasRenderingContext2D.prototype.roundRect=function(x,y,w,hh,r){
    if(typeof r==="number")r={tl:r,tr:r,br:r,bl:r};else r={tl:r[0]||0,tr:r[0]||0,br:r[0]||0,bl:r[0]||0};
    this.moveTo(x+r.tl,y);
    this.lineTo(x+w-r.tr,y);this.arcTo(x+w,y,x+w,y+r.tr,r.tr);
    this.lineTo(x+w,y+hh-r.br);this.arcTo(x+w,y+hh,x+w-r.br,y+hh,r.br);
    this.lineTo(x+r.bl,y+hh);this.arcTo(x,y+hh,x,y+hh-r.bl,r.bl);
    this.lineTo(x,y+r.tl);this.arcTo(x,y,x+r.tl,y,r.tl);
    this.closePath();
    return this;
  };
}
async function shareReportCard(){
  const cur=getCurrent();if(!cur)return;
  const st=calcStats(cur.grades);
  const laude=SUBJECTS.filter(s=>{const g=cur.grades[s.id];return g?.passed&&(parseInt(g.grade)||0)>=31;}).length;
  const ach=computeAchievements(cur).filter(a=>a.ok).length;
  const pct=Math.round((st.earnedCFU/TOTAL_CFU)*100);
  const cp=parseInt(settings.committeePoints)||0;
  const durB=settings.duration==="dur3"?3:settings.duration==="dur4"?2:1;
  const exB=st.avg>=27?1:0;
  const laB=laude>=3?1:0;
  const f110=st.base110>0?Math.min(110,Math.round(st.base110+cp+durB+exB+laB)):0;

  try{await document.fonts.ready;}catch(e){}
  const W=1080,H=1350;
  const cv=document.createElement("canvas");cv.width=W;cv.height=H;
  const x=cv.getContext("2d");

  // Same world as the app: Sapienza-red header carrying the average, credits filling its bottom edge.
  const RED="#8E1F2B",INK="#15171A",MUTED="#565D69",RULE="#DDE0E5",F="'Schibsted Grotesk', sans-serif";
  x.fillStyle="#F4F5F7";x.fillRect(0,0,W,H);
  const HB=600;                                   // header height
  x.fillStyle=RED;x.fillRect(0,0,W,HB);
  x.textAlign="left";
  x.fillStyle="rgba(255,255,255,0.88)";x.font="600 34px "+F;x.fillText("ACSAI Grade Tracker",80,118);
  x.fillStyle="#FFFFFF";x.font="700 60px "+F;x.fillText(cur.name,80,198);
  x.font="700 250px "+F;x.fillText(st.avg>0?st.avg.toFixed(2):"-",72,450);
  x.fillStyle="rgba(255,255,255,0.88)";x.font="500 34px "+F;x.fillText("weighted average, out of 30",80,516);
  // signature: credits earned fill the header's bottom edge
  x.fillStyle="rgba(255,255,255,0.24)";x.fillRect(0,HB-18,W,18);
  x.fillStyle="#FFFFFF";x.fillRect(0,HB-18,Math.round(W*pct/100),18);
  // facts, one per row
  const rows=[
    ["Projected final grade",f110>0?f110+" / 110":"- / 110",RED],
    ["Credits earned",st.earnedCFU+" of "+TOTAL_CFU+" CFU",INK],
    ["Exams passed",st.passed+" of "+st.total,INK],
    ["30 e lode",String(laude),INK],
    ["Achievements",ach+" of 12",INK]
  ];
  let y=HB+120;
  rows.forEach(([label,value,col],k)=>{
    x.textAlign="left";x.fillStyle=MUTED;x.font="500 36px "+F;x.fillText(label,80,y);
    x.textAlign="right";x.fillStyle=col;x.font=(k===0?"700 64px ":"600 44px ")+F;x.fillText(value,W-80,y+(k===0?6:2));
    if(k<rows.length-1){x.fillStyle=RULE;x.fillRect(80,y+44,W-160,2);}
    y+=k===0?128:112;
  });
  x.textAlign="left";x.fillStyle=MUTED;x.font="500 28px "+F;
  x.fillText("Unofficial estimate. Your official record is on Infostud. "+new Date().toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric"}),80,H-70);

  cv.toBlob(async b=>{
    if(!b){showToast("Could not create image","#c62828");return;}
    const f=new File([b],"acsai-report-card.png",{type:"image/png"});
    if(navigator.canShare&&navigator.canShare({files:[f]})){
      try{await navigator.share({files:[f],title:"My ACSAI Report Card"});return;}catch(e){/* user cancelled → fall through */}
    }
    const a=document.createElement("a");
    a.href=URL.createObjectURL(b);a.download="acsai-report-card.png";a.click();
    showToast("Report card saved","#2e7d32");
  },"image/png");
}

// ═══ TRANSLATIONS ═════════════════════════════════════════════════════════
const T={
  en:{
    appSub:"Sapienza · ACSAI",appTitle:"Grade Tracker",weightedAvg:"Weighted Avg",
    gradGrade:"Grad. Grade",passed:"Passed",laude:"Laude",exams:"exams",
    degreeProgress:"Degree Progress",gradeDistrib:"Grade Distribution",
    yearBreak:"Year Breakdown",semAvg:"Semester Averages",
    gradCalc:"Graduation grade (110)",gradBase:"Weighted avg base",
    finalType:"Final Project",internship:"Internship",thesis:"Thesis",
    committeePoints:"Committee Points (0–9)",durationBonus:"Study Duration",
    dur3:"Within 3 years (by Dec)",dur4:"By March after",dur5:"Within 4 years",
    laudeBonus:"Honors bonus (+1)",laudeBonusReq:"Need {n} more 30L",laudeBonusOk:"You qualify for the honors bonus",
    examBonus:"Avg ≥ 27 bonus (+1)",pessimistic:"Pessimistic",realistic:"Realistic",optimistic:"Optimistic",
    remaining:"remaining exams",toHitGoal:"To reach {g}/110 you need avg",onTrack:"On track for your goal",
    goalAvg:"Goal Average",setGoal:"Set your target average (out of 30)",
    trendTitle:"Grade Trend",trendSub:"Running weighted average · tap a dot for details",
    grades:"Grades",stats:"Stats",settings:"Settings",backup:"Backup",
    rename:"Rename",delete:"Delete",addStudent:"Add Student",
    theme:"Theme",themeAuto:"Auto",themeLight:"Light",themeDark:"Dark",language:"Language",
    saveBackup:"Save backup",restoreBackup:"Restore backup",
    exportCSV:"Export CSV",shareCard:"Share report card",
    pendingLabel:"Pending",passedLabel:"Passed",
    outOf30:"out of 30",projBase:"projected base",laudeEarned:"30L earned",
    cfuOf:"of {t} CFU",achievements:"Achievements",
    swipeHint:"Drag the list or the year bar sideways to switch years",
    emptyStatsTitle:"No exams passed yet",
    emptyStatsBody:"Mark an exam as passed on the Grades tab to see your average, projected final grade and charts.",
    tapSliceHint:"Tap a slice to see the subjects",
  },
  it:{
    appSub:"Sapienza · ACSAI",appTitle:"Libretto Digitale",weightedAvg:"Media Pesata",
    gradGrade:"Voto Laurea",passed:"Superati",laude:"Lodi",exams:"esami",
    degreeProgress:"Progresso Laurea",gradeDistrib:"Distribuzione Voti",
    yearBreak:"Riepilogo Annuale",semAvg:"Medie per Semestre",
    gradCalc:"Voto di laurea (110)",gradBase:"Base media pesata",
    finalType:"Prova Finale",internship:"Tirocinio",thesis:"Tesi",
    committeePoints:"Punti Commissione (0–9)",durationBonus:"Durata Studi",
    dur3:"Entro 3 anni (entro Dic)",dur4:"Entro Marzo successivo",dur5:"Entro 4 anni",
    laudeBonus:"Bonus lodi (+1)",laudeBonusReq:"Servono ancora {n} lodi",laudeBonusOk:"Hai diritto al bonus lodi",
    examBonus:"Bonus media ≥ 27 (+1)",pessimistic:"Pessimistico",realistic:"Realistico",optimistic:"Ottimistico",
    remaining:"esami rimanenti",toHitGoal:"Per raggiungere {g}/110 serve media",onTrack:"In linea con l'obiettivo",
    goalAvg:"Obiettivo",setGoal:"Imposta la media target (su 30)",
    trendTitle:"Andamento Voti",trendSub:"Media pesata progressiva · tocca un punto per i dettagli",
    grades:"Voti",stats:"Statistiche",settings:"Impostazioni",backup:"Backup",
    rename:"Rinomina",delete:"Elimina",addStudent:"Aggiungi Studente",
    theme:"Tema",themeAuto:"Auto",themeLight:"Chiaro",themeDark:"Scuro",language:"Lingua",
    saveBackup:"Salva backup",restoreBackup:"Ripristina",
    exportCSV:"Esporta CSV",shareCard:"Condividi pagella",
    pendingLabel:"Da fare",passedLabel:"Superato",
    outOf30:"su 30",projBase:"base proiettata",laudeEarned:"lodi conseguite",
    cfuOf:"di {t} CFU",achievements:"Traguardi",
    swipeHint:"Trascina la lista o la barra degli anni per cambiare anno",
    emptyStatsTitle:"Nessun esame superato",
    emptyStatsBody:"Segna un esame come superato nella scheda Voti per vedere media, voto di laurea previsto e grafici.",
    tapSliceHint:"Tocca uno spicchio per vedere le materie",
  }
};
function t(key,vars){
  let s=(T[lang]||T.en)[key]||key;
  if(vars)Object.entries(vars).forEach(([k,v])=>{s=s.replace("{"+k+"}",v);});
  return s;
}

// ═══ STATE ════════════════════════════════════════════════════════════════
let students=[],activeId="",activeYear=1,activeView="grades";
let modal=null,modalData={};
let toast=null,toastTimer=null;
let dark=false,lang="en";
let settings={goalAvg:27,finalType:"internship",committeePoints:5,duration:"dur3",themeMode:"auto",seenAch:[]};
let pieSel=null, trendSel=null;
let sliderMoved=false, settleTimer=null;
let lastCfuPct=null;   // chart selections (session only)
let lastAvgShown=0;

// system theme
const themeMQ=window.matchMedia?window.matchMedia("(prefers-color-scheme: dark)"):null;
function computeDark(){
  const m=settings.themeMode||"auto";
  return m==="dark"||(m==="auto"&&themeMQ&&themeMQ.matches);
}
if(themeMQ&&themeMQ.addEventListener){
  themeMQ.addEventListener("change",()=>{
    if((settings.themeMode||"auto")==="auto"){
      dark=computeDark();
      if(currentUser)render();else renderAuth();
    }
  });
}

function C(){
  // Sapienza-red shell on a cool white ground. Every text colour here passes 4.5:1 on its surface.
  return dark?{
    red:"#FF8A7D",shell:"#5C1520",onShell:"#FFFFFF",onShellSoft:"rgba(255,255,255,0.86)",
    bg:"#0E1014",card:"#171A21",card2:"#20242D",raised:"#2A2F3A",track:"rgba(255,255,255,0.07)",
    text:"#EDEFF3",muted:"#A3ABB8",border:"rgba(255,255,255,0.10)",
    shadow:"0 1px 2px rgba(0,0,0,0.4)",inputBg:"#12151B",navBg:"#14171D",
    gold:"#F2C55C",goldText:"#F2C55C",ok:"#7BD892",okBg:"rgba(123,216,146,0.13)",
    danger:"#FF9A90",dangerBg:"rgba(255,154,144,0.12)",sel:"rgba(255,138,125,0.32)",btn:"#FF8A7D",onBtn:"#15171A"
  }:{
    red:"#8E1F2B",shell:"#8E1F2B",onShell:"#FFFFFF",onShellSoft:"rgba(255,255,255,0.88)",
    bg:"#F4F5F7",card:"#FFFFFF",card2:"#EEF0F3",raised:"#FFFFFF",track:"rgba(20,25,35,0.06)",
    text:"#15171A",muted:"#565D69",border:"rgba(20,25,35,0.11)",
    shadow:"0 1px 2px rgba(20,25,35,0.06), 0 4px 12px rgba(20,25,35,0.05)",inputBg:"#F7F8FA",navBg:"#FFFFFF",
    gold:"#A27F00",goldText:"#755B00",ok:"#1F6B2E",okBg:"#E6F2E8",
    danger:"#B3261E",dangerBg:"#FCEDEC",sel:"rgba(142,31,43,0.18)",btn:"#8E1F2B",onBtn:"#FFFFFF"
  };
}

function applyThemeVars(c){
  const r=document.documentElement.style;
  r.setProperty("--text",c.text);r.setProperty("--muted",c.muted);r.setProperty("--red",c.red);
  r.setProperty("--sel",c.sel);r.setProperty("--range",dark?"#3A404C":"#D3D7DD");r.setProperty("--focus",dark?"#FFFFFF":c.red);
  document.body.style.background=c.bg;document.documentElement.style.colorScheme=dark?"dark":"light";
}
function getCurrent(){return students.find(s=>s.id===activeId)||students[0];}

// toast with optional Undo action
function showToast(msg,color,action){
  if(toastTimer)clearTimeout(toastTimer);
  toast={msg,color,action};
  render();
  toastTimer=setTimeout(()=>{toast=null;render();},action?5200:2500);
}

function exportBackup(){
  const data={students,activeId,settings,exportedAt:new Date().toISOString(),version:4};
  const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}));
  a.download="ACSAI_backup_"+new Date().toISOString().slice(0,10)+".json";a.click();
  showToast("Backup saved","#2e7d32");
}
function importBackup(){
  const inp=document.createElement("input");inp.type="file";inp.accept=".json";
  inp.onchange=async e=>{const file=e.target.files[0];if(!file)return;try{const data=JSON.parse(await file.text());if(!data.students)throw 0;students=data.students;activeId=data.activeId||students[0].id;if(data.settings)settings=Object.assign({},settings,data.settings);dark=computeDark();persist();await flushSave();showToast("Backup restored","#2e7d32");render();}catch{showToast("That file is not a valid backup","#c62828");}};
  inp.click();
}

// ═══ DOM BUILDER ══════════════════════════════════════════════════════════
const UNITLESS=new Set(["opacity","zIndex","fontWeight","lineHeight","flex","flexGrow","flexShrink","order","zoom"]);
function h(tag,attrs,...children){
  const el=document.createElement(tag);
  if(attrs)Object.entries(attrs).forEach(([k,v])=>{
    if(k==="style"&&typeof v==="object"){
      // Browsers drop unitless numbers (e.g. borderRadius:20), so add "px"
      // to every numeric value except the properties that are truly unitless.
      Object.entries(v).forEach(([p,val])=>{
        el.style[p]=(typeof val==="number"&&val!==0&&!UNITLESS.has(p))?val+"px":val;
      });
    }
    else if(k.startsWith("on")&&typeof v==="function"){el.addEventListener(k.slice(2).toLowerCase(),v);}
    else if(k==="class"){el.className=v;}
    else if(k.includes("-")){el.setAttribute(k,v);}
    else{try{el[k]=v;}catch{el.setAttribute(k,v);}}
  });
  children.flat(Infinity).forEach(c=>{if(c==null||c===false)return;el.appendChild(typeof c==="string"||typeof c==="number"?document.createTextNode(String(c)):c);});
  return el;
}

// ═══ ANIMATED HEADER AVERAGE ══════════════════════════════════════════════
function animateHeaderAvg(target){
  const el=document.getElementById("hdr-avg");
  if(!el)return;
  const from=lastAvgShown, to=target;
  lastAvgShown=to;
  if(from===0||Math.abs(to-from)<0.005){el.textContent=to.toFixed(2);return;}
  const t0=performance.now();
  (function step(now){
    const p=Math.min(1,(now-t0)/550);
    const e=1-Math.pow(1-p,3);
    el.textContent=(from+(to-from)*e).toFixed(2);
    if(p<1)requestAnimationFrame(step);
  })(t0);
}

// ═══ SVG TREND CHART (interactive) ════════════════════════════════════════
function makeTrendChart(grades){
  const c=C();
  const points=[];let ws=0,cfu=0;
  SUBJECTS.forEach(s=>{
    const g=grades[s.id];const gv=parseInt(g?.grade)||0;
    if(g?.passed&&gv>=18){const eg=Math.min(gv,30);ws+=eg*s.cfu;cfu+=s.cfu;
      points.push({name:(lang==="it"?s.nameIT:s.name),avg:ws/cfu,grade:eg,raw:gv});}
  });
  if(points.length<2)return{el:h("div",{style:{fontSize:"12px",color:c.muted,textAlign:"center",padding:"22px 0"}},"Pass at least 2 exams to see the trend"),points:[]};
  const W=320,H=140,PAD=30;
  const minV=Math.max(17,Math.min(...points.map(p=>p.avg))-1);
  const maxV=Math.min(31,Math.max(...points.map(p=>p.avg))+1);
  const xScale=i=>(PAD+(i/(points.length-1))*(W-PAD*2));
  const yScale=v=>(H-PAD-((v-minV)/(maxV-minV))*(H-PAD*2));
  const svgNS="http://www.w3.org/2000/svg";
  const svg=document.createElementNS(svgNS,"svg");
  svg.setAttribute("viewBox",`0 0 ${W} ${H}`);svg.setAttribute("style","width:100%;height:150px;");
  [18,21,24,27,30].forEach(v=>{
    if(v<minV||v>maxV)return;
    const y=yScale(v);
    const line=document.createElementNS(svgNS,"line");
    line.setAttribute("x1",PAD);line.setAttribute("x2",W-PAD);
    line.setAttribute("y1",y);line.setAttribute("y2",y);
    line.setAttribute("stroke",dark?"rgba(255,255,255,0.10)":"rgba(20,25,35,0.10)");line.setAttribute("stroke-width","1");
    svg.appendChild(line);
    const lbl=document.createElementNS(svgNS,"text");
    lbl.setAttribute("x",PAD-4);lbl.setAttribute("y",y+4);
    lbl.setAttribute("text-anchor","end");lbl.setAttribute("font-size","9");
    lbl.setAttribute("fill",c.muted);lbl.textContent=v;
    svg.appendChild(lbl);
  });
  const d=points.map((p,i)=>(i===0?"M":"L")+xScale(i)+","+yScale(p.avg)).join(" ");
  const fillD=d+" L"+xScale(points.length-1)+","+H+" L"+xScale(0)+","+H+" Z";
  const fill=document.createElementNS(svgNS,"path");
  fill.setAttribute("d",fillD);
  fill.setAttribute("fill",dark?"rgba(255,138,125,0.12)":"rgba(142,31,43,0.07)");
  svg.appendChild(fill);
  const path=document.createElementNS(svgNS,"path");
  path.setAttribute("d",d);path.setAttribute("fill","none");
  path.setAttribute("stroke",c.red);path.setAttribute("stroke-width","2.5");
  path.setAttribute("stroke-linejoin","round");path.setAttribute("stroke-linecap","round");
  svg.appendChild(path);
  points.forEach((p,i)=>{
    const cx=xScale(i),cy=yScale(p.avg);
    const sel=(trendSel===i);
    const circle=document.createElementNS(svgNS,"circle");
    circle.setAttribute("cx",cx);circle.setAttribute("cy",cy);circle.setAttribute("r",sel?"6":"4");
    circle.setAttribute("fill",gradeColor(p.raw));circle.setAttribute("stroke",sel?c.gold:"#fff");circle.setAttribute("stroke-width",sel?"2.5":"1.5");
    svg.appendChild(circle);
    // large invisible tap target
    const hit=document.createElementNS(svgNS,"circle");
    hit.setAttribute("cx",cx);hit.setAttribute("cy",cy);hit.setAttribute("r","12");
    hit.setAttribute("fill","transparent");hit.style.cursor="pointer";
    hit.addEventListener("click",()=>{trendSel=(trendSel===i?null:i);render();});
    svg.appendChild(hit);
  });
  const last=points[points.length-1];
  const lbl=document.createElementNS(svgNS,"text");
  lbl.setAttribute("x",xScale(points.length-1));lbl.setAttribute("y",yScale(last.avg)-10);
  lbl.setAttribute("text-anchor","middle");lbl.setAttribute("font-size","11");lbl.setAttribute("font-weight","700");
  lbl.setAttribute("fill",c.red);lbl.textContent=last.avg.toFixed(2);
  svg.appendChild(lbl);
  return{el:svg,points};
}


// ═══ PRIVACY POLICY + TERMS ═══════════════════════════════════════════════
function legalPage(kind,c,onBack){
  onBack=onBack||(()=>{activeView="settings";render();window.scrollTo({top:0});});
  const missing=txt=>h("span",{style:{color:c.danger,fontWeight:600}},txt);
  const who=OWNER_NAME?OWNER_NAME:missing("[owner name not set]");
  const mail=CONTACT_EMAIL?h("a",{href:"mailto:"+CONTACT_EMAIL,style:{color:c.red}},CONTACT_EMAIL):missing("[contact email not set]");
  const H=txt=>h("h2",{style:{fontSize:"16px",fontWeight:600,color:c.text,margin:"26px 0 8px",letterSpacing:"-0.01em"}},txt);
  const P=(...kids)=>h("p",{style:{fontSize:"14px",lineHeight:1.65,color:c.text,margin:"0 0 10px",opacity:0.88}},...kids);
  const LI=(...kids)=>h("li",{style:{fontSize:"14px",lineHeight:1.65,color:c.text,marginBottom:"6px",opacity:0.88}},...kids);
  const UL=(...items)=>h("ul",{style:{paddingLeft:"20px",margin:"0 0 10px"}},...items);
  const back=h("button",{style:{border:`1px solid ${c.border}`,background:"transparent",color:c.text,borderRadius:10,padding:"9px 14px",minHeight:"40px",fontSize:"13px",fontWeight:500,cursor:"pointer"},onClick:onBack},currentUser?"Back to settings":"Back");
  let body;
  if(kind==="privacy"){
    body=[
      h("h1",{class:"display",style:{fontSize:"26px",fontWeight:600,color:c.text,margin:"18px 0 4px"}},"Privacy policy"),
      P(h("span",{style:{color:c.muted,fontSize:"13px"}},"Last updated: "+LEGAL_UPDATED)),
      H("Who runs this app"),
      P("ACSAI Grade Tracker is a personal, non-commercial project run by ",who,". It is not affiliated with Sapienza University of Rome. For any question about your data, write to ",mail,"."),
      H("What data the app handles"),
      UL(
        LI("The exam grades you enter and whether each exam is marked as passed."),
        LI("The student names you type in (for example your own name)."),
        LI("Your settings: target average, final project type, committee points, study duration, theme and language."),
        OFFLINE_MODE?null:LI("Your university email address and your password, used to sign you in. The password is never stored as plain text: only a scrambled (hashed) version is kept, and we can never see it.")
      ),
      H("Where it is stored"),
      OFFLINE_MODE
        ?P("Everything stays in your own browser, in its local storage on this device. Nothing you enter is sent to us or to anyone else. Your data does not move between devices.")
        :P("Your account and grades are stored with Supabase, our database and sign-in provider, on servers in ",(HOSTING_REGION?HOSTING_REGION:missing("[hosting region not set]")),". Supabase encrypts the data while it travels (TLS) and while it is stored (AES-256). Database rules make sure each account can only read and change its own grades. A copy is also kept in your browser so the app opens quickly; it is removed when you sign out."),
      H("Outside services the app uses"),
      OFFLINE_MODE
        ?P("None. The app's code and fonts are served from this website itself.")
        :P("Only Supabase, described above. The app's code and fonts are served from this website itself, so no other company is contacted when you use it."),
      H("What the app does not do"),
      P("There are no analytics, no advertising, no tracking cookies, and your data is never sold or shared for marketing."+(OFFLINE_MODE?"":" To keep you logged in, your browser stores a sign-in token. It is needed for the app to work and is not used for tracking.")),
      H("How long data is kept"),
      OFFLINE_MODE
        ?P("Until you remove it. Use Settings, then Erase data on this device, or clear your browser's site data. Clearing browser data also removes it, so save a backup if you want to keep a copy.")
        :P("Until you delete it. Use Delete my cloud data in Settings to remove your grades at any time. To remove your login account itself, write to the contact address above."),
      H("Your rights"),
      P("Under the GDPR, the European Union's data protection law, you can ask to see, correct, export or delete your data. You can export it yourself at any time with Save backup or Export CSV in the app. You can also complain to the Italian data protection authority, the Garante per la protezione dei dati personali."),
      H("Changes"),
      P("If this policy changes, the date at the top will be updated.")
    ];
  }else{
    body=[
      h("h1",{class:"display",style:{fontSize:"26px",fontWeight:600,color:c.text,margin:"18px 0 4px"}},"Terms and conditions"),
      P(h("span",{style:{color:c.muted,fontSize:"13px"}},"Last updated: "+LEGAL_UPDATED)),
      H("An unofficial tool"),
      P("ACSAI Grade Tracker is run by ",who," and is not affiliated with, endorsed by or connected to Sapienza University of Rome. Course and professor names are shown only to help you find your exams."),
      H("Calculations are estimates"),
      P("Averages and the projected graduation grade use simplified rules: a 30 e lode counts as 30, every course is weighted by its credits, and bonus points are the values you choose. Your official record is on Infostud and the official rules are set by your degree programme. Always check them before making decisions."),
      H("Your data and backups"),
      P(OFFLINE_MODE
        ?"Your grades are stored only in your browser. They can be lost if you clear your browser data, switch browsers or lose your device. Keeping a backup is your responsibility; use Save backup in Settings."
        :"You are responsible for keeping your password safe and for the accuracy of the grades you enter."),
      H("Fair use"),
      P("Please do not try to disrupt the app, access other people's data or use it for anything unlawful."),
      H("No warranty"),
      P("The app is provided free and as is, without any guarantee that it is accurate, complete or always available. To the extent allowed by law, we are not responsible for any loss or decision based on what the app shows."),
      H("Changes and contact"),
      P("These terms may be updated; the date at the top shows the latest version. Questions: ",mail,".")
    ];
  }
  return h("div",{style:{padding:"16px 20px 110px",maxWidth:"640px"}},back,...body.filter(Boolean));
}
// ═══ RENDER ═══════════════════════════════════════════════════════════════
function render(){
  const root=document.getElementById("root");
  const c=C();
  applyThemeVars(c);
  document.querySelector("meta[name='theme-color']")?.setAttribute("content",c.shell);

  const current=getCurrent();
  const stats=current?calcStats(current.grades):null;
  const progressPct=stats?Math.round((stats.earnedCFU/TOTAL_CFU)*100):0;
  const laudeCount=current?SUBJECTS.filter(s=>{const gv=parseInt(current.grades[s.id]?.grade)||0;return current.grades[s.id]?.passed&&gv>=31;}).length:0;

  const cp=parseInt(settings.committeePoints)||0;
  const durBonus=settings.duration==="dur3"?3:settings.duration==="dur4"?2:1;
  const examBonus=stats&&stats.avg>=27?1:0;
  const laudeBonus110=laudeCount>=3?1:0;
  const bonusTotal=cp+durBonus+examBonus+laudeBonus110;
  const final110=stats?Math.min(110,Math.round(stats.base110+bonusTotal)):0;

  const pending=SUBJECTS.filter(s=>!current?.grades[s.id]?.passed);
  const pendingCount=pending.length;
  function calc110withExtraAvg(extraGrade){
    if(!current||!stats)return 0;
    let ws=0,cfu=0;
    SUBJECTS.forEach(s=>{const g=current.grades[s.id];const gv=parseInt(g?.grade)||0;if(g?.passed&&gv>=18){const eg=Math.min(gv,30);ws+=eg*s.cfu;cfu+=s.cfu;}});
    pending.forEach(s=>{ws+=extraGrade*s.cfu;cfu+=s.cfu;});
    const avg=cfu>0?ws/cfu:0;
    return Math.min(110,Math.round(avg*(110/30)+bonusTotal));
  }
  const worst110=calc110withExtraAvg(18);
  const real110=calc110withExtraAvg(stats?.avg||24);
  const best110=calc110withExtraAvg(30);

  function avgNeededForGoal(goalGrade110){
    if(!stats||stats.earnedCFU===0)return 0;
    const remainCFU=TOTAL_CFU-stats.earnedCFU;
    if(remainCFU===0)return 0;
    const targetBase=goalGrade110-bonusTotal;
    const targetAvg=targetBase*(30/110);
    const neededAvg=(targetAvg*TOTAL_CFU-stats.avg*stats.earnedCFU)/remainCFU;
    return Math.max(18,Math.min(30,neededAvg));
  }
  const goalGrade110=Math.round((settings.goalAvg||27)*(110/30)+bonusTotal);
  const neededAvg=avgNeededForGoal(goalGrade110);
  const onTrack=stats&&stats.avg>0&&stats.avg>=(settings.goalAvg||27);

  const semAvgs=current?calcSemesterAvgs(current.grades):[];

  const yearSubs=SUBJECTS.filter(s=>s.year===activeYear);

  function card(...children){return h("div",{style:{background:c.card,border:`1px solid ${c.border}`,borderRadius:20,padding:16,boxShadow:c.shadow}},...children);}

  // ── HEADER
  // student switcher lives on the red shell
  const studentTabs=students.map(s=>{
    const act=activeId===s.id;
    return h("button",{style:{padding:"0 14px",minHeight:"36px",borderRadius:8,border:act?"1px solid transparent":"1px solid rgba(255,255,255,0.42)",cursor:"pointer",background:act?"#FFFFFF":"transparent",color:act?c.shell:c.onShell,fontWeight:600,fontSize:"14px",whiteSpace:"nowrap",flexShrink:0},onClick:()=>{activeId=s.id;pieSel=null;trendSel=null;lastAvgShown=0;lastCfuPct=null;persist();render();}},s.name);
  });
  studentTabs.push(h("button",{style:{padding:"0 12px",minHeight:"36px",borderRadius:8,border:"1px dashed rgba(255,255,255,0.5)",background:"transparent",color:c.onShell,fontSize:"14px",fontWeight:500,cursor:"pointer",flexShrink:0},onClick:()=>{modal="addStudent";modalData={};render();}},"+ "+t("addStudent")));

  const cfuPct=stats?Math.min(100,stats.earnedCFU/TOTAL_CFU*100):0;
  const creditsFill=h("div",{id:"credits-fill",style:{position:"absolute",left:0,top:0,bottom:0,width:(lastCfuPct??cfuPct)+"%",background:"#FFFFFF",transition:"width 0.7s cubic-bezier(0.22,1,0.36,1)"}});
  const header=h("header",{style:{background:c.shell,color:c.onShell,padding:"calc(18px + env(safe-area-inset-top)) 20px 0",position:"sticky",top:0,zIndex:20}},
    h("div",{style:{display:"flex",alignItems:"flex-end",gap:12}},
      h("div",{style:{flex:1,minWidth:0}},
        h("h1",{style:{fontSize:"20px",fontWeight:700,lineHeight:1.2,margin:0,color:c.onShell}},"ACSAI Grades"),
        h("div",{id:"sync-ind",title:"Tap to sync now",style:{fontSize:"13px",fontWeight:500,marginTop:"4px",color:c.onShellSoft,cursor:"pointer"},onClick:()=>{saveDirty=true;flushSave();}},syncLabel())
      ),
      h("div",{style:{textAlign:"right"}},
        h("div",{id:"hdr-avg",style:{fontSize:"40px",fontWeight:700,lineHeight:1,letterSpacing:"-0.02em",color:c.onShell}},stats&&stats.avg>0?stats.avg.toFixed(2):"-"),
        h("div",{style:{fontSize:"13px",marginTop:"6px",color:c.onShellSoft}},stats&&stats.avg>0?"avg · "+final110+"/110 projected":"no exams passed yet")
      )
    ),
    h("div",{style:{margin:"14px -20px 0",padding:"0 20px 14px",display:"flex",gap:"8px",overflowX:"auto",scrollbarWidth:"none"}},...studentTabs),
    // signature: the credits you have earned fill the header's bottom edge
    h("div",{style:{display:"flex",justifyContent:"space-between",fontSize:"12px",fontWeight:600,color:c.onShellSoft,padding:"0 0 6px"}},
      h("span",{},"Credits"),h("span",{},(stats?stats.earnedCFU:0)+" of "+TOTAL_CFU+" CFU")),
    h("div",{role:"progressbar","aria-label":"Credits earned","aria-valuemin":"0","aria-valuemax":String(TOTAL_CFU),"aria-valuenow":String(stats?stats.earnedCFU:0),
      style:{position:"relative",height:"6px",margin:"0 -20px",background:"rgba(255,255,255,0.24)"}},creditsFill)
  );
  if(lastCfuPct!==cfuPct)requestAnimationFrame(()=>requestAnimationFrame(()=>{creditsFill.style.width=cfuPct+"%";}));
  lastCfuPct=cfuPct;

  // ── BOTTOM TAB BAR
  const ICONS={
    grades:'<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/><path d="M9 7h6M9 11h4"/>',
    stats:'<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 6-7"/>',
    settings:'<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>'
  };
  function navIcon(v,col){
    const s=document.createElementNS("http://www.w3.org/2000/svg","svg");
    s.setAttribute("viewBox","0 0 24 24");s.setAttribute("width","22");s.setAttribute("height","22");
    s.setAttribute("fill","none");s.setAttribute("stroke",col);s.setAttribute("stroke-width","1.9");
    s.setAttribute("stroke-linecap","round");s.setAttribute("stroke-linejoin","round");
    s.innerHTML=ICONS[v];return s;
  }
  const tabDefs=[["grades",null,t("grades")],["stats",null,t("stats")],["settings",null,t("settings")]];
  const bottomNav=h("nav",{"aria-label":"Sections",style:{position:"fixed",bottom:0,left:"50%",transform:"translateX(-50%)",width:"100%",maxWidth:"600px",zIndex:40,display:"flex",background:c.navBg,borderTop:`1px solid ${c.border}`,paddingBottom:"env(safe-area-inset-bottom)"}},
    ...tabDefs.map(([v,icon,lbl])=>{
      const active=activeView===v;
      return h("button",{"aria-current":active?"page":"false",style:{flex:1,padding:"10px 0 8px",minHeight:"56px",border:"none",background:"none",cursor:"pointer",display:"flex",flexDirection:"column",alignItems:"center",gap:"3px"},
        onClick:()=>{activeView=v;render();window.scrollTo({top:0});}},
        h("div",{style:{height:"22px",transform:active?"translateY(-1px)":"none",transition:"transform 0.2s var(--ease-out)"}},navIcon(v,active?c.red:c.muted)),
        h("div",{style:{fontSize:"12px",fontWeight:active?"700":"500",color:active?c.red:c.muted}},lbl)
              );
    })
  );

  const netNotice=h("div",{id:"net-notice",role:"status",hidden:true,style:{background:c.dangerBg,color:c.text,padding:"12px 20px",fontSize:"14px",lineHeight:1.45,borderBottom:`1px solid ${c.border}`}},
    h("span",{"data-msg":"1"},""),
    h("button",{onClick:()=>{retryMs=3000;saveDirty=true;flushSave().then(()=>cloudLoad()).then(ok=>{if(ok){ensureStudents();render();}});},style:{display:"inline",marginLeft:"6px",border:"none",background:"none",padding:"10px 2px",margin:"-10px 0 -10px 6px",minHeight:"40px",color:c.danger,fontWeight:700,fontSize:"14px",textDecoration:"underline",textUnderlineOffset:"3px",cursor:"pointer"}},"Try again"));

  // ═══ GRADES VIEW ═══
  let mainContent;
  if(activeView==="grades"&&current){
    const passedInYear=yearSubs.filter(s=>current.grades[s.id]?.passed).length;

    const nameBar=h("div",{style:{display:"flex",alignItems:"center",gap:4,margin:"4px 0 14px"}},
      h("h2",{style:{fontWeight:700,fontSize:"22px",lineHeight:1.2,margin:0,color:c.text,flex:1}},current.name),
      h("button",{style:{border:"none",background:"transparent",color:c.muted,borderRadius:10,padding:"8px 12px",minHeight:"40px",cursor:"pointer",fontSize:"13px",fontWeight:500},onClick:()=>{modal="rename";modalData={val:current.name};render();}},t("rename")),
      students.length>1?h("button",{style:{border:"none",background:"transparent",color:c.danger,borderRadius:10,padding:"8px 12px",minHeight:"40px",cursor:"pointer",fontSize:"13px",fontWeight:500},onClick:()=>{modal="deleteConfirm";modalData={id:activeId};render();}},t("delete")):null
    );
    // ── REAL SLIDER ───────────────────────────────────────────────────────
    // One shared position p (0..2) drives both the pill and the pages.
    // Dragging the pill or the list moves both together, 1:1 with the finger;
    // on release it settles to the nearest year, carrying the flick speed.
    const GAP=24;
    const EASE="cubic-bezier(0.22,1,0.36,1)";
    const pill=h("div",{style:{position:"absolute",top:"4px",left:"4px",bottom:"4px",width:"calc((100% - 8px) / 3)",borderRadius:12,background:c.raised,boxShadow:dark?"0 1px 2px rgba(0,0,0,0.45)":"0 1px 2px rgba(20,25,35,0.10), 0 2px 8px rgba(20,25,35,0.06)",willChange:"transform",pointerEvents:"none"}});
    const labels=[];
    const seg=h("div",{style:{position:"relative",display:"flex",padding:"4px",borderRadius:16,background:c.track,marginBottom:16,touchAction:"none",userSelect:"none",WebkitUserSelect:"none"}},pill);
    [1,2,3].forEach(y=>{
      const ys=SUBJECTS.filter(s=>s.year===y);
      const yp=ys.filter(s=>current.grades[s.id]?.passed).length;
      const btn=h("button",{"aria-label":"Year "+y,style:{position:"relative",zIndex:1,flex:1,padding:"10px 4px",minHeight:"48px",borderRadius:12,border:"none",background:"transparent",color:c.text,fontWeight:600,fontSize:"14px",cursor:"pointer"},
        onClick:e=>{if(sliderMoved){e.preventDefault();return;}glideTo(y-1);}},
        h("div",{},"Year "+y),
        h("div",{style:{fontSize:"12px",marginTop:"1px",fontWeight:500,color:yp===ys.length?c.ok:c.muted}},yp+"/"+ys.length));
      labels.push(btn);seg.appendChild(btn);
    });

    const makeCards=yr=>SUBJECTS.filter(s=>s.year===yr).map(s=>{
      const g=current.grades[s.id]||{grade:"",passed:false};
      const gv=parseInt(g.grade)||0;const hasGrade=gv>=18;const col=gradeColor(g.grade);
      const sName=lang==="it"?s.nameIT:s.name;
      return h("div",{style:{background:c.card,border:`1px solid ${c.border}`,borderRadius:20,padding:"16px 16px 14px",boxShadow:dark?"none":"0 1px 2px rgba(30,20,10,0.04)",display:"flex",flexDirection:"column",gap:"12px"}},
        h("div",{style:{display:"flex",alignItems:"flex-start",justifyContent:"space-between",gap:8}},
          h("div",{style:{minWidth:0}},
            h("div",{style:{fontWeight:600,fontSize:"15px",color:c.text,lineHeight:1.3,display:"flex",alignItems:"center",gap:8,letterSpacing:"-0.01em"}},
              g.passed?h("span",{style:{width:6,height:6,borderRadius:"50%",background:col,flexShrink:0}}):null,
              sName),
            h("div",{style:{fontSize:"12px",color:c.muted,marginTop:"3px"}},s.professor)),
          h("div",{style:{color:c.muted,fontSize:"12px",fontWeight:500,whiteSpace:"nowrap",flexShrink:0,paddingTop:"2px"}},s.cfu+" CFU")
        ),
        h("div",{style:{display:"flex",alignItems:"center",gap:9}},
          h("input",{type:"number",inputMode:"numeric",min:18,max:31,value:g.grade,placeholder:"-","aria-label":"Grade for "+sName,
            style:{width:"64px",height:"44px",padding:"0 6px",border:"none",borderRadius:12,fontSize:"18px",fontWeight:600,fontVariantNumeric:"tabular-nums",color:hasGrade?col:c.muted,background:c.track,outline:"none",textAlign:"center"},
            onInput:e=>{current.grades[s.id]={...g,grade:e.target.value===""?"":e.target.value};persist();},
            onBlur:e=>{
              let v=parseInt(e.target.value)||0;
              if(!e.target.value){current.grades[s.id]={...g,grade:""};persist();render();return;}
              v=Math.max(18,Math.min(31,v));
              current.grades[s.id]={...g,grade:v};
              persist();render();
              if(g.passed)checkCelebrations(v>=30);
            }
          }),
          hasGrade?h("div",{style:{fontSize:"13px",fontWeight:500,color:col,flexShrink:0,whiteSpace:"nowrap"}},gradeBadge(g.grade,lang)):null,
          h("div",{style:{flex:1}}),
          h("button",{style:{height:"40px",padding:"0 16px",borderRadius:10,border:g.passed?"1px solid transparent":`1px solid ${c.border}`,background:g.passed?c.okBg:"transparent",color:g.passed?c.ok:c.muted,fontWeight:600,fontSize:"13px",cursor:"pointer",flexShrink:0},
            onClick:()=>{
              const willPass=!g.passed;
              current.grades[s.id]={...g,passed:willPass};
              persist();render();
              if(willPass)checkCelebrations(gv>=30);
            }
          },g.passed?t("passedLabel"):t("pendingLabel"))
        )
      );
    });

    const panels=[1,2,3].map(y=>h("div",{style:{flex:"0 0 100%",marginRight:GAP+"px",display:"flex",flexDirection:"column",gap:"10px",minWidth:0}},...makeCards(y)));
    const track=h("div",{style:{display:"flex",alignItems:"flex-start",willChange:"transform"}},...panels);
    const viewport=h("div",{style:{overflow:"hidden",touchAction:"pan-y",margin:"0 -12px",padding:"0 12px"}},track);

    let pos=activeYear-1;
    function applyPos(p,ms){
      const tr=ms?`transform ${ms}ms ${EASE}`:"none";
      track.style.transition=tr;pill.style.transition=tr;
      track.style.transform=`translate3d(calc(${-p*100}% - ${p*GAP}px),0,0)`;
      pill.style.transform=`translate3d(${p*100}%,0,0)`;
      labels.forEach((l,i)=>{
        const k=Math.max(0,1-Math.abs(p-i));
        l.setAttribute("aria-pressed",k>0.5?"true":"false");
      });
    }
    function settle(target,ms){
      target=Math.max(0,Math.min(2,target));
      const changed=target!==activeYear-1;
      applyPos(target,ms);pos=target;
      clearTimeout(settleTimer);
      settleTimer=setTimeout(()=>{
        if(changed){activeYear=target+1;if(navigator.vibrate)navigator.vibrate(8);render();}
      },ms);
    }
    function glideTo(i){
      if(i===activeYear-1&&Math.abs(pos-i)<0.01)return;
      settle(i,Math.round(380+110*Math.abs(pos-i)));
    }
    applyPos(pos,0);

    // shared drag logic: unitsPerPx converts finger travel into slider position
    function attachDrag(el,unitsPerPx,horizontalOnly){
      let startX=0,startY=0,startPos=0,dragging=false,locked=false,samples=[],pid=null;
      el.addEventListener("pointerdown",e=>{
        if(modal||e.button>0)return;
        startX=e.clientX;startY=e.clientY;startPos=pos;dragging=true;locked=!horizontalOnly;
        sliderMoved=false;samples=[{x:e.clientX,t:e.timeStamp}];pid=e.pointerId;
      });
      el.addEventListener("pointermove",e=>{
        if(!dragging||e.pointerId!==pid)return;
        const dx=e.clientX-startX,dy=e.clientY-startY;
        if(!locked){
          if(Math.abs(dx)>8&&Math.abs(dx)>Math.abs(dy)*1.2){locked=true;try{el.setPointerCapture(pid);}catch(_){}}
          else if(Math.abs(dy)>10){dragging=false;return;}
          else return;
        }
        if(Math.abs(dx)>4&&!sliderMoved){sliderMoved=true;try{el.setPointerCapture(pid);}catch(_){}
          document.body.style.userSelect="none";document.body.style.webkitUserSelect="none";try{getSelection().removeAllRanges();}catch(_){}}
        let p=startPos+dx*unitsPerPx();
        if(p<0)p=p*0.35;                 // rubber band past Year 1
        if(p>2)p=2+(p-2)*0.35;           // rubber band past Year 3
        pos=p;applyPos(p,0);
        samples.push({x:e.clientX,t:e.timeStamp});if(samples.length>6)samples.shift();
      });
      const end=e=>{
        if(!dragging||(e&&e.pointerId!==pid))return;
        dragging=false;
        if(!locked||!sliderMoved){document.body.style.userSelect="";return;}
        document.body.style.userSelect="";document.body.style.webkitUserSelect="";
        const a=samples[0],b=samples[samples.length-1];
        const v=(b.t-a.t)>0?(b.x-a.x)/(b.t-a.t):0;          // finger speed, px per ms
        const dir=Math.sign(v*unitsPerPx());                  // +1 = towards later years
        // A quick flick always moves exactly one year in its direction;
        // a slow drag settles on whichever year is nearer.
        let target=Math.round(Math.max(0,Math.min(2,pos)));
        // a flick that would otherwise snap back still advances one year
        if(Math.abs(v)>0.25&&dir!==0&&target===Math.round(startPos))target=Math.max(0,Math.min(2,target+dir));
        const dist=Math.abs(pos-target);
        settle(target,Math.round(Math.max(220,Math.min(480,260+dist*260))));
        setTimeout(()=>{sliderMoved=false;},0);
      };
      el.addEventListener("pointerup",end);
      el.addEventListener("pointercancel",end);
    }
    // pill/segment: finger right = later year
    attachDrag(seg,()=>1/((seg.clientWidth-8)/3),false);
    // pages: finger left = later year
    attachDrag(viewport,()=>-1/(viewport.clientWidth-24+GAP),true);
    // a drag must never also count as a tap on a card button
    viewport.addEventListener("click",e=>{if(sliderMoved){e.stopPropagation();e.preventDefault();sliderMoved=false;}},true);

    const hint=(stats&&stats.passed===0)?h("div",{style:{fontSize:"12px",color:c.muted,textAlign:"center",marginBottom:"12px"}},t("swipeHint")):null;
    mainContent=h("div",{style:{padding:"12px 12px 96px"}},nameBar,seg,hint,viewport);

  // ═══ STATS VIEW ═══
  }else if(activeView==="stats"&&current&&stats){

    // achievements card (always shown)
    const achList=computeAchievements(current);
    const achCard=card(
      h("div",{style:{display:"flex",justifyContent:"space-between",alignItems:"baseline",marginBottom:12}},
        h("h2",{style:{fontSize:"16px",fontWeight:700,margin:0,color:c.text}},t("achievements")),
        h("div",{style:{fontSize:"14px",fontWeight:700,color:c.goldText}},achList.filter(a=>a.ok).length+"/"+achList.length)
      ),
      h("div",{style:{display:"grid",gridTemplateColumns:"1fr 1fr",columnGap:16,rowGap:14}},
        ...achList.map(a=>h("div",{style:{display:"flex",alignItems:"flex-start",gap:10}},
          h("div",{style:{flexShrink:0,display:"flex",paddingTop:"1px"}},achMark(a.ok,c)),
          h("div",{style:{minWidth:0}},
            h("div",{style:{fontSize:"14px",fontWeight:700,lineHeight:1.25,color:a.ok?c.goldText:c.text}},a.name),
            h("div",{style:{fontSize:"13px",color:c.muted,lineHeight:1.35,marginTop:"2px"}},a.desc)
          )
        ))
      )
    );

    // ── empty state when nothing passed yet
    if(stats.passed===0){
      mainContent=h("div",{style:{padding:"12px 12px 96px",display:"flex",flexDirection:"column",gap:12}},
        card(
          h("h2",{style:{fontSize:"20px",fontWeight:700,margin:"0 0 6px",color:c.text}},t("emptyStatsTitle")),
          h("p",{style:{fontSize:"15px",color:c.muted,lineHeight:1.5,margin:"0 0 16px",maxWidth:"42ch"}},t("emptyStatsBody")),
          h("button",{style:{height:"44px",padding:"0 18px",borderRadius:10,border:"none",background:c.btn,color:c.onBtn,fontWeight:700,fontSize:"15px",cursor:"pointer"},onClick:()=>{activeView="grades";render();window.scrollTo({top:0});}},"Add your first grade")
        ),
        achCard
      );
    }else{

    // The average already leads in the header, so the summary is a quiet list, not big-number tiles.
    const sumRow=(lbl,val,col,last)=>h("div",{style:{display:"flex",justifyContent:"space-between",alignItems:"baseline",gap:12,padding:"11px 0",borderBottom:last?"none":`1px solid ${c.border}`}},
      h("span",{style:{fontSize:"15px",color:c.muted}},lbl),
      h("span",{style:{fontSize:"17px",fontWeight:700,color:col||c.text}},val));
    const statCards=card(
      h("h2",{style:{fontSize:"16px",fontWeight:700,margin:"0 0 4px",color:c.text}},"Summary"),
      sumRow(lang==="it"?"Voto finale previsto":"Projected final grade",final110>0?final110+" / 110":"-",c.red),
      sumRow(lang==="it"?"Esami superati":"Exams passed",stats.passed+(lang==="it"?" su ":" of ")+stats.total),
      sumRow("30 e lode",String(laudeCount),c.goldText,true)
    );

    const goalCard=card(
      h("div",{style:{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}},
        h("h2",{style:{fontSize:"16px",fontWeight:700,margin:0,color:c.text}},t("goalAvg")),
        h("div",{style:{fontSize:"13px",fontWeight:600,color:onTrack?c.ok:c.red}},
          onTrack?t("onTrack"):"Need "+neededAvg.toFixed(1)+" avg"
        )
      ),
      h("div",{style:{display:"flex",alignItems:"center",gap:10}},
        h("input",{type:"number",min:18,max:30,value:settings.goalAvg||27,
          style:{width:"70px",padding:"7px 10px",border:`1.5px solid ${c.red}77`,borderRadius:14,fontSize:"16px",fontWeight:700,color:c.red,background:c.inputBg,outline:"none"},
          onBlur:e=>{let v=Math.max(18,Math.min(30,parseInt(e.target.value)||27));settings.goalAvg=v;persist();render();}
        }),
        h("div",{style:{flex:1}},
          h("div",{style:{fontSize:"12px",color:c.muted,marginBottom:3}},t("setGoal")),
          h("div",{style:{fontSize:"12px",color:c.muted}},"→ "+t("toHitGoal",{g:goalGrade110})+": "+neededAvg.toFixed(1)+"/30")
        )
      )
    );

    const progressBar=card(
      h("div",{style:{display:"flex",justifyContent:"space-between",marginBottom:8,alignItems:"center"}},
        h("span",{style:{fontSize:"13px",fontWeight:700,color:c.text}},t("degreeProgress")),
        h("span",{style:{fontSize:"13px",fontWeight:600,color:c.red}},progressPct+"%")
      ),
      h("div",{style:{height:14,background:dark?"rgba(148,163,184,0.10)":c.card2,borderRadius:99,overflow:"hidden"}},
        h("div",{style:{height:"100%",width:progressPct+"%",background:c.red,borderRadius:99,transition:"width 0.3s var(--ease-out)"}})
      ),
      h("div",{style:{fontSize:"12px",color:c.muted,marginTop:6}},stats.earnedCFU+" "+t("cfuOf",{t:TOTAL_CFU})+" · "+stats.passed+" "+t("exams"))
    );

    const calc110Card=card(
      h("h2",{style:{fontSize:"16px",fontWeight:700,margin:0,color:c.text,marginBottom:12}},t("gradCalc")),
      h("div",{style:{display:"flex",justifyContent:"space-between",padding:"8px 0",borderBottom:`1px solid ${c.border}`}},
        h("span",{style:{fontSize:"12px",color:c.muted}},t("gradBase")),
        h("span",{style:{fontSize:"13px",fontWeight:700,color:c.text}},stats.base110>0?stats.base110.toFixed(1):"-")
      ),
      h("div",{style:{padding:"10px 0",borderBottom:`1px solid ${c.border}`}},
        h("div",{style:{fontSize:"12px",color:c.muted,marginBottom:6}},t("finalType")),
        h("div",{style:{display:"flex",gap:8}},
          ...[["internship",t("internship")],["thesis",t("thesis")]].map(([val,lbl])=>
            h("button",{style:{flex:1,padding:"12px",borderRadius:12,border:`1px solid ${settings.finalType===val?c.red:c.border}`,background:settings.finalType===val?c.btn:c.card,color:settings.finalType===val?c.onBtn:c.muted,fontWeight:settings.finalType===val?700:400,fontSize:"13px",cursor:"pointer"},
              onClick:()=>{settings.finalType=val;persist();render();}
            },lbl)
          )
        )
      ),
      h("div",{style:{padding:"10px 0",borderBottom:`1px solid ${c.border}`}},
        h("div",{style:{display:"flex",justifyContent:"space-between",marginBottom:6}},
          h("span",{style:{fontSize:"12px",color:c.muted}},t("committeePoints")),
          h("span",{style:{fontSize:"14px",fontWeight:600,color:c.red}},cp)
        ),
        h("input",{type:"range",min:0,max:9,value:cp,
          style:{width:"100%",accentColor:c.red},
          onInput:e=>{settings.committeePoints=parseInt(e.target.value);persist();render();}
        })
      ),
      h("div",{style:{padding:"10px 0",borderBottom:`1px solid ${c.border}`}},
        h("div",{style:{fontSize:"12px",color:c.muted,marginBottom:6}},t("durationBonus")),
        ...["dur3","dur4","dur5"].map(d=>
          h("div",{style:{display:"flex",alignItems:"center",gap:8,marginBottom:4,cursor:"pointer"},onClick:()=>{settings.duration=d;persist();render();}},
            h("div",{style:{width:16,height:16,borderRadius:"50%",border:`2px solid ${settings.duration===d?c.red:c.border}`,background:settings.duration===d?c.red:"none",flexShrink:0}}),
            h("span",{style:{fontSize:"12px",color:c.text}},t(d)+" ("+(d==="dur3"?"+3":d==="dur4"?"+2":"+1")+")")
          )
        )
      ),
      h("div",{style:{padding:"10px 0",borderBottom:`1px solid ${c.border}`}},
        h("div",{style:{fontSize:"12px",color:c.muted,marginBottom:6}},"Bonus points"),
        h("div",{style:{display:"flex",justifyContent:"space-between",fontSize:"12px",color:c.text,marginBottom:3}},h("span",{},"Committee"),h("span",{style:{fontWeight:600}},"+"+cp)),
        h("div",{style:{display:"flex",justifyContent:"space-between",fontSize:"12px",color:c.text,marginBottom:3}},h("span",{},"Duration"),h("span",{style:{fontWeight:600}},"+"+durBonus)),
        h("div",{style:{display:"flex",justifyContent:"space-between",fontSize:"12px",color:examBonus?c.text:c.muted,marginBottom:3}},h("span",{},t("examBonus")),h("span",{style:{fontWeight:600}},"+"+examBonus)),
        h("div",{style:{display:"flex",justifyContent:"space-between",fontSize:"12px",color:laudeBonus110?c.text:c.muted}},h("span",{},t("laudeBonus")),h("span",{style:{fontWeight:600}},"+"+laudeBonus110)),
        h("div",{style:{marginTop:8,fontSize:"12px",color:laudeBonus110?c.ok:c.muted}},laudeBonus110?t("laudeBonusOk"):t("laudeBonusReq",{n:3-laudeCount}))
      ),
      h("div",{style:{padding:"10px 0 0"}},
        h("div",{style:{display:"flex",justifyContent:"space-between",alignItems:"center"}},
          h("span",{style:{fontSize:"13px",fontWeight:700,color:c.text}},"Projected Final"),
          h("span",{class:"display",style:{fontSize:"28px",fontWeight:800,color:c.red}},(stats.base110>0?final110:"-")+"")
        )
      ),
      pendingCount>0?h("div",{style:{marginTop:14,paddingTop:12,borderTop:`1px solid ${c.border}`}},
        h("div",{style:{fontSize:"14px",color:c.muted,marginBottom:6}},(lang==="it"?"Se i ":"If your ")+pendingCount+(lang==="it"?" esami rimanenti vanno…":" remaining exams go…")),
        h("div",{style:{display:"flex",gap:8}},
          ...[
            {lbl:t("pessimistic"),val:worst110,col:c.danger},
            {lbl:t("realistic"),val:real110,col:c.red},
            {lbl:t("optimistic"),val:best110,col:c.ok},
          ].map((x,i)=>h("div",{style:{flex:1,textAlign:"center",padding:"6px 4px",borderLeft:i?`1px solid ${c.border}`:"none"}},
            h("div",{style:{fontSize:"18px",fontWeight:600,color:x.col}},x.val),
            h("div",{style:{fontSize:"12px",color:c.muted,marginTop:2}},x.lbl)
          ))
        )
      ):null
    );

    const semCard=card(
      h("h2",{style:{fontSize:"16px",fontWeight:700,margin:0,color:c.text,marginBottom:12}},t("semAvg")),
      ...semAvgs.map(s=>
        h("div",{style:{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"7px 0",borderBottom:`1px solid ${c.border}`}},
          h("div",{},
            h("div",{style:{fontSize:"12px",fontWeight:600,color:c.text}},s.label),
            h("div",{style:{fontSize:"12px",color:c.muted}},s.passed+"/"+s.total+" "+t("exams"))
          ),
          h("div",{style:{fontSize:"20px",fontWeight:600,color:s.avg>0?gradeColor(Math.round(s.avg)):c.muted}},s.avg>0?s.avg.toFixed(1):"-")
        )
      )
    );

    // ── interactive trend chart
    const trend=makeTrendChart(current.grades);
    const trendDetail=(trendSel!=null&&trend.points[trendSel])?(()=>{
      const p=trend.points[trendSel];
      return h("div",{class:"pop",style:{marginTop:10,padding:"10px 12px",background:c.card2,borderRadius:10,border:`1px solid ${gradeColor(p.raw)}55`,display:"flex",justifyContent:"space-between",alignItems:"center",gap:8}},
        h("div",{},
          h("div",{style:{fontSize:"12px",fontWeight:700,color:c.text}},p.name),
          h("div",{style:{fontSize:"12px",color:c.muted}},"Running avg after this exam: "+p.avg.toFixed(2))
        ),
        h("div",{style:{fontSize:"14px",fontWeight:800,color:gradeColor(p.raw),whiteSpace:"nowrap"}},gradeBadge(p.raw,lang))
      );
    })():null;
    const trendCard=card(
      h("h2",{style:{fontSize:"16px",fontWeight:700,margin:0,color:c.text,marginBottom:2}},t("trendTitle")),
      h("div",{style:{fontSize:"12px",color:c.muted,marginBottom:10}},t("trendSub")),
      trend.el,
      trendDetail
    );

    // ── interactive pie chart
    let excellent=0,good=0,passC=0,pendingC=0;
    SUBJECTS.forEach(s=>{const g=current.grades[s.id];const gv=parseInt(g?.grade)||0;if(!g?.passed||gv<18){pendingC++;return;}if(gv>=27)excellent++;else if(gv>=24)good++;else passC++;});
    const pieEl=(()=>{
      if(excellent+good+passC===0)return null;
      const bands=[
        {key:"exc", v:excellent,col:gradeColor(28),     lbl:"27–30", match:g=>g>=27},
        {key:"good",v:good,     col:gradeColor(25),    lbl:"24–26", match:g=>g>=24&&g<27},
        {key:"pass",v:passC,    col:gradeColor(20), lbl:"18–23", match:g=>g>=18&&g<24},
        {key:"pend",v:pendingC, col:dark?"#454B57":"#C3C8D0",  lbl:t("pendingLabel"), match:null},
      ].filter(d=>d.v>0);
      const total=bands.reduce((s,d)=>s+d.v,0);
      const svgNS="http://www.w3.org/2000/svg";
      const svg=document.createElementNS(svgNS,"svg");
      svg.setAttribute("viewBox","0 0 200 200");svg.setAttribute("style","width:150px;height:150px;flex-shrink:0;");
      let angle=-Math.PI/2;
      bands.forEach(d=>{
        const sweep=(d.v/total)*Math.PI*2;
        const sel=(pieSel===d.key);
        const R=sel?92:85;
        const mid=angle+sweep/2;
        const ox=sel?4*Math.cos(mid):0, oy=sel?4*Math.sin(mid):0;
        const x1=100+ox+R*Math.cos(angle),y1=100+oy+R*Math.sin(angle);
        const x2=100+ox+R*Math.cos(angle+sweep),y2=100+oy+R*Math.sin(angle+sweep);
        const large=sweep>Math.PI?1:0;
        const path=document.createElementNS(svgNS,"path");
        path.setAttribute("d",`M${100+ox},${100+oy} L${x1},${y1} A${R},${R},0,${large},1,${x2},${y2} Z`);
        path.setAttribute("fill",d.col);
        path.setAttribute("stroke",sel?c.gold:c.card);
        path.setAttribute("stroke-width",sel?"3":"2");
        path.style.cursor="pointer";
        path.addEventListener("click",()=>{pieSel=(pieSel===d.key?null:d.key);render();});
        svg.appendChild(path);
        angle+=sweep;
      });
      // detail panel for selected slice
      const selBand=bands.find(b=>b.key===pieSel);
      const detail=selBand?(()=>{
        const subs=SUBJECTS.filter(s=>{
          const g=current.grades[s.id];const gv=parseInt(g?.grade)||0;
          if(selBand.key==="pend")return !g?.passed||gv<18;
          return g?.passed&&selBand.match&&selBand.match(Math.min(gv,30))&&gv>=18;
        });
        return h("div",{class:"pop",style:{marginTop:12,borderTop:`1px solid ${c.border}`,paddingTop:10}},
          h("div",{style:{fontSize:"14px",fontWeight:700,color:c.text,marginBottom:6}},
            h("span",{style:{display:"inline-block",width:9,height:9,borderRadius:"50%",background:selBand.col,marginRight:6}}),
            selBand.lbl+" · "+subs.length+" "+t("exams")),
          ...subs.map(s=>{
            const g=current.grades[s.id];const gv=parseInt(g?.grade)||0;
            return h("div",{style:{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"4px 0",fontSize:"12px"}},
              h("span",{style:{color:c.text,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",paddingRight:8}},(lang==="it"?s.nameIT:s.name)),
              h("span",{style:{fontWeight:800,color:gv>=18?gradeColor(gv):c.muted,flexShrink:0}},gv>=18?(gv>=31?"30L":gv):"-")
            );
          })
        );
      })():h("div",{style:{fontSize:"12px",color:c.muted,marginTop:10,textAlign:"center"}},t("tapSliceHint"));
      return card(
        h("h2",{style:{fontSize:"16px",fontWeight:700,margin:0,color:c.text,marginBottom:12}},t("gradeDistrib")),
        h("div",{style:{display:"flex",alignItems:"center",gap:16}},svg,
          h("div",{},...bands.map(d=>h("div",{style:{display:"flex",alignItems:"center",gap:6,fontSize:"12px",color:pieSel===d.key?c.text:c.muted,fontWeight:pieSel===d.key?"800":"400",marginBottom:5,cursor:"pointer"},onClick:()=>{pieSel=(pieSel===d.key?null:d.key);render();}},
            h("div",{style:{width:10,height:10,borderRadius:"50%",background:d.col,flexShrink:0,outline:pieSel===d.key?`2px solid ${c.gold}`:"none",outlineOffset:"1px"}}),
            d.lbl+" ("+d.v+")")))
        ),
        detail
      );
    })();

    const yearBreak=card(
      h("h2",{style:{fontSize:"16px",fontWeight:700,margin:0,color:c.text,marginBottom:12}},t("yearBreak")),
      ...[1,2,3].map((y,i)=>{
        const ys=SUBJECTS.filter(s=>s.year===y);const yp=ys.filter(s=>current.grades[s.id]?.passed).length;const yc=ys.filter(s=>current.grades[s.id]?.passed).reduce((a,s)=>a+s.cfu,0);const pct=Math.round((yp/ys.length)*100);
        return h("div",{style:{marginBottom:i<2?"12px":"0"}},
          h("div",{style:{display:"flex",justifyContent:"space-between",marginBottom:4}},h("span",{style:{fontSize:"12px",fontWeight:600,color:c.text}},"Year "+y),h("span",{style:{fontSize:"12px",color:c.muted}},yp+"/"+ys.length+" · "+yc+" CFU")),
          h("div",{style:{height:7,background:dark?"rgba(148,163,184,0.10)":c.card2,borderRadius:99,overflow:"hidden"}},h("div",{style:{height:"100%",width:pct+"%",background:c.red,borderRadius:99,transition:"width 0.3s var(--ease-out)"}}))
        );
      })
    );

    const shareBtn=h("button",{style:{width:"100%",padding:14,background:c.btn,border:"none",borderRadius:10,color:c.onBtn,fontWeight:700,fontSize:"16px",cursor:"pointer",boxShadow:"none"},
      onClick:shareReportCard
    },t("shareCard"));

    const exportBtn=h("button",{style:{width:"100%",padding:14,background:c.card,border:`1px solid ${c.border}`,borderRadius:14,color:c.red,fontWeight:700,fontSize:"14px",cursor:"pointer",boxShadow:c.shadow},
      onClick:()=>{
        const rows=[["Subject","Year","Sem","CFU","Grade","Status","Professor"]];
        SUBJECTS.forEach(s=>{const g=current.grades[s.id];rows.push([s.name,s.year,s.sem,s.cfu,g?.grade||"",g?.passed?"Passed":"Pending",s.professor]);});
        const a=document.createElement("a");a.href="data:text/csv;charset=utf-8,"+encodeURIComponent(rows.map(r=>r.join(",")).join("\n"));a.download=current.name+"_ACSAI.csv";a.click();
      }
    },t("exportCSV"));

    mainContent=h("div",{style:{padding:"12px 12px 96px",display:"flex",flexDirection:"column",gap:12}},
      statCards,goalCard,achCard,calc110Card,semCard,trendCard,pieEl,yearBreak,shareBtn,exportBtn
    );
    }

  // ═══ SETTINGS VIEW ═══
  }else if(activeView==="settings"){
    mainContent=h("div",{style:{padding:"16px 12px 96px",display:"flex",flexDirection:"column",gap:12}},
      card(
        h("div",{style:{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16}},
          h("div",{style:{fontSize:"15px",fontWeight:700,color:c.text}},t("settings")),
          (OFFLINE_MODE?h("span",{style:{fontSize:"12px",color:c.muted,fontWeight:600}},"Offline mode"):h("button",{style:{padding:"0 14px",minHeight:"40px",borderRadius:10,border:"none",background:c.dangerBg,color:c.danger,fontSize:"12px",fontWeight:700,cursor:"pointer",borderRadius:10},
            onClick:()=>signOut()
          },"Sign out"))
        ),
        // theme (auto / light / dark)
        h("div",{style:{padding:"6px 0 14px",borderBottom:`1px solid ${c.border}`}},
          h("div",{style:{fontSize:"14px",fontWeight:600,color:c.text,marginBottom:3}},t("theme")),
          h("div",{style:{fontSize:"12px",color:c.muted,marginBottom:8}},"Auto follows your phone's system theme"),
          h("div",{style:{display:"flex",gap:6,background:c.card2,padding:4,borderRadius:12}},
            ...[["auto",t("themeAuto")],["light",t("themeLight")],["dark",t("themeDark")]].map(([mode,lbl])=>{
              const act=(settings.themeMode||"auto")===mode;
              return h("button",{style:{flex:1,padding:"9px 4px",minHeight:"40px",borderRadius:9,border:"none",background:act?c.card:"transparent",color:act?c.red:c.muted,fontWeight:act?800:500,fontSize:"12px",cursor:"pointer",boxShadow:act?"0 1px 5px rgba(0,0,0,0.15)":"none"},
                onClick:()=>{settings.themeMode=mode;dark=computeDark();persist();render();}
              },lbl);
            })
          )
        ),
        // language
        h("div",{style:{padding:"12px 0 2px"}},
          h("div",{style:{fontSize:"14px",fontWeight:600,color:c.text,marginBottom:8}},t("language")),
          h("div",{style:{display:"flex",gap:8}},
            ...[["en","English"],["it","Italiano"]].map(([code,lbl])=>
              h("button",{style:{flex:1,padding:"10px",borderRadius:10,border:`1px solid ${lang===code?c.red:c.border}`,background:lang===code?c.btn:c.card,color:lang===code?c.onBtn:c.muted,fontWeight:lang===code?700:400,fontSize:"13px",cursor:"pointer"},
                onClick:()=>{lang=code;persist();render();}
              },lbl)
            )
          )
        )
      ),
      // students list
      card(
        h("h2",{style:{fontSize:"16px",fontWeight:700,margin:0,color:c.text,marginBottom:10}},"Students"),
        ...students.map(s=>{
          const st=calcStats(s.grades);
          return h("div",{style:{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"8px 0",borderBottom:`1px solid ${c.border}`}},
            h("div",{},h("div",{style:{fontSize:"13px",fontWeight:600,color:c.text}},s.name),h("div",{style:{fontSize:"12px",color:c.muted}},st.passed+" passed · "+(st.avg>0?st.avg.toFixed(1):"-")+"/30")),
            h("button",{style:{border:`1px solid ${c.border}`,background:c.card,color:c.muted,borderRadius:10,padding:"6px 14px",minHeight:"38px",cursor:"pointer",fontSize:"12px"},onClick:()=>{activeId=s.id;modal="rename";modalData={val:s.name};render();}},t("rename"))
          );
        }),
        h("button",{style:{marginTop:10,width:"100%",padding:"11px",background:c.btn,border:"none",borderRadius:10,color:c.onBtn,fontWeight:700,fontSize:"15px",cursor:"pointer",boxShadow:"none"},onClick:()=>{modal="addStudent";modalData={};render();}},"+  "+t("addStudent"))
      ),
      // backup card
      card(
        h("h2",{style:{fontSize:"16px",fontWeight:700,margin:0,color:c.text,marginBottom:10}},t("backup")),
        h("div",{style:{fontSize:"12px",color:c.muted,marginBottom:10}},"Your grades sync to the cloud automatically. Backups give you an extra local copy."),
        h("div",{style:{display:"flex",gap:8}},
          h("button",{style:{flex:1,padding:"12px",borderRadius:10,border:`1px solid ${c.border}`,background:c.card,color:c.red,fontWeight:700,fontSize:"13px",cursor:"pointer"},onClick:exportBackup},t("saveBackup")),
          h("button",{style:{flex:1,padding:"12px",borderRadius:10,border:`1px solid ${c.border}`,background:c.card,color:c.red,fontWeight:700,fontSize:"13px",cursor:"pointer"},onClick:importBackup},t("restoreBackup"))
        ),
        currentUser?h("div",{style:{fontSize:"12px",color:c.muted,marginTop:10}},OFFLINE_MODE?"Offline mode: grades are stored only in this browser. Use Save backup to keep a copy.":"Signed in as "+(currentUser.email||"")):null,
        OFFLINE_MODE?h("button",{style:{marginTop:12,width:"100%",padding:"12px",borderRadius:10,border:`1px solid ${c.danger}55`,background:"transparent",color:c.danger,fontWeight:600,fontSize:"13px",cursor:"pointer"},
          onClick:()=>{
            if(!confirm("Erase all grades and settings stored in this browser? This cannot be undone. Save a backup first if you want to keep them."))return;
            try{localStorage.removeItem(LOCAL_KEY);}catch(e){}
            students=[{id:"s1",name:"My Grades",grades:blankGrades()}];activeId="s1";
            settings={goalAvg:27,finalType:"internship",committeePoints:5,duration:"dur3",themeMode:"auto",seenAch:[]};
            dark=computeDark();saveDirty=false;render();showToast("All data on this device was erased","#37474f");
          }},"Erase data on this device")
          :h("button",{style:{marginTop:12,width:"100%",padding:"12px",minHeight:"44px",borderRadius:10,border:`1px solid ${c.danger}55`,background:"transparent",color:c.danger,fontWeight:600,fontSize:"13px",cursor:"pointer"},onClick:deleteCloudData},"Delete my cloud data and sign out")
      ),
      h("div",{style:{display:"flex",justifyContent:"center",gap:4,padding:"4px 0 8px"}},
        h("button",{style:{border:"none",background:"transparent",color:c.muted,fontSize:"13px",padding:"10px 12px",minHeight:"40px",borderRadius:10,cursor:"pointer",textDecoration:"underline",textUnderlineOffset:"3px"},onClick:()=>{activeView="privacy";render();window.scrollTo({top:0});}},"Privacy policy"),
        h("button",{style:{border:"none",background:"transparent",color:c.muted,fontSize:"13px",padding:"10px 12px",minHeight:"40px",borderRadius:10,cursor:"pointer",textDecoration:"underline",textUnderlineOffset:"3px"},onClick:()=>{activeView="terms";render();window.scrollTo({top:0});}},"Terms and conditions")
      )
    );

  // ═══ LEGAL PAGES ═══
  }else if(activeView==="privacy"||activeView==="terms"){
    mainContent=legalPage(activeView,c);
  }

  // ═══ MODALS ═══
  let modalEl=null;
  function makeSheet(title,sub,content){
    return h("div",{class:"modal-backdrop",style:{position:"fixed",inset:0,background:"rgba(0,0,0,0.55)",zIndex:50,display:"flex",alignItems:"flex-end"},onClick:()=>{modal=null;render();}},
      h("div",{style:{width:"100%",maxWidth:600,margin:"0 auto"},onClick:e=>e.stopPropagation()},
        h("div",{class:"modal-sheet",style:{background:c.card,borderRadius:"20px 20px 0 0",padding:"24px 24px calc(24px + env(safe-area-inset-bottom))"}},
          h("div",{style:{width:36,height:4,borderRadius:99,background:c.border,margin:"-8px auto 14px"}}),
          h("div",{style:{fontWeight:700,fontSize:"17px",color:c.text,marginBottom:sub?4:16}},title),
          sub?h("div",{style:{fontSize:"13px",color:c.muted,marginBottom:16}},sub):null,
          content
        )
      )
    );
  }
  if(modal==="addStudent"){
    let inp;const doAdd=()=>{const name=(inp?.value||"").trim()||"Student "+(students.length+1);const id="s"+Date.now();students.push({id,name,grades:blankGrades()});activeId=id;persist();modal=null;render();};
    modalEl=makeSheet(t("addStudent"),"Track grades for a separate student",h("div",{},inp=h("input",{type:"text",placeholder:"Name…",style:{width:"100%",padding:"12px 14px",border:`2px solid ${c.red}`,borderRadius:12,fontSize:"16px",outline:"none",marginBottom:12,background:c.inputBg,color:c.text},onKeydown:e=>{if(e.key==="Enter")doAdd();}}),h("div",{style:{display:"flex",gap:8}},h("button",{style:{flex:1,padding:12,background:c.card2,border:`1px solid ${c.border}`,borderRadius:12,cursor:"pointer",color:c.muted},onClick:()=>{modal=null;render();}},"Cancel"),h("button",{style:{flex:2,padding:12,background:c.btn,border:"none",borderRadius:10,cursor:"pointer",fontWeight:700,color:c.onBtn},onClick:doAdd},"Add"))));
    setTimeout(()=>inp&&inp.focus(),60);
  }else if(modal==="rename"){
    let inp;const doR=()=>{const name=(inp?.value||"").trim();if(!name){modal=null;render();return;}students=students.map(s=>s.id===activeId?{...s,name}:s);persist();modal=null;render();};
    modalEl=makeSheet(t("rename"),null,h("div",{},inp=h("input",{type:"text",value:modalData.val||"",style:{width:"100%",padding:"12px 14px",border:`2px solid ${c.red}`,borderRadius:12,fontSize:"16px",outline:"none",marginBottom:12,background:c.inputBg,color:c.text},onKeydown:e=>{if(e.key==="Enter")doR();}}),h("div",{style:{display:"flex",gap:8}},h("button",{style:{flex:1,padding:12,background:c.card2,border:`1px solid ${c.border}`,borderRadius:12,cursor:"pointer",color:c.muted},onClick:()=>{modal=null;render();}},"Cancel"),h("button",{style:{flex:2,padding:12,background:c.btn,border:"none",borderRadius:10,cursor:"pointer",fontWeight:700,color:c.onBtn},onClick:doR},"Save"))));
    setTimeout(()=>{if(inp){inp.focus();inp.select();}},60);
  }else if(modal==="deleteConfirm"){
    const target=students.find(s=>s.id===modalData.id);
    const name=target?.name||"";
    modalEl=h("div",{class:"modal-backdrop",style:{position:"fixed",inset:0,background:"rgba(0,0,0,0.55)",zIndex:50,display:"flex",alignItems:"center",justifyContent:"center",padding:16},onClick:()=>{modal=null;render();}},
      h("div",{class:"pop",style:{background:c.card,borderRadius:18,padding:24,width:"100%",maxWidth:340},onClick:e=>e.stopPropagation()},
        h("div",{style:{fontWeight:700,fontSize:"16px",color:c.text,marginBottom:8}},"Delete "+name+"?"),
        h("div",{style:{fontSize:"13px",color:c.muted,marginBottom:20}},"You'll have 5 seconds to undo."),
        h("div",{style:{display:"flex",gap:8}},
          h("button",{style:{flex:1,padding:12,background:c.card2,border:`1px solid ${c.border}`,borderRadius:12,cursor:"pointer",color:c.muted},onClick:()=>{modal=null;render();}},"Cancel"),
          h("button",{style:{flex:1,padding:12,background:"#c62828",border:"none",borderRadius:12,cursor:"pointer",color:"#fff",fontWeight:700},onClick:()=>{
            const idx=students.findIndex(s=>s.id===modalData.id);
            const removed=students[idx];
            students=students.filter(s=>s.id!==modalData.id);
            if(!students.length)students=[{id:"s1",name:"My Grades",grades:blankGrades()}];
            if(!students.find(s=>s.id===activeId))activeId=students[0].id;
            persist();modal=null;render();
            if(removed)showToast("Deleted "+removed.name,"#37474f",{label:"Undo",fn:()=>{
              students.splice(Math.min(idx,students.length),0,removed);
              activeId=removed.id;
              persist();render();
            }});
          }},"Delete")
        )
      )
    );
  }

  // ═══ TOAST (with optional Undo) ═══
  const toastEl=toast?h("div",{class:"toast-anim",style:{position:"fixed",bottom:"calc(76px + env(safe-area-inset-bottom))",left:"50%",transform:"translateX(-50%)",background:toast.color,color:"#fff",padding:"11px 18px",borderRadius:12,fontSize:"13px",fontWeight:700,zIndex:100,whiteSpace:"nowrap",boxShadow:"0 6px 20px rgba(0,0,0,0.3)",display:"flex",alignItems:"center",gap:12,maxWidth:"92vw"}},
    h("span",{style:{overflow:"hidden",textOverflow:"ellipsis"}},toast.msg),
    toast.action?h("button",{style:{background:"rgba(255,255,255,0.22)",border:"1px solid rgba(255,255,255,0.5)",color:"#fff",borderRadius:8,padding:"6px 14px",minHeight:"36px",fontWeight:800,fontSize:"12px",cursor:"pointer",flexShrink:0},
      onClick:()=>{const fn=toast.action.fn;toast=null;if(toastTimer)clearTimeout(toastTimer);fn();}
    },toast.action.label):null
  ):null;

  // ═══ PULL-TO-REFRESH INDICATOR ═══
  const ptrEl=h("div",{id:"ptr-ind",style:{position:"fixed",top:"calc(10px + env(safe-area-inset-top))",left:"50%",transform:"translate(-50%,-60px)",zIndex:60,width:36,height:36,borderRadius:"50%",background:c.card,boxShadow:"0 3px 12px rgba(0,0,0,0.25)",display:"flex",alignItems:"center",justifyContent:"center",transition:"transform 0.15s"}},
    h("div",{id:"ptr-spin",style:{width:18,height:18,border:`2.5px solid ${c.red}`,borderTopColor:"transparent",borderRadius:"50%"}})
  );

  // ═══ ASSEMBLE ═══
  const page=h("div",{style:{minHeight:"100dvh",background:c.bg,maxWidth:600,margin:"0 auto"}},
    header,netNotice,mainContent||h("div",{}),bottomNav,ptrEl,modalEl||h("span",{}),toastEl||h("span",{})
  );
  while(root.firstChild)root.removeChild(root.firstChild);
  root.appendChild(page);

  updateNetNotice();
  if(stats&&stats.avg>0)animateHeaderAvg(stats.avg);
}

// ═══ PULL-TO-REFRESH ══════════════════════════════════════════════════════
let ptrStartY=0, ptrDelta=0, ptrArmed=false, ptrBusy=false;
function ptrMove(d){
  const el=document.getElementById("ptr-ind");
  if(el)el.style.transform="translate(-50%,"+(d-60)+"px) rotate("+(d*3)+"deg)";
}
function ptrReset(){
  const el=document.getElementById("ptr-ind");
  if(el){el.style.transform="translate(-50%,-60px)";}
  const sp=document.getElementById("ptr-spin");
  if(sp)sp.style.animation="";
}
document.addEventListener("touchstart",e=>{
  if(window.scrollY<=0&&currentUser&&!modal&&!ptrBusy){ptrStartY=e.touches[0].clientY;ptrArmed=true;ptrDelta=0;}
  else ptrArmed=false;
},{passive:true});
document.addEventListener("touchmove",e=>{
  if(!ptrArmed||ptrBusy)return;
  const d=e.touches[0].clientY-ptrStartY;
  if(d>12&&window.scrollY<=0){
    ptrDelta=Math.min(d*0.45,80);
    ptrMove(ptrDelta);
    if(d>30&&e.cancelable)e.preventDefault();
  }
},{passive:false});
document.addEventListener("touchend",async()=>{
  if(!ptrArmed)return;
  ptrArmed=false;
  if(ptrDelta>=58&&!ptrBusy){
    ptrBusy=true;
    const sp=document.getElementById("ptr-spin");
    if(sp)sp.style.animation="spin 0.7s linear infinite";
    ptrMove(70);
    await flushSave();
    const ok=await cloudLoad();
    ensureStudents();
    render();
    ptrReset();
    ptrBusy=false;
    if(OFFLINE_MODE)showToast("Saved on this device","#37474f");
    else if(ok&&!saveDirty)showToast("Up to date","#2e7d32");
    else showToast(navigator.onLine?"Couldn't sync. Try again in a moment":"You're offline. Changes are saved on this device","#37474f");
  }else{
    ptrReset();
  }
  ptrDelta=0;
},{passive:true});

// ═══ AUTH SCREENS ═════════════════════════════════════════════════════════
let authView="login";   // login | signup | reset | verify | newpass
let authLoading=false, authError="", authMsg="", authLegal=null;
let authVals={};   // what the user typed, kept across redraws

function renderAuth(){
  const root=document.getElementById("root");
  const c=C();
  applyThemeVars(c);
  if(authLegal){
    const page=h("div",{style:{minHeight:"100dvh",background:c.bg,maxWidth:600,margin:"0 auto"}},
      legalPage(authLegal,c,()=>{authLegal=null;renderAuth();window.scrollTo({top:0});}));
    root.replaceChildren(page);return;
  }
  const go=v=>{authView=v;authError="";authMsg="";authVals={email:authVals.email||""};renderAuth();};
  const field=(type,id,label,auto,ph)=>h("label",{style:{display:"block",marginBottom:"14px"}},
    h("div",{style:{fontSize:"13px",fontWeight:500,color:c.text,marginBottom:"6px"}},label),
    h("input",{type,id,autocomplete:auto,placeholder:ph||"",required:true,value:authVals[type==="email"?"email":id]||"",
      onInput:e=>{authVals[type==="email"?"email":id]=e.target.value;},
      style:{width:"100%",height:"48px",padding:"0 14px",border:`1px solid ${c.border}`,borderRadius:10,fontSize:"16px",outline:"none",background:c.card,color:c.text,fontFamily:"inherit"}}));
  const primary=label=>h("button",{type:"submit",disabled:authLoading,
    style:{width:"100%",height:"48px",borderRadius:10,border:"none",background:c.btn,color:c.onBtn,fontSize:"16px",fontWeight:700,cursor:authLoading?"default":"pointer",opacity:authLoading?0.6:1,marginTop:"4px"}},label);
  const link=(label,fn,extra)=>h("button",{type:"button",onClick:fn,
    style:Object.assign({border:"none",background:"transparent",color:c.muted,fontSize:"14px",padding:"10px 8px",minHeight:"40px",borderRadius:10,cursor:"pointer"},extra||{})},label);
  const inlineLink=(label,kind)=>h("button",{type:"button",onClick:()=>{authLegal=kind;renderAuth();window.scrollTo({top:0});},
    style:{border:"none",background:"transparent",color:c.text,padding:"11px 0",margin:"-11px 0",minHeight:"40px",display:"inline-block",font:"inherit",textDecoration:"underline",textUnderlineOffset:"3px",cursor:"pointer",verticalAlign:"baseline"}},label);
  // read from authVals (kept up to date while typing), never from the DOM after a redraw
  const val=id=>authVals[id==="a-email"?"email":id]||"";
  const form=(onSubmit,...kids)=>h("form",{noValidate:true,onSubmit:async e=>{
      e.preventDefault();if(authLoading)return;
      // capture anything a password manager filled in without firing input events
      e.target.querySelectorAll("input").forEach(i=>{authVals[i.type==="email"?"email":i.id]=i.value;});
      await onSubmit();}},...kids);
  const run=async(fn)=>{authLoading=true;authError="";renderAuth();try{await fn();}catch(err){authError=friendlyAuthError(err);}authLoading=false;renderAuth();};

  let title="",sub="",body;
  if(authView==="verify"){
    title="Check your email";
    sub="We sent a confirmation link to your Sapienza email. Open it on this device to activate your account. It can take a minute to arrive, so check your spam folder too.";
    body=h("div",{},h("button",{type:"button",onClick:()=>go("login"),style:{width:"100%",height:"48px",borderRadius:10,border:`1px solid ${c.border}`,background:"transparent",color:c.text,fontSize:"15px",fontWeight:600,cursor:"pointer"}},"Back to log in"));
  }else if(authView==="reset"){
    title="Reset your password";sub="We'll email you a link to choose a new one.";
    body=form(()=>run(async()=>{
        const email=val("a-email");
        if(!email.includes("@")){authError="Enter your email address.";return;}
        const {error}=await resetPassword(email);
        if(error){authError=friendlyAuthError(error);return;}
        authView="login";authMsg="If an account exists for that email, a reset link is on its way.";
      }),
      field("email","a-email","University email","email","matricola@"+ALLOWED_DOMAIN),
      primary(authLoading?"Sending…":"Send reset link"),
      h("div",{style:{textAlign:"center",marginTop:"8px"}},link("Back to log in",()=>go("login"))));
  }else if(authView==="newpass"){
    title="Choose a new password";sub="At least 8 characters.";
    body=form(()=>run(async()=>{
        const p1=val("a-new"),p2=val("a-new2");
        if(p1.length<8){authError="Use at least 8 characters.";return;}
        if(p1!==p2){authError="The two passwords don't match.";return;}
        const {error}=await sb.auth.updateUser({password:p1});
        if(error){authError=friendlyAuthError(error);return;}
        recoveryMode=false;authVals={};
        history.replaceState(null,"",appURL());
        const {data:{session}}=await sb.auth.getSession();
        if(session){await bootWithSession(session);return;}
        authView="login";authMsg="Password updated. Log in with your new password.";
      }),
      field("password","a-new","New password","new-password"),
      field("password","a-new2","Repeat new password","new-password"),
      primary(authLoading?"Saving…":"Save new password"));
  }else if(authView==="signup"){
    title="Create your account";sub="For Sapienza ACSAI students. Use your @"+ALLOWED_DOMAIN+" email.";
    body=form(()=>run(async()=>{
        const email=val("a-email"),p1=val("a-pass"),p2=val("a-pass2");
        if(p1.length<8){authError="Use at least 8 characters for your password.";return;}
        if(p1!==p2){authError="The two passwords don't match.";return;}
        const {data,error}=await signUp(email,p1);
        if(error){authError=friendlyAuthError(error);return;}
        // Supabase hides whether an email is already taken: an existing user comes back with no identities
        if(data&&data.user&&Array.isArray(data.user.identities)&&data.user.identities.length===0){
          authError="An account with this email already exists. Try logging in.";return;}
        authVals={};authView="verify";
      }),
      field("email","a-email","University email","email","matricola@"+ALLOWED_DOMAIN),
      field("password","a-pass","Password","new-password","At least 8 characters"),
      field("password","a-pass2","Repeat password","new-password"),
      h("p",{style:{fontSize:"13px",lineHeight:1.5,color:c.muted,margin:"0 0 14px"}},
        "By creating an account you agree to the ",inlineLink("Terms and conditions","terms")," and the ",inlineLink("Privacy policy","privacy"),"."),
      primary(authLoading?"Creating account…":"Create account"),
      h("div",{style:{textAlign:"center",marginTop:"8px"}},link("I already have an account",()=>go("login"))));
  }else{
    title="Log in";sub="Track your ACSAI grades and projected final mark.";
    body=form(()=>run(async()=>{
        const {error}=await signIn(val("a-email"),val("a-pass"));
        if(error){authError=friendlyAuthError(error);return;}
        authVals={};   // success: the SIGNED_IN event opens the app
      }),
      field("email","a-email","University email","username","matricola@"+ALLOWED_DOMAIN),
      field("password","a-pass","Password","current-password"),
      primary(authLoading?"Logging in…":"Log in"),
      h("div",{style:{display:"flex",justifyContent:"space-between",marginTop:"8px"}},
        link("Forgot password?",()=>go("reset"),{paddingLeft:0}),
        link("Create account",()=>go("signup"),{paddingRight:0,color:c.red,fontWeight:600})));
  }

  const notice=(txt,ok)=>h("div",{role:ok?"status":"alert",style:{padding:"12px 14px",borderRadius:10,marginBottom:"16px",fontSize:"14px",lineHeight:1.45,
    background:ok?c.okBg:c.dangerBg,color:ok?c.ok:c.danger}},txt);

  const page=h("div",{style:{minHeight:"100dvh",background:c.bg,display:"flex",flexDirection:"column",alignItems:"center",padding:"calc(48px + env(safe-area-inset-top)) 20px calc(24px + env(safe-area-inset-bottom))"}},
    h("div",{style:{width:"100%",maxWidth:"380px",flex:1}},
      h("div",{style:{display:"flex",alignItems:"center",gap:"10px",marginBottom:"40px"}},
        h("div",{style:{width:"32px",height:"32px",borderRadius:8,background:c.shell,color:"#fff",display:"flex",alignItems:"center",justifyContent:"center",fontWeight:700,fontSize:"16px"}},"A"),
        h("div",{style:{fontSize:"15px",fontWeight:600,color:c.text}},"ACSAI Grade Tracker")),
      h("h1",{class:"display",style:{fontSize:"28px",fontWeight:600,color:c.text,margin:"0 0 6px"}},title),
      h("p",{style:{fontSize:"15px",lineHeight:1.5,color:c.muted,margin:"0 0 28px"}},sub),
      (!navigator.onLine&&!authError)?notice("You're offline. Connect to the internet to log in.",false):null,
      authError?notice(authError,false):null,
      authMsg?notice(authMsg,true):null,
      body),
    h("div",{style:{display:"flex",gap:"4px",marginTop:"32px",fontSize:"13px"}},
      link("Privacy policy",()=>{authLegal="privacy";renderAuth();window.scrollTo({top:0});},{fontSize:"13px"}),
      link("Terms and conditions",()=>{authLegal="terms";renderAuth();window.scrollTo({top:0});},{fontSize:"13px"})),
    h("p",{style:{fontSize:"12px",color:c.muted,margin:"4px 0 0",textAlign:"center"}},"Unofficial tool. Not affiliated with Sapienza University of Rome.")
  );
  root.replaceChildren(page);
  if(authView!=="verify"){const f=document.getElementById(authView==="newpass"?"a-new":"a-email");if(f&&!authLoading&&!f.value&&window.innerWidth>700)f.focus();}
}

// ═══ STARTUP ══════════════════════════════════════════════════════════════
// Shown only when there is nothing saved on this phone to fall back on.
let downRetryTimer=null;
function showDownScreen(kind,retry){
  clearTimeout(downRetryTimer);
  const c=C();applyThemeVars(c);
  const offline=kind==="offline"||!navigator.onLine;
  const copy=kind==="broken"
    ?{h:"The app didn't load properly",p:"Part of the page failed to download. Reloading usually fixes it.",auto:""}
    :offline
      ?{h:"You're offline",p:"Connect to the internet to load your grades. After that, this phone keeps a copy so the app opens even without a connection.",auto:"The app will load as soon as you're back online."}
      :{h:"Can't reach the grades server",p:"This is usually brief. Your grades are stored safely and nothing is lost.",auto:"Retrying automatically every 30 seconds."};
  const doRetry=()=>{if(retry)retry();else location.reload();};
  document.getElementById("root").replaceChildren(h("div",{style:{minHeight:"100dvh",background:c.bg}},
    h("header",{style:{background:c.shell,color:c.onShell,padding:"calc(18px + env(safe-area-inset-top)) 20px 0"}},
      h("div",{style:{display:"flex",alignItems:"center",gap:"10px",fontSize:"20px",fontWeight:700,paddingBottom:"18px"}},
        h("span",{"aria-hidden":"true",style:{width:"28px",height:"28px",borderRadius:7,background:"#FFFFFF",color:c.shell,display:"flex",alignItems:"center",justifyContent:"center",fontSize:"15px",fontWeight:800}},"A"),"ACSAI Grades"),
      h("div",{"aria-hidden":"true",style:{height:"6px",margin:"0 -20px",background:"rgba(255,255,255,0.24)"}})),
    h("main",{role:"alert",style:{maxWidth:"560px",margin:"0 auto",padding:"44px 20px"}},
      h("h1",{style:{fontSize:"28px",lineHeight:1.15,fontWeight:700,margin:"0 0 12px",color:c.text}},copy.h),
      h("p",{style:{fontSize:"17px",lineHeight:1.5,color:c.muted,margin:0,maxWidth:"44ch"}},copy.p),
      h("button",{onClick:doRetry,style:{marginTop:"28px",minHeight:"48px",padding:"0 20px",borderRadius:10,border:"none",background:c.btn,color:c.onBtn,fontSize:"16px",fontWeight:700,cursor:"pointer"}},kind==="broken"?"Reload":"Try again"),
      copy.auto?h("p",{style:{fontSize:"14px",color:c.muted,margin:"14px 0 0"}},copy.auto):null)));
  if(kind!=="broken"){
    if(offline)window.addEventListener("online",doRetry,{once:true});
    else downRetryTimer=setTimeout(doRetry,30000);
  }
}


async function bootWithSession(session){
  clearTimeout(downRetryTimer);
  currentUser=session.user;
  if(OFFLINE_MODE){
    await cloudLoad();ensureStudents();dark=computeDark();setSyncUI("saved");render();return;
  }
  // 1) show the copy on this device straight away
  const cache=readCache();
  if(cache){applyData(cache);localUpdatedAt=cache.updated_at||null;ensureStudents();dark=computeDark();render();setSyncUI(cache.dirty?"pending":"saving");}
  // 2) then check the cloud
  const {row,error}=await fetchCloud();
  if(error){
    if(!cache){currentUser=null;showDownScreen(navigator.onLine?"server":"offline",()=>bootWithSession(session));return;}
    if(cache.dirty){saveDirty=true;flushSave();}else setSyncUI("error");
    return;
  }
  if(!row){                                       // first time: create the cloud copy
    ensureStudents();localUpdatedAt=localUpdatedAt||new Date().toISOString();
    saveDirty=true;writeCache(true);await flushSave();
  }else if(cache&&cache.dirty&&newer(cache.updated_at,row.updated_at)){
    saveDirty=true;flushSave();                   // edits made on this device win
  }else{
    applyRow(row);ensureStudents();localUpdatedAt=row.updated_at;writeCache(false);setSyncUI("saved");
  }
  dark=computeDark();render();
}

document.addEventListener("visibilitychange",async()=>{
  if(document.visibilityState==="hidden"){if(saveDirty)flushSave();return;}
  if(currentUser&&!ptrBusy){
    const before=JSON.stringify(students);
    const ok=await cloudLoad();
    if(ok&&JSON.stringify(students)!==before){ensureStudents();render();}
  }
});
window.addEventListener("pagehide",()=>{if(saveDirty)flushSave();});
window.addEventListener("online",async()=>{
  if(!currentUser||OFFLINE_MODE)return;
  retryMs=3000;
  if(saveDirty){flushSave();return;}
  const before=JSON.stringify(students);
  if(await cloudLoad()&&JSON.stringify(students)!==before){ensureStudents();render();}
});
window.addEventListener("offline",()=>{if(saveDirty)setSyncUI("error");else updateNetNotice();if(!currentUser)renderAuth();});
window.addEventListener("online",()=>{if(!currentUser&&!OFFLINE_MODE&&sb)renderAuth();});

(async()=>{
  const mc=document.createElement("meta");mc.name="theme-color";mc.content=C().shell;document.head.appendChild(mc);
  dark=computeDark();
  const c=C();
  document.getElementById("root").replaceChildren(h("div",{style:{minHeight:"100dvh",display:"flex",alignItems:"center",justifyContent:"center",background:c.bg}},
    h("div",{"aria-label":"Loading",style:{width:"28px",height:"28px",border:`2.5px solid ${c.border}`,borderTopColor:c.red,borderRadius:"50%",animation:"spin 0.8s linear infinite"}})));

  if("serviceWorker" in navigator&&(location.protocol==="https:"||location.hostname==="localhost")){
    navigator.serviceWorker.register("/sw.js").catch(()=>{});
  }
  if(OFFLINE_MODE){await bootWithSession({user:{id:"offline",email:"offline mode (this device only)"}});return;}

  try{initSupabase();}catch(e){showDownScreen("broken");return;}
  recoveryMode=/type=recovery/.test(location.hash);

  sb.auth.onAuthStateChange((event,session)=>{
    // Supabase advises against awaiting inside this callback, so defer the work
    setTimeout(async()=>{
      if(event==="PASSWORD_RECOVERY"){recoveryMode=true;authView="newpass";authError="";authMsg="";renderAuth();return;}
      if(recoveryMode)return;
      if(event==="SIGNED_IN"&&session&&!currentUser){await bootWithSession(session);}
      else if(event==="SIGNED_OUT"){
        currentUser=null;students=[];activeId="";saveDirty=false;localUpdatedAt=null;
        if(saveTimer)clearTimeout(saveTimer);
        activeView="grades";authView="login";renderAuth();
      }
    },0);
  });

  const {data:{session}}=await sb.auth.getSession();
  if(recoveryMode){authView="newpass";renderAuth();return;}
  if(session){if(!currentUser)await bootWithSession(session);}
  else renderAuth();
})();
