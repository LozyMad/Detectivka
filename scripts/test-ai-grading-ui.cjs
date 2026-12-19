const test = require('node:test');
const assert = require('node:assert/strict');
const {browser, flush, loadPlayer} = require('./test-helpers/browser-runtime.cjs');

async function page(initial) {
  let result = initial;
  const b = browser(call => {
    if (call.url.endsWith('/session')) return new Response(JSON.stringify({account:{id:'account',username:'Детектив'}}));
    if (call.url.endsWith('/catalog')) return new Response(JSON.stringify({products:[],bundles:[],local_mode:false}));
    if (call.url.endsWith('/games/run/result')) return new Response(JSON.stringify(result));
    throw new Error('Unexpected request '+call.url);
  });
  b.window.location.pathname = '/catalog'; b.sandbox.location = b.window.location;
  b.element('player-dialog').showModal = function () {this.open = true;};
  b.load('frontend/js/player-results.js');b.load('frontend/js/player-window-answer.js');await loadPlayer(b); await flush();
  const click = async () => {
    const button = {dataset:{action:'result',id:'run'},disabled:false};
    b.document.emit('click',{target:{closest:selector=>selector==='[data-action]'?button:null}});
    await flush();
  };
  return {...b, click, setResult: value => {result = value;}};
}

test('queued AI result automatically shows the published fee and side-by-side escaped answer review', async () => {
  const b = await page({run:{score:null},scoring:{fee:null,points:null,max_points:35,trips:2,ai_review:{status:'processing'}},ranked:false});
  await b.click();
  assert.match(b.element('player-dialog').innerHTML,/Ответы проверяются автоматически/);
  assert.match(b.element('player-dialog').innerHTML,/Обновить результат/);
  b.setResult({run:{score:2000},scoring:{fee:2000,max_fee:2000,points:35,max_points:35,trips:2,ai_review:{status:'completed'},grades:[{question_text:'Вопрос',grade:5,answer_text:'<img src=x onerror=bad()>',correct_answer:'Правильный ответ <script>test</script>',comment:'<script>bad</script>'}]},ranked:false,rating_rule:'Демо не меняет рейтинг.'});
  await b.clock.advance(2000);
  assert.match(b.element('player-dialog').innerHTML,/35 \/ 35/);
  assert.ok(!b.element('player-dialog').innerHTML.includes('Обновить результат'));
  assert.match(b.element('player-dialog').innerHTML,/&lt;script&gt;/);
  assert.match(b.element('player-dialog').innerHTML,/answer-comparison/);
  assert.match(b.element('player-dialog').innerHTML,/Ваш ответ/);assert.match(b.element('player-dialog').innerHTML,/Правильный ответ/);
  assert.doesNotMatch(b.element('player-dialog').innerHTML,/Комментарий к оценке|answer-feedback|&lt;script&gt;bad&lt;\/script&gt;/);
  assert.match(b.element('player-dialog').innerHTML,/&lt;img/);assert.doesNotMatch(b.element('player-dialog').innerHTML,/<script>|<img/);
  const requests=b.calls.filter(c=>c.url.endsWith('/games/run/result')).length;
  await b.clock.advance(10000);assert.equal(b.calls.filter(c=>c.url.endsWith('/games/run/result')).length,requests);
});

test('manual review does not promise automatic processing', async () => {
  const b = await page({run:{score:null},scoring:{fee:null,points:null,max_points:35,trips:2,ai_review:{status:'needs_review'}},ranked:false});
  await b.click();
  assert.match(b.element('player-dialog').innerHTML,/организатору на проверку/);
  const count=b.calls.length;await b.clock.advance(10000);assert.equal(b.calls.length,count);
});

test('waiting results invite players to the cabinet without promising guest history or leaking event results', async()=>{
 const {waitingCabinet}=await import('../frontend/js/player/waiting-result.mjs');
 const pending={run:{score:null},scoring:{fee:null,ai_review:{status:'processing'}}};
 assert.match(waitingCabinet(pending,{signedIn:true}),/href="\/profile"/);
 assert.match(waitingCabinet(pending,{signedIn:true}),/в истории игр после проверки/);
 assert.match(waitingCabinet(pending),/будущие прохождения/);
 assert.equal(waitingCabinet(pending,{test:true}),'');
 assert.equal(waitingCabinet({...pending,announcement_only:true}), '');
 assert.equal(waitingCabinet({...pending,cancelled:true}), '');
 assert.equal(waitingCabinet({scoring:{fee:0}}), '');
 assert.equal(waitingCabinet({run:{score:1000}}), '');
 const b=await page(pending);await b.click();assert.match(b.element('player-dialog').innerHTML,/waiting-cabinet/);
 b.setResult({scoring:{fee:1200,ai_review:{status:'completed'}}});await b.clock.advance(2000);
 assert.doesNotMatch(b.element('player-dialog').innerHTML,/waiting-cabinet/);
});

