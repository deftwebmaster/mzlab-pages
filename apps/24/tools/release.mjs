#!/usr/bin/env node
// Prepares the app in ../meetings for upload.
//
//   node tools/release.mjs           Rebuild the calendar feeds and check the version is consistent.
//   node tools/release.mjs 1.5.0     Same, and set the app version to 1.5.0 first.
//   node tools/release.mjs --check   Change nothing; exit 1 if the feeds or the version are out of date.
//
// The version lives in two places that must match: VERSION in sw.js (changing it makes every
// installed copy download the new files) and the "Version x.y.z" footer in index.html.
// The .ics feeds are built from schedule.js, so any schedule change needs a rebuild.
import {readFileSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname,join} from 'node:path';

const APP=join(dirname(fileURLToPath(import.meta.url)),'..','meetings');
const {phaseOneMandatoryCalendar,phaseTwoMandatoryCalendar,phaseThreeMandatoryCalendar,weeklyCheckinCalendar}=await import(join(APP,'schedule.js'));
const {isIsoDate}=await import(join(APP,'storage.js'));

const args=process.argv.slice(2),check=args.includes('--check');
const newVersion=args.find(a=>!a.startsWith('--'));
if(newVersion&&!/^\d+\.\d+\.\d+$/.test(newVersion)){console.error(`Version must look like 1.5.0, not "${newVersion}".`);process.exit(2);}
if(newVersion&&check){console.error('Use either a version or --check, not both.');process.exit(2);}

const read=f=>readFileSync(join(APP,f),'utf8');
let problems=0;
const problem=msg=>{problems++;console.error('✗ '+msg);};

/* ---------- Version ---------- */
const SW_RE=/const VERSION='(\d+\.\d+\.\d+)';/;
const FOOTER_RE=/<span class="app-version">Version (\d+\.\d+\.\d+)<\/span>/;
let sw=read('sw.js'),html=read('index.html');
const swVersion=sw.match(SW_RE)?.[1],footerVersion=html.match(FOOTER_RE)?.[1];
if(!swVersion)problem('Could not find VERSION in sw.js.');
if(!footerVersion)problem('Could not find the version in the index.html footer.');
if(newVersion&&swVersion&&footerVersion){
 sw=sw.replace(SW_RE,`const VERSION='${newVersion}';`);
 html=html.replace(FOOTER_RE,`<span class="app-version">Version ${newVersion}</span>`);
 writeFileSync(join(APP,'sw.js'),sw);writeFileSync(join(APP,'index.html'),html);
 console.log(`✓ Version ${swVersion} → ${newVersion} (sw.js and index.html)`);
}else if(swVersion&&footerVersion&&swVersion!==footerVersion){
 problem(`Version mismatch: sw.js says ${swVersion}, index.html footer says ${footerVersion}. Run: node tools/release.mjs <version>`);
}else if(swVersion)console.log(`✓ Version ${swVersion}`);

/* ---------- Calendar feeds ---------- */
// Keep valid feeds anchored to their original first occurrence. Rebuild from that
// date for comparison so recurrence dates, durations, and time-zone rules still match.
const unfold=ics=>ics.replace(/\r\n[ \t]/g,'');
const withoutStamp=ics=>unfold(ics).replace(/^DTSTAMP:[^\r\n]*\r\n/gm,'');
function matchesSchedule(ics,build){
 const starts=unfold(ics).split('BEGIN:VEVENT\r\n').slice(1).map(event=>{
  const match=event.match(/^DTSTART(?:;[^:]*)?:(\d{4})(\d{2})(\d{2})(?:T\d{6})?\r$/m);
  return match?.slice(1).join('-');
 });
 if(!starts.length||!starts.every(isIsoDate))return false;
 const start=starts.sort()[0];
 return withoutStamp(ics)===withoutStamp(build({start}));
}
const feeds=[
 ['phase-one-mandatory.ics',phaseOneMandatoryCalendar],
 ['phase-two-mandatory.ics',phaseTwoMandatoryCalendar],
 ['phase-three-mandatory.ics',phaseThreeMandatoryCalendar],
 ['weekly-checkin.ics',weeklyCheckinCalendar],
];
for(const [file,build] of feeds){
 let old='';try{old=read(file);}catch{}
 if(matchesSchedule(old,build)){console.log(`✓ ${file} is up to date`);continue;}
 if(check){problem(`${file} doesn’t match schedule.js. Run: node tools/release.mjs`);continue;}
 writeFileSync(join(APP,file),build());
 console.log(`✓ ${file} ${old?'rebuilt':'created'}`);
}

if(problems){console.error(`\n${problems} problem(s) found.`);process.exit(1);}
if(!check&&!newVersion)console.log('\nTip: if you changed any app files, also bump the version, e.g. node tools/release.mjs 1.5.1');
