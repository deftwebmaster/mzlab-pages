import {dallasNow,dateFor,shiftDate,meetingsFor,timeMinutes,timeLabel,endTime,isInProgress,inProgressMeetings,ruleFor,RULES,WEEKLY_GOAL,WEEKLY_HI_GOAL,phaseOneMandatoryCalendar,phaseTwoMandatoryCalendar,phaseThreeMandatoryCalendar,weeklyCheckinCalendar,CHECKIN_FORM_URL,
 minutesUntil,durationLabel,nextMeetingWhere,mealStatus,minutesLabel,windowLabel,SACK_LUNCH_TIP,upcomingRule,curfewFor,RULES_SHEET} from './schedule.js';
import {KEY,emptyStore,isIsoDate,validateStore,mergeStores,backupSettings} from './storage.js';

const $=id=>document.getElementById(id);
const PHASE_KEY='d24-resident-phase-v1';
const SOBRIETY_KEY='d24-sobriety-date-v1';
const THEME_KEY='d24-theme-v1';
const CLUB='Dallas 24 Hour Club';
const TILLMAN='Tillman House';
const PHASE_LABELS={one:'Phase One',two:'Phase Two',three:'Phase 3'};
const HOUSE=/house meeting/i;
const GOAL=WEEKLY_GOAL;
const GOAL_WORD=['zero','one','two','three','four','five','six','seven','eight','nine','ten'][GOAL]??String(GOAL);
const DALLAS={timeZone:'America/Chicago'};
const BACKUP_REMINDER_DAYS=7;
// "2 of 3" up to the requirement; "4 (3 required)" once it's passed.
const ofGoal=n=>n>GOAL?`${n} (${GOAL} required)`:`${n} of ${GOAL}`;

const meetingKind=r=>r.kind||(r.location===CLUB?'club':'outside');
const kindLabel=r=>({outside:'Outside meeting',club:'24 Hour Club',hi:'H&I service','tillman-house':'Tillman House meeting'})[meetingKind(r)];
const isHI=r=>meetingKind(r)==='hi';
const isHouseMeeting=r=>meetingKind(r)==='tillman-house'||(meetingKind(r)==='club'&&HOUSE.test(r.title));
const countsToward=r=>r.counts&&!isHouseMeeting(r)&&!isHI(r);
const requirementLabel=r=>isHI(r)?'H&I service':countsToward(r)?'Counts':'Not counted';
// Identify records independently of the resident phase so switching phases preserves the log.
const meetingKey=r=>{
 const kind=meetingKind(r),slot=kind+'|'+r.date+'|'+r.time;
 return kind==='club'||kind==='tillman-house'?slot:slot+'|'+r.title.trim().toLowerCase();
};
function countedOnce(list,qualifies=countsToward){
 return new Set(list.filter(qualifies).map(meetingKey)).size;
}
const hiTotal=list=>countedOnce(list,isHI);
const showHI=count=>phase==='three'||count>0;
const hiSummary=count=>showHI(count)?' · '+count+' H&I logged':'';
const numberWord=n=>['zero','one','two','three','four','five','six','seven','eight','nine','ten'][n]??String(n);
const capitalize=t=>t.charAt(0).toUpperCase()+t.slice(1);
// Older outside entries saved the group name as the location when no address was given.
const place=r=>r.location&&r.location.trim().toLowerCase()!==r.title.trim().toLowerCase()?r.location:'';
const dallasStamp=iso=>new Date(iso).toLocaleString('en-US',DALLAS);
const fmt=(d,options={month:'short',day:'numeric',year:'numeric'})=>dateFor(d).toLocaleDateString('en-US',{timeZone:'UTC',...options});
const weekLabel=w=>`${fmt(w,{month:'short',day:'numeric'})} – ${fmt(shiftDate(w,6),{month:'short',day:'numeric',year:'numeric'})}`;
export function weekStart(date){const weekday=dateFor(date).getUTCDay();return shiftDate(date,-((weekday+6)%7));}

const isIOS=/iPad|iPhone|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
const isStandalone=()=>matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;

/* ---------- State ---------- */
let phase='one';
try{const saved=localStorage.getItem(PHASE_KEY);if(Object.hasOwn(PHASE_LABELS,saved))phase=saved;}catch{}
let store=emptyStore(),blocked=false;
try{const raw=localStorage.getItem(KEY);if(raw)store=validateStore(JSON.parse(raw));}catch{blocked=true;}
let today=dallasNow().date,selected=today,historyDate=today,view='schedule';
let reminderSnoozed=false;
let sobrietyDate=null;
try{const v=localStorage.getItem(SOBRIETY_KEY);if(isIsoDate(v))sobrietyDate=v;}catch{}

/* ---------- DOM helpers ---------- */
function node(tag,text,cls){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;}
function button(text,action,cls,fkey){const b=node('button',text,cls);b.type='button';b.onclick=action;if(fkey)b.dataset.fkey=fkey;return b;}
// Rebuild a container only when its content actually changes, and keep keyboard/VoiceOver focus on the same control.
function keyed(el,key,build){
 if(el.dataset.key===key)return;
 const focused=el.contains(document.activeElement)?document.activeElement.dataset.fkey:null;
 el.dataset.key=key;el.replaceChildren(...build());
 if(focused)el.querySelector(`[data-fkey="${CSS.escape(focused)}"]`)?.focus();
}
function setValue(input,value){if(input.value!==value&&document.activeElement!==input)input.value=value;}

/* ---------- Status messages ---------- */
let statusTimer;
function clearStatus(){clearTimeout(statusTimer);$('status').replaceChildren();}
function status(message,{action,actionLabel='Undo',sticky=false}={}){
 clearTimeout(statusTimer);
 $('status').replaceChildren(node('span',message));
 if(action)$('status').append(button(actionLabel,()=>{clearStatus();action();}));
 if(!sticky)statusTimer=setTimeout(clearStatus,action?10000:6000);
}

/* ---------- Saving ---------- */
let persistenceRequested=false;
function requestPersistence(){if(persistenceRequested)return;persistenceRequested=true;navigator.storage?.persist?.().catch(()=>{});}
function persist(next){
 if(blocked){status('Storage could not be read. Your existing data has been protected. Export the raw data or restore a valid backup before saving.',{sticky:true});return false;}
 try{localStorage.setItem(KEY,JSON.stringify(next));store=next;return true;}
 catch{status('Could not save. Device storage may be full or unavailable. Your change was not saved. Download a backup of your existing records.',{sticky:true});return false;}
}
function snapshot(r){const {changes,...rest}=r;return rest;}
function changeRecord(r,action){const next={...r,updatedAt:new Date().toISOString()};next.changes=[...(r.changes||[]),{at:next.updatedAt,action,snapshot:snapshot(next)}];return next;}
function saveRecord(record,action){const updated=changeRecord(record,action);const next={...store,records:[...store.records.filter(r=>r.id!==updated.id),updated]};if(!persist(next))return false;requestPersistence();render();return true;}

const active=()=>store.records.filter(r=>!r.deleted);
const byNewest=(a,b)=>(b.date+b.time).localeCompare(a.date+a.time);
// The Tillman House slot has its own record, even though the Club also meets at that time.
const scheduledRecordAt=(date,meeting)=>active().find(r=>meetingKind(r)===(meeting.kind??'club')&&r.date===date&&r.time===meeting.time);
const isFuture=(date,time,now=dallasNow())=>date>now.date||(date===now.date&&timeMinutes(time)>now.minutes);

function removeRecord(r){
 if(!confirm(`Remove ${r.title} on ${fmt(r.date)} from your attendance? A removal entry stays in your backup.`))return;
 if(saveRecord({...r,deleted:true},'removed'))status('Attendance removed.',{action:()=>{const found=store.records.find(x=>x.id===r.id);if(found?.deleted&&saveRecord({...found,deleted:false},'restored'))status('Attendance restored.');}});
}
function markMeeting(m,date){
 if(phase==='one')return;
 if(isFuture(date,m.time)){status('You can log this meeting after it starts.');return;}
 if(scheduledRecordAt(date,m)){status('This meeting is already in your record.');render();return;}
 const at=new Date().toISOString(),id=crypto.randomUUID();
 const r={id,date,time:m.time,title:m.title,kind:m.kind??'club',location:m.kind==='tillman-house'?TILLMAN:CLUB,notes:'',counts:m.counts!==false,deleted:false,createdAt:at,updatedAt:at,changes:[]};
 if(saveRecord(r,'created'))status(m.counts===false?'Attendance saved. The house meeting doesn’t count toward your weekly requirement.':'Attendance saved on this device.',{action:()=>{const saved=store.records.find(x=>x.id===id);if(saved&&!saved.deleted&&saveRecord({...saved,deleted:true},'removed'))status('Attendance undone.');}});
}

