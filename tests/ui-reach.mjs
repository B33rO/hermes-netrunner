// Layout and reachability test: at five window sizes, nothing may scroll sideways, every control must be on
// screen, and the keyboard must reach things in a sensible order. Run with: npm run test:ui
// Set NETRUNNER_SHOT_DIR to also save screenshots of the app window for a visual check.
import { launch, checker, sleep, PAGE_HELPERS } from './harness.mjs';

const SIZES = [[404, 561, 'min'], [520, 700, 'narrow'], [821, 700, 'mid'], [900, 700, 'mid2'], [1264, 821, 'default']];
const app = await launch();
const t = checker();
let code = 1;
try {
  await app.reset();
  await app.ev(PAGE_HELPERS);
  const VIEW_HELPERS = `
    window.V={
      // Buttons that are (partly) outside the window, or have no size, among those matching the selector.
      off(sel){return [...document.querySelectorAll(sel)].filter(e=>{const r=e.getBoundingClientRect();return r.width<1||r.height<1||r.left<-0.5||r.right>innerWidth+0.5}).map(e=>e.id||e.getAttribute('aria-label')||e.textContent.trim().slice(0,30))},
      doc(){const d=document.documentElement;return {w:d.scrollWidth,h:d.scrollHeight,iw:innerWidth,ih:innerHeight}},
      wide(){const s=document.querySelector('#scroll');return s.scrollWidth-s.clientWidth},
      // WCAG contrast of an element's text colour against the page background.
      contrast(sel){const e=document.querySelector(sel);if(!e)return null;const bg=[4,28,28];
        const blend=(c,under)=>{const m=c.match(/[\\d.]+/g).map(Number);const a=m.length>3?m[3]:1;return [0,1,2].map(i=>m[i]*a+under[i]*(1-a))};
        let own=getComputedStyle(e).backgroundColor;const base=/rgba?\\(0, 0, 0, 0\\)/.test(own)?bg:blend(own,bg);
        const fg=blend(getComputedStyle(e).color,base);
        const lum=c=>{const [r,g,b]=c.map(v=>{v/=255;return v<=.03928?v/12.92:Math.pow((v+.055)/1.055,2.4)});return .2126*r+.7152*g+.0722*b};
        const a=lum(fg),b=lum(base);return +((Math.max(a,b)+.05)/(Math.min(a,b)+.05)).toFixed(2)},
    };true`;
  await app.ev(`S.unlockAll=true;S.intro=true;save()`);
  await app.ev(VIEW_HELPERS);

  for (const [w, h, name] of SIZES) {
    console.log(`\n${w} x ${h}`);
    await app.size(w, h);
    await app.ev(`renderHome()`);
    await app.shot(`${name}-home`);
    const doc = await app.ev(`V.doc()`);
    t.ok(doc.w <= doc.iw && doc.h <= doc.ih, 'the page is exactly the size of the window', JSON.stringify(doc));
    await app.ev(`document.querySelector('.ucard:last-child').scrollIntoView();document.querySelector('#resetBtn').focus()`);
    const sc = await app.ev(`({d:document.documentElement.scrollTop,b:document.body.scrollTop,m:document.querySelector('.main').scrollTop})`);
    t.ok(sc.d === 0 && sc.b === 0 && sc.m === 0, 'scrolling a card into view moves only the lesson list', JSON.stringify(sc));
    t.ok((await app.ev(`V.wide()`)) <= 0, 'home: no sideways scrolling');
    const offHome = await app.ev(`V.off('#top button:not(.menu), #scroll button')`);
    t.ok(offHome.length === 0, 'home: every button is on screen', offHome.join(', '));
    const small = await app.ev(`[...document.querySelectorAll('#scroll button, #top button')].filter(b=>b.getBoundingClientRect().height<24&&b.getBoundingClientRect().height>0).map(b=>b.textContent.trim()||b.id)`);
    t.ok(small.length === 0, 'home: no button is shorter than 24 px', small.join(', '));
    const links = await app.ev(`['#unlockBtn','#resetBtn'].map(s=>Math.round(document.querySelector(s).getBoundingClientRect().height))`);
    t.ok(links.every(n => n >= 32), 'unlock and reset links are at least 32 px tall', links.join('/'));

    // Reference: the command table must fit in every section, with the description readable.
    const refs = [];
    for (let i = 0; i < 14; i++) {
      await app.ev(`openRef(${i})`);
      const r = await app.ev(`(()=>{const tw=document.querySelector('.tblwrap');const d=[...document.querySelectorAll('.ref td:last-child')].map(c=>c.getBoundingClientRect().width);
        const split=[...document.querySelectorAll('.ref .nw')].filter(s=>s.getClientRects().length>1).length;
        return {id:UNITS[${i}].id,wide:V.wide(),tbl:tw.scrollWidth-tw.clientWidth,desc:Math.round(Math.min(...d)),split}})()`);
      if (r.wide > 0 || r.tbl > 0 || r.desc < 110 || r.split) refs.push(JSON.stringify(r));
      if (i === 3) await app.shot(`${name}-ref-cron`);
      if (i === 8) { await app.ev(`document.querySelector('#scroll').scrollTop=1e6`); await app.shot(`${name}-ref-webhooks-bottom`); }
    }
    t.ok(refs.length === 0, 'reference: all 14 command tables fit, descriptions at least 110 px wide, no argument split mid-word', refs.join(' '));
    t.ok((await app.ev(`V.off('#scroll button, #top button:not(.menu)')`)).length === 0, 'reference: every button is on screen');

    // Lesson screens.
    await app.ev(`openUnit(3)`);
    t.ok((await app.ev(`V.wide()`)) <= 0, 'lesson briefing: no sideways scrolling');
    await app.shot(`${name}-brief`);
    await app.ev(`document.querySelector('#mainBtn').click()`);
    const offTop = await app.ev(`V.off('#top button${w > 820 ? ':not(.menu)' : ''}, #hearts, #mainBtn')`);
    t.ok(offTop.length === 0, 'lesson: menu, leave, briefing, hearts and Check are all on screen', offTop.join(', '));
    let overflow = [];
    for (const kind of ['mc', 'tf', 'build', 'match']) {
      await app.ev(`T.first(${kind === 'build' ? 3 : 0},q=>q.t===${JSON.stringify(kind)})`);
      if ((await app.ev(`V.wide()`)) > 0) overflow.push(kind);
      const off = await app.ev(`V.off('#scroll button, #mainBtn')`);
      if (off.length) overflow.push(kind + ': ' + off.join(','));
      await app.shot(`${name}-q-${kind}`);
    }
    t.ok(overflow.length === 0, 'lesson: all four challenge types fit the width', overflow.join(' | '));

    // A wrong answer: the sheet grows, and the correct option must still be fully in view.
    let hidden = [];
    for (let i = 0; i < 14; i++) {
      const n = await app.ev(`UNITS[${i}].qs.filter(q=>q.t==='mc').length`);
      for (let k = 0; k < n; k++) {
        await app.ev(`openUnit(${i});(()=>{const mc=L.queue.filter(q=>q.t==='mc')[${k}];L.queue=[mc,...L.queue.filter(q=>q!==mc)]})();document.querySelector('#mainBtn').click();T.answer(false)`);
        const v = await app.ev(`(()=>{const s=document.querySelector('#scroll').getBoundingClientRect(),r=document.querySelector('.opt.right').getBoundingClientRect();return {top:Math.round(r.top-s.top),bot:Math.round(s.bottom-r.bottom),fits:r.height<=s.height}})()`);
        if (v.fits && (v.top < 0 || v.bot < 0)) hidden.push(`${i}/${k} ${JSON.stringify(v)}`);
        if (i === 12 && k === 0) await app.shot(`${name}-wrong-mc`);
      }
    }
    t.ok(hidden.length === 0, 'after a wrong answer the correct option is fully visible (all multiple-choice questions)', hidden.join(' '));

    // A toast shown during a lesson must not cover the Check button.
    await app.ev(`S.unlockAll=false;save();openUnit(0);document.querySelector('#mainBtn').click();document.querySelector('#nav button[data-i="5"]').click()`);
    const ov = await app.ev(`(()=>{const a=document.querySelector('.toast').getBoundingClientRect(),b=document.querySelector('#mainBtn').getBoundingClientRect();return {overlap:!(a.right<=b.left||a.left>=b.right||a.bottom<=b.top||a.top>=b.bottom),left:a.left,right:a.right,iw:innerWidth,inLesson:!!L}})()`);
    t.ok(!ov.overlap && ov.left >= 0 && ov.right <= ov.iw && ov.inLesson, 'locked-section toast stays clear of Check and inside the window', JSON.stringify(ov));
    await app.shot(`${name}-toast`);
    await app.ev(`document.querySelectorAll('.toast').forEach(t=>t.remove());S.unlockAll=true;save()`);

    // Briefing overlay and settings overlay.
    await app.ev(`document.querySelector('#briefBtn').click()`);
    const ob = await app.ev(`(()=>{const b=document.querySelector('.ovl-box').getBoundingClientRect(),x=document.querySelector('#ovlB');return {in:b.left>=0&&b.right<=innerWidth&&b.top>=0&&b.bottom<=innerHeight,wide:x.scrollWidth-x.clientWidth,focus:document.activeElement.id}})()`);
    t.ok(ob.in && ob.wide <= 0 && ob.focus === 'ovlX', 'briefing overlay fits the window and takes focus', JSON.stringify(ob));
    await app.shot(`${name}-briefing-overlay`);
    await app.key('Escape');
    t.ok((await app.ev(`document.querySelector('#ovl').hidden&&!!L`)), 'Esc closes the overlay and keeps the lesson');
    await app.ev(`renderHome();document.querySelector('#setBtn').click()`);
    const os = await app.ev(`({btns:V.off('#ovl button'),wide:document.querySelector('#ovlB').scrollWidth-document.querySelector('#ovlB').clientWidth,sound:document.querySelector('#setSound').textContent})`);
    t.ok(os.btns.length === 0 && os.wide <= 0 && /^Sound: /.test(os.sound), 'help and settings: sound, unlock and reset are reachable here at every size', JSON.stringify(os));
    await app.shot(`${name}-settings`);
    await app.key('Escape');

    if (w <= 820) {
      // Drawer: closed means out of the tab order; open means focus inside; Esc closes it and nothing else.
      await app.send('Page.reload'); await sleep(600); await app.ev(PAGE_HELPERS); await app.ev(VIEW_HELPERS);
      await app.key('Tab');
      const f = await app.ev(`(()=>{const e=document.activeElement,r=e.getBoundingClientRect();return {id:e.id,label:e.getAttribute('aria-label')||e.textContent.trim().slice(0,20),x:Math.round(r.left)}})()`);
      t.ok(f.x >= 0 && f.id === 'menuBtn', 'first Tab lands on a visible control (the closed drawer is skipped)', JSON.stringify(f));
      await app.key('Enter');
      const d1 = await app.ev(`({open:drawerOpen(),focus:document.activeElement.id,x:Math.round(document.querySelector('#sideClose').getBoundingClientRect().left)})`);
      t.ok(d1.open && d1.focus === 'sideClose' && d1.x >= 0, 'opening the drawer moves focus into it, and it has a close button', JSON.stringify(d1));
      await app.shot(`${name}-drawer`);
      await app.key('Escape');
      const d2 = await app.ev(`({open:drawerOpen(),focus:document.activeElement.id})`);
      t.ok(!d2.open && d2.focus === 'menuBtn', 'Esc closes the drawer and returns focus to the menu button', JSON.stringify(d2));
      await app.ev(`T.first(0,q=>q.t==='mc');T.answer(true);openDrawer()`);
      await app.key('Escape');
      const d3 = await app.ev(`({open:drawerOpen(),inLesson:!!L,note:!document.querySelector('#leaveNote').hidden})`);
      t.ok(!d3.open && d3.inLesson && !d3.note, 'in a lesson, Esc with the drawer open only closes the drawer', JSON.stringify(d3));
      await app.ev(`renderHome()`);
    } else {
      await app.send('Page.reload'); await sleep(600); await app.ev(PAGE_HELPERS); await app.ev(VIEW_HELPERS);
      let stops = 0, id = '';
      for (; stops < 40; stops++) { await app.key('Tab'); id = await app.ev(`document.activeElement.id`); if (id === 'cta') break; }
      t.ok(id === 'cta', 'the Start/Continue button is reachable by Tab', 'stops ' + stops);
      t.ok((await app.ev(`document.querySelector('#sideClose').getBoundingClientRect().width`)) === 0, 'the drawer close button is hidden while the sidebar is docked');
    }
  }

  console.log('\nText contrast (WCAG AA, 4.5:1)');
  await app.size(1264, 821);
  await app.ev(`S.unlockAll=false;save();renderHome()`);
  const c1 = await app.ev(`({locked:V.contrast('.ucard.locked .r2'),lockChip:V.contrast('.ucard.locked .chip.lock'),statLabel:V.contrast('.statc .h'),navLocked:V.contrast('.nav button.locked span'),rule:V.contrast('#goalRule'),count:V.contrast('.sec .ct')})`);
  await app.ev(`T.first(0,q=>q.t==='mc')`);
  const c2 = await app.ev(`({kicker:V.contrast('.kicker'),badge:V.contrast('.opt .k'),hint:V.contrast('#keyhint')})`);
  await app.ev(`T.answer(false)`);
  const c3 = await app.ev(`({gotIt:V.contrast('#mainBtn'),why:V.contrast('#verdict .why')})`);
  const all = { ...c1, ...c2, ...c3 };
  const low = Object.entries(all).filter(([, v]) => v === null || v < 4.5).map(([k, v]) => k + ' ' + v);
  t.ok(low.length === 0, 'small text meets 4.5:1: ' + Object.entries(all).map(([k, v]) => k + ' ' + v).join(', '), low.join(', '));

  code = t.done('ui-reach');
} catch (e) { console.error('\nui-reach crashed:', e.message); code = 1; }
await app.close();
process.exit(code);
