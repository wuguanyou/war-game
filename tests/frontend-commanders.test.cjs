'use strict';
// DOM integration tests execute the production scripts. Map tests use a real Python WebSocket.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM, VirtualConsole} = require('jsdom');
const ROOT = path.resolve(__dirname, '..');
const ORIGIN = process.env.WINDWARD_TEST_URL || 'http://127.0.0.1:8085';
const catalog = JSON.parse(fs.readFileSync(path.join(ROOT,'assets/commanders/catalog.json'),'utf8'));
const pause = ms => new Promise(r => setTimeout(r, ms));
async function until(check, label, timeout = 6000) {
  const end = Date.now() + timeout;
  while(Date.now() < end) { if(check()) return; await pause(30); }
  throw new Error('Timed out: ' + label);
}
function browser(fetcher, transport) {
  const errors = [], sockets = [], virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', e => errors.push(e.message));
  const dom = new JSDOM(fs.readFileSync(path.join(ROOT,'index.html'),'utf8'), {url:ORIGIN,runScripts:'outside-only',pretendToBeVisual:true,virtualConsole});
  const w = dom.window;
  const ctx = new Proxy({measureText:()=>({width:70}),createLinearGradient:()=>({addColorStop(){}}),createRadialGradient:()=>({addColorStop(){}})}, {get:(o,k)=>k in o?o[k]:()=>{},set:(o,k,v)=>(o[k]=v,true)});
  w.HTMLCanvasElement.prototype.getContext = () => ctx;
  w.HTMLElement.prototype.getBoundingClientRect = () => ({left:0,top:0,width:1280,height:720,right:1280,bottom:720});
  w.HTMLElement.prototype.setPointerCapture = () => {};
  w.HTMLDialogElement.prototype.showModal = function(){this.setAttribute('open','');};
  w.HTMLDialogElement.prototype.close = function(){this.removeAttribute('open');this.dispatchEvent(new w.Event('close'));};
  w.requestAnimationFrame = callback => w.setTimeout(()=>callback(w.performance.now()),16);
  w.matchMedia = () => ({matches:false,addEventListener(){}});
  w.fetch = (url, options) => fetcher ? fetcher(String(url), options) : fetch(new URL(url, ORIGIN), options);
  w.AbortSignal = AbortSignal;
  const Socket = transport ? transport.WebSocket(w) : class extends w.EventTarget {
    constructor(){super();this.readyState=0;}send(){}close(){}
  };
  w.WebSocket = class extends Socket {
    constructor(url) {
      super(url); this.packets = []; this.sent = []; sockets.push(this);
      this.addEventListener('message', e => this.packets.push(JSON.parse(e.data)));
    }
    send(raw){this.sent.push(JSON.parse(raw));super.send(raw);}
  };
  w.eval(fs.readFileSync(path.join(ROOT,'assets/portraits.js'),'utf8'));
  w.eval(fs.readFileSync(path.join(ROOT,'assets/commanders-ui.js'),'utf8'));
  w.eval(fs.readFileSync(path.join(ROOT,'assets/game.js'),'utf8'));
  return {w,doc:w.document,errors,sockets,close(){for(const s of sockets){s.onclose=s.onmessage=s.onerror=null;s.close();}w.close();}};
}