/* ---------- Phase ---------- */
const phaseForm=$('phase-form');
const phaseChoice=phaseForm.elements.namedItem('resident-phase');
function openPhase(){
 phaseChoice.value=phase;
 $('phase-error').textContent='';
 $('phase-dialog').showModal();
 phaseForm.querySelector('input:checked').focus();
}
$('change-phase').onclick=openPhase;
$('settings-change-phase').onclick=openPhase;
$('cancel-phase').onclick=()=>$('phase-dialog').close();
phaseForm.onsubmit=e=>{
 e.preventDefault();const next=phaseChoice.value;
 if(!Object.hasOwn(PHASE_LABELS,next))return;
 try{localStorage.setItem(PHASE_KEY,next);}catch{$('phase-error').textContent='Could not save your phase on this device. Check browser storage and try again.';return;}
 phase=next;if(phase!=='one')requestPersistence();
 $('entry-dialog').close();$('phase-dialog').close();clearStatus();setView('schedule');
};

/* ---------- Entry form ---------- */
function openEntry(r,kind='outside'){
 if(phase==='one')return;
 const now=dallasNow();
 $('entry-form').reset();
 $('entry-id').value=r?.id||'';
 $('entry-heading').textContent=r?'Edit attendance':kind==='hi'?'Log H&I service':'Log an outside meeting';
 $('entry-date').max=now.date;
 $('entry-date').value=r?.date||(selected>now.date?now.date:selected);
 $('entry-time').value=r?.time||'';
 $('entry-title').value=r?.title||'';
 kind=r?meetingKind(r):kind;
 $('entry-hi-option').hidden=phase!=='three'&&kind!=='hi';
 $('entry-tillman-option').hidden=phase!=='three'&&kind!=='tillman-house';
 $('entry-kind').value=kind;
 $('entry-location').value=r?(meetingKind(r)==='outside'?place(r):r.location):'';
 $('entry-notes').value=r?.notes||'';
 $('entry-counts').checked=r?.counts??true;
 updateEntryKind();
 $('form-error').textContent='';
 $('entry-dialog').showModal();
}
function updateEntryKind(){
 const kind=$('entry-kind').value,hi=kind==='hi';
 const defaultLocation={club:CLUB,'tillman-house':TILLMAN}[kind];
 const location=$('entry-location'),title=$('entry-title');
 $('entry-title-label').textContent=hi?'Facility or H&I activity':'Meeting / group name';
 title.placeholder=hi?'e.g. Rehab speaker visit':'e.g. Peak Street or Maggie’s House';
 $('location-label').textContent=defaultLocation?'Location':'Location / address (optional)';
 location.required=!!defaultLocation;
 if(location.value===CLUB||location.value===TILLMAN||!location.value.trim())location.value=defaultLocation??'';
 $('entry-help').textContent=hi?'Enter the facility or activity, date, and start time. H&I service counts toward its own weekly requirement.'
  :kind==='outside'?('Enter the group, date, and start time. Outside meetings count toward your required '+GOAL_WORD+' for the week.'+(phase==='two'?' Remember to sign out in the Club’s Meeting Tracker before you leave.':''))
  :'Log a meeting that is missing from the schedule, or edit an existing attendance record.';
 updateCounts();
}
function updateCounts(){
 const draft={kind:$('entry-kind').value,title:$('entry-title').value};
 const house=isHouseMeeting(draft),hi=isHI(draft);
 $('entry-counts').disabled=house||hi;
 $('entry-counts-label').hidden=house||hi;
 $('counts-hint').hidden=!house;
}
$('entry-kind').onchange=updateEntryKind;
$('entry-title').oninput=updateCounts;
$('cancel-entry').onclick=()=>$('entry-dialog').close();
$('entry-form').onsubmit=e=>{
 e.preventDefault();if(phase==='one')return;
 const error=msg=>{$('form-error').textContent=msg;};
 const old=store.records.find(r=>r.id===$('entry-id').value);
 const date=$('entry-date').value,time=$('entry-time').value,kind=$('entry-kind').value;
 const title=$('entry-title').value.trim(),location=$('entry-location').value.trim();
 if(!title)return error(kind==='hi'?'Enter a facility or H&I activity.':'Enter a meeting name.');
 if((kind==='club'||kind==='tillman-house')&&!location)return error('Enter a location.');
 if(!date||!time)return error('Enter a date and start time.');
 if(isFuture(date,time))return error('Future meetings cannot be marked attended.');
 const draft={date,time,kind,title};
 const duplicate=active().find(r=>r.id!==old?.id&&(meetingKey(r)===meetingKey(draft)
  ||(['club','outside'].includes(kind)&&['club','outside'].includes(meetingKind(r))&&r.date===date&&r.time===time&&r.title.trim().toLowerCase()===title.toLowerCase())));
 if(duplicate)return error(kind==='club'&&meetingKind(duplicate)==='club'?`Your record already has the ${timeLabel(time)} Club meeting on this date (“${duplicate.title}”). Edit that entry instead.`:'This meeting is already in your record.');
 const counts=$('entry-counts').checked&&!isHouseMeeting(draft)&&!isHI(draft);
 const at=new Date().toISOString();
 const r={...(old||{id:crypto.randomUUID(),createdAt:at,changes:[]}),date,time,title,kind,location,notes:$('entry-notes').value.trim(),counts,deleted:false};
 if(saveRecord(r,old?'edited':'created')){$('entry-dialog').close();status(old?'Attendance updated. Change history kept.':'Attendance saved on this device.');}
};

/* ---------- Weekly summaries ---------- */
function weekStatus(week,counted,now=dallasNow()){
 const current=weekStart(now.date);
 if(week>current)return 'upcoming';
 if(counted>=GOAL)return 'met';
 return week===current?'current':'missed';
}
const STATUS_LABEL={met:'Requirement met',missed:'Requirement missed',current:'In progress',upcoming:'Not started'};
function weekSummaries(){
 const recs=active();if(!recs.length)return [];
 const first=weekStart(recs.reduce((min,r)=>r.date<min?r.date:min,recs[0].date));
 const out=[];
 for(let w=weekStart(dallasNow().date);w>=first&&out.length<520;w=shiftDate(w,-7)){
  const rs=recs.filter(r=>weekStart(r.date)===w),counted=countedOnce(rs);
  out.push({week:w,logged:rs.length,counted,hi:hiTotal(rs),status:weekStatus(w,counted),checkin:CHECKIN_LABEL(checkinFor(w))});
 }
 return out;
}

/* ---------- Rendering ---------- */
function ruleBadge(m){const rule=ruleFor(m,phase);return node('span',RULES[phase][rule].label,'rule');}
function rowClass(m){
 if(phase==='one')return ' '+m.rule;
 return ['mandatory','onproperty'].includes(ruleFor(m,phase))?' mandatory':'';
}

