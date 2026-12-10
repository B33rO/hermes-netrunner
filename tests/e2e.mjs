// End-to-end test: plays every challenge of every section in the real app, then checks the graders, the
// lesson flow and the streak rules. Run with: npm run test:e2e
import { launch, checker, sleep, PAGE_HELPERS } from './harness.mjs';

const app = await launch();
const t = checker();
let code = 1;
try {
  const boot = async () => { await app.ev(PAGE_HELPERS); };
  await app.reset(); await boot();
  const FB = 450; // feedback screens ignore the main button for 400 ms

  console.log('\nPlay all sections with correct answers');
  const units = await app.ev(`UNITS.map(u=>({id:u.id,name:u.name,n:u.qs.length}))`);
  let played = 0;
  for (let i = 0; i < units.length; i++) {
    const u = units[i];
    if (i === 0) await app.ev(`document.querySelector('#cta').click()`); // the home button starts the first section
    else await app.ev(`document.querySelector('#mainBtn').click()`);      // "Next: <section>" on the win screen
    const st0 = await app.ev(`({stage:L.stage,id:L.u.id})`);
    if (st0.stage !== 'brief' || st0.id !== u.id) { t.ok(false, `${u.id}: opens on its briefing`, JSON.stringify(st0)); break; }
    await app.ev(`document.querySelector('#mainBtn').click()`);
    let bad = '';
    for (let n = 0; n < u.n; n++) {
      const s = await app.ev(`T.state()`);
      if (s.stage !== 'ask') { bad = `question ${n}: stage ${s.stage}`; break; }
      await app.ev(`T.answer(true)`);
      const a = await app.ev(`({s:T.state(),good:document.querySelector('#sheet').classList.contains('good')})`);
      if (a.s.stage !== 'fb' || !a.good) { bad = `question ${n} (${s.type} #${s.k}) was not accepted: ${await app.ev('T.verdict()')}`; break; }
      played++;
      await sleep(FB);
      await app.ev(`document.querySelector('#mainBtn').click()`);
    }
    const end = await app.ev(`({stage:L&&L.stage,lv:S.lv[${JSON.stringify(u.id)}],hearts:L&&L.hearts,title:document.querySelector('.big')?.textContent,btn:document.querySelector('#mainBtn').textContent})`);
    t.ok(!bad && end.stage === 'end' && end.lv === 1 && end.title === 'Perfect lesson', `${u.id}: ${u.n} challenges, perfect lesson, level 1`, bad || JSON.stringify(end));
    if (bad) break;
    if (i < units.length - 1) { if (end.btn !== 'Next: ' + units[i + 1].name) t.ok(false, `${u.id}: win screen offers the next section`, end.btn); }
    else t.ok(end.btn === 'Back to course', 'last section: win screen goes back to the course', end.btn);
    await sleep(FB);
  }
  const total = units.reduce((a, u) => a + u.n, 0);
  t.ok(played === total, `all ${total} challenges were played and accepted`, `played ${played}`);
  await app.ev(`document.querySelector('#mainBtn').click()`);
  const home = await app.ev(`({view:VIEW,xp:S.xp,fin:!!document.querySelector('#fin'),cta:document.querySelector('#cta')?.textContent,next:document.querySelector('.chip.next')?.textContent,streak:S.streak})`);
  t.ok(home.view === 'home' && home.xp === 20 * units.length, 'XP: 20 per perfect lesson', JSON.stringify(home));
  t.ok(home.fin && /^Replay Files for level 2/.test(home.cta || '') && /replay for level 2/.test(home.next || ''), 'all done: course-complete banner and a replay suggestion', JSON.stringify(home));
  t.ok(home.streak === 1, 'one perfect lesson meets the daily goal and starts the streak', 'streak ' + home.streak);
  await app.shot('e2e-home-complete');

  console.log('\nMatch grader');
  await app.reset(); await boot();
  await app.ev(`S.unlockAll=true;save()`);
  for (const [unit, title] of [[5, 'Skill or plugin?'], [11, 'config.yaml or .env?']]) {
    await app.ev(`T.first(${unit},q=>q.q===${JSON.stringify(title)})`);
    // Pair each left item with the OTHER identical-looking right button (different pair index, same text).
    const r = await app.ev(`(()=>{const q=L.cur;const order=[[0,2],[2,0],[1,3],[3,1]];order.forEach(([l,r])=>{document.querySelector('.match [data-side="l"][data-j="'+l+'"]').click();document.querySelector('.match [data-side="r"][data-j="'+r+'"]').click()});
      return {stage:L.stage,hearts:L.hearts,mistakes:L.mistakes,verdict:T.verdict(),bad:document.querySelectorAll('.match .opt.bad').length}})()`);
    t.ok(r.stage === 'fb' && r.hearts === 5 && r.mistakes === 0 && r.bad === 0, `"${title}": the twin right-hand button is accepted`, JSON.stringify(r));
    t.ok(/All matched/.test(r.verdict) && r.verdict.length > 20, `"${title}": explanation shown when all matched`, r.verdict);
  }
  await app.ev(`T.first(0,q=>q.t==='match')`);
  const miss = await app.ev(`(()=>{const c=(s,j)=>document.querySelector('.match [data-side="'+s+'"][data-j="'+j+'"]').click();const out=[];
    c('l',0);c('r',1);out.push({h:L.hearts,m:L.mistakes,v:T.verdict(),bad:document.querySelectorAll('.match .opt.bad').length,pressed:document.querySelectorAll('.match [aria-pressed="true"]').length});
    c('l',0);c('r',2);out.push({h:L.hearts,m:L.mistakes,v:T.verdict()});
    c('l',0);c('r',0);out.push({h:L.hearts,m:L.mistakes,dis:document.querySelectorAll('.match .opt:disabled').length,op:getComputedStyle(document.querySelector('.match .opt.ok')).opacity});
    return out})()`);
  t.ok(miss[0].h === 5 && miss[0].m === 1 && miss[0].bad === 2 && /Not a pair/.test(miss[0].v), 'match: first miss is a mistake, shown in red with text, no heart lost', JSON.stringify(miss[0]));
  t.ok(miss[1].h === 4 && miss[1].m === 1 && /1 heart/.test(miss[1].v), 'match: second miss costs one heart, still one mistake', JSON.stringify(miss[1]));
  t.ok(miss[2].dis === 2 && miss[2].op === '1', 'match: matched pair is disabled and stays fully readable', JSON.stringify(miss[2]));
  t.ok((await app.ev(`document.querySelector('#verdict').getAttribute('aria-live')`)) === 'polite', 'feedback area is a live region');

  console.log('\nBuild grader in the app');
  const build = async (unit, first, line, want, label) => {
    await app.ev(`T.first(${unit},q=>q.t==='build'&&q.ans.join(' ').startsWith(${JSON.stringify(first)}))`);
    await app.ev(`T.build(${JSON.stringify(line)});document.querySelector('#mainBtn').click()`);
    const r = await app.ev(`({good:document.querySelector('#sheet').classList.contains('good'),hearts:L.hearts,v:T.verdict()})`);
    t.ok(r.good === want && r.hearts === (want ? 5 : 4), label, JSON.stringify(r));
  };
  await build(2, 'hermes logs gateway', ['hermes', 'logs', '-f', 'gateway'], true, 'hermes logs -f gateway is accepted');
  await build(3, 'hermes cron create', ['hermes', 'cron', 'create', '"0 16 * * 5"', '--deliver', 'telegram', '--no-agent', '--script', 'weekly.sh'], true, 'cron create with the options in another order is accepted');
  await build(3, 'hermes cron create', ['hermes', 'cron', 'create', '"0 16 * * 5"', '--script', 'telegram', '--no-agent', '--deliver', 'weekly.sh'], false, 'cron create with swapped option values is rejected');
  await build(7, 'hermes send', ['hermes', 'send', '"backup done"', '-t', 'telegram'], true, 'hermes send "backup done" -t telegram is accepted');
  await build(13, 'hermes security', ['hermes', 'security', 'audit'], true, 'hermes security audit is accepted');
  await build(13, 'hermes security', ['hermes', 'security', '--fix'], false, 'hermes security --fix is rejected');

  console.log('\nFeedback cannot be skipped by accident');
  await app.ev(`T.first(0,q=>q.t==='mc')`);
  await app.ev(`document.querySelector('.opts .opt[data-j="'+((L.cur.a+1)%4)+'"]').click()`);
  const k0 = await app.ev(`L.cur.k`);
  await app.click('#mainBtn', 2); // a real double-click on Check
  const dbl = await app.ev(`({stage:L.stage,k:L.cur.k,hearts:L.hearts,v:T.verdict(),focus:document.activeElement.id})`);
  t.ok(dbl.stage === 'fb' && dbl.k === k0 && /Answer:/.test(dbl.v), 'double-click on Check still shows the answer and the explanation', JSON.stringify(dbl));
  await sleep(FB); await app.key('Enter');
  t.ok((await app.ev(`L.stage`)) === 'ask', 'Enter continues after the pause');
  await app.ev(`T.first(0,q=>q.t==='mc')`);
  await app.key('1'); await app.key('Enter', { hold: true }); await app.key('Enter', { repeat: true });
  t.ok((await app.ev(`L.stage`)) === 'fb', 'a held Enter (key repeat) checks but does not dismiss the feedback');

  console.log('\nLeaving a lesson');
  await sleep(FB);
  await app.key('Escape');
  const l1 = await app.ev(`({inLesson:!!L,note:!document.querySelector('#leaveNote').hidden,text:document.querySelector('#leaveNote').textContent})`);
  t.ok(l1.inLesson && l1.note && /Leave this lesson/.test(l1.text), 'first Esc mid-lesson asks instead of leaving', JSON.stringify(l1));
  await app.key('Escape');
  t.ok((await app.ev(`!L&&VIEW==='home'`)), 'second Esc leaves');
  await app.ev(`T.first(0,q=>q.t==='mc');T.answer(true)`); await sleep(FB);
  await app.ev(`document.querySelector('#nav button[data-i="1"]').click()`);
  t.ok((await app.ev(`L&&L.u.id==='files'&&!document.querySelector('#leaveNote').hidden`)), 'sidebar click mid-lesson asks first');
  await sleep(4300);
  t.ok((await app.ev(`document.querySelector('#leaveNote').hidden`)), 'the leave notice disarms after 4 seconds');
  await app.ev(`document.querySelector('#quitBtn').click();document.querySelector('#quitBtn').click()`);
  t.ok((await app.ev(`!L`)), 'X twice leaves');
  await app.ev(`openUnit(0)`); await app.key('Escape');
  t.ok((await app.ev(`!L`)), 'Esc on the briefing leaves at once (nothing to lose)');

  console.log('\nEnter acts on the focused control');
  await app.ev(`openUnit(0);document.querySelector('#quitBtn').focus()`);
  await app.key('Enter');
  t.ok((await app.ev(`!L`)), 'Enter on the focused X leaves (it does not press Start)');
  await app.ev(`T.first(0,q=>q.t==='mc')`);
  await app.key('1');
  await app.ev(`document.querySelector('#briefBtn').focus()`); await app.key('Enter');
  const peek = await app.ev(`({open:!document.querySelector('#ovl').hidden,stage:L.stage,inert:document.querySelector('#app').inert,rows:document.querySelectorAll('#ovlB .ref tr').length})`);
  t.ok(peek.open && peek.stage === 'ask' && peek.inert && peek.rows > 3, 'Enter on Briefing opens the briefing and does not submit the answer', JSON.stringify(peek));
  const picked = await app.ev(`L.answer`);
  await app.key('2');
  t.ok((await app.ev(`L.answer`)) === picked, 'number keys do nothing while the briefing is open');
  await app.key('Escape');
  const peek2 = await app.ev(`({open:!document.querySelector('#ovl').hidden,inLesson:!!L,stage:L&&L.stage,focus:document.activeElement.id,answer:L&&L.answer})`);
  const peek2q = await app.ev(`document.activeElement.classList.contains('q')`);
  t.ok(!peek2.open && peek2.inLesson && peek2.stage === 'ask' && peek2q && peek2.answer === picked, 'Esc closes the briefing, keeps the lesson and the picked answer, and returns focus to the question', JSON.stringify(peek2));
  await app.key('Enter');
  const peek3 = await app.ev(`({open:!document.querySelector('#ovl').hidden,stage:L.stage})`);
  t.ok(!peek3.open && peek3.stage === 'fb', 'Enter after a briefing peek checks the answer (it does not reopen the briefing)', JSON.stringify(peek3));
  await app.ev(`document.querySelector('#briefBtn').click()`); await app.key('Escape');
  t.ok((await app.ev(`document.activeElement.id`)) === 'mainBtn', 'after a peek on a feedback screen, focus returns to Continue');

  console.log('\nKeyboard play');
  await app.ev(`T.first(0,q=>q.t==='match')`);
  t.ok((await app.ev(`document.activeElement.classList.contains('q')`)), 'a new question puts focus on its heading');
  const mk = await app.ev(`(()=>{const l=[...document.querySelectorAll('.match [data-side="l"]')],r=[...document.querySelectorAll('.match [data-side="r"]')];return l.map(b=>r.findIndex(x=>x.dataset.j===b.dataset.j)+1)})()`);
  for (let n = 0; n < 4; n++) { await app.key(String(n + 1)); await app.key(String(mk[n])); }
  const km = await app.ev(`({stage:L.stage,hearts:L.hearts,focus:document.activeElement.id})`);
  t.ok(km.stage === 'fb' && km.hearts === 5 && km.focus === 'mainBtn', 'match can be solved with the number keys alone', JSON.stringify(km));
  // A finished match shows each pair side by side, including the question whose right-hand labels repeat.
  const ROWS = `(()=>{const q=L.cur,b=[...document.querySelectorAll('.match .opt')],bad=[];
    for(let n=0;n<b.length;n+=2){const l=b[n],r=b[n+1];
      if(l.dataset.side!=='l'||r.dataset.side!=='r'||q.p[+l.dataset.j][1]!==q.p[+r.dataset.j][1]||l.querySelector('.k').textContent!==r.querySelector('.k').textContent||Math.abs(l.getBoundingClientRect().top-r.getBoundingClientRect().top)>1)bad.push(l.textContent+' | '+r.textContent)}
    return {rows:b.length/2,bad,verdict:T.verdict()}})()`;
  const rows1 = await app.ev(ROWS);
  t.ok(rows1.rows === 4 && rows1.bad.length === 0 && /^All matched/.test(rows1.verdict) && /Each row now shows a pair/.test(rows1.verdict), 'a finished match puts every right-hand box beside its partner', JSON.stringify(rows1));
  // Matched in an order that pairs each left item with the OTHER button carrying the same label.
  await app.ev(`T.first(11,q=>q.t==='match')`);
  await app.ev(`(()=>{const q=L.cur,l=[...document.querySelectorAll('.match [data-side="l"]')],r=[...document.querySelectorAll('.match [data-side="r"]')];
    l.forEach(a=>{const b=r.filter(x=>!x.disabled&&q.p[+x.dataset.j][1]===q.p[+a.dataset.j][1]).pop();a.click();b.click()})})()`);
  const rows2 = await app.ev(ROWS);
  t.ok(rows2.rows === 4 && rows2.bad.length === 0 && /^All matched/.test(rows2.verdict), 'the same holds when two pairs share a right-hand label (config.yaml or .env?)', JSON.stringify(rows2));
  await app.ev(`T.first(0,q=>q.t==='build'&&q.ans.length===3&&q.ans[2]==='-q')`);
  await app.ev(`[...document.querySelectorAll('#bank .tok')].find(t=>t.textContent==='export').focus()`);
  await app.key('Enter');
  const kb1 = await app.ev(`({line:L.line.length,focusTok:document.activeElement.classList.contains('tok')&&!document.activeElement.classList.contains('used')})`);
  t.ok(kb1.line === 1 && kb1.focusTok, 'build: Enter places the focused token and focus moves to the next free token', JSON.stringify(kb1));
  await app.key('Backspace');
  t.ok((await app.ev(`L.line.length`)) === 0, 'build: Backspace removes the last token');
  await app.ev(`T.build(['hermes','backup','-q'])`);
  await app.key('Enter', { ctrl: true });
  t.ok((await app.ev(`L.stage==='fb'&&document.querySelector('#sheet').classList.contains('good')`)), 'build: Ctrl+Enter checks');

  console.log('\nEnd screens');
  await app.ev(`openUnit(0);document.querySelector('#mainBtn').click()`);
  let wronged = false;
  for (let n = 0; n < 12; n++) {
    const s = await app.ev(`T.state()`);
    if (s.stage !== 'ask') break;
    const wrong = !wronged && s.type !== 'match'; if (wrong) wronged = true; // one wrong answer, the rest right
    await app.ev(`T.answer(${!wrong})`);
    await sleep(FB); await app.ev(`document.querySelector('#mainBtn').click()`);
  }
  const win = await app.ev(`({stage:L.stage,title:document.querySelector('.big').textContent,rv:document.querySelectorAll('#review .rv').length,rvText:document.querySelector('#review')?.textContent||'',xp:document.querySelector('#xpLine').textContent,replay:!!document.querySelector('#replay'),btn:document.querySelector('#mainBtn').textContent})`);
  t.ok(win.stage === 'end' && win.title === 'Lesson complete' && win.rv === 1 && /Answer:/.test(win.rvText), 'win screen lists the missed question with its answer', JSON.stringify(win));
  t.ok(/10 for finishing/.test(win.xp) && /hearts left/.test(win.xp) && /(more XP today|Daily goal met)/.test(win.xp), 'win screen explains the XP and the daily goal', win.xp);
  t.ok(win.replay && win.btn === 'Next: Models', 'win screen: Next is the main button, replay is offered', win.btn);
  await app.shot('e2e-win-review');
  await sleep(FB);
  await app.ev(`openUnit(0);document.querySelector('#mainBtn').click()`);
  for (let n = 0; n < 30; n++) {
    const s = await app.ev(`T.state()`);
    if (s.stage !== 'ask') break;
    if (s.type === 'match') await app.ev(`(()=>{for(let n=0;n<12&&L.stage==='ask';n++){document.querySelector('.match [data-side="l"][data-j="0"]').click();document.querySelector('.match [data-side="r"][data-j="1"]').click()}})()`);
    else await app.ev(`T.answer(false)`);
    await sleep(FB); await app.ev(`document.querySelector('#mainBtn').click()`);
  }
  const lose = await app.ev(`({stage:L.stage,title:document.querySelector('.big').textContent,rv:document.querySelectorAll('#review .rv').length,btn:document.querySelector('#mainBtn').textContent,xp:S.xp})`);
  t.ok(lose.stage === 'end' && lose.title === 'Out of hearts' && lose.rv > 0 && lose.btn === 'Retry Files', 'out of hearts: Retry is the main button and the misses are listed', JSON.stringify(lose));
  await sleep(FB);
  await app.ev(`document.querySelector('#toCourse').focus()`); await app.key('Enter');
  t.ok((await app.ev(`!L&&VIEW==='home'`)), 'Enter on the focused "Back to course" goes home (not Retry)');

  console.log('\nStreak and daily goal');
  const day = n => app.ev(`(()=>{const d=new Date();d.setDate(d.getDate()-${n});return dstr(d)})()`);
  await app.seed({ xp: 300, streak: 5, last: await day(30), day: await day(30), dayXp: 30, lv: { files: 1 } }); await boot();
  const old = await app.ev(`({streak:S.streak,dayXp:S.dayXp,side:document.querySelector('#sys').textContent,lv:S.lv.files,xp:S.xp,rule:document.querySelector('#goalRule').textContent})`);
  t.ok(old.streak === 0 && old.dayXp === 0 && /Streak: 0 days/.test(old.side), 'a streak from a month ago is shown as 0', JSON.stringify(old));
  t.ok(old.lv === 1 && old.xp === 300, 'old saves keep their levels and XP');
  t.ok(/20 XP/.test(old.rule), 'the home page states the daily goal rule', old.rule);
  await app.seed({ xp: 300, streak: 5, last: await day(1), day: await day(1), dayXp: 30, lv: { files: 1 } }); await boot();
  t.ok((await app.ev(`S.streak`)) === 5, 'a streak from yesterday is kept');
  await app.ev(`openUnit(0);document.querySelector('#mainBtn').click()`);
  for (let n = 0; n < 8; n++) { if ((await app.ev(`L.stage`)) !== 'ask') break; await app.ev(`T.answer(true)`); await sleep(FB); await app.ev(`document.querySelector('#mainBtn').click()`); }
  t.ok((await app.ev(`S.streak`)) === 6 && (await app.ev(`S.lv.files`)) === 2, 'meeting the goal today extends the streak, and a replay raises the level');

  console.log('\nFirst run');
  await app.reset(); await boot();
  const first = await app.ev(`({intro:!!document.querySelector('#intro'),cta:document.querySelector('#cta').textContent,labels:[...document.querySelectorAll('.ucard')].slice(0,2).map(c=>[...c.querySelectorAll('.act')].map(b=>b.textContent+'|'+b.getAttribute('aria-label')).join(' ; '))})`);
  t.ok(first.intro && first.cta === 'Start Files', 'first run shows the intro and a "Start Files" button', JSON.stringify(first));
  const how = await app.ev(`({intro:document.querySelector('#intro').textContent,focus:document.activeElement.id})`);
  t.ok(/In a match, every second miss costs a heart and the question is not repeated/.test(how.intro), 'How it works states the match rule');
  t.ok(how.focus === 'cta', 'at launch, focus starts on the Start button', how.focus);
  t.ok(/Reference/.test(first.labels[0]) && /Start\|Start Files/.test(first.labels[0]) && /Locked\|Models is locked/.test(first.labels[1]), 'cards have text buttons; locked cards say so', JSON.stringify(first.labels));
  await app.click('.ucard[data-card="0"] .nm');
  t.ok((await app.ev(`L&&L.u.id==='files'&&L.stage==='brief'`)), 'clicking a card starts its lesson');
  await app.key('Escape');
  await app.click('.ucard[data-card="1"] .nm');
  const lk = await app.ev(`({inLesson:!!L,toast:document.querySelector('.toast')?.textContent||''})`);
  t.ok(!lk.inLesson && /Finish Files first/.test(lk.toast) && /Unlock all sections/.test(lk.toast), 'clicking a locked card explains why and offers to unlock', JSON.stringify(lk));
  await app.ev(`document.querySelector('.toast button').click()`);
  t.ok((await app.ev(`S.unlockAll&&!document.querySelector('.ucard.locked')`)), 'the toast button unlocks all sections');
  await app.ev(`document.querySelector('[data-ref="3"]').click()`);
  await app.ev(`document.querySelector('#nav button[data-i="6"]').click()`);
  const ref = await app.ev(`({view:VIEW,inLesson:!!L,h:document.querySelector('.utitle').textContent,go:document.querySelector('#refGo')?.textContent})`);
  t.ok(ref.view === 'ref' && !ref.inLesson && ref.h === 'MCP' && ref.go === 'Start lesson', 'in Reference the sidebar switches the reference, and there is a Start button', JSON.stringify(ref));
  await app.ev(`document.querySelector('#refGo').click()`);
  t.ok((await app.ev(`L&&L.u.id==='mcp'`)), 'Start lesson on the reference page starts that lesson');
  await app.key('Escape');

  console.log('\nReset needs two deliberate steps');
  await app.ev(`S.xp=50;save();renderHome()`);
  await app.ev(`document.querySelector('#scroll').scrollTop=1e6`);
  await app.click('#resetBtn', 2);
  await sleep(700);
  const rs = await app.ev(`({xp:S.xp,lv:Object.keys(S.lv).length})`);
  t.ok(rs.xp === 50, 'a double-click on Reset progress erases nothing', JSON.stringify(rs));
  await app.ev(`if(document.querySelector('#ovl').hidden)document.querySelector('#resetBtn').click();else if(!document.querySelector('#resetYes'))document.querySelector('#setReset').click()`);
  t.ok((await app.ev(`document.activeElement.id`)) === 'resetNo', 'the confirm step puts focus on Cancel');
  await sleep(700); await app.ev(`document.querySelector('#resetYes').click()`);
  t.ok((await app.ev(`S.xp===0&&document.querySelector('#ovl').hidden`)), 'confirming erases progress');

  code = t.done('e2e');
} catch (e) { console.error('\ne2e crashed:', e.message); code = 1; }
await app.close();
process.exit(code);