test('closing a pending result stops polling and discards a later response',async()=>{
 const b=await page({run:{score:null},scoring:{fee:null,ai_review:{status:'processing'}}});await b.click();
 const count=b.calls.length;b.element('player-dialog').open=false;b.element('player-dialog').emit('close');
 await b.clock.advance(10000);assert.equal(b.calls.length,count);
});

test('closing an account dialog does not stop automatic grading updates on the dedicated fee page',async()=>{
 let requests=0;
 const b=browser(call=>{
  if(call.url.endsWith('/session'))return new Response(JSON.stringify({account:null}));
  if(call.url==='/api/game/shared/result'){requests++;return new Response(JSON.stringify({scoring:{fee:requests===1?null:1280,ai_review:{status:requests===1?'processing':'completed'}}}));}
  throw Error('Unexpected request');
 });
 b.window.location.pathname='/room-result';b.sandbox.location=b.window.location;
 b.sandbox.sessionStorage.setItem('detectum-room-result',JSON.stringify({token:'fixture-result-token'}));
 b.load('frontend/js/player-results.js');await loadPlayer(b);await flush();
 b.element('player-dialog').emit('close');await b.clock.advance(2000);
 assert.equal(requests,2);assert.match(b.element('room-result-content').innerHTML,/1\s*280/);
});


test('shared organizer announcement is preserved when the player is split into modules',async()=>{
 const b=browser(call=>{
  if(call.url.endsWith('/session'))return new Response(JSON.stringify({account:null}));
  if(call.url==='/api/game/shared/result')return new Response(JSON.stringify({announcement_only:true}));
  throw Error('Unexpected request '+call.url);
 });
 b.window.location.pathname='/room-result';b.sandbox.location=b.window.location;
 b.sandbox.sessionStorage.setItem('detectum-room-result',JSON.stringify({token:'fixture-result-token'}));
 b.load('frontend/js/player-results.js');await loadPlayer(b);await flush();
 assert.match(b.element('content').innerHTML,/дождитесь объявления результатов организатором/);
 assert.ok(b.document.body.classList.contains('house-announcement'));
 assert.equal(b.document.title,'Расследование завершено — Детектум');
 assert.equal(b.document.body.classList.contains('cabinet-page'),false);
});

test('finished game uses the cabinet frame and keeps a prominent cabinet link after grading',async()=>{
 for(const signedIn of [true,false]) {
  const b=browser(call=>{
   if(call.url.endsWith('/session'))return new Response(JSON.stringify({account:signedIn?{id:'account',username:'Детектив'}:null}));
   if(call.url==='/api/game/shared/result')return new Response(JSON.stringify({scoring:{fee:868,points:14,max_points:25,trips:15,ai_review:{status:'completed'}}}));
   throw Error('Unexpected request '+call.url);
  });
  b.window.location.pathname='/room-result';b.sandbox.location=b.window.location;
  b.sandbox.sessionStorage.setItem('detectum-room-result',JSON.stringify({token:'fixture-result-token'}));
  b.load('frontend/js/player-results.js');await loadPlayer(b);await flush();
  assert.equal(b.document.body.classList.contains('cabinet-page'),true);
  assert.match(b.element('content').innerHTML,/class="cabinet-nav"/);
  assert.equal(b.element('room-result-heading').textContent,'Результат расследования');
  const html=b.element('room-result-content').innerHTML;
  assert.match(html,/completed-cabinet/);assert.match(html,/href="\/profile">В личный кабинет/);assert.match(html,/868/);
  assert.doesNotMatch(html,/waiting-cabinet/);
 }
});

test('ready-result invitation stays out of test sessions and organizer announcement screens',async()=>{
 const {completedCabinet}=await import('../frontend/js/player/waiting-result.mjs');
 const ready={scoring:{fee:0}};
 assert.match(completedCabinet(ready),/В личный кабинет/);
 for(const result of [{scoring:{fee:null}}, {...ready,cancelled:true}, {...ready,announcement_only:true}])assert.equal(completedCabinet(result),'');
 assert.equal(completedCabinet(ready,{test:true}),'');
});

test('window demo shows only the name in the first correct-answer card',async()=>{
 const detailed='Антона Тестова, бывшего подрядчика и руководителя фирмы.';
 const entry={question_text:'Кого Марта видела в окне общежития?',grade:5,answer_text:'Руководитель фирмы',correct_answer:detailed};
 const b=await page({run:{score:2000,product_id:'window-case'},scoring:{fee:2000,points:25,max_points:25,grades:[
   entry,{question_text:'Другой вопрос',grade:5,correct_answer:'Первый факт, второй факт.'}
 ]}});
 await b.click();
 const html=b.element('player-dialog').innerHTML;
 assert.match(html,/Правильный ответ<\/h4><p class="answer-copy">Антона Тестова<\/p>/);
 assert.doesNotMatch(html,/бывшего подрядчика/);
 assert.match(html,/Руководитель фирмы/);
 assert.match(html,/Первый факт, второй факт\./);
});
