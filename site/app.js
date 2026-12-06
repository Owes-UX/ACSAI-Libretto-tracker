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

// Grades are set in plain text colour: size and weight carry the hierarchy, not a
// colour per band. The one exception is 30 e lode, which gets the gold honours colour.
function gradeColor(g){const n=parseInt(g)||0;const c=C();
  if(n>=31)return c.goldText;if(n>=18)return c.text;return c.muted;}
function gradeLabel(g){const n=parseInt(g)||0;return n>=31?"30 e lode":n>=18?String(n):"-";}
// Digits get tabular (equal) widths so stacked or changing numbers don't shift, but the
// decimal point keeps its normal width: this font's tabular point is as wide as a digit.
function numParts(str){
  return String(str).split(/(\d+)/).filter(Boolean).map(p=>/^\d+$/.test(p)?h("span",{class:"tnum"},p):p);
}
const reduceMotion=()=>!!(window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches);

// ═══ CONFETTI ═════════════════════════════════════════════════════════════
// Reserved for the rarest moments only (finishing a whole year, or every exam).
// Everyday actions, including entering a 30, get no celebration at all.
function confetti(count){
  if(reduceMotion())return;
  count=count||60;
  const dpr=Math.min(2,window.devicePixelRatio||1);
  const cv=document.createElement("canvas");
  cv.setAttribute("aria-hidden","true");
  cv.style.cssText="position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:300;";
  cv.width=innerWidth*dpr;cv.height=innerHeight*dpr;
  document.body.appendChild(cv);
  const ctx=cv.getContext("2d");ctx.scale(dpr,dpr);
  const colors=dark?["#FF8A7D","#C2605A","#F2C55C","#EDEFF3"]:["#8E1F2B","#B4464F","#A27F00","#D9B54A","#C9CDD4"];
  const ps=Array.from({length:count},()=>({
    x:innerWidth*(0.15+Math.random()*0.7), y:-12-Math.random()*innerHeight*0.25,
    vx:(Math.random()-0.5)*2.2, vy:2+Math.random()*2.6,
    w:4+Math.random()*4, hgt:2.5+Math.random()*3,
    rot:Math.random()*Math.PI*2, vr:(Math.random()-0.5)*0.22,
    col:colors[(Math.random()*colors.length)|0]
  }));
  let frames=0;const total=96;
  (function tick(){
    ctx.clearRect(0,0,innerWidth,innerHeight);
    const fade=frames>total-24?(total-frames)/24:1;
    ps.forEach(p=>{
      p.x+=p.vx;p.y+=p.vy;p.vy+=0.035;p.rot+=p.vr;
      ctx.save();ctx.globalAlpha=fade;ctx.translate(p.x,p.y);ctx.rotate(p.rot);
      ctx.fillStyle=p.col;ctx.fillRect(-p.w/2,-p.hgt/2,p.w,p.hgt);ctx.restore();
    });
    if(++frames<total)requestAnimationFrame(tick);else cv.remove();
  })();
}