test('signed-in collection: unlock, select, artwork, avatar and failed save feedback', async () => {
  let state = {owned:['captain'],selected:'captain',medals:90,catalog}, reject = false;
  const ui = browser(async (url, options) => {
    let data;
    if(url === '/api/account') data={available:true,user:{id:'test-account',name:'測試指揮官',username:'ui_test',avatar:'commander:captain',settings:{tutorialCompleted:true}}};
    else if(url === '/assets/commanders/catalog.json') data=catalog;
    else if(url === '/api/commanders') data=state;
    else if(url === '/api/friends') data={friends:[],incoming:[],outgoing:[]};
    else if(url === '/api/commanders/unlock') {
      const id=JSON.parse(options.body).character;
      state={...state,owned:[...state.owned,id],medals:30};data=state;
    } else if(url === '/api/commanders/select') {
      if(reject) return new Response(JSON.stringify({error:'隊伍暫時無法保存'}),{status:503});
      state={...state,selected:JSON.parse(options.body).character};data=state;
    } else throw new Error('Unexpected request '+url);
    return new Response(JSON.stringify(data),{status:200});
  });
  try {
    await until(()=>!ui.doc.getElementById('titleStart').disabled,'account ready');
    ui.doc.getElementById('titleStart').click();
    await until(()=>ui.doc.getElementById('lobbyCollectionStatus').textContent.includes('90'),'collection loaded');
    ui.doc.getElementById('openCommanders').click();
    await until(()=>ui.doc.querySelectorAll('[data-character]').length>=6,'six cards');
    await pause(80);
    ui.doc.querySelector('#commanderCards [data-character="scout"]').click();
    assert.match(ui.doc.getElementById('commanderAction').textContent,/60/);
    ui.doc.getElementById('commanderAction').click();
    await until(()=>ui.doc.getElementById('commanderFeedback').textContent.includes('已加入'),'unlock');
    assert.equal(state.medals,30);
    ui.doc.getElementById('commanderAction').click();
    await until(()=>state.selected==='scout','selection saved');
    await pause(30);
    assert.equal(ui.doc.getElementById('lobbyGeneralName').textContent,'莉緹');
    assert.match(ui.doc.getElementById('lobbyCharacterArt').src,/scout.png$/);
    ui.doc.querySelector('#commanderCards [data-character="captain"]').click();
    reject=true;ui.doc.getElementById('commanderAction').click();
    await until(()=>ui.doc.getElementById('commanderFeedback').textContent.includes('無法保存'),'save rejection');
    assert.equal(state.selected,'scout');
    assert.equal(ui.doc.querySelectorAll('.portrait-avatar').length,6);
    for(const card of ui.doc.querySelectorAll('#commanderCards button')){
      const portrait=card.querySelector('svg'),choice=ui.doc.querySelector(`.portrait-avatar[data-portrait="${card.dataset.character}"] svg`);
      assert.equal(portrait.getAttribute('viewBox'),choice.getAttribute('viewBox'),'cards and account portraits share framing');
      const [x,y,width,height]=portrait.getAttribute('viewBox').split(' ').map(Number),image=portrait.querySelector('image');
      assert.equal(width,height,'portrait framing must not stretch faces');
      assert.ok(x>=0&&y>=0&&x+width<=Number(image.getAttribute('width'))&&y+height<=Number(image.getAttribute('height')));
    }
    assert.deepEqual(ui.errors,[]);
  } finally {ui.close();}
});