const dayWord=(date,now)=>date===now.date?'Today':date===shiftDate(now.date,1)?'Tomorrow':fmt(date,{weekday:'long'});
function renderOverview(now,tracking,clock){
 let next=meetingsFor(now.date,phase).find(m=>timeMinutes(m.time)>now.minutes),nextDay=now.date;
 if(!next){nextDay=shiftDate(now.date,1);next=meetingsFor(nextDay,phase)[0];}
 const remaining=durationLabel(minutesUntil(nextDay,timeMinutes(next.time),clock));
 $('live-date').textContent=fmt(now.date,{month:'short',day:'numeric'});
 $('next-label').textContent=nextDay===now.date?'NEXT MEETING TODAY':`NEXT MEETING · TOMORROW, ${fmt(nextDay,{weekday:'long'}).toUpperCase()}`;
 $('next-title').textContent=next.title;
 const line=node('span',undefined,'next-line');
 line.append(node('span',timeLabel(next.time),'next-time'),node('span','·','next-sep'),node('span',RULES[phase][ruleFor(next,phase)].label,'next-rule'));
 $('next-detail').replaceChildren(line,node('span',`Starts in ${remaining}`,'next-countdown'));
 $('next-meeting').onclick=()=>openScheduledMeeting(nextDay,next.time);

 const ongoing=inProgressMeetings(now.date,now.minutes,phase);
 $('in-progress').hidden=ongoing.length===0;
 // One tap to log the meeting you're sitting in.
 const here=ongoing.map(m=>tracking?scheduledRecordAt(now.date,m):null);
 keyed($('in-progress'),JSON.stringify([now.date,phase,ongoing.map(m=>m.time),here.map(r=>r?.id??null)]),()=>{
  if(!ongoing.length)return [];
  return [node('p',ongoing.length===1?'IN PROGRESS NOW':'MEETINGS IN PROGRESS','eyebrow'),...ongoing.flatMap((m,i)=>{
   const out=[node('h2',m.title),node('p',`${timeLabel(m.time)} – ${timeLabel(endTime(m.time))} · ${RULES[phase][ruleFor(m,phase)].label}`,'progress-detail')];
   if(!tracking)return out;
   if(here[i])out.push(node('p','✓ You’re marked attended','here-done'));
   else{const b=button('I’m here · Mark attended',()=>markMeeting(m,now.date),'primary here-button','here-'+m.time);b.setAttribute('aria-label',`I’m here: mark ${m.title} attended`);out.push(b);}
   return out;
  })];
 });
 renderNextRequired(now,clock,next,nextDay);
 return {next,nextDay};
}

/* ---------- Phase One: next required (Mandatory) meeting ---------- */
// Skip the extra card when the next meeting already shows the requirement.
function renderNextRequired(now,clock,next,nextDay){
 const box=$('next-required'),req=phase==='two'?null:nextMeetingWhere(m=>ruleFor(m,phase)==='mandatory',clock,{phase});
 if(!req||(!req.live&&req.date===nextDay&&req.meeting.time===next.time)){box.hidden=true;return;}
 box.hidden=false;
 const m=req.meeting;
 box.classList.toggle('live',req.live);
 $('nr-label').textContent=req.live?'REQUIRED MEETING · HAPPENING NOW':'NEXT REQUIRED MEETING';
 $('nr-title').textContent=m.title;
 $('nr-detail').textContent=req.live?`${timeLabel(m.time)}–${timeLabel(endTime(m.time))} · Mandatory`:`${dayWord(req.date,now)} · ${timeLabel(m.time)} · Mandatory`;
 $('nr-countdown').textContent=req.live?`Ends in ${durationLabel(req.endsIn)}`:`Starts in ${durationLabel(req.startsIn)}`;
}

/* ---------- Phase One: Today at the 24 (floor meals + daily essentials) ---------- */
function mealCard(ms){
 const bf=ms.breakfast,dn=ms.dinner,tomorrowBreakfast=`Tomorrow’s breakfast: ${windowLabel(ms.nextBreakfast.window)}`;
 const sinceBreakfast=ms.minutes-bf.end;
 switch(ms.state){
  case 'before-breakfast':
   return ms.opensIn<=180
    ?{tone:'soon',title:`Breakfast starts at ${minutesLabel(bf.start)}`,status:`Opens in ${durationLabel(ms.opensIn)}`,detail:`Breakfast & sack lunch pickup until ${minutesLabel(bf.end)}`,extra:SACK_LUNCH_TIP}
    :{tone:'quiet',title:`Next floor meal: breakfast at ${minutesLabel(bf.start)}`,detail:`Breakfast & sack lunch pickup · ${windowLabel(bf)}`};
  case 'breakfast':
   return {tone:'open',title:'Breakfast & sack lunch pickup',status:'Available now',detail:`Until ${minutesLabel(bf.end)} · closes in ${durationLabel(ms.closesIn)}`,extra:SACK_LUNCH_TIP};
  case 'between-meals':
   if(ms.opensIn<=60)return {tone:'soon',title:`Dinner starts at ${minutesLabel(dn.start)}`,status:`Opens in ${durationLabel(ms.opensIn)}`,detail:`Dinner floor meals until ${minutesLabel(dn.end)}`};
   return sinceBreakfast<60
    ?{tone:'quiet',title:'Breakfast pickup has ended',detail:`Dinner floor meals today: ${windowLabel(dn)}`,extra:tomorrowBreakfast}
    :{tone:'quiet',title:`Next floor meal: dinner at ${minutesLabel(dn.start)}`,detail:`Dinner floor meals · ${windowLabel(dn)}`};
  case 'dinner':
   return {tone:'open',title:'Dinner floor meals',status:'Available now',detail:`Until ${minutesLabel(dn.end)} · closes in ${durationLabel(ms.closesIn)}`};
  case 'after-meals':
   return {tone:'quiet',title:ms.minutes-dn.end<60?'Dinner floor meals have ended':'Next floor meal: breakfast tomorrow',detail:tomorrowBreakfast};
  case 'weekend-day':
   // Late evening: dinner no longer matters, so just point to the next breakfast.
   if(ms.minutes>=1260)return {tone:'quiet',title:'Next floor meal: breakfast tomorrow',detail:tomorrowBreakfast};
   return {tone:'quiet',title:sinceBreakfast<60?'Breakfast pickup has ended':'Weekend floor meals',detail:tomorrowBreakfast,extra:'Weekend dinner hours aren’t listed on the Phase One sheet. Ask staff.'};
 }
}
// Keep "7:45 PM", "25 min" and "1h 45m" from breaking across lines.
const keepTogether=t=>t.replace(/(\d) (AM|PM|min)\b/g,'$1\u00a0$2').replace(/(\d+[dh]) (\d+[hm])\b/g,'$1\u00a0$2').replace(/\b(in) (\d)/g,'$1\u00a0$2');
function renderEssentials(now,tracking,clock){
 $('essentials').hidden=tracking;
 if(tracking)return;
 const ms=mealStatus(clock),card=mealCard(ms),up=upcomingRule(clock),curfew=curfewFor(now.date);
 $('ess-day').textContent=ms.weekend?'Weekend schedule':'Weekday schedule';
 keyed($('ess-meal'),JSON.stringify(card),()=>{
  $('ess-meal').className='ess-meal '+card.tone;
  const text=node('div',undefined,'ess-text');
  text.append(node('p',keepTogether(card.title),'ess-title'));
  const line=node('p',undefined,'ess-detail');
  if(card.status)line.append(node('span',keepTogether(card.status),'ess-status'),node('span',' · ','ess-sep'));
  line.append(node('span',keepTogether(card.detail)));
  text.append(line);
  if(card.extra)text.append(node('p',card.extra,'ess-extra'));
  return [node('span',undefined,'ess-dot'),text];
 });
 const rows=[];
 if(up)rows.push({cls:'',label:up.label,time:up.during?`Now · until ${minutesLabel(up.end)}`:up.key==='chores'?`By ${minutesLabel(up.time)}`:up.end?`${minutesLabel(up.time)}–${minutesLabel(up.end)}`:minutesLabel(up.time)});
 rows.push({cls:'curfew',label:'Curfew tonight',time:minutesLabel(curfew)});
 keyed($('ess-list'),JSON.stringify(rows),()=>rows.map(r=>{const li=node('li',undefined,r.cls);li.append(node('span',r.label,'ess-label'),node('span',r.time,'ess-time'));return li;}));
 keyed($('ess-rules-body'),'sheet-v1',()=>{
  const out=[];
  for(const part of [RULES_SHEET.weekday,RULES_SHEET.weekend]){
   out.push(node('h3',part.title));
   const dl=node('dl',undefined,'rules-table');
   for(const [k,v] of part.rows){const row=node('div',undefined,'rules-row'),dd=node('dd');dd.append(...v.split(' · ').map(t=>node('span',keepTogether(t),'rules-val')));row.append(node('dt',k),dd);dl.append(row);}
   out.push(dl);
  }
  out.push(node('h3','Showers'));
  const sh=node('dl',undefined,'rules-table');
  for(const [k,v] of RULES_SHEET.showers){const row=node('div',undefined,'rules-row stacked');row.append(node('dt',k),node('dd',v));sh.append(row);}
  out.push(sh);
  const notes=node('ul',undefined,'rules-notes');
  for(const n of RULES_SHEET.notes)notes.append(node('li',n));
  out.push(notes);
  return out;
 });
}

