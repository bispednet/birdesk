'use strict';
(()=>{
 const $=s=>document.querySelector(s), all=s=>Array.from(document.querySelectorAll(s));
 const chapters=all('#toc details'),articles=all('main article'), toc=$('#toc'),q=$('#q'),hits=$('#hits'),rail=$('#rail'),light=$('#light');
 const menu=$('#menu'),locale=$('#locale'),other=locale.getAttribute('href'),book=document.title,english=document.documentElement.lang==='en';
 const norm=s=>s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,' ').trim();
 const index=articles.map(a=>({a,headline:norm(a.querySelector('h2').textContent),text:norm([...a.querySelectorAll('.crumb,h2,.lead,li,.tip,figcaption')].map(e=>e.textContent).join(' '))}));
 function toggle(v){rail.classList.toggle('shown',v);menu.setAttribute('aria-expanded',String(v));if(v)q.focus()}
 menu.onclick=()=>toggle(!rail.classList.contains('shown'));
 function search(){
  const s=norm(q.value), words=s.split(' ');hits.hidden=!s;toc.hidden=!!s;hits.replaceChildren();
  if(!s)return;
  const results=index.filter(r=>words.every(w=>r.text.includes(w))).sort((a,b)=>Number(b.headline.includes(s))-Number(a.headline.includes(s)));
  for(const {a} of results){
   const el=document.createElement('a'),num=document.createElement('small');el.href='#'+a.id;
   num.textContent=a.dataset.num+' · '+a.querySelector('.crumb span').textContent;el.append(num,a.querySelector('h2').textContent);hits.append(el);
  }
  if(!results.length){const p=document.createElement('p');p.textContent=english?'No results. Try a shorter word.':'Nessun risultato. Prova con una parola più breve.';hits.append(p)}
  rail.scrollTop=0;
 }
 q.oninput=search;q.onkeydown=ev=>{if(ev.key==='Enter')hits.querySelector('a')?.click()};
 function show(moveFocus){
  const cur=articles.find(t=>t.id===location.hash.slice(1));
  q.value='';search();toggle(false);if(light.open)light.close();
  $('#landing').hidden=!!cur;for(const t of articles)t.hidden=t!==cur;
  for(const d of chapters)d.open=!!cur&&cur.dataset.group===d.dataset.group;
  for(const node of all('#toc a')){const active=cur?node.hash==='#'+cur.id:node.id==='home';node.classList.toggle('active',active);if(active)node.setAttribute('aria-current','page');else node.removeAttribute('aria-current')}
  const active=$('#toc a.active');if(active)rail.scrollTop=Math.max(0,active.offsetTop-rail.clientHeight/2);
  document.title=cur?cur.querySelector('h2').textContent+' · '+book:book;locale.href=other+(cur?'#'+cur.id:'');
  if(moveFocus)(cur?.querySelector('h2')||$('#main')).focus({preventScroll:true});
  window.scrollTo(0,0);
 }
 window.addEventListener('hashchange',()=>show(true));
 document.addEventListener('click',ev=>{
  const zoom=ev.target.closest('.zoom');
  if(zoom){ev.preventDefault();const big=light.querySelector('img');big.src=zoom.href;big.alt=zoom.querySelector('img').alt;light.classList.remove('full');light.showModal();light.scrollTo(0,0);return}
  const a=ev.target.closest('a[href^="#"]');
  if(a&&a.hash===location.hash){ev.preventDefault();show(true)}
  if(rail.classList.contains('shown')&&!ev.target.closest('aside,#menu'))toggle(false);
 });
 light.querySelector('button').onclick=()=>light.close();
 light.querySelector('img').onclick=()=>light.classList.toggle('full');
 light.onclick=e=>{if(e.target===light)light.close()};
 document.addEventListener('keydown',e=>{
  if(light.open)return;
  if(e.key==='Escape'){if(q.value){q.value='';search()}else{toggle(false);menu.focus()}}
  if(e.key==='/'&&!e.ctrlKey&&!e.metaKey&&document.activeElement!==q){e.preventDefault();if(menu.offsetWidth)toggle(true);q.focus()}
 });
 document.documentElement.classList.add('js');show(false);
})();