// ═══ ACHIEVEMENTS ═════════════════════════════════════════════════════════
// Every achievement is a real academic milestone computed from the student's own
// record, with its progress shown, so a locked one says exactly what is left.
const ACH_ICONS={
  flag:'<path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/>',
  layers:'<path d="M12 3 3 8l9 5 9-5-9-5z"/><path d="m3 13 9 5 9-5"/>',
  layers2:'<path d="M12 2.5 3 7.5l9 5 9-5-9-5z"/><path d="m3 12 9 5 9-5"/><path d="m3 16.5 9 5 9-5"/>',
  half:'<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" stroke="none"/>',
  award:'<circle cx="12" cy="9" r="6"/><path d="m8.6 13.9-1.6 7.1 5-2.9 5 2.9-1.6-7.1"/>',
  star:'<path d="M12 3.2l2.6 5.4 5.9.8-4.3 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8-4.3-4.1 5.9-.8z"/>',
  calendar:'<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/><path d="m9 15 2 2 4-4"/>',
  book:'<path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20"/><path d="m9 9.5 2 2 4-4"/>',
  trend:'<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  cap:'<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11.2V16c0 1.6 2.7 3 6 3s6-1.4 6-3v-4.8"/><path d="M22 9v6"/>'
};
function achIcon(name,col){
  const s=document.createElementNS("http://www.w3.org/2000/svg","svg");
  s.setAttribute("viewBox","0 0 24 24");s.setAttribute("width","22");s.setAttribute("height","22");
  s.setAttribute("fill","none");s.setAttribute("stroke","currentColor");s.setAttribute("stroke-width","1.8");
  s.setAttribute("stroke-linecap","round");s.setAttribute("stroke-linejoin","round");s.setAttribute("aria-hidden","true");
  s.style.color=col;s.style.display="block";
  s.innerHTML=ACH_ICONS[name]||ACH_ICONS.star;return s;
}
function computeAchievements(cur){
  const it=lang==="it";
  const st=calcStats(cur.grades);
  const laude=SUBJECTS.filter(s=>{const g=cur.grades[s.id];return g?.passed&&(parseInt(g.grade)||0)>=31;}).length;
  const count=list=>[list.filter(s=>cur.grades[s.id]?.passed).length,list.length];
  const yr=y=>count(SUBJECTS.filter(s=>s.year===y));
  const semBest=[[1,1],[1,2],[2,1],[2,2],[3,1],[3,2]]
    .map(([y,se])=>count(SUBJECTS.filter(s=>s.year===y&&s.sem===se)))
    .reduce((b,x)=>x[0]/x[1]>b[0]/b[1]?x:b,[0,1]);
  const half=TOTAL_CFU/2;
  const mk=(id,icon,name,desc,have,need,unit,major)=>({id,icon,name,desc,have:Math.min(have,need),need,ok:have>=need,unit,major:!!major,frac:Math.min(1,have/need)});
  const [y1,y1t]=yr(1),[y2,y2t]=yr(2),[y3,y3t]=yr(3);
  const list=[
    mk("first","flag",   it?"Primo esame":"First exam",            it?"Supera il tuo primo esame":"Pass your first exam",                st.passed,1,"exam"),
    mk("cfu30","layers", it?"30 crediti":"30 credits",            it?"Ottieni 30 CFU":"Earn 30 CFU",                                    st.earnedCFU,30,"cfu"),
    mk("cfu60","layers2",it?"60 crediti":"60 credits",            it?"Un anno intero di CFU":"A full year's worth of CFU",             st.earnedCFU,60,"cfu"),
    mk("half","half",    it?"A metà strada":"Halfway",            it?"Ottieni metà dei "+TOTAL_CFU+" CFU":"Earn half of the "+TOTAL_CFU+" CFU", st.earnedCFU,half,"cfu"),
    mk("laude1","award", it?"Primo 30 e lode":"First 30 e lode",  it?"Ottieni un 30 e lode":"Earn a 30 e lode",                         laude,1,"lode"),
    mk("laude3","star",  it?"Tre 30 e lode":"Three 30 e lode",    it?"Vale il bonus lodi (+1) alla laurea":"Counts for the +1 honours bonus at graduation", laude,3,"lode"),
    mk("sem","calendar", it?"Semestre completo":"Full semester",  it?"Supera tutti gli esami di un semestre":"Pass every exam in one semester", semBest[0],semBest[1],"exam"),
    mk("y1","book",      it?"Primo anno completo":"Year 1 complete",  it?"Supera tutti gli esami del primo anno":"Pass every Year 1 exam",  y1,y1t,"exam",true),
    mk("y2","book",      it?"Secondo anno completo":"Year 2 complete",it?"Supera tutti gli esami del secondo anno":"Pass every Year 2 exam",y2,y2t,"exam",true),
    mk("y3","book",      it?"Terzo anno completo":"Year 3 complete",  it?"Supera tutti gli esami del terzo anno":"Pass every Year 3 exam",  y3,y3t,"exam",true),
    {id:"avg27",icon:"trend",name:it?"Media 27 o più":"Average 27+",desc:it?"Vale il bonus media (+1) alla laurea":"Counts for the +1 average bonus at graduation",
      have:st.avg,need:27,unit:"avg",major:false,ok:st.passed>0&&st.avg>=27,frac:st.passed>0?Math.max(0,Math.min(1,(st.avg-18)/9)):0},
    mk("grad","cap",     it?"Tutti gli esami":"Every exam passed", it?"Supera tutti i "+SUBJECTS.length+" esami":"Pass all "+SUBJECTS.length+" exams", st.passed,st.total,"exam",true),
  ];
  return list;
}
// Progress-forward copy for a milestone that is not reached yet
function achToGo(a){
  const it=lang==="it";
  if(a.unit==="avg"){
    if(a.have<=0)return it?"Supera un esame per iniziare":"Pass an exam to start";
    return it?"Media attuale "+a.have.toFixed(2):"Your average is "+a.have.toFixed(2)+" now";
  }
  const n=Math.ceil(a.need-a.have);
  if(a.unit==="cfu")return it?"Mancano "+n+" CFU":n+" CFU to go";
  if(a.unit==="lode")return it?"Ancora "+n+(n===1?" lode":" lodi"):n+" more 30 e lode";
  return it?"Ancora "+n+(n===1?" esame":" esami"):n+(n===1?" more exam":" more exams");
}
function checkCelebrations(){
  const cur=getCurrent();if(!cur)return;
  const ach=computeAchievements(cur);
  if(!settings.seenAch)settings.seenAch=[];
  const fresh=ach.filter(a=>a.ok&&settings.seenAch.indexOf(a.id)===-1);
  if(!fresh.length)return;
  fresh.forEach(a=>settings.seenAch.push(a.id));
  persist();
  // A whole year or the whole degree earns a short burst; anything smaller is a quiet note.
  const big=fresh.find(a=>a.major);
  if(big)confetti(60);
  if(navigator.vibrate)navigator.vibrate(big?[30,50,30]:15);
  showToast(t("achEarned",{n:(big||fresh[fresh.length-1]).name}),null,null,"ach");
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
    laudeBonus:"Honors bonus (+1)",laudeBonusReq:"Need {n} more 30 e lode for this bonus",laudeBonusOk:"You qualify for the honors bonus",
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
    markPassed:"Mark passed",nextUp:"Next up",showAllAch:"Show all {n}",showFewer:"Show fewer",
    weightedAvgLine:"Weighted average",projectedOf:"projected final",
    goalAbove:"{d} above your {g} goal",goalBelow:"{d} below your {g} goal",goalOn:"Right on your {g} goal",
    yearAvgLine:"Year average {a} · {e} of {t} CFU",yearNoneLine:"{e} of {t} CFU · no exams passed yet",
    achEarned:"Achievement earned: {n}",achCount:"{a} of {b}",
    needAvgRest:"Need {a} average in the remaining exams",goalOutOfReach:"Out of reach with the exams left",
    goalMeans:"About {g}/110 at graduation if you reach it",goalLine:"Goal {g}",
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
    markPassed:"Segna superato",nextUp:"Prossimi",showAllAch:"Mostra tutti ({n})",showFewer:"Mostra meno",
    weightedAvgLine:"Media pesata",projectedOf:"voto finale previsto",
    goalAbove:"{d} sopra l'obiettivo di {g}",goalBelow:"{d} sotto l'obiettivo di {g}",goalOn:"In linea con l'obiettivo di {g}",
    yearAvgLine:"Media anno {a} · {e} di {t} CFU",yearNoneLine:"{e} di {t} CFU · nessun esame superato",
    achEarned:"Traguardo raggiunto: {n}",achCount:"{a} di {b}",
    needAvgRest:"Serve una media di {a} negli esami rimanenti",goalOutOfReach:"Non raggiungibile con gli esami rimasti",
    goalMeans:"Circa {g}/110 alla laurea se lo raggiungi",goalLine:"Obiettivo {g}",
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
let lastAvgShown=0, avgShownNow=0, avgRaf=0;
let achShowAll=false;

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
  // Sapienza-red shell on a cool neutral ground. Every text colour here passes 4.5:1 on its surface.
  // Depth comes from tone (bg < card < raised), not from borders and drop shadows.
  // Red is used two ways: a deep red for the one large surface (the header) and the
  // red accent for small, high-intent things only (primary button, active tab, chart line).
  return dark?{
    red:"#FF8A7D",shell:"#5C1520",onShell:"#FFFFFF",onShellSoft:"rgba(255,255,255,0.86)",
    bg:"#0E1014",card:"#171A21",card2:"#1F232B",raised:"#2A2F3A",track:"rgba(255,255,255,0.07)",
    text:"#EDEFF3",muted:"#A3ABB8",border:"rgba(255,255,255,0.09)",
    shadow:"none",inputBg:"#12151B",navBg:"#14171D",
    gold:"#F2C55C",goldText:"#F2C55C",ok:"#7BD892",okBg:"rgba(123,216,146,0.13)",
    danger:"#FF9A90",dangerBg:"rgba(255,154,144,0.12)",sel:"rgba(255,138,125,0.32)",btn:"#FF8A7D",onBtn:"#15171A",
    ramp:["#FF8A7D","#C2605A","#7E4441"],rampPend:"#3A3F49",
    toastBg:"#E9EBEF",toastText:"#15171A",thumbShadow:"none"
  }:{
    red:"#8E1F2B",shell:"#8E1F2B",onShell:"#FFFFFF",onShellSoft:"rgba(255,255,255,0.88)",
    bg:"#EDEFF2",card:"#FFFFFF",card2:"#F3F4F6",raised:"#FFFFFF",track:"rgba(20,25,35,0.06)",
    text:"#15171A",muted:"#565D69",border:"rgba(20,25,35,0.10)",
    shadow:"none",inputBg:"#F7F8FA",navBg:"#FFFFFF",
    gold:"#A27F00",goldText:"#755B00",ok:"#1F6B2E",okBg:"#E6F2E8",
    danger:"#B3261E",dangerBg:"#FCEDEC",sel:"rgba(142,31,43,0.18)",btn:"#8E1F2B",onBtn:"#FFFFFF",
    ramp:["#8E1F2B","#C25A64","#E6AFB4"],rampPend:"#D5D8DE",
    toastBg:"#1C1F25",toastText:"#FFFFFF",thumbShadow:"0 1px 2px rgba(20,25,35,0.12)"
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
function showToast(msg,color,action,kind){
  if(toastTimer)clearTimeout(toastTimer);
  toast={msg,color,action,kind};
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
// ═══ SPRING SETTLE FOR THE YEAR SLIDER ════════════════════════════════════
// A damped spring (damping ratio 0.86, so it overshoots by well under 1%) sampled into a
// CSS linear() curve. v0 is the release speed in "distances per second", so a fast flick
// leaves the finger at the same speed it was moving instead of restarting from rest.
const SUPPORTS_LINEAR_EASING=typeof CSS!=="undefined"&&!!CSS.supports&&CSS.supports("transition-timing-function","linear(0, 1)");
function springCurve(v0){
  const w0=2*Math.PI/0.45, z=0.86, wd=w0*Math.sqrt(1-z*z);
  const B=(z*w0-v0)/wd;                       // x(t)=e^(-z*w0*t)*(cos(wd*t)+B*sin(wd*t)), x(0)=1, x'(0)=-v0
  const T=Math.min(0.7,Math.max(0.28,Math.log(Math.sqrt(1+B*B)/0.0015)/(z*w0)));
  const N=36,pts=[];
  for(let i=0;i<=N;i++){const tt=T*i/N;const x=Math.exp(-z*w0*tt)*(Math.cos(wd*tt)+B*Math.sin(wd*tt));pts.push(i===N?"1":(1-x).toFixed(4));}
  return{easing:`linear(${pts.join(", ")})`,ms:Math.round(T*1000)};
}

// Interruptible: a new change starts from whatever value is on screen right now,
// so quick edits never queue up or jump. Tabular figures keep the digits from shifting.
function animateHeaderAvg(target){
  const el=document.getElementById("hdr-avg");
  if(!el)return;
  cancelAnimationFrame(avgRaf);
  const from=lastAvgShown===0?0:avgShownNow, to=target;
  lastAvgShown=to;
  if(from===0||Math.abs(to-from)<0.005||reduceMotion()){avgShownNow=to;el.replaceChildren(...numParts(to.toFixed(2)));return;}
  const t0=performance.now();
  (function step(now){
    const live=document.getElementById("hdr-avg");if(!live)return;
    const p=Math.min(1,(now-t0)/420);
    const e=1-Math.pow(1-p,3);
    avgShownNow=from+(to-from)*e;
    live.replaceChildren(...numParts(avgShownNow.toFixed(2)));
    if(p<1)avgRaf=requestAnimationFrame(step);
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
  if(points.length<2)return{el:h("div",{style:{fontSize:"13px",color:c.muted,textAlign:"center",padding:"22px 0"}},"Pass at least 2 exams to see the trend"),points:[]};
  // The running average is drawn against the goal line, so the number always has a reference.
  const goal=settings.goalAvg||27;
  const W=320,H=150,PADL=28,PADR=14,PADT=22,PADB=14;
  const vals=points.map(p=>p.avg).concat([goal]);
  const minV=Math.max(17,Math.floor(Math.min(...vals))-1);
  const maxV=Math.min(31,Math.ceil(Math.max(...vals))+1);
  const xScale=i=>(PADL+(i/(points.length-1))*(W-PADL-PADR));
  const yScale=v=>(H-PADB-((v-minV)/(maxV-minV))*(H-PADT-PADB));
  const svgNS="http://www.w3.org/2000/svg";
  const mk=(tag,attrs)=>{const e=document.createElementNS(svgNS,tag);Object.entries(attrs).forEach(([k,v])=>e.setAttribute(k,v));return e;};
  const svg=mk("svg",{viewBox:`0 0 ${W} ${H}`,role:"img","aria-label":"Running weighted average after each exam, compared with your goal of "+goal});
  svg.setAttribute("style","width:100%;height:auto;display:block;");
  const grid=dark?"rgba(255,255,255,0.08)":"rgba(20,25,35,0.08)";
  const step=(maxV-minV)>8?3:2;
  for(let v=Math.ceil(minV/step)*step;v<=maxV;v+=step){
    const y=yScale(v);
    svg.appendChild(mk("line",{x1:PADL,x2:W-PADR,y1:y,y2:y,stroke:grid,"stroke-width":"1"}));
    const lbl=mk("text",{x:PADL-6,y:y+4,"text-anchor":"end","font-size":"11",fill:c.muted});lbl.textContent=v;svg.appendChild(lbl);
  }
  // goal reference line
  const gy=yScale(goal);
  svg.appendChild(mk("line",{x1:PADL,x2:W-PADR,y1:gy,y2:gy,stroke:c.muted,"stroke-width":"1.25","stroke-dasharray":"4 4"}));
  // (the goal is named in a legend under the chart: the average usually runs close to
  // the goal line, so a label inside the plot would sit on top of the data)
  const d=points.map((p,i)=>(i===0?"M":"L")+xScale(i).toFixed(1)+","+yScale(p.avg).toFixed(1)).join(" ");
  svg.appendChild(mk("path",{d:d+" L"+xScale(points.length-1)+","+(H-PADB)+" L"+xScale(0)+","+(H-PADB)+" Z",fill:dark?"rgba(255,138,125,0.10)":"rgba(142,31,43,0.06)"}));
  svg.appendChild(mk("path",{d,fill:"none",stroke:c.red,"stroke-width":"2.25","stroke-linejoin":"round","stroke-linecap":"round"}));
  points.forEach((p,i)=>{
    const cx=xScale(i),cy=yScale(p.avg);
    const sel=(trendSel===i);
    svg.appendChild(mk("circle",{cx,cy,r:sel?"5.5":"3.5",fill:sel?c.red:c.card,stroke:c.red,"stroke-width":"1.75"}));
    // large invisible tap target
    const hit=mk("circle",{cx,cy,r:"14",fill:"transparent"});hit.style.cursor="pointer";
    hit.addEventListener("click",()=>{trendSel=(trendSel===i?null:i);render();});
    svg.appendChild(hit);
  });
  const last=points[points.length-1];
  const lx=Math.min(xScale(points.length-1),W-PADR-16);
  const ll=mk("text",{x:lx,y:yScale(last.avg)-10,"text-anchor":"middle","font-size":"12","font-weight":"700",fill:c.text});ll.textContent=last.avg.toFixed(2);svg.appendChild(ll);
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

  // Average needed in the remaining exams for the overall weighted average to reach the goal.
  // Left unclamped on purpose: above 30 means the goal can no longer be reached.
  const goalAvgSet=settings.goalAvg||27;
  const remainCFU=stats?TOTAL_CFU-stats.earnedCFU:0;
  const neededRaw=(stats&&remainCFU>0)?(goalAvgSet*TOTAL_CFU-stats.avg*stats.earnedCFU)/remainCFU:0;
  // what the goal average would mean at graduation (the +1 average bonus applies from 27)
  const goalGrade110=Math.min(110,Math.round(goalAvgSet*(110/30)+cp+durBonus+(goalAvgSet>=27?1:0)+laudeBonus110));
  const onTrack=stats&&stats.avg>0&&stats.avg>=goalAvgSet;

  const semAvgs=current?calcSemesterAvgs(current.grades):[];

  const yearSubs=SUBJECTS.filter(s=>s.year===activeYear);

  // Cards sit on the page by tone alone: no hairline border, no drop shadow.
  function card(...children){return h("div",{style:{background:c.card,borderRadius:18,padding:16}},...children);}
  const cardTitle=(txt,extra)=>h("h2",{style:Object.assign({fontSize:"17px",fontWeight:600,letterSpacing:"-0.01em",lineHeight:1.25,margin:0,color:c.text},extra||{})},txt);
  // one segmented-control look for every either/or choice: neutral raised thumb, never a red fill
  const segChoice=(opts,cur,onPick)=>h("div",{role:"group",style:{display:"flex",gap:4,background:c.track,padding:4,borderRadius:12}},
    ...opts.map(([val,lbl])=>{const act=cur===val;
      return h("button",{"aria-pressed":act?"true":"false",style:{flex:1,padding:"8px 4px",minHeight:"40px",borderRadius:9,border:"none",background:act?c.raised:"transparent",color:act?c.text:c.muted,fontWeight:act?600:500,fontSize:"14px",cursor:"pointer",boxShadow:act?c.thumbShadow:"none"},
        onClick:()=>onPick(val)},lbl);}));

  // one-time: achievements already earned before this version are not re-announced
  if(current&&settings.achV!==2){
    const have=computeAchievements(current).filter(a=>a.ok).map(a=>a.id);
    settings.seenAch=Array.from(new Set((settings.seenAch||[]).concat(have)));settings.achV=2;
  }

  // ── HEADER
  // student switcher lives on the red shell
  const studentTabs=students.map(s=>{
    const act=activeId===s.id;
    return h("button",{"aria-pressed":act?"true":"false",style:{padding:"0 14px",minHeight:"36px",borderRadius:8,border:act?"1px solid transparent":"1px solid rgba(255,255,255,0.42)",cursor:"pointer",background:act?"#FFFFFF":"transparent",color:act?c.shell:c.onShell,fontWeight:600,fontSize:"14px",whiteSpace:"nowrap",flexShrink:0},onClick:()=>{activeId=s.id;pieSel=null;trendSel=null;lastAvgShown=0;lastCfuPct=null;persist();render();}},s.name);
  });
  studentTabs.push(h("button",{style:{padding:"0 12px",minHeight:"36px",borderRadius:8,border:"1px dashed rgba(255,255,255,0.5)",background:"transparent",color:c.onShell,fontSize:"14px",fontWeight:500,cursor:"pointer",flexShrink:0},onClick:()=>{modal="addStudent";modalData={};render();}},"+ "+t("addStudent")));

  // The hero number is never shown alone: it is read against the goal average.
  const goalAvg=settings.goalAvg||27;
  const hasAvg=!!(stats&&stats.avg>0);
  const gDiff=hasAvg?stats.avg-goalAvg:0;
  const anchorLine=!hasAvg?(lang==="it"?"Nessun esame superato":"No exams passed yet")
    :(lang==="it"?"Media":"Average")+" · "+(Math.abs(gDiff)<0.005?t("goalOn",{g:goalAvg}):t(gDiff>0?"goalAbove":"goalBelow",{d:Math.abs(gDiff).toFixed(2),g:goalAvg}));

  // The credits you have earned fill the header's bottom edge. Two thin cuts mark
  // where Year 1 and Year 2 end, so the bar reads against the degree's real structure.
  const cfuPct=stats?Math.min(100,stats.earnedCFU/TOTAL_CFU*100):0;
  const yearEnds=[];{let acc=0;[1,2].forEach(y=>{acc+=SUBJECTS.filter(s=>s.year===y).reduce((a,s)=>a+s.cfu,0);yearEnds.push(acc);});}
  const creditsFill=h("div",{id:"credits-fill",style:{position:"absolute",inset:0,background:"#FFFFFF",transformOrigin:"0 50%",transform:`scaleX(${(lastCfuPct??cfuPct)/100})`,transition:"transform 500ms cubic-bezier(0.23,1,0.32,1)"}});
  const header=h("header",{style:{background:c.shell,color:c.onShell,padding:"calc(16px + env(safe-area-inset-top)) 20px 0"}},
    h("div",{style:{display:"flex",alignItems:"baseline",justifyContent:"space-between",gap:12}},
      h("h1",{style:{fontSize:"17px",fontWeight:600,lineHeight:1.2,margin:0,color:c.onShell}},"ACSAI Grades"),
      h("button",{id:"sync-ind",title:"Tap to sync now",style:{fontSize:"13px",fontWeight:500,color:c.onShellSoft,cursor:"pointer",background:"none",border:"none",padding:"8px 0",margin:"-8px 0"},onClick:()=>{saveDirty=true;flushSave();}},syncLabel())
    ),
    h("div",{style:{display:"flex",alignItems:"flex-end",justifyContent:"space-between",gap:16,marginTop:18}},
      h("div",{style:{minWidth:0}},
        hasAvg
          ?h("div",{id:"hdr-avg","aria-label":(lang==="it"?"Media pesata ":"Weighted average ")+stats.avg.toFixed(2),style:{fontSize:"56px",fontWeight:700,lineHeight:1,letterSpacing:"-0.035em",color:c.onShell}},...numParts(stats.avg.toFixed(2)))
          :h("div",{style:{fontSize:"30px",fontWeight:700,lineHeight:1.1,letterSpacing:"-0.02em",color:c.onShell}},lang==="it"?"Nessuna media":"No average yet"),
        h("div",{style:{fontSize:"14px",marginTop:"8px",color:c.onShellSoft,lineHeight:1.35}},hasAvg?anchorLine:(lang==="it"?"Segna un esame come superato per iniziare":"Mark an exam as passed to start"))
      ),
      hasAvg?h("div",{style:{textAlign:"right",flexShrink:0,paddingBottom:"2px"}},
        h("div",{class:"tnum",style:{fontSize:"26px",fontWeight:600,lineHeight:1,letterSpacing:"-0.02em",color:c.onShellSoft}},String(final110)),
        h("div",{style:{fontSize:"12px",marginTop:"6px",color:c.onShellSoft}},t("projectedOf"))
      ):null
    ),
    h("div",{style:{margin:"18px -20px 0",padding:"0 20px 14px",display:"flex",gap:"8px",overflowX:"auto",scrollbarWidth:"none"}},...studentTabs),
    h("div",{style:{display:"flex",justifyContent:"space-between",fontSize:"12px",fontWeight:600,color:c.onShellSoft,padding:"0 0 6px"}},
      h("span",{},lang==="it"?"Crediti":"Credits"),h("span",{},(stats?stats.earnedCFU:0)+" "+t("cfuOf",{t:TOTAL_CFU}))),
    h("div",{role:"progressbar","aria-label":"Credits earned","aria-valuemin":"0","aria-valuemax":String(TOTAL_CFU),"aria-valuenow":String(stats?stats.earnedCFU:0),
      style:{position:"relative",height:"6px",margin:"0 -20px",background:"rgba(255,255,255,0.24)",overflow:"hidden"}},creditsFill,
      ...yearEnds.map(v=>h("div",{"aria-hidden":"true",style:{position:"absolute",top:0,bottom:0,width:"2px",left:`calc(${(v/TOTAL_CFU*100).toFixed(3)}% - 1px)`,background:c.shell}})))
  );
  if(lastCfuPct!==cfuPct)requestAnimationFrame(()=>requestAnimationFrame(()=>{creditsFill.style.transform=`scaleX(${cfuPct/100})`;}));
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
        h("div",{style:{height:"22px"}},navIcon(v,active?c.red:c.muted)),
        h("div",{style:{fontSize:"12px",fontWeight:active?"600":"500",color:active?c.red:c.muted}},lbl)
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

    const nameBar=h("div",{style:{display:"flex",alignItems:"center",gap:4,margin:"6px 0 14px",paddingLeft:"4px"}},
      h("h2",{style:{fontWeight:700,fontSize:"24px",lineHeight:1.2,letterSpacing:"-0.02em",margin:0,color:c.text,flex:1}},current.name),
      h("button",{style:{border:"none",background:"transparent",color:c.muted,borderRadius:10,padding:"8px 12px",minHeight:"40px",cursor:"pointer",fontSize:"13px",fontWeight:500},onClick:()=>{modal="rename";modalData={val:current.name};render();}},t("rename")),
      students.length>1?h("button",{style:{border:"none",background:"transparent",color:c.danger,borderRadius:10,padding:"8px 12px",minHeight:"40px",cursor:"pointer",fontSize:"13px",fontWeight:500},onClick:()=>{modal="deleteConfirm";modalData={id:activeId};render();}},t("delete")):null
    );
    // ── REAL SLIDER ───────────────────────────────────────────────────────
    // One shared position p (0..2) drives both the selector thumb and the pages.
    // Dragging the selector or the list moves both together, 1:1 with the finger.
    // Release is decided by finger speed, not just position, and the settle carries
    // that speed into a gently damped spring so a flick never stops dead.
    const GAP=24;
    const EASE="cubic-bezier(0.23,1,0.32,1)";
    const pill=h("div",{style:{position:"absolute",top:"4px",left:"4px",bottom:"4px",width:"calc((100% - 8px) / 3)",borderRadius:12,background:c.raised,boxShadow:c.thumbShadow,willChange:"transform",pointerEvents:"none"}});
    const labels=[];
    const seg=h("div",{role:"tablist","aria-label":lang==="it"?"Anno":"Year",style:{position:"relative",display:"flex",padding:"4px",borderRadius:16,background:c.track,marginBottom:14,touchAction:"none",userSelect:"none",WebkitUserSelect:"none"}},pill);
    [1,2,3].forEach(y=>{
      const ys=SUBJECTS.filter(s=>s.year===y);
      const yp=ys.filter(s=>current.grades[s.id]?.passed).length;
      const btn=h("button",{role:"tab","aria-label":(lang==="it"?"Anno ":"Year ")+y+", "+yp+" / "+ys.length,style:{position:"relative",zIndex:1,flex:1,padding:"9px 4px",minHeight:"50px",borderRadius:12,border:"none",background:"transparent",color:c.text,fontWeight:600,fontSize:"15px",cursor:"pointer"},
        onClick:e=>{if(sliderMoved){e.preventDefault();return;}glideTo(y-1);}},
        h("div",{},(lang==="it"?"Anno ":"Year ")+y),
        h("div",{class:"tnum",style:{fontSize:"12px",marginTop:"1px",fontWeight:500,color:yp===ys.length?c.ok:c.muted}},yp+"/"+ys.length));
      labels.push(btn);seg.appendChild(btn);
    });

    // A quiet summary at the top of each year's page: it slides with the cards,
    // so moving the year selector changes the numbers underneath it, not just the list.
    const yearSummary=yr=>{
      const ys=SUBJECTS.filter(s=>s.year===yr);
      const tc=ys.reduce((a,s)=>a+s.cfu,0);
      let ws=0,ec=0;
      ys.forEach(s=>{const g=current.grades[s.id];const gv=parseInt(g?.grade)||0;if(g?.passed&&gv>=18){ws+=Math.min(gv,30)*s.cfu;ec+=s.cfu;}});
      return h("div",{style:{fontSize:"13px",color:c.muted,padding:"0 4px 2px"}},
        ec>0?t("yearAvgLine",{a:(ws/ec).toFixed(2),e:ec,t:tc}):t("yearNoneLine",{e:0,t:tc}));
    };

    const checkSvg=col=>{const s=document.createElementNS("http://www.w3.org/2000/svg","svg");s.setAttribute("viewBox","0 0 16 16");s.setAttribute("width","14");s.setAttribute("height","14");s.setAttribute("aria-hidden","true");
      s.innerHTML='<path d="M3.5 8.5l3 3 6-7" fill="none" stroke="'+col+'" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>';return s;};

    const makeCards=yr=>SUBJECTS.filter(s=>s.year===yr).map(s=>{
      const g=current.grades[s.id]||{grade:"",passed:false};
      const gv=parseInt(g.grade)||0;const hasGrade=gv>=18;const col=gradeColor(g.grade);
      const sName=lang==="it"?s.nameIT:s.name;
      return h("div",{style:{background:c.card,borderRadius:18,padding:"16px 16px 14px",display:"flex",flexDirection:"column",gap:"12px"}},
        h("div",{style:{display:"flex",alignItems:"flex-start",justifyContent:"space-between",gap:8}},
          h("div",{style:{minWidth:0}},
            h("div",{style:{fontWeight:600,fontSize:"15px",color:c.text,lineHeight:1.3,letterSpacing:"-0.01em"}},sName),
            h("div",{style:{fontSize:"13px",color:c.muted,marginTop:"3px"}},s.professor)),
          h("div",{class:"tnum",style:{color:c.muted,fontSize:"13px",fontWeight:500,whiteSpace:"nowrap",flexShrink:0,paddingTop:"1px"}},s.cfu+" CFU")
        ),
        h("div",{style:{display:"flex",alignItems:"center",gap:10}},
          h("input",{type:"number",inputMode:"numeric",min:18,max:31,value:g.grade,placeholder:"-","aria-label":"Grade for "+sName+" (31 means 30 e lode)",
            style:{width:"64px",height:"44px",padding:"0 6px",border:"none",borderRadius:12,fontSize:"18px",fontWeight:600,fontVariantNumeric:"tabular-nums",color:hasGrade?col:c.muted,background:c.track,outline:"none",textAlign:"center"},
            onInput:e=>{current.grades[s.id]={...g,grade:e.target.value===""?"":e.target.value};persist();},
            onBlur:e=>{
              let v=parseInt(e.target.value)||0;
              if(!e.target.value){current.grades[s.id]={...g,grade:""};persist();render();return;}
              v=Math.max(18,Math.min(31,v));
              current.grades[s.id]={...g,grade:v};
              persist();render();
              if(g.passed)checkCelebrations();
            }
          }),
          // the number already says the grade; only 30 e lode (typed as 31) needs words
          gv>=31?h("div",{style:{fontSize:"13px",fontWeight:600,color:c.goldText,flexShrink:0,whiteSpace:"nowrap"}},"30 e lode"):null,
          h("div",{style:{flex:1}}),
          h("button",{"aria-pressed":g.passed?"true":"false",style:{height:"40px",padding:g.passed?"0 14px 0 12px":"0 14px",borderRadius:10,border:g.passed?"1px solid transparent":`1px solid ${c.border}`,background:g.passed?c.card2:"transparent",color:g.passed?c.text:c.muted,fontWeight:600,fontSize:"14px",cursor:"pointer",flexShrink:0,display:"flex",alignItems:"center",gap:6},
            onClick:()=>{
              const willPass=!g.passed;
              current.grades[s.id]={...g,passed:willPass};
              persist();render();
              if(willPass)checkCelebrations();
            }
          },g.passed?checkSvg(c.ok):null,g.passed?t("passedLabel"):t("markPassed"))
        )
      );
    });

    const panels=[1,2,3].map(y=>h("div",{style:{flex:"0 0 100%",marginRight:GAP+"px",display:"flex",flexDirection:"column",gap:"10px",minWidth:0}},yearSummary(y),...makeCards(y)));
    const track=h("div",{style:{display:"flex",alignItems:"flex-start",willChange:"transform"}},...panels);
    const viewport=h("div",{style:{overflow:"hidden",touchAction:"pan-y",margin:"0 -12px",padding:"0 12px"}},track);

    let pos=activeYear-1;
    function applyPos(p,ms,easing){
      const tr=ms?`transform ${ms}ms ${easing||EASE}`:"none";
      track.style.transition=tr;pill.style.transition=tr;
      track.style.transform=`translate3d(calc(${-p*100}% - ${p*GAP}px),0,0)`;
      pill.style.transform=`translate3d(${p*100}%,0,0)`;
      labels.forEach((l,i)=>{
        const k=Math.max(0,1-Math.abs(p-i));
        l.setAttribute("aria-selected",k>0.5?"true":"false");
      });
    }
    function settle(target,ms,easing){
      target=Math.max(0,Math.min(2,target));
      const changed=target!==activeYear-1;
      applyPos(target,ms,easing);pos=target;
      clearTimeout(settleTimer);
      settleTimer=setTimeout(()=>{
        if(changed){activeYear=target+1;if(navigator.vibrate)navigator.vibrate(8);render();}
      },ms);
    }
    // A tap is an ordinary action: short ease-out, no bounce.
    function glideTo(i){
      if(i===activeYear-1&&Math.abs(pos-i)<0.01)return;
      settle(i,reduceMotion()?0:Math.round(300+80*Math.abs(pos-i)));
    }
    applyPos(pos,0);

    // shared drag logic: unitsPerPx converts finger travel into slider position
    function attachDrag(el,unitsPerPx,horizontalOnly){
      let startX=0,startY=0,startPos=0,dragging=false,locked=false,samples=[],pid=null;
      el.addEventListener("pointerdown",e=>{
        if(modal||e.button>0)return;
        clearTimeout(settleTimer);     // a new drag takes over from a settle still in flight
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
        // keep only the last ~100 ms of movement, so the speed is the speed at release
        samples.push({x:e.clientX,t:e.timeStamp});
        while(samples.length>2&&e.timeStamp-samples[0].t>100)samples.shift();
      });
      const end=e=>{
        if(!dragging||(e&&e.pointerId!==pid))return;
        dragging=false;
        if(!locked||!sliderMoved){document.body.style.userSelect="";return;}
        document.body.style.userSelect="";document.body.style.webkitUserSelect="";
        const a=samples[0],b=samples[samples.length-1];
        const v=(b.t-a.t)>0?(b.x-a.x)/(b.t-a.t):0;          // finger speed at release, px per ms
        const vPos=v*unitsPerPx();                            // same speed in years per ms (+ = later years)
        const dir=Math.sign(vPos);
        const travelled=Math.abs((b.x-startX));
        let target=Math.round(Math.max(0,Math.min(2,pos)));   // slow drag: nearest year
        // Flick (faster than 0.11 px/ms after at least 10 px): go to the next year past the
        // current position in the flick's direction. A flick that reverses the drag therefore
        // returns to where it came from, and a long fast drag is never cut short.
        if(Math.abs(v)>0.11&&travelled>10&&dir!==0){
          target=Math.max(0,Math.min(2,dir>0?Math.floor(pos)+1:Math.ceil(pos)-1));
        }
        const dist=Math.abs(pos-target);
        if(dist<0.002||reduceMotion()){settle(target,0);}
        else if(SUPPORTS_LINEAR_EASING){
          const toward=vPos*Math.sign(target-pos);           // speed towards the target, years per ms
          // capped at 10 so the overshoot stays under 1% (a hard flick would otherwise bounce)
          const sp=springCurve(Math.max(0,Math.min(10,toward*1000/dist)));
          settle(target,sp.ms,sp.easing);
        }else{
          settle(target,Math.round(Math.max(220,Math.min(420,240+dist*240))));
        }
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

    const hint=(stats&&stats.passed===0)?h("div",{style:{fontSize:"13px",color:c.muted,textAlign:"center",marginBottom:"12px"}},t("swipeHint")):null;
    mainContent=h("div",{style:{padding:"12px 12px 96px"}},nameBar,seg,hint,viewport);

  // ═══ STATS VIEW ═══
  }else if(activeView==="stats"&&current&&stats){

    // ── achievements: earned ones first, then the closest milestones with their progress
    const achList=computeAchievements(current);
    const earned=achList.filter(a=>a.ok);
    const locked=achList.filter(a=>!a.ok);   // natural order: the nearest milestone comes first
    const shownLocked=achShowAll?locked:locked.slice(0,3);
    const achRow=(a,last)=>h("div",{style:{display:"flex",alignItems:"flex-start",gap:12,padding:"12px 0",borderBottom:last?"none":`1px solid ${c.border}`}},
      h("div",{style:{flexShrink:0,paddingTop:"1px"}},achIcon(a.icon,a.ok?c.goldText:c.muted)),
      h("div",{style:{flex:1,minWidth:0}},
        h("div",{style:{display:"flex",justifyContent:"space-between",alignItems:"baseline",gap:10}},
          h("div",{style:{fontSize:"15px",fontWeight:600,lineHeight:1.3,color:c.text}},a.name),
          a.ok?null:h("div",{style:{fontSize:"13px",fontWeight:500,color:c.muted,flexShrink:0}},
            ...numParts(a.unit==="avg"?(a.have>0?a.have.toFixed(2):"-")+" / 27":Math.floor(a.have)+" / "+a.need))
        ),
        h("div",{style:{fontSize:"13px",color:c.muted,lineHeight:1.4,marginTop:"2px"}},(a.ok||a.need===1)?a.desc:a.desc+". "+achToGo(a)),
        a.ok?null:h("div",{"aria-hidden":"true",style:{height:"4px",borderRadius:"2px",background:c.track,marginTop:"8px",overflow:"hidden"}},
          h("div",{style:{height:"100%",background:c.muted,opacity:0.55,transformOrigin:"0 50%",transform:`scaleX(${a.frac.toFixed(3)})`}}))
      )
    );
    const achCard=card(
      h("div",{style:{display:"flex",justifyContent:"space-between",alignItems:"baseline",marginBottom:2}},
        cardTitle(t("achievements")),
        h("div",{class:"tnum",style:{fontSize:"14px",fontWeight:600,color:c.muted}},t("achCount",{a:earned.length,b:achList.length}))
      ),
      ...earned.map((a,i)=>achRow(a,i===earned.length-1&&!shownLocked.length)),
      shownLocked.length?h("div",{style:{fontSize:"13px",fontWeight:600,color:c.muted,padding:earned.length?"16px 0 0":"10px 0 0"}},t("nextUp")):null,
      ...shownLocked.map((a,i)=>achRow(a,i===shownLocked.length-1)),
      locked.length>3?h("button",{style:{marginTop:6,border:"none",background:"none",padding:"10px 0",minHeight:"40px",color:c.text,fontWeight:600,fontSize:"14px",cursor:"pointer",textDecoration:"underline",textUnderlineOffset:"3px"},
        onClick:()=>{achShowAll=!achShowAll;render();}},achShowAll?t("showFewer"):t("showAllAch",{n:achList.length})):null
    );

    // ── empty state when nothing passed yet
    if(stats.passed===0){
      mainContent=h("div",{style:{padding:"12px 12px 96px",display:"flex",flexDirection:"column",gap:12}},
        card(
          h("h2",{style:{fontSize:"20px",fontWeight:700,letterSpacing:"-0.01em",margin:"0 0 6px",color:c.text}},t("emptyStatsTitle")),
          h("p",{style:{fontSize:"15px",color:c.muted,lineHeight:1.5,margin:"0 0 16px",maxWidth:"42ch"}},t("emptyStatsBody")),
          h("button",{style:{height:"44px",padding:"0 18px",borderRadius:10,border:"none",background:c.btn,color:c.onBtn,fontWeight:600,fontSize:"15px",cursor:"pointer"},onClick:()=>{activeView="grades";render();window.scrollTo({top:0});}},lang==="it"?"Aggiungi il primo voto":"Add your first grade")
        ),
        achCard
      );
    }else{

    // The average already leads in the header, so the summary is a quiet list, not big-number tiles.
    const sumRow=(lbl,val,col,last)=>h("div",{style:{display:"flex",justifyContent:"space-between",alignItems:"baseline",gap:12,padding:"11px 0",borderBottom:last?"none":`1px solid ${c.border}`}},
      h("span",{style:{fontSize:"15px",color:c.muted}},lbl),
      h("span",{class:"tnum",style:{fontSize:"17px",fontWeight:600,color:col||c.text}},val));
    const statCards=card(
      cardTitle(lang==="it"?"Riepilogo":"Summary",{marginBottom:"2px"}),
      sumRow(lang==="it"?"Voto finale previsto":"Projected final grade",final110>0?final110+" / 110":"-"),
      sumRow(lang==="it"?"Esami superati":"Exams passed",stats.passed+(lang==="it"?" su ":" of ")+stats.total),
      sumRow("30 e lode",String(laudeCount),laudeCount?c.goldText:c.text,true)
    );

    // goal: a plain status, never red (red is the brand accent, not a warning colour)
    const goalStatus=onTrack?{txt:t("onTrack"),col:c.ok}
      :pendingCount===0?{txt:"",col:c.muted}
      :neededRaw>30?{txt:t("goalOutOfReach"),col:c.muted}
      :{txt:t("needAvgRest",{a:neededRaw.toFixed(1)}),col:c.text};
    const goalCard=card(
      cardTitle(t("goalAvg"),{marginBottom:"12px"}),
      h("div",{style:{display:"flex",alignItems:"center",gap:12}},
        h("input",{type:"number",inputMode:"numeric",min:18,max:30,value:settings.goalAvg||27,"aria-label":t("setGoal"),
          style:{width:"72px",height:"44px",padding:"0 8px",border:"none",borderRadius:12,fontSize:"18px",fontWeight:600,fontVariantNumeric:"tabular-nums",textAlign:"center",color:c.text,background:c.track,outline:"none"},
          onBlur:e=>{let v=Math.max(18,Math.min(30,parseInt(e.target.value)||27));settings.goalAvg=v;persist();render();}
        }),
        h("div",{style:{flex:1,minWidth:0}},
          goalStatus.txt?h("div",{style:{fontSize:"14px",fontWeight:600,color:goalStatus.col,lineHeight:1.35}},goalStatus.txt):null,
          h("div",{style:{fontSize:"13px",color:c.muted,marginTop:goalStatus.txt?"3px":0,lineHeight:1.35}},t("goalMeans",{g:goalGrade110}))
        )
      )
    );

    const bonusRow=(lbl,val,on)=>h("div",{style:{display:"flex",justifyContent:"space-between",fontSize:"14px",color:on?c.text:c.muted,padding:"3px 0"}},h("span",{},lbl),h("span",{class:"tnum",style:{fontWeight:600}},"+"+val));
    const cpLabel=h("span",{class:"tnum",style:{fontSize:"15px",fontWeight:600,color:c.text}},String(cp));
    const calc110Card=card(
      cardTitle(t("gradCalc"),{marginBottom:"6px"}),
      h("div",{style:{display:"flex",justifyContent:"space-between",padding:"10px 0",borderBottom:`1px solid ${c.border}`}},
        h("span",{style:{fontSize:"14px",color:c.muted}},t("gradBase")),
        h("span",{style:{fontSize:"15px",fontWeight:600,color:c.text}},...numParts(stats.base110>0?stats.base110.toFixed(1):"-"))
      ),
      h("div",{style:{padding:"12px 0",borderBottom:`1px solid ${c.border}`}},
        h("div",{style:{fontSize:"14px",color:c.muted,marginBottom:8}},t("finalType")),
        segChoice([["internship",t("internship")],["thesis",t("thesis")]],settings.finalType,val=>{settings.finalType=val;persist();render();})
      ),
      h("div",{style:{padding:"12px 0",borderBottom:`1px solid ${c.border}`}},
        h("div",{style:{display:"flex",justifyContent:"space-between",alignItems:"baseline",marginBottom:8}},
          h("span",{style:{fontSize:"14px",color:c.muted}},t("committeePoints")),cpLabel),
        // the number updates live while dragging; the page redraws only on release,
        // so the thumb is never pulled out from under the finger
        h("input",{type:"range",min:0,max:9,value:cp,"aria-label":t("committeePoints"),
          style:{width:"100%",accentColor:c.red},
          onInput:e=>{settings.committeePoints=parseInt(e.target.value);cpLabel.textContent=String(settings.committeePoints);persist();},
          onChange:()=>render()
        })
      ),
      h("div",{role:"radiogroup","aria-label":t("durationBonus"),style:{padding:"12px 0 8px",borderBottom:`1px solid ${c.border}`}},
        h("div",{style:{fontSize:"14px",color:c.muted,marginBottom:4}},t("durationBonus")),
        ...["dur3","dur4","dur5"].map(d=>{const on=settings.duration===d;
          return h("button",{role:"radio","aria-checked":on?"true":"false",style:{display:"flex",alignItems:"center",gap:10,width:"100%",minHeight:"40px",padding:"4px 0",border:"none",background:"none",cursor:"pointer",textAlign:"left"},onClick:()=>{settings.duration=d;persist();render();}},
            h("span",{style:{width:18,height:18,borderRadius:"50%",border:`2px solid ${on?c.red:c.muted}`,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}},
              on?h("span",{style:{width:8,height:8,borderRadius:"50%",background:c.red}}):null),
            h("span",{style:{fontSize:"14px",color:c.text}},t(d)),
            h("span",{class:"tnum",style:{fontSize:"14px",color:c.muted,marginLeft:"auto"}},d==="dur3"?"+3":d==="dur4"?"+2":"+1"));})
      ),
      h("div",{style:{padding:"12px 0",borderBottom:`1px solid ${c.border}`}},
        h("div",{style:{fontSize:"14px",color:c.muted,marginBottom:4}},lang==="it"?"Punti bonus":"Bonus points"),
        bonusRow(lang==="it"?"Commissione":"Committee",cp,true),
        bonusRow(lang==="it"?"Durata":"Duration",durBonus,true),
        bonusRow(t("examBonus"),examBonus,!!examBonus),
        bonusRow(t("laudeBonus"),laudeBonus110,!!laudeBonus110),
        h("div",{style:{marginTop:6,fontSize:"13px",color:laudeBonus110?c.ok:c.muted}},laudeBonus110?t("laudeBonusOk"):t("laudeBonusReq",{n:3-laudeCount}))
      ),
      h("div",{style:{display:"flex",justifyContent:"space-between",alignItems:"baseline",padding:"14px 0 0"}},
        h("span",{style:{fontSize:"15px",fontWeight:600,color:c.text}},lang==="it"?"Voto finale previsto":"Projected final"),
        h("span",{class:"tnum",style:{fontSize:"32px",fontWeight:700,letterSpacing:"-0.02em",lineHeight:1,color:c.text}},(stats.base110>0?final110:"-")+"")
      ),
      pendingCount>0?h("div",{style:{marginTop:16,paddingTop:14,borderTop:`1px solid ${c.border}`}},
        h("div",{style:{fontSize:"14px",color:c.muted,marginBottom:8}},(lang==="it"?"Se i ":"If your ")+pendingCount+(lang==="it"?" esami rimanenti vanno…":" remaining exams go…")),
        // the realistic case leads by weight; no traffic-light colours
        h("div",{style:{display:"flex"}},
          ...[
            {lbl:t("pessimistic"),val:worst110,w:500},
            {lbl:t("realistic"),val:real110,w:700},
            {lbl:t("optimistic"),val:best110,w:500},
          ].map((x,i)=>h("div",{style:{flex:1,textAlign:"center",padding:"4px",borderLeft:i?`1px solid ${c.border}`:"none"}},
            h("div",{class:"tnum",style:{fontSize:"20px",fontWeight:x.w,color:c.text}},x.val),
            h("div",{style:{fontSize:"13px",color:c.muted,marginTop:2}},x.lbl)
          ))
        )
      ):null
    );

    const semCard=card(
      cardTitle(t("semAvg"),{marginBottom:"4px"}),
      ...semAvgs.map((s,i)=>
        h("div",{style:{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"9px 0",borderBottom:i===semAvgs.length-1?"none":`1px solid ${c.border}`}},
          h("div",{},
            h("div",{style:{fontSize:"14px",fontWeight:500,color:c.text}},s.label),
            h("div",{class:"tnum",style:{fontSize:"13px",color:c.muted}},s.passed+"/"+s.total+" "+t("exams"))
          ),
          h("div",{style:{fontSize:"20px",fontWeight:600,color:s.avg>0?c.text:c.muted}},...numParts(s.avg>0?s.avg.toFixed(2):"-"))
        )
      )
    );

    // ── interactive trend chart
    const trend=makeTrendChart(current.grades);
    const trendDetail=(trendSel!=null&&trend.points[trendSel])?(()=>{
      const p=trend.points[trendSel];
      return h("div",{class:"pop",style:{marginTop:10,padding:"10px 12px",background:c.card2,borderRadius:10,display:"flex",justifyContent:"space-between",alignItems:"center",gap:8}},
        h("div",{style:{minWidth:0}},
          h("div",{style:{fontSize:"14px",fontWeight:600,color:c.text}},p.name),
          h("div",{style:{fontSize:"13px",color:c.muted}},(lang==="it"?"Media dopo questo esame: ":"Average after this exam: ")+p.avg.toFixed(2))
        ),
        h("div",{class:"tnum",style:{fontSize:"15px",fontWeight:700,color:gradeColor(p.raw),whiteSpace:"nowrap"}},gradeLabel(p.raw))
      );
    })():null;
    const swatch=dashed=>h("span",{"aria-hidden":"true",style:{display:"inline-block",width:"18px",height:0,borderTop:dashed?`1.5px dashed ${c.muted}`:`2.25px solid ${c.red}`,verticalAlign:"middle"}});
    const trendLegend=trend.points.length?h("div",{style:{display:"flex",gap:18,fontSize:"13px",color:c.muted,marginTop:8,paddingLeft:"2px"}},
      h("span",{style:{display:"flex",alignItems:"center",gap:7}},swatch(false),lang==="it"?"Media":"Average"),
      h("span",{style:{display:"flex",alignItems:"center",gap:7}},swatch(true),t("goalLine",{g:settings.goalAvg||27}))):null;
    const trendCard=card(
      cardTitle(t("trendTitle"),{marginBottom:"2px"}),
      h("div",{style:{fontSize:"13px",color:c.muted,marginBottom:10}},t("trendSub")),
      trend.el,
      trendLegend,
      trendDetail
    );

    // ── interactive pie chart: one red ramp from strong to light (ordered data, one hue)
    let excellent=0,good=0,passC=0,pendingC=0;
    SUBJECTS.forEach(s=>{const g=current.grades[s.id];const gv=parseInt(g?.grade)||0;if(!g?.passed||gv<18){pendingC++;return;}if(gv>=27)excellent++;else if(gv>=24)good++;else passC++;});
    const pieEl=(()=>{
      if(excellent+good+passC===0)return null;
      const bands=[
        {key:"exc", v:excellent,col:c.ramp[0], lbl:"27–30", match:g=>g>=27},
        {key:"good",v:good,     col:c.ramp[1], lbl:"24–26", match:g=>g>=24&&g<27},
        {key:"pass",v:passC,    col:c.ramp[2], lbl:"18–23", match:g=>g>=18&&g<24},
        {key:"pend",v:pendingC, col:c.rampPend,lbl:t("pendingLabel"), match:null},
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
        path.setAttribute("stroke",sel?c.text:c.card);
        path.setAttribute("stroke-width",sel?"2.5":"2");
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
          h("div",{style:{fontSize:"14px",fontWeight:600,color:c.text,marginBottom:6,display:"flex",alignItems:"center",gap:8}},
            h("span",{style:{display:"inline-block",width:10,height:10,borderRadius:"3px",background:selBand.col}}),
            h("span",{class:"tnum"},selBand.lbl+" · "+subs.length+" "+t("exams"))),
          ...subs.map(s=>{
            const g=current.grades[s.id];const gv=parseInt(g?.grade)||0;
            return h("div",{style:{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"5px 0",fontSize:"14px"}},
              h("span",{style:{color:c.text,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",paddingRight:8}},(lang==="it"?s.nameIT:s.name)),
              h("span",{class:"tnum",style:{fontWeight:600,color:gv>=18?gradeColor(gv):c.muted,flexShrink:0}},gv>=18?(gv>=31?"30L":String(gv)):"-")
            );
          })
        );
      })():h("div",{style:{fontSize:"13px",color:c.muted,marginTop:10,textAlign:"center"}},t("tapSliceHint"));
      return card(
        cardTitle(t("gradeDistrib"),{marginBottom:"12px"}),
        h("div",{style:{display:"flex",alignItems:"center",gap:18}},svg,
          h("div",{style:{display:"flex",flexDirection:"column",gap:2}},...bands.map(d=>{const on=pieSel===d.key;
            return h("button",{"aria-pressed":on?"true":"false",style:{display:"flex",alignItems:"center",gap:8,fontSize:"14px",color:on?c.text:c.muted,fontWeight:on?600:400,minHeight:"32px",padding:"2px 0",border:"none",background:"none",cursor:"pointer",textAlign:"left"},onClick:()=>{pieSel=(on?null:d.key);render();}},
              h("span",{style:{width:10,height:10,borderRadius:"3px",background:d.col,flexShrink:0}}),
              h("span",{class:"tnum"},d.lbl+" ("+d.v+")"));}))
        ),
        detail
      );
    })();

    const yearBreak=card(
      cardTitle(t("yearBreak"),{marginBottom:"12px"}),
      ...[1,2,3].map((y,i)=>{
        const ys=SUBJECTS.filter(s=>s.year===y);const yp=ys.filter(s=>current.grades[s.id]?.passed).length;const yc=ys.filter(s=>current.grades[s.id]?.passed).reduce((a,s)=>a+s.cfu,0);const yt=ys.reduce((a,s)=>a+s.cfu,0);
        return h("div",{style:{marginBottom:i<2?"14px":"0"}},
          h("div",{style:{display:"flex",justifyContent:"space-between",marginBottom:6}},h("span",{style:{fontSize:"14px",fontWeight:500,color:c.text}},(lang==="it"?"Anno ":"Year ")+y),h("span",{class:"tnum",style:{fontSize:"13px",color:c.muted}},yp+"/"+ys.length+" · "+yc+" "+t("cfuOf",{t:yt}))),
          h("div",{style:{height:6,background:c.track,borderRadius:3,overflow:"hidden"}},h("div",{style:{height:"100%",background:c.red,transformOrigin:"0 50%",transform:`scaleX(${(yc/yt).toFixed(3)})`}}))
        );
      })
    );

    const shareBtn=h("button",{style:{width:"100%",padding:14,minHeight:"48px",background:c.btn,border:"none",borderRadius:12,color:c.onBtn,fontWeight:600,fontSize:"16px",cursor:"pointer"},
      onClick:shareReportCard
    },t("shareCard"));

    const exportBtn=h("button",{style:{width:"100%",padding:14,minHeight:"48px",background:c.card,border:"none",borderRadius:12,color:c.text,fontWeight:600,fontSize:"15px",cursor:"pointer"},
      onClick:()=>{
        const rows=[["Subject","Year","Sem","CFU","Grade","Status","Professor"]];
        SUBJECTS.forEach(s=>{const g=current.grades[s.id];rows.push([s.name,s.year,s.sem,s.cfu,g?.grade||"",g?.passed?"Passed":"Pending",s.professor]);});
        const a=document.createElement("a");a.href="data:text/csv;charset=utf-8,"+encodeURIComponent(rows.map(r=>r.join(",")).join("\n"));a.download=current.name+"_ACSAI.csv";a.click();
      }
    },t("exportCSV"));

    mainContent=h("div",{style:{padding:"12px 12px 96px",display:"flex",flexDirection:"column",gap:12}},
      statCards,goalCard,trendCard,achCard,calc110Card,semCard,pieEl,yearBreak,shareBtn,exportBtn
    );
    }

  // ═══ SETTINGS VIEW ═══
  }else if(activeView==="settings"){
    mainContent=h("div",{style:{padding:"16px 12px 96px",display:"flex",flexDirection:"column",gap:12}},
      card(
        h("div",{style:{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14}},
          cardTitle(t("settings")),
          (OFFLINE_MODE?h("span",{style:{fontSize:"12px",color:c.muted,fontWeight:600}},"Offline mode"):h("button",{style:{padding:"0 14px",minHeight:"40px",borderRadius:10,border:"none",background:c.dangerBg,color:c.danger,fontSize:"12px",fontWeight:700,cursor:"pointer",borderRadius:10},
            onClick:()=>signOut()
          },"Sign out"))
        ),
        // theme (auto / light / dark)
        h("div",{style:{padding:"4px 0 14px",borderBottom:`1px solid ${c.border}`}},
          h("div",{style:{fontSize:"15px",fontWeight:500,color:c.text,marginBottom:2}},t("theme")),
          h("div",{style:{fontSize:"13px",color:c.muted,marginBottom:10}},lang==="it"?"Auto segue il tema del telefono":"Auto follows your phone's system theme"),
          segChoice([["auto",t("themeAuto")],["light",t("themeLight")],["dark",t("themeDark")]],settings.themeMode||"auto",mode=>{settings.themeMode=mode;dark=computeDark();persist();render();})
        ),
        // language
        h("div",{style:{padding:"14px 0 2px"}},
          h("div",{style:{fontSize:"15px",fontWeight:500,color:c.text,marginBottom:10}},t("language")),
          segChoice([["en","English"],["it","Italiano"]],lang,code=>{lang=code;persist();render();})
        )
      ),
      // students list
      card(
        cardTitle(lang==="it"?"Studenti":"Students",{marginBottom:"4px"}),
        ...students.map(s=>{
          const st=calcStats(s.grades);
          return h("div",{style:{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"10px 0",borderBottom:`1px solid ${c.border}`}},
            h("div",{},h("div",{style:{fontSize:"15px",fontWeight:500,color:c.text}},s.name),h("div",{style:{fontSize:"13px",color:c.muted}},st.passed+(lang==="it"?" superati · ":" passed · ")+(st.avg>0?st.avg.toFixed(2):"-")+"/30")),
            h("button",{style:{border:"none",background:c.card2,color:c.text,borderRadius:10,padding:"0 14px",minHeight:"40px",cursor:"pointer",fontSize:"14px",fontWeight:500},onClick:()=>{activeId=s.id;modal="rename";modalData={val:s.name};render();}},t("rename"))
          );
        }),
        h("button",{style:{marginTop:12,width:"100%",padding:"12px",minHeight:"46px",background:c.card2,border:"none",borderRadius:12,color:c.text,fontWeight:600,fontSize:"15px",cursor:"pointer"},onClick:()=>{modal="addStudent";modalData={};render();}},"+ "+t("addStudent"))
      ),
      // backup card
      card(
        cardTitle(t("backup"),{marginBottom:"6px"}),
        h("div",{style:{fontSize:"13px",color:c.muted,marginBottom:12,lineHeight:1.45}},OFFLINE_MODE?(lang==="it"?"I voti restano solo in questo browser. Un backup ne salva una copia.":"Your grades stay in this browser only. A backup saves a copy you can keep."):(lang==="it"?"I voti si sincronizzano da soli. Un backup ti dà una copia locale in più.":"Your grades sync to the cloud automatically. Backups give you an extra local copy.")),
        h("div",{style:{display:"flex",gap:8}},
          h("button",{style:{flex:1,padding:"12px",minHeight:"46px",borderRadius:12,border:"none",background:c.card2,color:c.text,fontWeight:600,fontSize:"14px",cursor:"pointer"},onClick:exportBackup},t("saveBackup")),
          h("button",{style:{flex:1,padding:"12px",minHeight:"46px",borderRadius:12,border:"none",background:c.card2,color:c.text,fontWeight:600,fontSize:"14px",cursor:"pointer"},onClick:importBackup},t("restoreBackup"))
        ),
        currentUser&&!OFFLINE_MODE?h("div",{style:{fontSize:"13px",color:c.muted,marginTop:12}},(lang==="it"?"Accesso come ":"Signed in as ")+(currentUser.email||"")):null,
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
          h("button",{style:{flex:1,padding:12,background:c.danger,border:"none",borderRadius:12,cursor:"pointer",color:dark?"#15171A":"#FFFFFF",fontWeight:600},onClick:()=>{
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
  // One neutral inverse surface for every toast; meaning is in the words, not a colour.
  const toastEl=toast?h("div",{class:"toast-anim",role:"status",style:{position:"fixed",bottom:"calc(76px + env(safe-area-inset-bottom))",left:"50%",transform:"translateX(-50%)",background:c.toastBg,color:c.toastText,padding:"12px 16px",borderRadius:12,fontSize:"14px",fontWeight:600,zIndex:100,whiteSpace:"nowrap",boxShadow:"0 4px 16px rgba(0,0,0,0.22)",display:"flex",alignItems:"center",gap:10,maxWidth:"92vw"}},
    toast.kind==="ach"?achIcon("star",dark?"#755B00":"#F2C55C"):null,
    h("span",{style:{overflow:"hidden",textOverflow:"ellipsis"}},toast.msg),
    toast.action?h("button",{style:{background:"transparent",border:"1px solid currentColor",color:"inherit",borderRadius:8,padding:"6px 14px",minHeight:"36px",fontWeight:700,fontSize:"13px",cursor:"pointer",flexShrink:0},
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