function renderWeek(now){
 const week=weekStart(view==='history'?historyDate:selected);
 const records=active().filter(r=>weekStart(r.date)===week),total=countedOnce(records);
 const service=hiTotal(records);
 const hiProgress=service<=WEEKLY_HI_GOAL?service+' of '+WEEKLY_HI_GOAL:service+' logged · '+WEEKLY_HI_GOAL+' required';
 const hiMessage=hiProgress+' · '+weekLabel(week)+' · '+(service>=WEEKLY_HI_GOAL?'Requirement met':'H&I service still needed');
 if(phase==='three'&&$('hi-progress').textContent!==hiMessage)$('hi-progress').textContent=hiMessage;
 const state=weekStatus(week,total,now),thisWeek=week===weekStart(now.date),left=GOAL-total;
 $('week-range').textContent=`${fmt(week,{month:'short',day:'numeric'})} – ${fmt(shiftDate(week,6),{month:'short',day:'numeric'})}`;
 $('weekly-total').textContent=state==='met'?'Weekly meeting requirement met':`${total} of ${GOAL} completed`;
 $('attendance-overview').classList.toggle('goal-met',state==='met');
 $('progress').max=GOAL;$('progress').value=Math.min(total,GOAL);
 $('weekly-message').textContent={
  met:thisWeek?(total===GOAL?`${GOAL} of ${GOAL} meetings logged.`:`${total} meetings logged · the ${numberWord(GOAL)}-meeting requirement is complete.`):`${total} meeting${total===1?'':'s'} logged that week.`,
  missed:`Requirement missed that week — ${ofGoal(total)}.`,
  current:`${capitalize(numberWord(left))} more meeting${left===1?'':'s'} needed to meet this week’s requirement.`,
  upcoming:'This week hasn’t started yet.'
 }[state];
 $('weekly-message').className=state==='missed'?'missed':'';
 const days=Array.from({length:7},(_,i)=>{const date=shiftDate(week,i);return {date,count:countedOnce(records.filter(r=>r.date===date))};});
 keyed($('week-days'),JSON.stringify([days,selected]),()=>days.map(({date,count})=>{
  const b=button('',()=>{selected=date;setView('schedule');},'week-day'+(date===selected?' selected':'')+(count?' has-count':''),'day-'+date);
  b.append(node('span',fmt(date,{weekday:'short'}),'wd'),node('span',String(Number(date.slice(-2))),'dn'),node('span',count?`✓${count}`:'·','ct'));
  b.setAttribute('aria-label',`${fmt(date)}: ${count} qualifying meeting${count===1?'':'s'}`);return b;
 }));
}
function renderSchedule(now,tracking,next,nextDay){
 setValue($('selected-date'),selected);
 $('day-heading').textContent=fmt(selected,{weekday:'long'});
 $('today').hidden=selected===now.date;
 const rows=meetingsFor(selected,phase).map(m=>{
  const isToday=selected===now.date;
  const state=isFuture(selected,m.time,now)?'future':isToday&&isInProgress(m,now.minutes)?'live':'past';
  return {m,state,next:nextDay===selected&&next.time===m.time,r:tracking?scheduledRecordAt(selected,m):null};
 });
 $('count').textContent=`${rows.length} scheduled meetings`;
 const key=JSON.stringify([phase,selected,rows.map(({m,state,next,r})=>[m.time,m.title,state,next,r?.id,r?.updatedAt])]);
 keyed($('meetings'),key,()=>rows.map(({m,state,next,r})=>{
  const row=node('article',undefined,'meeting'+rowClass(m)+(r?' attended':''));
  row.id=`meeting-${m.time}`;
  row.dataset.fkey=row.id;
  row.tabIndex=-1;
  const body=node('div',undefined,'meeting-body');
  const title=node('h3',m.title);
  title.id=`${row.id}-title`;
  row.setAttribute('aria-labelledby',title.id);
  body.append(title,ruleBadge(m));
  if(m.note)body.append(node('p',m.note,'note'));
  if(r){
   if(r.title!==m.title)body.append(node('span',`Logged as “${r.title}”`,'attended-label'));
   body.append(node('span',countsToward(r)?'✓ Attended · counts toward requirement':isHouseMeeting(r)?'✓ Attended · doesn’t count toward requirement':'✓ Attended · not counted','attended-label'));
   body.append(button('Edit record',()=>openEntry(r),'text-button','edit-'+r.id));
  }else if(tracking){
   const b=button('Mark attended',()=>markMeeting(m,selected),'attend-button','mark-'+m.time);b.disabled=state==='future';body.append(b);
  }
  if(state==='live')body.append(node('span','IN PROGRESS','upcoming-label'));
  else if(next)body.append(node('span','UP NEXT','upcoming-label'));
  else if(tracking&&!r&&state==='future')body.append(node('p','Available after the meeting starts.','hint'));
  else if(!tracking&&selected===now.date&&state==='past')body.append(node('span','Started earlier','past'));
  row.append(node('div',timeLabel(m.time),'time'),body);
  return row;
 }));
}

function openScheduledMeeting(date,time){
 selected=date;
 setView('schedule');
 const meeting=$(`meeting-${time}`);
 meeting.focus({preventScroll:true});
 meeting.scrollIntoView({block:'center'});
}

function renderScheduleWeek(now){
 const week=weekStart(selected),requiredOnly=$('required-only').checked;
 $('schedule-week-heading').textContent=weekLabel(week);
 $('this-week').hidden=week===weekStart(now.date);
 $('required-only-help').hidden=!requiredOnly;
 keyed($('schedule-week-days'),JSON.stringify([week,phase,requiredOnly,now.date]),()=>{
  const days=[];
  for(let i=0;i<7;i++){
   const date=shiftDate(week,i);
   const meetings=meetingsFor(date,phase).filter(m=>!requiredOnly||['mandatory','conditional','onproperty'].includes(ruleFor(m,phase)));
   if(!meetings.length)continue;
   const day=node('section',undefined,'schedule-week-day');
   const heading=node('h3',fmt(date,{weekday:'long',month:'short',day:'numeric'}));
   if(date===now.date)heading.append(node('span','Today','schedule-week-today'));
   const list=node('ul',undefined,'schedule-week-list');
   for(const meeting of meetings){
    const item=node('li');
    const entry=button('',()=>openScheduledMeeting(date,meeting.time),'schedule-week-meeting',`${date}-${meeting.time}`);
    entry.dataset.rule=ruleFor(meeting,phase);
    const details=node('span');
    details.append(node('strong',meeting.title),ruleBadge(meeting));
    entry.append(node('span',timeLabel(meeting.time),'schedule-week-time'),details);
    item.append(entry);
    list.append(item);
   }
   day.append(heading,list);
   days.push(day);
  }
  return days.length?days:[node('p','No required meetings this week.','empty')];
 });
}