test('friend search: Chinese names, duplicate candidates and the selected account', async () => {
  const twins=[{id:'one',username:'dragon',name:'龍使',avatar:'commander:guardian'},
    {id:'two',username:'dragon_two',name:'龍使',avatar:'compass:mint'}];
  let friends={friends:[],incoming:[],outgoing:[]}, sent=null, query='';
  const ui=browser(async (url,options) => {
    let data;
    if(url==='/api/account') data={available:true,user:{id:'me',name:'我',username:'ui_test',avatar:'compass:mint',settings:{tutorialCompleted:true}}};
    else if(url==='/assets/commanders/catalog.json') data=catalog;
    else if(url==='/api/commanders') data={owned:['captain'],selected:'captain',medals:0,catalog};
    else if(url.startsWith('/api/friends/search?')) {
      query=new URL(url,ORIGIN).searchParams.get('q');
      data={users:query==='不存在'?[]:twins,hasMore:query==='龍'};
    } else if(url==='/api/friends') {
      if(options?.method==='POST') {
        sent=JSON.parse(options.body);
        friends={...friends,outgoing:[twins.find(u=>u.id===sent.accountId)]};
      }
      data=friends;
    } else throw new Error('Unexpected request '+url);
    return new Response(JSON.stringify(data),{status:200});
  });
  const get=id=>ui.doc.getElementById(id);
  try {
    await until(()=>!get('titleStart').disabled,'account ready');
    get('titleStart').click();get('openFriends').click();
    await until(()=>get('friendsStatus').textContent==='已更新好友名單。','friends loaded');
    async function search(value) {
      get('friendSearchInput').value=value;
      assert.equal(get('friendSearchInput').checkValidity(),true,'Chinese display names can be submitted');
      get('friendSearchForm').requestSubmit();
      await until(()=>!get('friendSearchButton').disabled,'search finished');
    }
    await search('龍使');
    assert.equal(query,'龍使');
    const rows=()=>[...get('friendSearchResult').querySelectorAll('.friend-row')];
    assert.equal(rows().length,2);
    assert.deepEqual(rows().map(r=>r.querySelector('strong').textContent),['龍使','龍使']);
    assert.deepEqual(rows().map(r=>r.querySelector('small').textContent),['@dragon','@dragon_two']);
    assert.match(get('friendsStatus').textContent,/確認 @帳號/);
    rows()[1].querySelector('button').click();
    await until(()=>get('friendsStatus').textContent==='已送出好友申請。','friend request sent');
    assert.deepEqual(sent,{action:'request',username:'dragon_two',accountId:'two'});
    await search('龍使');
    assert.equal(rows()[0].querySelector('button').disabled,false);
    assert.equal(rows()[1].querySelector('button').disabled,true);
    assert.equal(rows()[1].querySelector('button').textContent,'已送出申請');
    await search('龍');assert.match(get('friendsStatus').textContent,/縮小範圍/);
    await search('不存在');
    assert.equal(rows().length,0);
    assert.match(get('friendsStatus').textContent,/找不到符合的玩家/);
    assert.deepEqual(ui.errors,[]);
  } finally {ui.close();}
});