function historyRecords(){
 const scope=$('history-scope').value,all=active().sort(byNewest);
 return scope==='week'?all.filter(r=>weekStart(r.date)===weekStart(historyDate)):all;
}
function recordCard(r){
 const item=node('article',undefined,'record');
 item.append(node('p',`${fmt(r.date,{weekday:'short',month:'short',day:'numeric',year:'numeric'})} · ${timeLabel(r.time)}`,'eyebrow'),node('h3',r.title),node('span',kindLabel(r),'meeting-kind'));
 const where=place(r);if(where&&!(meetingKind(r)==='club'&&where===CLUB))item.append(node('p',where));
 item.append(node('p',isHI(r)?'Counts toward weekly H&I requirement':countsToward(r)?'Counts toward weekly requirement':isHouseMeeting(r)?'House meeting · doesn’t count toward weekly requirement':'Not counted toward weekly requirement','hint'));
 if(r.notes)item.append(node('p',r.notes,'record-notes'));
 item.append(node('p',`Recorded ${dallasStamp(r.createdAt)} Dallas time`,'hint'));
 if(r.changes.length>1)item.append(node('p',`Last changed ${dallasStamp(r.updatedAt)} · ${r.changes.length-1} change(s)`,'hint'));
 const actions=node('div',undefined,'actions');
 actions.append(button('Edit',()=>openEntry(r),undefined,'edit-'+r.id),button('Remove',()=>removeRecord(r),undefined,'remove-'+r.id));
 item.append(actions);return item;
}
function renderHistory(now){
 const scope=$('history-scope').value;
 setValue($('history-date'),historyDate);
 $('history-date-label').hidden=scope!=='week';
 $('share-report').textContent=canShareFiles()?'Share with staff':'Download report';
 if(scope==='weeks'){
  const weeks=weekSummaries();
  $('history-summary').textContent=weeks.length?`${weeks.length} week${weeks.length===1?'':'s'} · ${weeks.filter(w=>w.status==='met').length} met · ${weeks.filter(w=>w.status==='missed').length} missed`:'';
  keyed($('history-list'),JSON.stringify(['weeks',phase,weeks]),()=>weeks.length?weeks.map(w=>{
   const b=button('',()=>{historyDate=w.week;$('history-scope').value='week';render();},'week-card '+w.status,'week-'+w.week);
   b.append(node('span',weekLabel(w.week),'week-card-range'),node('span',`${w.counted>GOAL?`${w.counted} counted (${GOAL} required)`:`${w.counted} of ${GOAL} counted`}${w.logged>w.counted?` · ${w.logged} logged`:''}${hiSummary(w.hi)}${phase==='three'?'':' · Check-in: '+w.checkin.toLowerCase()}`,'week-card-count'),node('span',STATUS_LABEL[w.status],'status-chip'));
   b.setAttribute('aria-label',`${weekLabel(w.week)}: ${ofGoal(w.counted)} counted, ${STATUS_LABEL[w.status]}${hiSummary(w.hi)}. Show this week.`);
   return b;
  }):[node('p','No meetings logged yet. Weeks appear here once you log your first meeting.','empty')]);
  return;
 }
 const records=historyRecords();
 let summary=records.length+' logged · '+countedOnce(records)+' counted toward weekly meeting requirements'+hiSummary(hiTotal(records));
 if(scope==='week')summary+=` · ${STATUS_LABEL[weekStatus(weekStart(historyDate),countedOnce(records),now)]}`;
 $('history-summary').textContent=summary;
 keyed($('history-list'),JSON.stringify([scope,records.map(r=>r.id+r.updatedAt)]),()=>records.length?records.map(recordCard):[node('p','No meetings logged for this range. Check one off in the schedule or log an outside meeting.','empty')]);
}

function backupDue(){
 // Remind when something changed since the last backup and that backup (or, with none, the first entry) is over a week old.
 const changes=[...store.records.map(r=>Date.parse(r.updatedAt)),...Object.values(store.checkins||{}).map(c=>Date.parse(c.updatedAt))];
 if(!changes.length)return false;
 const last=store.lastBackup?Date.parse(store.lastBackup):0;
 if(!changes.some(t=>t>last))return false;
 const since=last||Math.min(...store.records.map(r=>Date.parse(r.createdAt)),...changes);
 return Date.now()-since>BACKUP_REMINDER_DAYS*864e5;
}

function render(){
 const tracking=phase!=='one';
 const clock=new Date(),now=dallasNow(clock);
 // If the app stays open (or is resumed) past midnight, move "today" views forward.
 if(now.date!==today){if(selected===today)selected=now.date;if(historyDate===today)historyDate=now.date;today=now.date;}

 $('phase-indicator').textContent=PHASE_LABELS[phase];
 $('overview-phase').textContent=phase==='three'?TILLMAN:PHASE_LABELS[phase].toUpperCase();
 for(const id of ['attendance-overview','history-tab','outside-callout','attendance-tools'])$(id).hidden=!tracking;
 $('phase-one-key').hidden=phase!=='one';
 $('phase-two-key').hidden=phase!=='two';
 $('phase-three-key').hidden=$('hi-callout').hidden=phase!=='three';
 $('outside-signout').hidden=phase!=='two';
 $('schedule-view').hidden=view!=='schedule';$('week-view').hidden=view!=='week';$('history-view').hidden=!tracking||view!=='history';
 $('intro-eyebrow').textContent=tracking?'YOUR RECOVERY, YOUR RECORD':'YOUR DAY, AT A GLANCE';
 const relative={[now.date]:'Today',[shiftDate(now.date,1)]:'Tomorrow',[shiftDate(now.date,-1)]:'Yesterday'}[selected];
 $('intro-title').textContent=view==='history'?'Your record.':view==='week'?'Weekly schedule.':relative?`${relative}’s meetings.`:`Meetings for ${fmt(selected,{weekday:'long',month:'short',day:'numeric'})}.`;
 $('intro-subtitle').textContent=tracking?'Your schedule, with a personal record of showing up.':'A little clarity for the day ahead.';
 $('settings-phase-description').textContent=phase==='three'?'Phase 3 (Tillman House) tracks three meetings and one H&I service activity per week, plus the Monday 8 p.m. house meeting.':tracking?`Phase Two shows Phase Two requirements and adds personal attendance tracking with a ${GOAL_WORD}-meeting weekly requirement.`:'Phase One shows the original schedule and attendance requirements.';
 for(const el of document.querySelectorAll('.goal-word'))el.textContent=GOAL_WORD;
 $('install-note').hidden=!(tracking&&isIOS&&!isStandalone());
 $('backup-reminder').hidden=!(tracking&&!blocked&&!reminderSnoozed&&backupDue());
 $('backup-reminder-text').textContent=store.lastBackup?`Your last backup was more than ${BACKUP_REMINDER_DAYS} days ago, and your records have changed since.`:'You haven’t backed up your records yet.';

 const {next,nextDay}=renderOverview(now,tracking,clock);
 renderEssentials(now,tracking,clock);
 renderCheckin(now);
 if(tracking)renderWeek(now);
 renderSchedule(now,tracking,next,nextDay);
 if(view==='week')renderScheduleWeek(now);
 if(tracking)renderHistory(now);

 renderSobriety(now);
 $('backup-info').textContent=store.lastBackup?`Last backup: ${dallasStamp(store.lastBackup)} Dallas time. Keep the file somewhere safe.`:'No backup saved yet.';
 $('connection').classList.toggle('offline',!navigator.onLine);
 $('connection').textContent=navigator.onLine?(tracking?'Saved on device':'Daily schedule'):(tracking?'Offline · saved on device':'Offline');
}
function setView(next){
 if(next==='history'&&phase==='one')next='schedule';
 if(next!==view)clearStatus();
 view=next;
 for(const name of ['schedule','week','history']){if(name===next)$(name+'-tab').setAttribute('aria-current','page');else $(name+'-tab').removeAttribute('aria-current');}
 render();
}
$('schedule-tab').onclick=()=>setView('schedule');
$('week-tab').onclick=()=>setView('week');
$('history-tab').onclick=()=>setView('history');
$('prev-week').onclick=()=>{selected=shiftDate(selected,-7);render();};
$('next-week').onclick=()=>{selected=shiftDate(selected,7);render();};
$('this-week').onclick=()=>{selected=dallasNow().date;render();$('schedule-week-heading').focus();};
$('required-only').onchange=render;
$('prev').onclick=()=>{selected=shiftDate(selected,-1);render();};
$('next').onclick=()=>{selected=shiftDate(selected,1);render();};
$('today').onclick=()=>{selected=dallasNow().date;render();};
$('selected-date').onchange=e=>{if(e.target.value){selected=e.target.value;render();}};
$('history-date').onchange=e=>{if(e.target.value){historyDate=e.target.value;render();}};
$('history-scope').onchange=render;
$('add-meeting').onclick=()=>openEntry();
$('add-hi').onclick=()=>openEntry(null,'hi');

/* ---------- Files: share sheet on phones, download elsewhere ---------- */
function download(content,name,type){const url=URL.createObjectURL(new Blob([content],{type}));const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}
function canShareFiles(){try{return matchMedia('(pointer:coarse)').matches&&!!navigator.canShare?.({files:[new File(['x'],'x.txt',{type:'text/plain'})]});}catch{return false;}}
// Must be called directly from a tap so the share sheet is allowed to open.
async function deliver(content,name,type,{title,text}={}){
 if(canShareFiles()){
  const file=new File([content],name,{type});
  if(navigator.canShare({files:[file]})){
   try{await navigator.share(text?{files:[file],title,text}:{files:[file],title});return 'shared';}
   catch(err){if(err.name==='AbortError')return 'cancelled';}
  }
 }
 download(content,name,type);return 'downloaded';
}

/* ---------- Calendars ---------- */
// Each feed is a static .ics file next to the app, rebuilt by tools/release.mjs.
function wireCalendar({feedFile,subscribe,google,download:downloadButton,build,fileName,done,leadWithGoogle=true}){
 const feed=new URL('./'+feedFile,location.href);
 const webcal='webcal://'+feed.host+feed.pathname;
 $(subscribe).href=webcal;
 $(google).href='https://calendar.google.com/calendar/r?cid='+encodeURIComponent(webcal);
 // Android has no webcal handler; hide Subscribe there.
 if(/Android/i.test(navigator.userAgent)){$(subscribe).hidden=true;if(leadWithGoogle)$(google).classList.add('primary');}
 $(downloadButton).onclick=()=>{download(build(),fileName,'text/calendar;charset=utf-8');status(done);};
}
wireCalendar({feedFile:'phase-one-mandatory.ics',subscribe:'calendar-subscribe',google:'calendar-google',download:'calendar-download',build:phaseOneMandatoryCalendar,fileName:'phase-one-mandatory-meetings.ics',done:'Calendar file downloaded. Open it to add the meetings to your calendar.'});
wireCalendar({feedFile:'phase-two-mandatory.ics',subscribe:'calendar2-subscribe',google:'calendar2-google',download:'calendar2-download',build:phaseTwoMandatoryCalendar,fileName:'phase-two-required-meetings.ics',done:'Calendar file downloaded. Open it to add the meetings to your calendar.'});
wireCalendar({feedFile:'phase-three-mandatory.ics',subscribe:'calendar3-subscribe',google:'calendar3-google',download:'calendar3-download',build:phaseThreeMandatoryCalendar,fileName:'tillman-house-meeting.ics',done:'Calendar file downloaded. Open it to add the Tillman House meeting.'});
wireCalendar({feedFile:'weekly-checkin.ics',subscribe:'checkin-cal-subscribe',google:'checkin-cal-google',download:'checkin-cal-download',build:weeklyCheckinCalendar,fileName:'weekly-check-in-reminder.ics',done:'Calendar file downloaded. Open it and choose Add All to get the Sunday reminder.',leadWithGoogle:false});

/* ---------- Sobriety date ---------- */
// Days since the sobriety date, counted on Dallas calendar dates.
const daysBetween=(from,to)=>Math.round((dateFor(to)-dateFor(from))/864e5);
function soberMilestone(start,today,days){
 if(days===30||days===60||days===90)return `${days} days today`;
 const [sy,sm,sd]=start.split('-').map(Number),[ty,tm,td]=today.split('-').map(Number);
 if(sd!==td)return '';
 const months=(ty-sy)*12+(tm-sm);
 if(months>0&&months%12===0)return `${months/12} year${months===12?'':'s'} today`;
 return [6,9,18].includes(months)?`${months} months today`:'';
}
function renderSobriety(now){
 const el=$('sobriety'),input=$('sobriety-date');
 input.max=now.date;
 // Leave a picked-but-unsaved date alone until Save or Clear.
 if(!input.dataset.dirty)setValue(input,sobrietyDate||'');
 $('sobriety-save').disabled=!input.value||input.value===sobrietyDate;
 $('sobriety-clear').hidden=!sobrietyDate;
 if(!sobrietyDate||sobrietyDate>now.date){el.hidden=true;return;}
 const days=daysBetween(sobrietyDate,now.date),milestone=days?soberMilestone(sobrietyDate,now.date,days):'';
 el.hidden=false;el.classList.toggle('milestone',!!milestone);
 $('sobriety-count').textContent=days?`${days.toLocaleString('en-US')} day${days===1?'':'s'}`:'Starts today';
 $('sobriety-label').textContent=milestone||(days?'sober':'sobriety date');
 el.title=`Sober since ${fmt(sobrietyDate,{month:'long',day:'numeric',year:'numeric'})}`;
}
function saveSobriety(value){
 $('sobriety-error').textContent='';
 if(value&&(!isIsoDate(value)||value>dallasNow().date)){$('sobriety-error').textContent='Choose today or an earlier date.';return;}
 try{if(value)localStorage.setItem(SOBRIETY_KEY,value);else localStorage.removeItem(SOBRIETY_KEY);}
 catch{$('sobriety-error').textContent='Could not save on this device. Check browser storage and try again.';return;}
 sobrietyDate=value||null;delete $('sobriety-date').dataset.dirty;render();
 status(value?'Sobriety date saved.':'Sobriety date cleared.');
}
const sobrietyEdited=()=>{const input=$('sobriety-date');input.dataset.dirty='1';$('sobriety-error').textContent='';$('sobriety-save').disabled=!input.value||input.value===sobrietyDate;};
$('sobriety-date').oninput=sobrietyEdited;
$('sobriety-date').onchange=sobrietyEdited;
$('sobriety-save').onclick=()=>saveSobriety($('sobriety-date').value);
$('sobriety-clear').onclick=()=>{$('sobriety-date').value='';saveSobriety('');};

/* ---------- Appearance ---------- */
// "system" follows the device. The head script applies the resolved theme before first paint.
const themeMedia=matchMedia('(prefers-color-scheme: dark)');
function themeChoice(){
 try{const v=localStorage.getItem(THEME_KEY);if(v==='light'||v==='dark'||v==='system')return v;}catch{}
 return 'system';
}
function applyTheme(choice=themeChoice()){
 const theme=choice==='system'?(themeMedia.matches?'dark':'light'):choice;
 document.documentElement.dataset.theme=theme;
 document.documentElement.dataset.themeChoice=choice;
 const meta=document.querySelector('meta[name="theme-color"]');
 if(meta)meta.content=theme==='dark'?'#141729':'#F4F1FB';
 const apple=document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
 if(apple)apple.content=theme==='dark'?'black':'default';
 for(const btn of document.querySelectorAll('#theme-switch [data-theme-choice]')){
  const on=btn.dataset.themeChoice===choice;
  btn.setAttribute('aria-checked',on?'true':'false');
  btn.tabIndex=on?0:-1;
 }
 const note=$('theme-status');
 if(note)note.textContent=choice==='system'?`Following this device · ${theme==='dark'?'Dark':'Light'}`:`${theme==='dark'?'Dark':'Light'} mode is on for this app.`;
}
function saveTheme(choice){
 if(choice!=='light'&&choice!=='dark'&&choice!=='system')return;
 try{localStorage.setItem(THEME_KEY,choice);}
 catch{applyTheme(choice);status('Could not save appearance on this device. It will apply until you leave.');return;}
 applyTheme(choice);
}
const themeButtons=[...document.querySelectorAll('#theme-switch [data-theme-choice]')];
themeButtons.forEach((btn,i)=>{
 btn.onclick=()=>saveTheme(btn.dataset.themeChoice);
 btn.onkeydown=e=>{
  const dir=e.key==='ArrowRight'||e.key==='ArrowDown'?1:e.key==='ArrowLeft'||e.key==='ArrowUp'?-1:0;
  if(!dir)return;
  e.preventDefault();
  const next=themeButtons[(i+dir+themeButtons.length)%themeButtons.length];
  saveTheme(next.dataset.themeChoice);next.focus();
 };
});
themeMedia.addEventListener('change',()=>{if(themeChoice()==='system')applyTheme('system');});
applyTheme();