test('guest practice: selected character, base, deploy, target skill, cooldown and movement', async () => {
  const transport = await require('./frontend-transport.cjs')(ROOT);
  const health = await transport.fetch('/healthz');assert.equal(health.status,200);
  const ui = browser(transport.fetch, transport);
  try {
    await until(()=>!ui.doc.getElementById('titleStart').disabled,'guest entry');
    ui.doc.getElementById('titleStart').click();ui.doc.getElementById('guestPlay').click();
    await until(()=>!ui.doc.getElementById('practice').disabled,'websocket connected');
    ui.doc.getElementById('openCommanders').click();
    await until(()=>ui.doc.querySelectorAll('#commanderCards button').length===6,'roster loaded');
    await pause(60);
    ui.doc.querySelector('#commanderCards [data-character="scout"]').click();ui.doc.getElementById('commanderAction').click();
    assert.equal(ui.w.localStorage.getItem('windwardPracticeGeneral'),'scout');
    ui.doc.getElementById('closeCommanders').click();
    ui.doc.getElementById('practice').click();
    const socket=ui.sockets[0], latest=()=>socket.packets.findLast(p=>p.type==='state');
    try{await until(()=>latest()?.elapsed>0,'battle countdown',8000);}
    catch(error){throw new Error(error.message+' '+JSON.stringify({sent:socket.sent,packets:socket.packets.map(p=>({type:p.type,text:p.text,elapsed:p.elapsed})),errors:ui.errors,bridge:transport.debug()}));}
    assert.equal(latest().general.character,'scout');
    const key=(value,extra={})=>ui.doc.getElementById('map').dispatchEvent(new ui.w.KeyboardEvent('keydown',{key:value,bubbles:true,cancelable:true,...extra}));
    key('e');assert.equal(ui.doc.getElementById('contextName').textContent,'村民');
    assert.equal(ui.doc.getElementById('idleCount').textContent,'閒置 4');
    key('1',{ctrlKey:true});
    assert.equal(ui.doc.querySelector('#controlGroups button small').textContent,'1 人');
    ui.doc.getElementById('clearSelection').click();
    const input=ui.doc.getElementById('nameInput');input.focus();
    input.dispatchEvent(new ui.w.KeyboardEvent('keydown',{key:'e',bubbles:true}));
    assert.equal(ui.doc.getElementById('commandDock').hidden,true,'typing must not select units');
    key('e',{isComposing:true});
    assert.equal(ui.doc.getElementById('commandDock').hidden,true,'IME input must not issue shortcuts');
    key('1');assert.equal(ui.doc.getElementById('contextName').textContent,'村民');
    key('E',{shiftKey:true});assert.equal(ui.doc.getElementById('contextName').textContent,'部隊 ×4');
    ui.doc.getElementById('saveControlGroup').click();ui.doc.querySelectorAll('#controlGroups button')[2].click();
    assert.equal(ui.doc.querySelectorAll('#controlGroups button small')[2].textContent,'4 人','touch group save');
    socket.send(JSON.stringify({type:'command',command:{action:'build',building:'base',x:6,y:6,auto:true}}));
    await until(()=>!ui.doc.getElementById('deployGeneral').disabled,'base finished',14000);
    key('Home');assert.equal(ui.doc.getElementById('contextName').textContent,'主基地');
    key('r');assert.equal(ui.doc.getElementById('recruitMenu').open,true);
    key('Escape');assert.equal(ui.doc.getElementById('recruitMenu').open,false);
    ui.doc.getElementById('deployGeneral').click();
    await until(()=>latest()?.general.unitId,'general deployed');
    const leader=latest().units.find(u=>u.id===latest().general.unitId);
    assert.equal(leader.character,'scout');
    key('F2');assert.equal(ui.doc.getElementById('contextName').textContent,'將軍');
    key('2',{ctrlKey:true});key('1');assert.equal(ui.doc.getElementById('contextName').textContent,'村民');
    key('2');assert.equal(ui.doc.getElementById('contextName').textContent,'將軍');
    assert.equal(ui.doc.querySelector('#generalHudArt svg').getAttribute('viewBox'),ui.doc.querySelector('.portrait-avatar[data-portrait="scout"] svg').getAttribute('viewBox'));
    ui.doc.getElementById('focusGeneral').click();
    ui.doc.getElementById('castGeneralSkill').click();
    assert.equal(ui.doc.getElementById('generalTargetHint').hidden,false);
    ui.doc.activeElement.dispatchEvent(new ui.w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    assert.equal(ui.doc.getElementById('generalTargetHint').hidden,true);
    key('q');key('e');assert.equal(ui.doc.getElementById('generalTargetHint').hidden,true,'quick selection cancels skill targeting');
    ui.doc.activeElement.dispatchEvent(new ui.w.KeyboardEvent('keydown',{key:'q',bubbles:true}));
    assert.equal(ui.doc.getElementById('generalTargetHint').hidden,false);
    const map=ui.doc.getElementById('map');
    map.dispatchEvent(new ui.w.MouseEvent('pointerdown',{button:0,clientX:640,clientY:360,bubbles:true}));
    map.dispatchEvent(new ui.w.MouseEvent('pointerup',{button:0,clientX:640,clientY:360,bubbles:true}));
    await until(()=>latest()?.general.skillReadyIn>0,'skill cast');
    assert.equal(ui.doc.getElementById('castGeneralSkill').disabled,true);
    assert.ok(latest().visionZones.length);
    ui.doc.getElementById('focusGeneral').click();
    const before=latest().units.find(u=>u.id===latest().general.unitId);
    socket.send(JSON.stringify({type:'command',command:{action:'move',units:[before.id],x:8,y:8}}));
    await until(()=>{const after=latest().units.find(u=>u.id===before.id);return after&&Math.hypot(after.x-before.x,after.y-before.y)>.2;},'map movement');
    assert.deepEqual(ui.errors,[]);
  } finally {ui.close();await transport.close();}
});