/* ---------- Weekly check-in ---------- */
// A completed check-in collapses to a one-line summary; this holds the week whose checklist the user reopened.
let checkinOpenWeek=null;
const checkinFor=week=>store.checkins?.[week]||{sheet:null,addon:null};
const checkinDone=c=>!!(c.sheet&&c.addon);
const CHECKIN_LABEL=c=>checkinDone(c)?'Done':c.sheet||c.addon?'Partly done':'Not marked';
// Shown only when the schedule is on a Saturday or Sunday; it tracks the check-in for the week being viewed.
function renderCheckin(now){
 const weekday=dateFor(selected).getUTCDay(),card=$('checkin-card');
 card.hidden=phase==='three'||!(weekday===0||weekday===6);
 if(card.hidden)return;
 const week=weekStart(selected),sunday=shiftDate(week,6),c=checkinFor(week),done=checkinDone(c);
 const past=sunday<now.date,soon=sunday===now.date||sunday===shiftDate(now.date,1);
 card.dataset.week=week;
 const expanded=done&&checkinOpenWeek===week;
 card.className='checkin'+(done?' done':(past||soon)?' due':'')+(done&&!expanded?' collapsed':'');
 $('checkin-body').hidden=done&&!expanded;
 $('checkin-toggle').hidden=!done;
 $('checkin-toggle').textContent=expanded?'Hide':'Review';
 $('checkin-toggle').setAttribute('aria-label',expanded?'Hide checklist':'Review checklist');
 $('checkin-toggle').setAttribute('aria-expanded',String(expanded));
 $('checkin-sheet').checked=!!c.sheet;$('checkin-addon').checked=!!c.addon;
 const sun=fmt(sunday,{weekday:'short',month:'short',day:'numeric'}).toUpperCase();
 $('checkin-due').textContent=done?'✓ DONE':past?`WAS DUE ${sun}`:sunday===now.date?'DUE TODAY':sunday===shiftDate(now.date,1)?'DUE TOMORROW':`DUE ${sun}`;
 const range=`${fmt(week,{month:'short',day:'numeric'})} – ${fmt(sunday,{month:'short',day:'numeric'})}`;
 $('checkin-message').textContent=done?'Weekly check-in completed.'
  :past?`The check-in for ${range} isn’t marked done. If you turned it in, check it off below.`
  :c.sheet?'Sheet turned in. Don’t forget to scan the QR code for the add-on check-in.'
  :c.addon?'Add-on check-in done. Don’t forget to turn in the sheet.'
  :`Turn in your completed check-in sheet by Sunday${sunday===now.date?' (today)':''}, and scan its QR code for the quick add-on check-in.`;
 $('checkin-link').hidden=!CHECKIN_FORM_URL||done;
 if(CHECKIN_FORM_URL)$('checkin-link').href=CHECKIN_FORM_URL;
}
function setCheckin(field,checked){
 const week=$('checkin-card').dataset.week,at=new Date().toISOString(),c=checkinFor(week);
 const next={...store,checkins:{...(store.checkins||{}),[week]:{sheet:c.sheet??null,addon:c.addon??null,[field]:checked?at:null,updatedAt:at}}};
 if(!persist(next)){render();return;}
 const nowDone=checkinDone(checkinFor(week));
 // Collapse to the summary as soon as both items are checked; keep keyboard focus on the card.
 if(nowDone)checkinOpenWeek=null;
 render();
 if(nowDone){$('checkin-toggle').focus();status('Weekly check-in marked done.');}
}
$('checkin-toggle').onclick=()=>{const week=$('checkin-card').dataset.week;checkinOpenWeek=checkinOpenWeek===week?null:week;render();};
$('checkin-sheet').onchange=e=>setCheckin('sheet',e.target.checked);
$('checkin-addon').onchange=e=>setCheckin('addon',e.target.checked);

/* ---------- Share the app ---------- */
const appUrl=document.querySelector('link[rel="canonical"]').href;
const shareFeedback=$('share-feedback');
const shareAddress=$('share-address');
const shareAddressLabel=$('share-address-label');
const shareConfirmation=$('share-confirmation');
let shareConfirmationTimer;
shareAddress.value=appUrl;
$('share-summary').onclick=async()=>{
 // Phones get the share sheet. A computer copies the public link.
 if(matchMedia('(pointer:coarse)').matches&&navigator.share){
  try{await navigator.share({title:'24 Meeting Tracker',url:appUrl});return;}
  catch(error){if(error.name==='AbortError')return;}
  try{await navigator.share({title:'24 Meeting Tracker',text:appUrl});return;}
  catch(error){if(error.name==='AbortError')return;}
 }
 try{
  await navigator.clipboard.writeText(appUrl);
  clearTimeout(shareConfirmationTimer);
  shareConfirmation.textContent='Link copied';
  shareConfirmationTimer=setTimeout(()=>{shareConfirmation.textContent='';},3000);
 }
 catch{status(`Copy this link: ${appUrl}`);}
};
$('show-share-qr').onclick=()=>{
 shareFeedback.textContent='';
 shareAddressLabel.hidden=true;
 $('share-dialog').showModal();
};
$('copy-app-link').onclick=async()=>{
 try{
  await navigator.clipboard.writeText(appUrl);
  shareFeedback.textContent='Link copied.';
 }catch{
  shareFeedback.textContent='Copy the app link below.';
  shareAddressLabel.hidden=false;
  shareAddress.select();
 }
};

/* ---------- Backups ---------- */
async function backup(safety=false){
 if(blocked){let raw='';try{raw=localStorage.getItem(KEY)||'';}catch{}download(raw,`meeting-log-unreadable-${dallasNow().date}.txt`,'text/plain');return;}
 const at=new Date().toISOString();
 const content=JSON.stringify({...store,lastBackup:at,settings:{sobrietyDate}},null,2);
 const name=`meeting-log-${safety?'before-import-':''}${dallasNow().date}.json`;
 // The safety copy runs after a file is read, when the share sheet is no longer allowed, so it always downloads.
 const result=safety?(download(content,name,'application/json'),'downloaded'):await deliver(content,name,'application/json',{title:'Meeting log backup'});
 if(result==='cancelled'){status('Backup not saved.');return;}
 persist({...store,lastBackup:at});reminderSnoozed=false;render();
 if(!safety)status(result==='shared'?'Backup ready. Save it somewhere safe, such as Files or iCloud Drive.':'Backup downloaded. Keep the file somewhere safe.');
}
$('backup').onclick=()=>backup();
$('reminder-backup').onclick=()=>backup();
$('reminder-later').onclick=()=>{reminderSnoozed=true;render();};
$('restore').onclick=()=>$('backup-file').click();
$('backup-file').onchange=async e=>{
 const file=e.target.files[0];if(!file)return;
 try{
  if(file.size>25000000)throw Error('This backup is too large (maximum 25 MB).');
  const data=JSON.parse(await file.text()),incoming=validateStore(data),settings=backupSettings(data);
  if(!confirm(`Merge ${incoming.records.length} backup records? Matching IDs keep the most recently changed version. A safety backup will download first.`))return;
  await backup(true);
  if(blocked){if(!confirm('Existing saved data is unreadable. A raw safety copy was downloaded. Replace it with this validated backup?'))return;blocked=false;}
  if(!persist(mergeStores(store,incoming)))return;
  // Bring over the sobriety date: automatically if this device has none, otherwise only if the user agrees.
  const backupDate=settings.sobrietyDate&&settings.sobrietyDate<=dallasNow().date?settings.sobrietyDate:null;
  let dateNote='';
  if(backupDate&&backupDate!==sobrietyDate&&(!sobrietyDate||confirm(`The backup’s sobriety date is ${fmt(backupDate)}. This device has ${fmt(sobrietyDate)}. Use the backup’s date?`))){
   try{localStorage.setItem(SOBRIETY_KEY,backupDate);sobrietyDate=backupDate;delete $('sobriety-date').dataset.dirty;dateNote=' Sobriety date restored.';}catch{}
  }
  render();status('Backup merged successfully.'+dateNote);
 }catch(err){status(`Import failed: ${err.message}`,{sticky:true});}
 finally{e.target.value='';}
};

/* ---------- Reports ---------- */
function report(){
 const scope=$('history-scope').value,now=dallasNow();
 if(scope==='weeks'){
  const weeks=weekSummaries();
  const includeHI=showHI(weeks.reduce((sum,w)=>sum+w.hi,0)),includeCheckin=phase!=='three';
  const extraColumns=[...(includeHI?['H&I logged']:[]),...(includeCheckin?['Weekly check-in']:[])];
  const extraValues=w=>[...(includeHI?[String(w.hi)]:[]),...(includeCheckin?[w.checkin]:[])];
  return {scope,slug:'weekly-summary',range:'Week-by-week summary (Monday–Sunday)',
   summary:`${weeks.length} weeks · ${weeks.filter(w=>w.status==='met').length} met · ${weeks.filter(w=>w.status==='missed').length} missed · ${GOAL} required per week`,
   columns:['Week (Mon–Sun)','Counted meetings','Logged meetings','Meeting status',...extraColumns],
   rows:weeks.map(w=>[weekLabel(w.week),ofGoal(w.counted),String(w.logged),STATUS_LABEL[w.status],...extraValues(w)]),
   csv:[['Week starting','Week ending','Counted meetings','Logged meetings','Weekly requirement','Meeting status',...extraColumns],...weeks.map(w=>[w.week,shiftDate(w.week,6),w.counted,w.logged,GOAL,STATUS_LABEL[w.status],...extraValues(w)])],
   lines:weeks.map(w=>`${weekLabel(w.week)}: ${ofGoal(w.counted)} · ${STATUS_LABEL[w.status]}${hiSummary(w.hi)}${includeCheckin?' · check-in '+w.checkin.toLowerCase():''}`)};
 }
 const records=historyRecords(),counted=countedOnce(records),week=weekStart(historyDate);
 const chronological=[...records].reverse();
 return {scope,slug:scope==='all'?'all':`week-of-${week}`,
  range:scope==='all'?'All logged attendance':`Monday ${fmt(week)} – Sunday ${fmt(shiftDate(week,6))}`,
  summary:`${records.length} logged · ${counted} counted toward weekly meeting requirements`+hiSummary(hiTotal(records))+(scope==='week'?` · ${ofGoal(counted)} · ${STATUS_LABEL[weekStatus(week,counted,now)]}`:''),
  columns:['Date / time','Meeting / location','Requirement','Recorded / changed'],
  rows:chronological.map(r=>[`${fmt(r.date)} ${timeLabel(r.time)}`,[r.title,kindLabel(r),place(r),r.notes].filter(Boolean).join('\n'),requirementLabel(r),`Recorded: ${dallasStamp(r.createdAt)}\nChanged: ${dallasStamp(r.updatedAt)}`]),
  csv:[['Meeting date','Start time (Dallas)','Meeting','Location','Meeting type','Counts toward requirement','Notes','Recorded at','Last changed at'],...chronological.map(r=>[r.date,r.time,r.title,place(r),kindLabel(r),isHI(r)?'H&I only':countsToward(r)?'Yes':'No',r.notes,r.createdAt,r.updatedAt])],
  lines:chronological.map(r=>`${fmt(r.date,{weekday:'short',month:'short',day:'numeric'})} ${timeLabel(r.time)} — ${r.title} (${kindLabel(r)})${countsToward(r)||isHI(r)?'':' · not counted'}`)};
}
function reportNode(rep){
 const area=document.createElement('div');
 area.append(node('h1','Personal meeting attendance record'),node('p','Dallas 24 Hour Club · Self-reported attendance · All meeting times in America/Chicago'),node('p',rep.range),node('p',rep.summary));
 const table=node('table'),head=node('tr');
 for(const h of rep.columns)head.append(node('th',h));
 table.append(head);
 for(const row of rep.rows){const tr=node('tr');for(const cell of row)tr.append(node('td',cell));table.append(tr);}
 area.append(table,node('p',`Generated ${dallasStamp(new Date().toISOString())} Dallas time. Entries are personally recorded and have not been independently verified.`));
 return area;
}
$('print-report').onclick=()=>{$('print-area').replaceChildren(...reportNode(report()).childNodes);window.print();};
$('export-csv').onclick=()=>{
 const rep=report();
 const quote=v=>'"'+String(v).replace(/^[=+@\-\t\r]/,"'$&").replaceAll('"','""')+'"';
 deliver('﻿'+rep.csv.map(row=>row.map(quote).join(',')).join('\r\n'),`meeting-attendance-${rep.slug}.csv`,'text/csv;charset=utf-8',{title:'Meeting attendance (CSV)'});
};
$('share-report').onclick=async()=>{
 const rep=report();
 const html=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Meeting attendance · ${rep.range}</title><style>body{font-family:Arial,sans-serif;color:#111;margin:24px;font-size:14px}h1{font-size:22px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #999;text-align:left;padding:8px;vertical-align:top;white-space:pre-line}th{background:#eee}</style></head><body>${reportNode(rep).innerHTML}</body></html>`;
 const text=`Meeting attendance — ${rep.range}\n${rep.summary}\n\n${rep.lines.join('\n')}`;
 const result=await deliver(html,`meeting-attendance-${rep.slug}.html`,'text/html',{title:'Meeting attendance',text});
 if(result==='downloaded')status('Report downloaded. Open it to print or attach it to an email.');
};

/* ---------- Other tabs, timers, app updates ---------- */
window.addEventListener('storage',e=>{
 if(e.key===SOBRIETY_KEY||e.key===null){sobrietyDate=isIsoDate(e.newValue)?e.newValue:null;render();}
 if(e.key===THEME_KEY||e.key===null)applyTheme();
 if(e.key===PHASE_KEY||e.key===null){phase=e.key===null?'one':e.newValue==='two'?'two':'one';$('entry-dialog').close();setView('schedule');}
 if(e.key===KEY||e.key===null){try{store=e.newValue?validateStore(JSON.parse(e.newValue)):emptyStore();blocked=false;render();status('Records refreshed from another tab.');}catch{blocked=true;status('Saved data changed but could not be read. Saving is paused.',{sticky:true});}}
});
window.addEventListener('online',render);window.addEventListener('offline',render);
document.addEventListener('visibilitychange',()=>{if(!document.hidden){render();checkForUpdates();}});
setInterval(()=>{if(!$('entry-dialog').open&&!$('phase-dialog').open)render();},15000);
render();
if(phase!=='one')requestPersistence();
if(blocked)status('Saved data could not be read. Saving is paused to protect it. Download a safety copy using Backups, then restore a valid backup.',{sticky:true});

function showUpdate(message,label,action){
 $('update-text').textContent=message;$('update-action').textContent=label;$('update-action').onclick=action;$('update-banner').hidden=false;
}
let swReg=null,lastUpdateCheck=0;
function checkForUpdates(){
 if(!swReg||!navigator.onLine||Date.now()-lastUpdateCheck<30*60*1000)return;
 lastUpdateCheck=Date.now();
 navigator.serviceWorker.controller?.postMessage('CHECK_FOR_UPDATES');
 swReg.update().catch(()=>{});
}
if('serviceWorker' in navigator){
 const hadController=!!navigator.serviceWorker.controller;
 navigator.serviceWorker.register('./sw.js').then(async reg=>{
  swReg=reg;
  await navigator.serviceWorker.ready;
  $('offline-status').textContent='Offline access is ready on this device.';
  const applyWaiting=()=>reg.waiting?.postMessage('SKIP_WAITING');
  const offer=()=>{$('update').hidden=false;$('update').onclick=applyWaiting;showUpdate('An app update is ready.','Load update',applyWaiting);};
  if(reg.waiting)offer();
  reg.addEventListener('updatefound',()=>reg.installing?.addEventListener('statechange',()=>{if(reg.waiting&&navigator.serviceWorker.controller)offer();}));
  checkForUpdates();
 }).catch(()=>{$('offline-status').textContent='Offline installation needs a hosted HTTPS address.';});
 navigator.serviceWorker.addEventListener('message',e=>{if(e.data==='APP_UPDATED')showUpdate('The schedule or app was updated.','Reload',()=>location.reload());});
 // Reload once when a new version takes over, but not on the very first install.
 let reloading=false;
 navigator.serviceWorker.addEventListener('controllerchange',()=>{if(hadController&&!reloading){reloading=true;location.reload();}});
}
