(()=>{
    'use strict';
    const $=id=>document.getElementById(id),canvas=$('map'),miniCanvas=$('minimap'),miniCtx=miniCanvas.getContext('2d'),TILE=28;
    const DEFAULT_SETTINGS={reduceMotion:false,showIncome:true,cameraSpeed:1,startZoom:.75};
    function readLocal(key,fallback){try{return JSON.parse(localStorage.getItem(key))||fallback;}catch{return fallback;}}
    let preferences={...DEFAULT_SETTINGS,...readLocal('windwardSettings',{})};
    document.documentElement.classList.toggle('reduce-motion',!!preferences.reduceMotion);
    const mainCtx=canvas.getContext('2d'),terrainCache=document.createElement('canvas'),overviewCache=document.createElement('canvas');
    let ctx=mainCtx,needsDraw=true,mapOverviewDirty=true,orderMarker=null;
    const dirtyTiles=new Set();
    let SIZE=40;
    const COLORS=['#72e6bf','#f48770'];
    const terrainAtlas=new Image(),buildingAtlas=new Image(),unitAtlas=new Image();
    terrainAtlas.src='assets/terrain-16bit.png';
    buildingAtlas.src='assets/buildings-16bit.png';
    unitAtlas.src='assets/units-16bit.png';
    const UNIT_ROWS={villager:0,sword:1,archer:2,pike:3,siege:4};
    const BUILDING_SPRITES={base:0,barracks:1,tower:2,farm:3,gather:4};
    const WALK_FRAMES=[2,0,3,0],CART_FRAMES=[2,3,2,3],STRIDE=.7;
    const WORK_FRAMES={build:[6,7,7,6],wood:[9,10,10,9],food:[11,12,12,11],mineral:[4,5,5,4]};
    const TERRAIN_COLORS={grass:['#83ac60','#88ae63','#7fa659','#8bb168'],forest:['#6a9255','#729758','#688f54','#709353'],stone:['#92917d','#97957e','#8f8e7c','#999883'],gold:['#a39a67','#a99c66','#9d9465','#a49a6a'],berry:['#809e58','#829f5c','#7c9c58','#84a15e'],water:['#326e8b','#377492','#316e8b','#39738e']};
    const U={general:{name:'將軍',icon:'将',range:2.8,vision:6,cost:'基地完工後免費部署',patterns:[]},villager:{name:'村民',icon:'V',range:.8,vision:4,cost:'糧45',patterns:['0001000','0011100','0111110','0011100','0011100','0110110','0100010']},sword:{name:'劍士',icon:'S',range:1.25,vision:4,cost:'糧55 木15',patterns:['0001000','0001100','0111110','0011100','0011100','0101010','1100011']},archer:{name:'弓箭手',icon:'A',range:5.2,vision:6,cost:'糧45 木28',patterns:['0001000','0011100','0110110','0011100','0011100','0101010','1000001']},pike:{name:'長槍兵',icon:'P',range:1.35,vision:4,cost:'糧55 木20',patterns:['0001000','0001000','0111110','0011100','0011100','0101010','1100011']},siege:{name:'攻城車',icon:'C',range:3.1,vision:3.5,cost:'木70 石55 金20',patterns:['0000000','0111110','1111111','1011101','1111111','0101010','1010101']}};
    const B={base:{name:'主基地',icon:'▣'},barracks:{name:'兵營',icon:'▤'},tower:{name:'防禦塔',icon:'♜'},farm:{name:'農場',icon:'▥'},gather:{name:'採集站',icon:'⚒'},wall:{name:'城牆',icon:'▥'},gate:{name:'城門',icon:'▣'}};
    const BUILDING_HELP={base:'解鎖其他建築；花費糧45、13秒招募村民。完工後不可拆除，失守即戰敗。',barracks:'訓練劍士、弓箭手、長槍兵與攻城車。右鍵開啟招募。',tower:'自動攻擊射程5.8格內可見敵軍，提供7格視野。',farm:'完工後自動產糧，每分鐘11.4糧，不需派村民，也不會耗盡。',gather:'蓋在木、石或金礦上；本站與相鄰四格的村民採集速度提高55%。仍需派村民採集，不會自動產出。',wall:'阻擋地面部隊通行；弓箭手可越牆射擊。',gate:'右鍵開關；開門允許雙方通行，關門阻擋通行。弓箭手可越門射擊。'};
    const BUILDING_BRIEF={base:'解鎖建築 · 招募村民',barracks:'訓練四種戰鬥部隊',tower:'自動防禦 · 射程5.8格',farm:'自動產糧 · 11.4糧／分',gather:'鄰近採集加速55% · 需村民',wall:'阻擋通行 · 弓箭可越牆',gate:'可開關 · 弓箭可越門'};
    const isFortification=type=>type==='wall'||type==='gate';
    const RES={wood:'木材',stone:'石材',gold:'黃金',food:'糧食'};
    let ws=null,state=null,slot=0,room='',selected=new Set(),selectedTile=null,attackMode=false,pendingBuild=null,toastTimer=null,lastLogKey='',camera={x:SIZE/2,y:SIZE/2,zoom:1},dpr=1,viewW=0,viewH=0,lastFrame=0,keys=new Set(),drag=null,roomAi=false,reconnectTimer=null,reconnectDelay=1000,resumeAttempt=false,lobbyBusy=false,lastLobbyAction=null;
    let commanderUI=null,generalTarget=false;
    const controlGroups=Array.from({length:5},()=>[]);
    let groupSaveArmed=false,lastGroup=-1,lastGroupAt=0,lastIdleId=null;
    const patterns={grass:['0000000','0010000','0000000','0000100','0000000','0100000','0000000']};
    function showToast(s){const e=$('toast');e.textContent=s;e.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>e.classList.remove('show'),2300)}
    function send(type,data={}){if(!ws||ws.readyState!==1){showToast('尚未連上遊戲伺服器，請稍後重試。');return false}ws.send(JSON.stringify({type,...data}));return true}
    function command(action,extra={}){
      if(send('command',{command:{action,units:[...selected],...extra}})&&Number.isFinite(extra.x)&&Number.isFinite(extra.y)){
        orderMarker={x:extra.x,y:extra.y,attack:action==='attack',until:performance.now()+420};
        needsDraw=true;
      }
    }
    function setLobbyStatus(message){$('lobbyState').textContent=message}
    function setLobbyBusy(busy){
      lobbyBusy=busy;
      for(const id of ['practice','createRoom','joinRoom'])$(id).disabled=busy||ws?.readyState!==1;
    }
    function setConnection(ok,text){
      $('connectionDot').classList.toggle('online',ok);
      $('lobbyConnectionDot').classList.toggle('online',ok);
      $('connectionText').textContent=text;
      $('lobbyConnectionText').textContent=text;
      setLobbyBusy(lobbyBusy);
    }
    function scheduleReconnect(){
      if(reconnectTimer)return;
      const wait=reconnectDelay;
      reconnectDelay=Math.min(30000,Math.round(reconnectDelay*1.8));
      reconnectTimer=setTimeout(()=>{reconnectTimer=null;connect()},wait);
    }
    function showWaitingRoom(manageFocus=false){
      $('lobbyOptions').hidden=true;
      $('waitingRoom').hidden=false;
      $('waitingCode').textContent=room;
      if(manageFocus&&guide.classList.contains('hidden'))$('waitingTitle').focus();
    }
    function showLobbyOptions(){
      $('game').hidden=true;
      $('game').inert=true;
      $('result').classList.remove('show');
      $('lobbyPage').hidden=false;
      $('waitingRoom').hidden=true;
      $('lobbyOptions').hidden=false;
    }
    function clearSavedRoom(){
      sessionStorage.removeItem('frontierRoom');
      sessionStorage.removeItem('frontierToken');
    }
    function connect(){
      if(location.protocol==='file:')return;
      const protocol=location.protocol==='https:'?'wss:':'ws:';
      try{ws=new WebSocket(`${protocol}//${location.host||'localhost:8080'}`)}
      catch{setLobbyStatus('無法建立連線，正在自動重試。');scheduleReconnect();return}
      setConnection(false,'連線中');
      ws.onopen=()=>{
        if(currentAccount)loadFriends(true);
        reconnectDelay=1000;
        setConnection(true,'已連線');
        const savedRoom=sessionStorage.getItem('frontierRoom');
        const savedToken=sessionStorage.getItem('frontierToken');
        if(savedRoom&&savedToken){
          resumeAttempt=true;
          setLobbyBusy(true);
          setLobbyStatus('正在恢復房間連線…');
          send('join',{room:savedRoom,token:savedToken,name:$('nameInput').value||'指揮官',tileDeltas:true});
        }else{
          resumeAttempt=false;
          setLobbyBusy(false);
          setLobbyStatus('');
        }
        if(tutorialRunning&&tutorialStep===0)showTutorialStep();
      };
      ws.onclose=()=>{
        setConnection(false,'重新連線中');
        setLobbyBusy(false);
        if(state&&!state.ended)$('serverHint').textContent='連線中斷，正在嘗試恢復戰局…';
        else setLobbyStatus('與伺服器的連線中斷，正在自動重試。');
        scheduleReconnect();
      };
      ws.onerror=()=>setLobbyStatus('遊戲伺服器暫時無法連線，正在自動重試。');
      ws.onmessage=event=>{
        let message;
        try{message=JSON.parse(event.data)}catch{return}
        if(message.type==='joined'){
          resumeAttempt=false;
          ({room,slot,ai:roomAi}=message);
          sessionStorage.setItem('frontierRoom',room);
          sessionStorage.setItem('frontierToken',message.token);
          $('roomCodeTop').textContent=room;
          if(pendingFriendInviteId){send('friendInvite',{accountId:pendingFriendInviteId});pendingFriendInviteId='';}
          if(!roomAi&&!state){
            $('waitingHost').textContent=message.name;
            $('waitingGuest').textContent='等待好友加入';
            showWaitingRoom($('waitingRoom').hidden);
          }
        }else if(message.type==='lobby'){
          renderWaitingMembers(message.members);
          setLobbyStatus(message.ai?'正在載入 AI 練習…':message.count<2?'把房間碼分享給好友即可開始。':'雙方已加入，正在載入戰區…');
          if(!message.ai&&!state){
            if(!message.members){$('waitingHost').textContent=message.names?.[0]||'等待房主';$('waitingGuest').textContent=message.names?.[1]||'等待好友加入';}
            $('waitingTitle').textContent=message.count<2?'等待對手':'正在進入戰區';
            showWaitingRoom();
          }
        }else if(message.type==='match'){showMatch(message);}
        else if(message.type==='friendInvite'){showBattleInvite(message);}
        else if(message.type==='friendsChanged'){setText('openFriends','好友 •');if(!$('friendsModal').classList.contains('hidden'))loadFriends(true);else showToast('好友名單有更新，可開啟好友查看。');}
        else if(message.type==='state'){
          const entering=!state,finished=message.ended&&!state?.ended;
          const size=message.size??Math.sqrt(message.tiles?.length??0);
          if(Number.isInteger(size)&&size>0)SIZE=size;
          if(!message.tiles){
            if(!state||state.room!==message.room||!message.tileChanges)return;
            message.tiles=state.tiles;
          }
          const changes=message.tileChanges??message.tiles;
          for(const tile of changes){
            const i=tile.y*SIZE+tile.x,old=state?.tiles[i];
            const terrainChanged=!message.tileChanges||old?.terrain!==tile.terrain||old?.unseen!==tile.unseen;
            if(terrainChanged||old?.remembered!==tile.remembered)dirtyTiles.add(i);
            if(terrainChanged||old?.building?.id!==tile.building?.id)mapOverviewDirty=true;
            message.tiles[i]=tile;
          }
          smoothState(message);
          slot=message.slot;
          room=message.room||room;
          selected=new Set([...selected].filter(id=>message.units.some(u=>u.id===id&&u.owner===slot)));
          $('lobbyPage').hidden=true;
          $('game').hidden=false;
          $('game').inert=!!message.ended||!guide.classList.contains('hidden')||!$('accountModal').classList.contains('hidden')||!$('historyModal').classList.contains('hidden')||!$('profileModal').classList.contains('hidden')||!$('friendsModal').classList.contains('hidden')||!$('matchFound').classList.contains('hidden')||(!$('tutorialShell').hidden&&$('tutorialShell').classList.contains('is-intro'));
          $('result').classList.toggle('show',!!message.ended);
          if(entering){
            controlGroups.forEach(group=>group.length=0);groupSaveArmed=false;lastGroup=-1;lastIdleId=null;keys.clear();
            const base=message.buildings.find(b=>b.type==='base');
            const villagers=message.units.filter(u=>u.owner===slot&&u.type==='villager');
            const focus=base||villagers[0];
            camera.x=base?base.x+.5:focus?.x??SIZE/2;camera.y=base?base.y+.5:focus?.y??SIZE/2;
            if(!base)selected=new Set(villagers.map(u=>u.id));
            camera.ready=true;resize();camera.zoom=Math.max(mapFitZoom(),preferences.startZoom);clampCamera();needsDraw=true;
            if(!$('game').inert)canvas.focus();
          }
          if(message.ended){
            const outcome=message.winner<0?'draw':message.winner===slot?'win':'loss';
            $('result').dataset.outcome=outcome;
            setText('resultMark',outcome==='win'?'⚑':outcome==='loss'?'⚔':'◇');
            $('resultTitle').textContent=message.winner===-1?'戰局平手':message.winner===slot?'戰區勝利':'戰區失守';
            $('resultText').textContent=message.winner===-1?'雙方失去據點與建造能力。':message.winner===slot?'敵方基地已摧毀，或建城前已失去所有村民。':'你的基地已摧毀，或建城前已失去所有村民。';
            if(finished){guide.classList.add('hidden');$('resultAgain').focus()}
            setText('resultSave',message.tutorial?'教學練習不列入歷史戰績。':currentAccount?(message.historySaved?`戰績已保存${message.medalsEarned?` · 獲得 ${message.medalsEarned} 軍功`:' · 對局滿 60 秒可獲軍功'}`:'正在保存戰績…'):'訪客對局。登入帳號後可保存戰績與累積軍功。');
          }
          renderUI();
        }else if(message.type==='historySaved'){
          commanderUI?.load();
          if(currentAccount)setText('resultSave',`戰績已保存${message.medalsEarned?` · 獲得 ${message.medalsEarned} 軍功`:' · 對局滿 60 秒可獲軍功'}`);
          if(!$('historyModal').classList.contains('hidden'))loadHistory();
        }else if(message.type==='historySavePending'){
          if(currentAccount)setText('resultSave','戰績暫未保存，伺服器正在重試。');
        }else if(message.type==='notice')showToast(message.text);
        else if(message.type==='status'){$('serverHint').textContent=message.text;showToast(message.text)}
        else if(message.type==='error'){
          if(message.roomClosed===true){clearSavedRoom();showToast(message.text);}
          pendingFriendInviteId='';
          if(resumeAttempt){
            resumeAttempt=false;
            clearSavedRoom();
            room='';
            state=null;
            showLobbyOptions();
          }
          setLobbyBusy(false);
          setLobbyStatus(message.text);
          if(!$('lobbyPage').hidden&&guide.classList.contains('hidden')){
            (lastLobbyAction===$('joinRoom')?$('roomInput'):lastLobbyAction??$('lobbyTitle')).focus();
          }
        }
      };
    }
    function startJoin(kind,button,tutorial=false){
      if(lobbyBusy||ws?.readyState!==1)return;
      const name=$('nameInput').value.trim()||'指揮官';
      const data={name,character:commanderUI?.selected()||'captain',tileDeltas:true,avatar:currentAccount?.avatar||readLocal('windwardGuestProfile',{}).avatar||'compass:mint'};
      if(kind==='practice'&&tutorial)data.tutorial=true;
      if(kind==='join'){
        data.room=$('roomInput').value.trim().toUpperCase();
        if(!/^[A-F0-9]{6}$/.test(data.room)){
          setLobbyStatus('請輸入六碼房間碼。');
          $('roomInput').focus();
          return;
        }
      }
      clearSavedRoom();
      sessionStorage.setItem('frontierName',name);
      lastLobbyAction=button;
      setLobbyBusy(true);
      setLobbyStatus('正在連線至房間…');
      send(kind,data);
    }
    $('nameInput').value=sessionStorage.getItem('frontierName')||$('nameInput').value;
    $('createRoom').onclick=()=>startJoin('create',$('createRoom'));
    $('practice').onclick=()=>startJoin('practice',$('practice'));
    $('joinForm').onsubmit=event=>{event.preventDefault();startJoin('join',$('joinRoom'))};
    async function copyRoomCode(){
      if(!room)return;
      try{await navigator.clipboard.writeText(room);showToast('房間碼已複製。')}
      catch{showToast(`房間碼：${room}`)}
    }
    $('copyRoom').onclick=copyRoomCode;
    $('copyWaitingCode').onclick=copyRoomCode;
    const gameMenu=$('gameMenu'),battleLog=$('battleLog'),recruitMenu=$('recruitMenu'),guide=$('guideModal');
    function closeGuide(){
      guide.classList.add('hidden');
      lockForAccountModal();
      if(!$('accountModal').classList.contains('hidden'))$('entryAccount').focus();
      else if(!$('lobbyPage').hidden)$('lobbyGuide').focus();
      else if(!$('game').inert)gameMenu.querySelector('summary').focus();
    }
    function openGuide(){
      gameMenu.open=false;
      clearBuildingTip();
      $('lobbyPage').inert=true;
      $('game').inert=true;
      $('accountModal').inert=true;
      keys.clear();
      guide.classList.remove('hidden');
      $('closeGuide').focus();
    }
    $('showGuide').onclick=openGuide;
    $('lobbyGuide').onclick=openGuide;
    $('closeGuide').onclick=closeGuide;
    guide.addEventListener('click',event=>{if(event.target===guide)closeGuide()});
    document.addEventListener('pointerdown',event=>{
      for(const panel of [gameMenu,battleLog,recruitMenu])if(panel.open&&!panel.contains(event.target))panel.open=false;
    });
    $('copyRoom').addEventListener('click',()=>{gameMenu.open=false;gameMenu.querySelector('summary').focus()});
    function returnToLobby(){
      clearSavedRoom();
      location.reload();
    }
    $('cancelRoom').onclick=returnToLobby;
    $('leaveRoom').onclick=returnToLobby;
    $('resultAgain').onclick=returnToLobby;

    const stanceButtons=document.querySelectorAll('[data-stance]');
    stanceButtons.forEach(button=>button.onclick=()=>{
      if(selected.size)command('stance',{stance:button.dataset.stance});
    });
    let orderMode=false;
    function setTargetMode(mode){
      generalTarget=false;
      attackMode=mode==='attack'&&!attackMode;
      orderMode=mode==='order'&&!orderMode;
      pendingBuild=null;
      autoBarracks=false;
      renderUI();
    }
    function cancelTargetMode(){
      if(!pendingBuild&&!attackMode&&!orderMode&&!generalTarget)return false;
      generalTarget=false;
      pendingBuild=null;autoBarracks=false;attackMode=false;orderMode=false;renderUI();return true;
    }
    $('attackMode').onclick=()=>setTargetMode('attack');
    $('orderMode').onclick=()=>setTargetMode('order');
    function stopUnits(){if(selected.size){cancelTargetMode();command('stop');}}
    $('stopUnits').onclick=stopUnits;
    $('clearSelection').onclick=()=>{
      selected.clear();selectedTile=null;cancelTargetMode();renderUI();
    };
    $('zoomIn').onclick=()=>zoomAt(1.18);$('zoomOut').onclick=()=>zoomAt(1/1.18);$('zoomHome').onclick=()=>{camera.x=SIZE/2;camera.y=SIZE/2;fitZoom();draw()};
    function resize(){const r=canvas.getBoundingClientRect();dpr=Math.min(window.devicePixelRatio||1,2);viewW=r.width;viewH=r.height;canvas.width=Math.round(r.width*dpr);canvas.height=Math.round(r.height*dpr);if(!camera.ready){fitZoom();camera.ready=true}resizeMinimap();draw()}
    let miniDpr=1;function resizeMinimap(){const r=miniCanvas.getBoundingClientRect();miniDpr=Math.min(window.devicePixelRatio||1,2);miniCanvas.width=Math.max(1,Math.round(r.width*miniDpr));miniCanvas.height=Math.max(1,Math.round(r.height*miniDpr));overviewCache.width=miniCanvas.width;overviewCache.height=miniCanvas.height;mapOverviewDirty=true}
    function drawMinimap(){
      if(!state||!miniCanvas.width||!miniCanvas.height)return;
      const w=miniCanvas.width/miniDpr,h=miniCanvas.height/miniDpr,cw=w/SIZE,ch=h/SIZE;
      if(mapOverviewDirty){
        const map=overviewCache.getContext('2d');
        map.setTransform(miniDpr,0,0,miniDpr,0,0);
        map.fillStyle='#183e41';map.fillRect(0,0,w,h);
        for(const t of state.tiles){
          const x=t.x*cw,y=t.y*ch;
          if(t.unseen&&t.terrain!=='water')continue;
          map.fillStyle=TERRAIN_COLORS[t.terrain]?.[0]??'#183e41';map.fillRect(x,y,cw+.3,ch+.3);
          if(t.building){
            map.fillStyle=t.building.owner===slot?'#ecdfa9':'#ef8970';map.fillRect(x+cw*.2,y+ch*.2,cw*.6,ch*.6);
          }
        }
        mapOverviewDirty=false;
      }
      miniCtx.setTransform(miniDpr,0,0,miniDpr,0,0);
      miniCtx.drawImage(overviewCache,0,0,w,h);
      for(const u of state.units){miniCtx.fillStyle=u.owner===slot?'#d9ffe7':'#ffd9c8';miniCtx.fillRect(u.x*cw-1,u.y*ch-1,2,2)}
      const halfW=viewW/(2*camera.zoom*TILE),halfH=viewH/(2*camera.zoom*TILE);
      miniCtx.strokeStyle='#f7e3a5';miniCtx.lineWidth=1.5;
      miniCtx.strokeRect((camera.x-halfW)*cw,(camera.y-halfH)*ch,2*halfW*cw,2*halfH*ch);
    }
    miniCanvas.addEventListener('pointerdown',e=>{if(!state)return;const r=miniCanvas.getBoundingClientRect(),x=(e.clientX-r.left)/r.width*SIZE,y=(e.clientY-r.top)/r.height*SIZE;camera.x=x;camera.y=y;clampCamera();draw()});
    function mapFitZoom(){return Math.min(1.65,Math.min(viewW,viewH)/(SIZE*TILE)*.97)}
    function fitZoom(){camera.zoom=Math.max(.12,mapFitZoom())}
    function zoomAt(mult,px=viewW/2,py=viewH/2){const old=camera.zoom,next=Math.max(.12,Math.min(.42,mapFitZoom()),Math.min(2.4,old*mult));camera.x+=(px-viewW/2)*(1/old-1/next)/TILE;camera.y+=(py-viewH/2)*(1/old-1/next)/TILE;camera.zoom=next;clampCamera();draw()}
    function clampCamera(){const halfW=viewW/(2*camera.zoom*TILE),halfH=viewH/(2*camera.zoom*TILE);camera.x=Math.max(-halfW+1,Math.min(SIZE+halfW-1,camera.x));camera.y=Math.max(-halfH+1,Math.min(SIZE+halfH-1,camera.y))}
    function screenToTile(e){const r=canvas.getBoundingClientRect(),sx=e.clientX-r.left,sy=e.clientY-r.top;const wx=(sx-viewW/2)/(camera.zoom*TILE)+camera.x,wy=(sy-viewH/2)/(camera.zoom*TILE)+camera.y;return{x:Math.floor(wx),y:Math.floor(wy),sx,sy,wx,wy}}
    function smoothState(next){
      const prev=state?.room===next.room?state:null,now=performance.now();
      const elapsed=prev?next.elapsed-prev.elapsed:0;
      const duration=elapsed>=0&&elapsed<.75?Math.max(90,Math.min(220,elapsed*1000)):0;
      const old=new Map((prev?.units||[]).map(u=>[u.id,u])),stacks=new Map();
      for(const u of next.units){
        const key=`${Math.floor(u.x)},${Math.floor(u.y)},${u.owner}`;
        if(!stacks.has(key))stacks.set(key,[]);
        stacks.get(key).push(u);
      }
      for(const stack of stacks.values()){
        stack.sort((a,b)=>a.id.localeCompare(b.id));
        const rows=Math.ceil(stack.length/3),rowSpacing=Math.min(4,12/Math.max(1,rows-1));
        stack.forEach((u,i)=>{
          const row=Math.floor(i/3),columns=Math.min(3,stack.length-row*3);
          u.offsetX=(i%3-(columns-1)/2)*6;
          u.offsetY=(row-(rows-1)/2)*rowSpacing;
          const before=old.get(u.id),pos=before&&duration?visualPosition(before,now):null;
          u.fromX=pos?.x??u.x;
          u.fromY=pos?.y??u.y;
          u.fromOffsetX=pos?.offsetX??u.offsetX;
          u.fromOffsetY=pos?.offsetY??u.offsetY;
          u.distance=Math.hypot(u.x-u.fromX,u.y-u.fromY);
          u.stepDistance=pos?.stepDistance??0;
          const dx=before?u.x-before.x:0;
          u.facing=u.facing??(Math.abs(dx)>.015?Math.sign(dx):(before?.facing??(u.owner===0?1:-1)));
          u.receivedAt=now;
          u.duration=pos?duration:0;
        });
      }
      next.receivedAt=now;
      state=next;
    }
    function visualPosition(u,now){
      const p=u.duration?Math.max(0,Math.min(1,(now-u.receivedAt)/u.duration)):1;
      return {
        x:u.fromX+(u.x-u.fromX)*p,
        y:u.fromY+(u.y-u.fromY)*p,
        offsetX:u.fromOffsetX+(u.offsetX-u.fromOffsetX)*p,
        offsetY:u.fromOffsetY+(u.offsetY-u.fromOffsetY)*p,
        stepDistance:(u.stepDistance+u.distance*p)%STRIDE,
        walking:p<1&&u.distance>.005
      };
    }
    function tileState(x,y){if(!state||x<0||y<0||x>=SIZE||y>=SIZE)return null;return state.tiles[y*SIZE+x]}
    function ownSelected(){return state?.units.filter(u=>selected.has(u.id)&&u.owner===slot)||[]}
    function pointUnit(point){
      const now=performance.now();
      let picked=null,best=Infinity;
      for(const u of state?.units??[]){
        const p=visualPosition(u,now);
        const dx=p.x+p.offsetX/TILE-point.wx,dy=p.y+p.offsetY/TILE-.27-point.wy;
        if(Math.abs(dx)>.47||Math.abs(dy)>.54)continue;
        const distance=dx*dx+dy*dy;
        if(distance<best){picked=u;best=distance;}
      }
      return picked;
    }
    function targetTile(point){
      const ground=tileState(point.x,point.y);
      if(ground?.building&&!ground.unseen)return ground;
      const x=point.wx*TILE,y=point.wy*TILE;
      for(let row=Math.min(SIZE-1,point.y+2);row>=Math.max(0,point.y);row--){
        for(let col=Math.max(0,point.x-1);col<=Math.min(SIZE-1,point.x+1);col++){
          const tile=tileState(col,row);
          if(!tile?.building||tile.unseen)continue;
          const bounds=buildingSpriteBounds(tile.building,col*TILE,row*TILE);
          if(x>bounds.left+bounds.size*.11&&x<bounds.left+bounds.size*.89&&y>bounds.top+bounds.size*.1&&y<bounds.top+bounds.size*.875)return tile;
        }
      }
      return ground;
    }
    let hoverPoint=null;
    function updateBuildingTip(){
      const tip=$('buildingTip');
      const point=hoverPoint&&!drag&&!$('game').inert?screenToTile(hoverPoint):null;
      const tile=point&&point.sx>=0&&point.sy>=0&&point.sx<viewW&&point.sy<viewH?targetTile(point):null;
      const building=tile?.building;
      if(!building||(!tile.visible&&!tile.remembered)){tip.hidden=true;return;}
      const own=building.owner===slot;
      const details=[own?'我方':'敵方',`耐久 ${Math.ceil(building.hp)} / ${building.maxHp}`];
      details.push(BUILDING_HELP[building.type]);
      if(building.underConstruction)details.push(`施工 ${Math.floor(building.progress/building.buildTime*100)}%`);
      else if(building.type==='gate')details.push(building.closeRequested?'等待單位離開後關門':building.open?'城門已開啟':'城門已關閉');
      if(own&&tile.visible){
        if(building.type==='gate')details.push('右鍵開關城門');
        const next=state.buildings?.find(b=>b.id===building.id)?.queue?.[0];
        if(next)details.push(next.remaining>0?`生產中：${U[next.unit].name} · ${Math.ceil(next.remaining)} 秒`:'已完成，等待出口淨空');
        if(TRAINING[building.type])details.push(building.underConstruction?'完工後可招募':'右鍵開啟招募');
      }
      if(tile.remembered)details.push('最後已知情報');
      setText('buildingTipTitle',B[building.type]?.name??'建築');
      setText('buildingTipDetails',details.join('\n'));
      const opening=tip.hidden;
      tip.hidden=false;
      if(opening||tip.dataset.content!==details.join('|')){
        tip.dataset.content=details.join('|');
        tip.dataset.width=tip.offsetWidth;
        tip.dataset.height=tip.offsetHeight;
      }
      const width=Number(tip.dataset.width)||0,height=Number(tip.dataset.height)||0;
      tip.style.left=`${Math.max(8,Math.min(point.sx+15,viewW-width-8))}px`;
      tip.style.top=`${Math.max(8,Math.min(point.sy+15,viewH-height-8))}px`;
    }
    function clearBuildingTip(){hoverPoint=null;$('buildingTip').hidden=true;}
    canvas.addEventListener('pointerleave',clearBuildingTip);
    canvas.addEventListener('contextmenu',e=>e.preventDefault());
    canvas.addEventListener('wheel',e=>{e.preventDefault();const r=canvas.getBoundingClientRect();zoomAt(e.deltaY<0?1.12:1/1.12,e.clientX-r.left,e.clientY-r.top)},{passive:false});
    canvas.addEventListener('pointerdown',e=>{
      if(drag||!state||state.ended||![0,1,2].includes(e.button))return;
      const pan=e.button===1||(e.button===0&&(e.pointerType==='touch'||keys.has(' ')));
      drag={id:e.pointerId,button:e.button,x:e.clientX,y:e.clientY,cameraX:camera.x,cameraY:camera.y,pan,select:e.button===0&&!pan&&!pendingBuild&&!attackMode&&!orderMode&&!generalTarget,moved:false};
      canvas.setPointerCapture(e.pointerId);
      clearBuildingTip();
      if(e.button!==0)e.preventDefault();
    });
    canvas.addEventListener('pointermove',e=>{
      if(generalTarget)needsDraw=true;
      if(!drag&&e.pointerType==='mouse'){hoverPoint={clientX:e.clientX,clientY:e.clientY};updateBuildingTip();}
      if(drag?.id!==e.pointerId)return;
      drag.currentX=e.clientX;drag.currentY=e.clientY;
      const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
      if(Math.hypot(dx,dy)>6)drag.moved=true;
      if(drag.pan&&drag.moved){
        camera.x=drag.cameraX-dx/(camera.zoom*TILE);
        camera.y=drag.cameraY-dy/(camera.zoom*TILE);
        clampCamera();
      }
      needsDraw=true;
    });
    function boxSelect(start,e){
      const a=screenToTile({clientX:start.x,clientY:start.y}),b=screenToTile(e),now=performance.now();
      const left=Math.min(a.wx,b.wx),right=Math.max(a.wx,b.wx),top=Math.min(a.wy,b.wy),bottom=Math.max(a.wy,b.wy);
      const picks=state.units.filter(u=>{
        if(u.owner!==slot)return false;
        const p=visualPosition(u,now),x=p.x+p.offsetX/TILE,y=p.y+p.offsetY/TILE-.27;
        return x>=left&&x<=right&&y>=top&&y<=bottom;
      });
      if(!picks.length)return;
      selected=new Set([...(e.shiftKey?selected:[]),...picks.map(u=>u.id)]);
      selectedTile=null;renderUI();
    }
    canvas.addEventListener('pointerup',e=>{
      if(drag?.id!==e.pointerId)return;
      const old=drag;drag=null;needsDraw=true;
      if(old.moved){
        if(old.select)boxSelect(old,e);
        return;
      }
      if(old.button===2){
        if(pendingBuild||attackMode||orderMode||generalTarget)cancelTargetMode();
        else issueMapOrder(screenToTile(e));
      }else if(old.button===0&&(!old.pan||e.pointerType==='touch'))mapClick(e);
    });
    function cancelDrag(){drag=null;needsDraw=true}
    canvas.addEventListener('pointercancel',cancelDrag);
    canvas.addEventListener('lostpointercapture',cancelDrag);
    function mapClick(e){if(!state||state.ended)return;const t=screenToTile(e),tile=targetTile(t);
      if(generalTarget){command('generalSkill',{x:t.x,y:t.y});generalTarget=false;renderUI();return;}
      if(pendingBuild){
        const site=tile?.building?.underConstruction&&tile.building.type===pendingBuild?tile:tileState(t.x,t.y);
        if(!site?.visible)return showToast('只能在目前視野內放置建築。');
        if(autoBarracks&&(site.terrain==='water'||site.resource||site.building))return showToast('請選擇視野內的空地。');
        command('build',{building:pendingBuild,x:site.x,y:site.y,auto:autoBarracks});
        pendingBuild=null;autoBarracks=false;renderUI();return;
      }
      if((attackMode||orderMode)&&selected.size){issueMapOrder(t);return;}
      const unit=pointUnit(t);
      if(unit?.owner===slot&&(!tile?.building||tile.building.type==='gate'&&tile.building.open)){
        if(e.shiftKey)selected.has(unit.id)?selected.delete(unit.id):selected.add(unit.id);
        else selected=new Set([unit.id]);
        selectedTile=null;renderUI();return;
      }
      if(!e.shiftKey&&selected.size&&(!tile?.building||tile.building.owner!==slot||tile.building.type==='gate'&&tile.building.open)){
        issueMapOrder(t,false);return;
      }
      if(!unit&&(!tile||tile.unseen)){
        if(!e.shiftKey){selected.clear();selectedTile=null;renderUI();}
        return;
      }
      if(tile?.building&&!(unit?.owner===slot&&Math.floor(unit.x)===t.x&&Math.floor(unit.y)===t.y)){
        selectedTile={x:tile.x,y:tile.y};selected.clear();renderUI();return;
      }
      if(unit&&unit.owner===slot){if(e.shiftKey)selected.has(unit.id)?selected.delete(unit.id):selected.add(unit.id);else selected=new Set([unit.id]);selectedTile=null;renderUI();return;}
      if(unit&&unit.owner!==slot){selectedTile={x:Math.floor(unit.x),y:Math.floor(unit.y),enemyUnit:unit.id};selected.clear();renderUI();return;}
      if(!e.shiftKey){selectedTile={x:t.x,y:t.y};selected.clear();renderUI();}
    }
    canvas.addEventListener('dblclick',e=>{if(!state)return;const t=screenToTile(e),u=pointUnit(t);if(!u||u.owner!==slot)return;const same=state.units.filter(x=>x.owner===slot&&x.type===u.type&&tileState(Math.floor(x.x),Math.floor(x.y))?.visible);selected=new Set(same.map(x=>x.id));renderUI()});
    function issueMapOrder(point,inspectBuilding=true){
      if(!state||state.ended)return;
      const ground=tileState(point.x,point.y),tile=targetTile(point),unit=pointUnit(point);
      if(inspectBuilding&&!attackMode&&!orderMode&&tile?.building?.type==='gate'&&tile.building.owner===slot){
        toggleGate(tile);return;
      }
      if(inspectBuilding&&!attackMode&&!orderMode&&openRecruitmentAt(tile))return;
      const chosen=ownSelected();
      if(!chosen.length)return showToast('先選取我方單位。');
      const soldier=chosen.some(u=>u.type!=='villager'),villagers=chosen.filter(u=>u.type==='villager');
      const enemyBuilding=tile?.visible&&tile.building&&tile.building.owner!==slot;
      const enemy=unit&&unit.owner!==slot?tileState(Math.floor(unit.x),Math.floor(unit.y)):null;
      const attackTarget=enemyBuilding?tile:enemy?.visible?enemy:ground;
      if(attackMode||enemyBuilding||enemy?.visible){
        if(!soldier)return showToast('請先選取戰鬥單位。');
        if(!attackTarget?.visible)return showToast('請先派部隊偵察攻擊目標。');
        if(!enemyBuilding&&!enemy?.visible)return showToast('請選擇敵方單位或建築。');
        command('attack',{x:attackTarget.x,y:attackTarget.y,units:chosen.filter(u=>u.type!=='villager').map(u=>u.id)});
      }else if(villagers.length&&tile?.visible&&tile.resource&&tile.amount>0){
        command('gather',{x:tile.x,y:tile.y,units:villagers.map(u=>u.id)});
      }else{
        if(!ground||ground.terrain==='water')return showToast('請選擇陸地作為目的地。');
        command('move',{x:ground.x,y:ground.y});
      }
      cancelTargetMode();
    }
    function battleActive(){return !!state&&!state.ended&&!$('game').hidden&&!$('game').inert;}
    function idleVillagers(){return state?.units.filter(u=>u.owner===slot&&u.type==='villager'&&!u.order&&!u.moving&&!u.work)||[];}
    function selectQuickUnits(units,center=true){
      if(!battleActive()||!units.length)return;
      cancelTargetMode();selected=new Set(units.slice(0,60).map(u=>u.id));selectedTile=null;
      if(units.length>60)showToast('已選取前 60 人；每次指令最多可控制 60 人。');
      renderUI();if(center)centerSelection();else canvas.focus();
    }
    function selectIdle(all=false){
      const idle=idleVillagers();if(!idle.length)return showToast('目前沒有閒置村民。');
      const next=idle[(idle.findIndex(u=>u.id===lastIdleId)+1)%idle.length];lastIdleId=next.id;
      selectQuickUnits(all?idle:[next]);
    }
    function selectArmy(){
      const army=state?.units.filter(u=>u.owner===slot&&u.type!=='villager')||[];
      if(!army.length)return showToast('尚未有戰鬥部隊。先完成基地，再部署將軍或招募士兵。');
      selectQuickUnits(army,false);
    }
    function centerSelection(){
      if(!battleActive())return;
      const units=ownSelected();
      if(units.length){camera.x=units.reduce((sum,u)=>sum+u.x,0)/units.length;camera.y=units.reduce((sum,u)=>sum+u.y,0)/units.length;}
      else if(selectedTile){camera.x=selectedTile.x+.5;camera.y=selectedTile.y+.5;}
      else return showToast('先選取單位或建築，再定位。');
      clampCamera();needsDraw=true;canvas.focus();
    }
    function focusBase(){
      if(!battleActive())return;
      const base=ownBase();if(!base)return showToast('尚未建造主基地。選取村民後可開始建造。');
      cancelTargetMode();selected.clear();selectedTile={x:base.x,y:base.y};renderUI();centerSelection();
    }
    function quickRecruit(){
      if(!battleActive())return;
      const chosen=selectedTile&&state.buildings.find(b=>b.x===selectedTile.x&&b.y===selectedTile.y&&b.owner===slot&&TRAINING[b.type]);
      const site=chosen||ownBase();
      if(!site||site.underConstruction)return showToast('先完成主基地或兵營，才能招募。');
      cancelTargetMode();openRecruitmentAt(tileState(site.x,site.y));
      recruitMenu.querySelector('summary').focus();
    }
    function useControlGroup(index,save=false){
      if(!battleActive())return;
      if(save||groupSaveArmed){
        const units=ownSelected().slice(0,60);
        if(!units.length)return showToast('先選取我方部隊，再記錄編隊。');
        controlGroups[index]=units.map(u=>u.id);groupSaveArmed=false;
        showToast(`已記錄編隊 ${index+1} · ${units.length} 人`);renderQuickCommands();canvas.focus();return;
      }
      const units=state.units.filter(u=>u.owner===slot&&controlGroups[index].includes(u.id));
      if(!units.length)return showToast(`編隊 ${index+1} 尚無部隊。選取部隊後按 Ctrl+${index+1} 記錄。`);
      const now=performance.now(),center=lastGroup===index&&now-lastGroupAt<450;
      lastGroup=index;lastGroupAt=now;selectQuickUnits(units,center);
    }
    function renderQuickCommands(){
      const idle=idleVillagers().length;
      setText('idleCount',`閒置 ${idle}`);
      $('selectIdle').disabled=!idle||state.ended;
      $('selectArmy').disabled=state.ended||!state.units.some(u=>u.owner===slot&&u.type!=='villager');
      $('focusBase').disabled=state.ended||!ownBase();
      $('quickRecruit').disabled=state.ended||!state.buildings.some(b=>b.owner===slot&&TRAINING[b.type]&&!b.underConstruction);
      $('centerSelection').disabled=state.ended||!selected.size&&!selectedTile;
      $('saveControlGroup').disabled=state.ended||!selected.size;
      $('saveControlGroup').setAttribute('aria-pressed',String(groupSaveArmed));
      $('saveControlGroup').textContent=groupSaveArmed?'點 1–5 儲存':'記錄編隊';
      controlGroups.forEach((group,i)=>{
        controlGroups[i]=group.filter(id=>state.units.some(u=>u.id===id&&u.owner===slot));
        const button=$('controlGroups').children[i],ids=controlGroups[i];
        button.querySelector('small').textContent=ids.length?`${ids.length} 人`:'空';
        button.setAttribute('aria-pressed',String(!!ids.length&&ids.length===selected.size&&ids.every(id=>selected.has(id))));
        button.setAttribute('aria-label',`編隊 ${i+1}，${ids.length?ids.length+' 人':'尚未記錄'}`);
      });
    }
    for(let i=0;i<5;i++){
      const button=document.createElement('button');button.type='button';button.innerHTML=`${i+1}<small>空</small>`;
      button.title=`${i+1} 選取；連按兩次定位；Ctrl+${i+1} 記錄`;button.setAttribute('aria-keyshortcuts',String(i+1));
      button.onclick=()=>useControlGroup(i);$('controlGroups').appendChild(button);
    }
    $('selectIdle').onclick=event=>selectIdle(event.shiftKey);
    $('selectArmy').onclick=selectArmy;$('focusBase').onclick=focusBase;
    $('quickRecruit').onclick=quickRecruit;$('centerSelection').onclick=centerSelection;
    $('saveControlGroup').onclick=()=>{groupSaveArmed=!groupSaveArmed;renderQuickCommands();};
    const shortcutHelp=document.createElement('li');
    shortcutHelp.textContent='E 輪選閒置村民，Shift+E 全選閒置村民；F2 選戰鬥部隊，Home 定位主基地，R 開啟招募，C 定位選取。Ctrl+1–5 記錄編隊，1–5 選取，連按兩次定位。觸控可開啟「快捷指揮」使用相同功能。';
    guide.querySelector('ul').appendChild(shortcutHelp);
    window.addEventListener('keydown',event=>{
      if(event.key==='Escape'&&!guide.classList.contains('hidden')){closeGuide();return;}
      if(!battleActive()||commanderUI?.isOpen()||event.isComposing||event.target.closest?.('input,select,textarea,[contenteditable]')||event.altKey||event.metaKey)return;
      const key=event.key.toLowerCase(),digit=/^Digit[1-5]$/.test(event.code)?Number(event.code.slice(-1)):/^[1-5]$/.test(key)?Number(key):0;
      if(digit){event.preventDefault();if(!event.repeat)useControlGroup(digit-1,event.ctrlKey);return;}
      if(event.ctrlKey)return;
      if(!event.repeat&&['e','f2','home','r','c'].includes(key)){
        event.preventDefault();
        if(key==='e')selectIdle(event.shiftKey);
        else if(key==='f2')selectArmy();else if(key==='home')focusBase();else if(key==='r')quickRecruit();else centerSelection();
        return;
      }
      if(!event.repeat&&state&&!state.ended&&event.key.toLowerCase()==='h'){focusGeneral();return;}
      if(!event.repeat&&state&&!state.ended&&event.key.toLowerCase()==='q'){targetGeneralSkill();return;}
      if(event.key==='Escape'){
        const panel=[gameMenu,battleLog,recruitMenu,$('quickCommands')].find(menu=>menu.open);
        if(panel){
          panel.open=false;panel.querySelector('summary').focus();return;
        }
        if(cancelTargetMode())return;
        selected.clear();selectedTile=null;renderUI();
      }else if(!event.repeat&&selected.size&&(event.key.toLowerCase()==='x'||event.key.toLowerCase()==='z')){
        if(event.key.toLowerCase()==='x')setTargetMode('attack');
        else stopUnits();
      }else if(['w','a','s','d','ArrowUp','ArrowDown','ArrowLeft','ArrowRight',' '].includes(event.key)){
        if(event.target.closest('button,summary,.res-card'))return;
        keys.add(event.key.toLowerCase());
        if(event.key===' '||event.key.startsWith('Arrow'))event.preventDefault();
      }
    });
    window.addEventListener('keyup',e=>keys.delete(e.key.toLowerCase()));window.addEventListener('blur',()=>keys.clear());window.addEventListener('resize',resize);
    function loop(now){const dt=Math.min(.05,(now-lastFrame)/1000||0);lastFrame=now;let vx=0,vy=0;if(!battleActive())keys.clear();if(keys.has('w')||keys.has('arrowup'))vy--;if(keys.has('s')||keys.has('arrowdown'))vy++;if(keys.has('a')||keys.has('arrowleft'))vx--;if(keys.has('d')||keys.has('arrowright'))vx++;if(vx||vy){camera.x+=vx*dt*9*preferences.cameraSpeed/camera.zoom;camera.y+=vy*dt*9*preferences.cameraSpeed/camera.zoom;clampCamera();needsDraw=true}
      const animation=state&&!state.ended&&(state.units.some(u=>u.moving||u.work||now-u.receivedAt<u.duration)||(state.effects??[]).some(e=>state.elapsed+(now-state.receivedAt)/1000-e.at<(e.kind==='income'?1.2:.75)));
      if(state&&(needsDraw||orderMarker||drag?.moved||animation))draw();
      requestAnimationFrame(loop)}
    function unitIcon(type){if(type==='general')return '<span class="general-unit-icon" aria-hidden="true">将</span>';return `<span class="unit-icon" aria-hidden="true" style="--unit-row:${UNIT_ROWS[type]*25}%"></span>`;}
    function buildingIcon(type){
      if(isFortification(type))return `<span class="building-icon fort-icon" aria-hidden="true">${B[type].icon}</span>`;
      const sprite=BUILDING_SPRITES[type];
      return `<span class="building-icon" aria-hidden="true" style="--sprite-x:${(sprite%3)*50}%;--sprite-y:${Math.floor(sprite/3)*100}%"></span>`;
    }
    function setText(id,value){const node=$(id),label=String(value);if(node.textContent!==label)node.textContent=label;}
    function canBuildFromTile(tile){
      return tile?.visible&&tile.terrain!=='water'&&
        (tile.building?tile.building.owner===slot&&tile.building.underConstruction:tile.resource!=='food');
    }
    function buildMatchesTile(type,tile){
      return tile.building?tile.building.type===type:(type==='gather'?!!tile.resource:!tile.resource);
    }
    function ownBase(){return state?.buildings.find(b=>b.type==='base');}
    function buildUnlocked(type){const base=ownBase();return type==='base'?!base:!!base&&!base.underConstruction;}
    function renderUI(){
      if(!state)return;
      for(const resource of Object.keys(RES))setText(resource,Math.floor(state.resources[resource]));
      $('timer').textContent=formatTime(state.elapsed);
      $('roomCodeTop').textContent=room||state.room||'—';
      $('ownBaseHp').textContent=ownBase()?Math.ceil(state.ownBaseHp||0):'尚未建造';
      $('enemyBaseHp').textContent=state.enemyBaseVisible?Math.ceil(state.enemyBaseHp||0):'未偵察';
      $('playerLabel').textContent=`${state.ownName}　VS　${state.enemyName}${roomAi?'（AI）':''}`;
      $('serverHint').textContent=state.ended?'對局已結束':ws?.readyState!==1?'正在重新連線':!ownBase()?'先選主基地，再點空地建城':ownBase().underConstruction?'基地施工中 · 完工後解鎖其他建築':'對局同步中';

      const units=ownSelected(),hasUnits=units.length>0;
      const hasVillager=units.some(u=>u.type==='villager');
      if(!hasVillager&&!autoBarracks)pendingBuild=null;
      if(!hasUnits){attackMode=false;orderMode=false;}
      const tile=selectedTile?tileState(selectedTile.x,selectedTile.y):null;
      const building=tile&&(state.buildings?.find(b=>b.x===tile.x&&b.y===tile.y)||tile.building);
      $('recruitFromBuilding').hidden=hasUnits||building?.owner!==slot||!TRAINING[building.type]||state.ended;
      const demolish=$('demolishBuilding');
      demolish.hidden=hasUnits||building?.owner!==slot||!tile?.visible||state.ended;
      demolish.disabled=building?.type==='base'&&!building.underConstruction;
      const confirming=demolitionId===building?.id&&performance.now()<demolitionUntil;
      demolish.textContent=demolish.disabled?'主基地不可拆除':confirming?'再次點擊確認拆除':building?.underConstruction?'取消施工 · 全額退還':'拆除 · 退還50%建材';
      demolish.title='訓練佇列另全額退還；拆除後無法復原。';
      const base=ownBase(),hire=$('hireVillager');
      hire.disabled=state.ended||!base||base.underConstruction||base.queue.length>=5||state.resources.food<45;
      hire.textContent=!base||base.underConstruction?'先完成基地以招募村民':`招募村民 · 糧45${base.queue.length?` · 排隊${base.queue.length}`:''}`;
      const gateToggle=$('gateToggle');
      gateToggle.hidden=hasUnits||building?.type!=='gate'||building.owner!==slot||building.underConstruction||state.ended;
      if(!gateToggle.hidden)gateToggle.textContent=building.closeRequested?'取消自動關門':building.open?'關城門':'開城門';
      $('commandDock').hidden=!hasUnits&&(!tile||tile.unseen);
      $('unitActions').hidden=!hasUnits;
      const directBuild=!hasUnits&&canBuildFromTile(tile);
      const staffed=directBuild&&building?.underConstruction&&state.units.some(u=>u.owner===slot&&u.order?.kind==='build'&&u.order.target===tile.y*SIZE+tile.x);
      $('buildActions').hidden=(!hasVillager&&!directBuild)||state.ended;
      setText('buildTitle',directBuild&&building?'施工':'建造');
      setText('buildNote',!ownBase()?'選擇主基地，再點視野內空地；可先移動村民尋找位置。':ownBase().underConstruction?'主基地完工後解鎖其他建築。':directBuild?(staffed?'村民正在前往或施工':'自動派遣可到場的村民'):'');
      $('contextIcon').classList.toggle('unit-icon',hasUnits);
      if(hasUnits)$('contextIcon').style.setProperty('--unit-row',`${(UNIT_ROWS[units[0].type]??1)*25}%`);
      for(const button of stanceButtons){
        const active=hasUnits&&units.every(u=>u.stance===button.dataset.stance);
        button.classList.toggle('active',active);
        button.setAttribute('aria-pressed',active);
      }
      $('attackMode').setAttribute('aria-pressed',attackMode);
      $('attackMode').classList.toggle('active',attackMode);
      $('orderMode').setAttribute('aria-pressed',orderMode);
      $('orderMode').classList.toggle('active',orderMode);
      const targeting=generalTarget?'點地圖施放將軍技能 · Esc 取消':pendingBuild?`點地圖放置${B[pendingBuild].name}`:attackMode?'點地圖指定攻擊目標':orderMode?'點地圖移動、採集或攻擊':'';
      const hint=$('commandHint');
      const openingHint=!ownBase()?'先按「主基地」，再點空地建城；也可先移動村民探索。':ownBase().underConstruction?'主基地施工中 · 完工後解鎖其他建築':'';
      hint.hidden=!targeting&&!openingHint;
      setText('commandHint',targeting||openingHint);
      if(targeting)canvas.setAttribute('data-targeting','');
      else canvas.removeAttribute('data-targeting');
      for(const button of $('buildButtons').children){
        const type=button.dataset.building,active=type===pendingBuild;
        const resuming=directBuild&&building?.underConstruction&&building.type===type;
        button.hidden=(!buildUnlocked(type)&&!resuming)||(!!directBuild&&!buildMatchesTile(type,tile));
        button.disabled=!!staffed;
        const label=button.querySelector('[data-build-label]');
        const title=directBuild&&building?`繼續建造${B[type].name}`:B[type].name;
        if(label.textContent!==title)label.textContent=title;
        button.querySelector('em').hidden=!!(directBuild&&building);
        button.classList.toggle('active',active);
        button.setAttribute('aria-pressed',active);
      }
      renderUnitList(units);
      renderRecruitment(building);
      if(hasUnits){
        const hp=units.reduce((total,u)=>total+u.hp,0),maxHp=units.reduce((total,u)=>total+u.maxHp,0);
        const active=units[0].order?.kind;
        const summary=active==='gather'?'採集':active==='attack'?'交戰':active==='build'?'施工':units.some(u=>u.moving)?'移動中':'待命';
        $('contextName').textContent=units.length===1?U[units[0].type].name:`部隊 ×${units.length}`;
        $('contextSub').textContent=summary;
        $('contextBody').innerHTML=`<div class="stat"><label>生命值</label><strong>${Math.ceil(hp)} / ${maxHp}</strong><div class="bar"><i style="width:${hp/maxHp*100}%"></i></div></div>`;
      }else if(tile&&!tile.unseen){
        const owner=building?(building.owner===slot?'我方 · ':'敵方 · '):'';
        $('contextName').textContent=building?B[building.type].name:tile.resource?`${RES[tile.resource]}資源格`:tile.terrain==='water'?'水域':'土地';
        const gateStatus=building?.type==='gate'&&!building.underConstruction?(building.open?' · 已開啟':' · 已關閉'):'';
        $('contextSub').textContent=`${owner}${tile.x+1}, ${tile.y+1}${gateStatus}${tile.remembered?' · 最後情報':''}`;
        const resource=tile.resource?`<div class="stat"><label>剩餘資源</label><strong>${Math.floor(tile.amount||0)}</strong></div>`:'';
        const structure=building?`<div class="stat"><label>${building.underConstruction?'施工進度':'建築耐久'}</label><strong>${building.underConstruction?`${Math.floor(building.progress/building.buildTime*100)}%`:`${Math.ceil(building.hp)} / ${building.maxHp}`}</strong></div>`:'';
        $('contextBody').innerHTML=resource+structure+(building?`<p class="note">${BUILDING_HELP[building.type]}</p>`:'');
      }
      if(state.logs){
        const key=state.logs.map(log=>log.at+':'+log.text).join('|');
        if(key!==lastLogKey){
          $('logs').innerHTML=state.logs.slice(0,8).map(log=>`<div class="log-row"><time>${formatTime(log.at)}</time>${esc(log.text)}</div>`).join('');
          lastLogKey=key;
        }
      }
      needsDraw=true;
      updateTutorial();
      commanderUI?.updateHUD();
      renderQuickCommands();
    }
    function renderUnitList(units){
      const list=$('unitList');
      const ids=units.map(u=>u.id).join(',');
      if(list.dataset.units!==ids){
        list.dataset.units=ids;
        list.replaceChildren(...units.map(u=>{
          const button=document.createElement('button');
          button.className='unit-chip';
          button.innerHTML=`${unitIcon(u.type)}<span></span>`;
          button.title='取消選取';
          button.onclick=()=>{selected.delete(u.id);renderUI()};
          return button;
        }));
      }
      units.forEach((u,i)=>{
        const label=`${U[u.type].name} ${Math.ceil(u.hp)} HP`;
        const button=list.children[i];
        if(button.lastElementChild.textContent!==label)button.lastElementChild.textContent=label;
      });
    }
    function toggleGate(tile){
      const gate=tile?.building;
      if(gate?.type!=='gate'||gate.owner!==slot)return;
      if(gate.underConstruction){showToast('城門完工後即可開關。');return;}
      send('command',{command:{action:'gate',x:tile.x,y:tile.y,open:gate.closeRequested||!gate.open}});
    }
    $('gateToggle').onclick=()=>{if(selectedTile)toggleGate(tileState(selectedTile.x,selectedTile.y));};
    let demolitionId='',demolitionUntil=0;
    $('demolishBuilding').onclick=()=>{
      const b=selectedTile&&tileState(selectedTile.x,selectedTile.y)?.building;
      if(!b||b.owner!==slot||b.type==='base'&&!b.underConstruction)return;
      if(demolitionId!==b.id||performance.now()>=demolitionUntil){
        demolitionId=b.id;demolitionUntil=performance.now()+4000;
        renderUI();setTimeout(()=>{if(state)renderUI();},4100);return;
      }
      send('command',{command:{action:'demolish',x:b.x??selectedTile.x,y:b.y??selectedTile.y,buildingId:b.id}});
      demolitionId='';demolitionUntil=0;
    };
    $('hireVillager').onclick=()=>{
      const base=ownBase();if(!base||$('hireVillager').disabled)return;
      send('command',{command:{action:'train',unit:'villager',x:base.x,y:base.y}});
      openRecruitmentAt(tileState(base.x,base.y));
    };
    function setupBuildActions(){
      const builds=[['base','木80 石40',8],['barracks','木100 石35',6],['tower','木42 石58',6],['farm','木52',4],['gather','木45 石18',4],['wall','石20',2],['gate','木25 石25',3]];
      for(const [type,cost,time] of builds){
        const button=document.createElement('button');
        button.className='game-button';
        button.dataset.building=type;
        button.title=BUILDING_HELP[type];
        button.innerHTML=`${buildingIcon(type)}<span data-build-label>${B[type].name}</span><em>${cost} · ${time}秒</em><em>${BUILDING_BRIEF[type]}</em>`;
        button.onclick=()=>{
          if(!state||state.ended)return;
          const tile=selectedTile&&tileState(selectedTile.x,selectedTile.y);
          if(!buildUnlocked(type)&&!(tile?.building?.underConstruction&&tile.building.type===type))return;
          if(!selected.size&&canBuildFromTile(tile)&&buildMatchesTile(type,tile)){
            command('build',{building:type,x:tile.x,y:tile.y,auto:true});
            return;
          }
          generalTarget=false;pendingBuild=pendingBuild===type?null:type;
          autoBarracks=false;
          attackMode=false;orderMode=false;
          $('attackMode').classList.remove('active');
          if(pendingBuild)showToast(`選取施工位置：${B[type].name}`);
          renderUI();
        };
        $('buildButtons').appendChild(button);
      }
    }
    const TRAINING={
      base:[['villager','糧45 · 13秒']],
      barracks:[['sword','糧55 木15 · 12秒'],['archer','糧45 木28 · 14秒'],['pike','糧55 木20 · 13秒'],['siege','木70 石55 金20 · 27秒']]
    };
    let recruitSiteId='',autoBarracks=false;
    const recruitSite=$('recruitSite');
    function openRecruitmentAt(tile){
      const b=tile?.building;
      if(!tile?.visible||b?.owner!==slot||!TRAINING[b.type])return false;
      recruitSiteId=b.id;
      selected.clear();selectedTile={x:tile.x,y:tile.y};
      clearBuildingTip();renderUI();recruitMenu.open=true;
      return true;
    }
    $('recruitFromBuilding').onclick=()=>{
      if(selectedTile)openRecruitmentAt(tileState(selectedTile.x,selectedTile.y));
    };
    recruitSite.onchange=()=>{recruitSiteId=recruitSite.value;renderUI()};
    $('recruitLocate').onclick=()=>{
      const building=state?.buildings.find(b=>b.id===recruitSiteId);
      if(!building)return;
      camera.x=building.x+.5;camera.y=building.y+.5;clampCamera();needsDraw=true;
    };
    $('recruitBuild').onclick=()=>{
      if(!state||state.ended)return;
      recruitMenu.open=false;
      generalTarget=false;pendingBuild=ownBase()?'barracks':'base';autoBarracks=true;attackMode=false;orderMode=false;
      renderUI();canvas.focus();
    };
    function renderRecruitment(selectedBuilding){
      const buildings=(state.buildings??[]).filter(b=>TRAINING[b.type]);
      const keyFor=(b)=>`${b.id}:${!!b.underConstruction}`;
      const siteKey=buildings.map(keyFor).join(',');
      const barracks=buildings.filter(b=>b.type==='barracks');
      const selectedSite=buildings.find(b=>b.id===selectedBuilding?.id);
      if(barracks.length&&recruitSite.dataset.hasBarracks==='false')recruitSiteId=barracks[0].id;
      recruitSite.dataset.hasBarracks=String(barracks.length>0);
      if(selectedSite&&recruitSite.dataset.selected!==selectedSite.id)recruitSiteId=selectedSite.id;
      recruitSite.dataset.selected=selectedSite?.id??'';
      if(!buildings.some(b=>b.id===recruitSiteId))recruitSiteId=barracks.find(b=>!b.underConstruction)?.id??barracks[0]?.id??buildings[0]?.id??'';
      if(recruitSite.dataset.sites!==siteKey){
        recruitSite.dataset.sites=siteKey;
        recruitSite.replaceChildren(...buildings.map(b=>{
          const option=document.createElement('option');
          option.value=b.id;
          option.textContent=`${B[b.type].name} (${b.x+1}, ${b.y+1})${b.underConstruction?' · 施工中':''}`;
          return option;
        }));
      }
      if(recruitSite.value!==recruitSiteId)recruitSite.value=recruitSiteId;
      recruitSite.disabled=buildings.length<2;
      const building=buildings.find(b=>b.id===recruitSiteId);
      const canTrain=building&&TRAINING[building.type];
      $('recruitLocate').disabled=!building;
      $('recruitBuild').hidden=barracks.length>0||state.ended;
      $('recruitBuild').disabled=!!ownBase()?.underConstruction;
      $('recruitBuild').textContent=ownBase()?'建造兵營':'選址建造主基地';
      const holder=$('trainButtons'),key=building?.id??'';
      if(holder.dataset.target!==key){
        holder.dataset.target=key;
        holder.replaceChildren(...(canTrain||[]).map(([type,cost])=>{
          const button=document.createElement('button');
          button.className='game-button';
          const dps=state.buildingDps?.[type];
          const stats=dps===undefined?'':`<em>拆建築 ${dps}／秒</em>`;
          button.innerHTML=`${unitIcon(type)}${U[type].name}<em>${cost}</em>${stats}`;
          button.onclick=()=>send('command',{command:{action:'train',unit:type,x:building.x,y:building.y}});
          return button;
        }));
      }
      const queue=building?.queue??[];
      for(const button of holder.children)button.disabled=state.ended||!!building?.underConstruction||queue.length>=5;
      const help=!ownBase()?'開局只有村民：先選址建造主基地，完工後才能建造其他建築。':ownBase().underConstruction?'主基地施工中，完工後即可建造兵營。':!barracks.length?'要招募戰鬥部隊，先按「建造兵營」，再點視野內的空地。':'';
      const status=building?.underConstruction
        ?`施工中 · ${Math.floor(building.progress/building.buildTime*100)}%`
        :queue.length?`排隊中 · ${queue.map(q=>`${U[q.unit].name} ${q.remaining>0?`${Math.ceil(q.remaining)} 秒`:'等待出口淨空'}`).join('、')}`:'招募完成後，單位會出現在這座建築旁。';
      setText('queueInfo',[help,status].filter(Boolean).join('\n'));
    }

    function formatTime(s){s=Math.floor(s||0);return`${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`}
    function esc(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}

    function px(x,y,w,h,c){ctx.fillStyle=c;ctx.fillRect(x,y,w,h)}

    function drawSea(){
      const halfW=viewW/(2*camera.zoom*TILE),halfH=viewH/(2*camera.zoom*TILE);
      const left=Math.floor((camera.x-halfW)/3)*3,right=Math.ceil(camera.x+halfW);
      const top=Math.floor(camera.y-halfH),bottom=Math.ceil(camera.y+halfH);
      px(left*TILE,top*TILE,(right-left)*TILE,(bottom-top)*TILE,'#2b6182');
      for(let row=top;row<bottom;row++){
        for(let col=left;col<right;col+=3){
          drawWaterMark(col*TILE,row*TILE,((row*31+col*7)%29+29)%29);
        }
      }
    }
    function drawWaterMark(x,y,seed){
      px(x+seed%16,y+5+seed%12,7,2,'#487f9a');
      px(x+3+seed%16,y+7+seed%12,9,1,'#346e8c');
      px(x+15,y+22,5,1,'#234e75');
    }
    function drawTerrain(t){
      const x=t.x*TILE,y=t.y*TILE,seed=(t.x*17+t.y*31)%29,variant=seed%4;
      px(x,y,TILE,TILE,(TERRAIN_COLORS[t.terrain]||TERRAIN_COLORS.grass)[variant]);
      if(t.terrain==='water'){
        drawWaterMark(x,y,seed);
      }else{
        const grass=t.terrain==='grass'||t.terrain==='forest'||t.terrain==='berry';
        for(let i=0;i<4;i++){
          const ox=(seed+i*11)%23+2,oy=(seed*2+i*7)%23+2;
          px(x+ox,y+oy,3,1,grass?'#66944f':'#72766b');
          px(x+ox+1,y+oy-1,1,1,grass?'#acc875':'#b5ab8a');
        }
        if(t.terrain==='grass'&&seed%6===0){
          px(x+6,y+9,1,4,'#4b7c49');
          px(x+5,y+8,3,2,'#f3d486');
        }
      }
    }
    function drawFogTile(t){
      const x=t.x*TILE,y=t.y*TILE,seed=(t.x*5+t.y*11)%13;
      px(x,y,TILE,TILE,'#25374a');
      px(x+4+seed,y+7,4,2,'#2b4051');
      px(x+16-seed%6,y+19,3,2,'#2a3d50');
    }
    function neighborWater(x,y){if(x<0||y<0||x>=SIZE||y>=SIZE)return true;return state.tiles[y*SIZE+x]?.terrain==='water'}
    function drawShorelines(t){
      const edges=[[0,-1,0,0,28,2],[0,1,0,26,28,2],[-1,0,0,0,2,28],[1,0,26,0,2,28]];
      if(t.unseen||t.terrain==='water')return;
      for(const [dx,dy,ox,oy,w,h] of edges){
        if(!neighborWater(t.x+dx,t.y+dy))continue;
        px(t.x*TILE+ox,t.y*TILE+oy,w,h,'#d4c48b');
      }
    }
    function updateTerrainCache(){
      const side=SIZE*TILE;
      if(terrainCache.width!==side||terrainCache.height!==side){
        terrainCache.width=side;terrainCache.height=side;
        for(let i=0;i<state.tiles.length;i++)dirtyTiles.add(i);
      }
      if(!dirtyTiles.size)return;
      const affected=new Set(dirtyTiles);
      for(const i of dirtyTiles){
        if(i%SIZE>0)affected.add(i-1);
        if(i%SIZE<SIZE-1)affected.add(i+1);
        if(i>=SIZE)affected.add(i-SIZE);
        if(i+SIZE<state.tiles.length)affected.add(i+SIZE);
      }
      ctx=terrainCache.getContext('2d');
      for(const i of affected){
        const tile=state.tiles[i];
        if(tile.unseen&&tile.terrain!=='water')drawFogTile(tile);
        else{drawTerrain(tile);drawShorelines(tile);}
        if(tile.remembered)px(tile.x*TILE,tile.y*TILE,TILE,TILE,'rgba(12,28,29,.34)');
      }
      ctx=mainCtx;
      dirtyTiles.clear();
    }
    function drawAtlasSprite(image,index,x,y,w,h,columns,rows){
      if(!image.complete||!image.naturalWidth)return false;
      const cellW=image.naturalWidth/columns,cellH=image.naturalHeight/rows;
      ctx.drawImage(image,(index%columns)*cellW,Math.floor(index/columns)*cellH,cellW,cellH,x,y,w,h);
      return true;
    }
    function drawResource(t){
      const x=t.x*TILE+14,y=t.y*TILE+25,forest=t.terrain==='forest';
      if(t.amount<=0){
        px(x-5,y-4,9,4,forest?'#6a573b':'#657065');
        px(x-3,y-5,5,2,forest?'#b58b58':'#9a9983');
        return;
      }
      const size=forest?38:24;
      const sprite=forest?(t.x*5+t.y*7)%3:{stone:3,gold:4,berry:5}[t.terrain];
      px(x-size*.3,y-3,size*.6,3,'rgba(37,49,43,.27)');
      drawAtlasSprite(terrainAtlas,sprite,x-size/2,y-size*.875,size,size,3,2);
    }
    function buildingSpriteBounds(b,x,y){
      const size={base:56,barracks:46,tower:47,farm:41,gather:40,wall:32,gate:32}[b.type];
      return {size,left:x+(TILE-size)/2,top:y+TILE-2-size*.875};
    }
    function drawBuilding(b,x,y,owner){
      const team=COLORS[owner],construction=b.underConstruction;
      const sprite=construction?5:BUILDING_SPRITES[b.type];
      const {size,left,top}=buildingSpriteBounds(b,x,y);
      if(isFortification(b.type)&&!construction)drawFortification(b,x,y);
      else drawAtlasSprite(buildingAtlas,sprite,left,top,size,size,3,2);
      px(x+TILE/2-4,top+3,8,3,team);
      if(construction||b.hp<b.maxHp){
        const progress=construction?b.progress/b.buildTime:b.hp/b.maxHp;
        px(x+3,top-2,TILE-6,3,'#262b3e');
        px(x+4,top-1,(TILE-8)*Math.max(0,Math.min(1,progress)),1,construction?'#efca83':team);
      }
    }
    function drawFortification(b,x,y){
      const gate=b.type==='gate';
      const connects=(dx,dy)=>{
        const neighbor=tileState(b.x+dx,b.y+dy)?.building;
        return neighbor?.owner===b.owner&&isFortification(neighbor.type)&&!neighbor.underConstruction;
      };
      const horizontal=connects(-1,0)||connects(1,0)||!(connects(0,-1)||connects(0,1));
      ctx.save();ctx.translate(x+14,y+14);
      if(!horizontal)ctx.rotate(Math.PI/2);
      const masonry=(left,width)=>{
        px(left,-8,width,17,'#343e4d');
        px(left,-8,width,5,'#b8bdad');
        px(left,-3,width,4,'#858e8d');
        px(left,2,width,5,'#687679');
        for(let offset=4;offset<width;offset+=6)px(left+offset,-1,1,5,'#4b5a62');
        for(let offset=0;offset<width;offset+=6)px(left+offset,-10,Math.min(4,width-offset),4,'#d7d4b9');
      };
      if(gate){
        px(-7,-7,14,16,'#b9a480');
        if(!b.open){
          px(-7,-7,14,14,'#523b36');
          for(let i=-5;i<7;i+=3)px(i,-6,2,12,'#956345');
          px(-7,-4,14,2,'#c2ab78');px(-7,4,14,2,'#c2ab78');
        }else{
          px(-6,-7,3,7,'#805839');px(3,2,3,7,'#805839');
          px(-3,-4,6,1,'#e2cb9e');px(-3,5,6,1,'#e2cb9e');
        }
        masonry(-14,7);masonry(7,7);
      }else masonry(-14,28);
      ctx.restore();
    }
    function unitPose(u,pos,clock){
      const attackAge=clock-(u.strike?.at??-Infinity),hitAge=clock-(u.hit??-Infinity);
      const facing=u.strike?.facing??u.facing;
      if(hitAge>=0&&hitAge<.23&&u.hit>=(u.strike?.at??-Infinity)){
        return {frame:u.type==='villager'?8:7,facing:u.facing,jolt:-1};
      }
      if(attackAge>=0&&attackAge<.38){
        const frame=4+Math.min(2,Math.floor(attackAge/.12));
        return {frame,facing,jolt:u.type==='siege'&&frame===5?-2:0};
      }
      if(pos.walking||(u.moving&&u.distance>.005&&!state.ended)){
        const frames=u.type==='siege'?CART_FRAMES:WALK_FRAMES;
        return {frame:frames[Math.floor(pos.stepDistance/STRIDE*frames.length)],facing:u.facing,jolt:0};
      }
      if(u.work){
        const frames=WORK_FRAMES[u.work==='build'?'build':u.workResource]??WORK_FRAMES.mineral;
        return {frame:frames[Math.floor(clock*7)%frames.length],facing:u.facing,jolt:0};
      }
      const guarding=u.stance==='hold'&&u.type!=='villager'&&u.type!=='siege';
      return {frame:guarding?1:0,facing:u.facing,jolt:0};
    }
    function drawUnitSprite(type,frame,x,y,facing){
      ctx.save();
      ctx.translate(Math.round(x),Math.round(y));
      ctx.scale(facing,1);
      drawAtlasSprite(unitAtlas,UNIT_ROWS[type]*13+frame,-20,-32,40,40,13,5);
      ctx.restore();
    }
    function drawUnit(u,pos,clock){
      const x=pos.x*TILE+pos.offsetX,y=pos.y*TILE+pos.offsetY,team=COLORS[u.owner],picked=selected.has(u.id);
      if(u.type==='general'){commanderUI?.drawGeneral(ctx,u,x,y,picked,camera.zoom);return;}
      const siege=u.type==='siege',pose=unitPose(u,pos,clock);
      if(picked){
        ctx.beginPath();ctx.arc(x,y,U[u.type].range*TILE,0,Math.PI*2);
        ctx.strokeStyle=u.owner===slot?'rgba(101,239,220,.28)':'rgba(255,135,157,.25)';
        ctx.lineWidth=1/camera.zoom;ctx.stroke();
      }
      ctx.beginPath();ctx.ellipse(x,y+3,siege?10:8,3.5,0,0,Math.PI*2);
      ctx.fillStyle='rgba(33,40,57,.44)';ctx.fill();
      if(picked){ctx.strokeStyle=team;ctx.lineWidth=1.5/camera.zoom;ctx.stroke();}
      drawUnitSprite(u.type,pose.frame,x+pose.jolt*pose.facing,y+3,pose.facing);
      const health=Math.max(0,u.hp/u.maxHp),hpY=y-27;
      if(picked||health<1){
        px(x-8,hpY,16,4,'#25273e');
        px(x-7,hpY+1,14*health,2,health>.45?'#b7e388':'#fb7c89');
      }
      px(x-2,y+6,4,2,team);
      if(u.work&&!pos.walking&&[5,7,10].includes(pose.frame)){
        const spark=(clock*48)%5;
        px(x+pose.facing*(9+spark),y-spark,2,2,u.work==='build'?'#ffe1a1':'#edc384');
      }
    }
    function drawEffects(clock){
      for(const e of state.effects||[]){
        const age=clock-e.at;
        if(e.kind==='income'){
          if(!preferences.showIncome)continue;
          if(age<0||age>=1.2)continue;
          ctx.save();ctx.globalAlpha=.68*Math.min(1,(1.2-age)/.4);
          ctx.font='10px sans-serif';ctx.textAlign='center';ctx.fillStyle='#e2edc7';
          ctx.shadowColor='#163a30';ctx.shadowBlur=2;
          ctx.fillText(`+${e.amount} ${RES[e.resource]}`,e.x*TILE,e.y*TILE-16-age*9);ctx.restore();continue;
        }
        if(e.kind==='skill'){
          if(age>=0&&age<1.5){ctx.save();ctx.globalAlpha=(1-age/1.5)*.7;ctx.strokeStyle=commanderUI?.catalogue(e.character)?.color||'#a8e8f2';ctx.fillStyle=ctx.strokeStyle+'20';ctx.lineWidth=2/camera.zoom;ctx.beginPath();ctx.arc(e.x*TILE,e.y*TILE,e.radius*TILE*(.7+age*.2),0,Math.PI*2);ctx.fill();ctx.stroke();ctx.restore();}continue;
        }
        if(age<0||age>=.75)continue;
        const x=e.x*TILE,y=e.y*TILE;
        if(e.kind==='defeat'){
          ctx.globalAlpha=Math.min(1,(.75-age)/.23);
          if(e.type!=='general')drawUnitSprite(e.type,e.type==='villager'?1:8,x,y+3,e.facing??(e.owner===0?1:-1));
          ctx.globalAlpha=1;
          continue;
        }
        const tx=e.tx*TILE,ty=e.ty*TILE-6;
        const flight=e.kind==='impact'?0:e.kind==='shell'?.32:.25;
        const launch=e.kind==='tower'?0:e.kind==='arrow'?.22:e.kind==='impact'?.11:.12;
        if(age<launch)continue;
        if(age<launch+flight){
          const p=(age-launch)/flight,sy=y-(e.kind==='tower'?28:11);
          const cx=x+(tx-x)*p,cy=sy+(ty-sy)*p-Math.sin(p*Math.PI)*(e.kind==='shell'?17:e.kind==='arrow'?20:5);
          const angle=Math.atan2(ty-sy,tx-x);
          ctx.save();ctx.translate(Math.round(cx),Math.round(cy));ctx.rotate(angle);
          if(e.kind==='shell'){
            px(-4,-2,7,4,'#473345');px(-1,-2,4,3,'#ffe0a0');px(-7,-1,3,2,'#f6a568');
          }else{
            px(-5,-1,9,2,'#fff1bd');px(2,-2,3,4,'#a7e2e8');px(-6,-2,3,4,'#eea170');
          }
          ctx.restore();
        }else{
          const p=(age-launch-flight)/.17;
          if(p>=1)continue;
          const r=3+p*9;
          ctx.globalAlpha=1-p;
          px(tx-r,ty,2*r,2,'#ffe6a0');px(tx,ty-r,2,2*r,'#fff2cb');
          px(tx+r*.65,ty-r*.65,2,2,'#ff9977');px(tx-r*.7,ty+r*.7,2,2,'#ff9977');
          ctx.globalAlpha=1;
        }
      }
    }

    function drawOrderMarker(now){
      if(!orderMarker)return;
      if(now>=orderMarker.until){orderMarker=null;return;}
      const {x,y,attack,until}=orderMarker,progress=1-(until-now)/420;
      ctx.globalAlpha=1-progress;ctx.beginPath();
      ctx.arc((x+.5)*TILE,(y+.5)*TILE,4+progress*10,0,Math.PI*2);
      ctx.lineWidth=2/camera.zoom;ctx.strokeStyle=attack?'#ffab91':'#e1fff1';ctx.stroke();ctx.globalAlpha=1;
    }
    function draw(){needsDraw=false;if(!canvas.width||!state)return;updateTerrainCache();ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,canvas.width,canvas.height);ctx.imageSmoothingEnabled=false;ctx.setTransform(dpr*camera.zoom,0,0,dpr*camera.zoom,dpr*(viewW/2-camera.x*TILE*camera.zoom),dpr*(viewH/2-camera.y*TILE*camera.zoom));drawSea();
      if(hoverPoint)updateBuildingTip();
      ctx.drawImage(terrainCache,0,0);
      const scene=[],now=performance.now();
      const halfW=viewW/(2*camera.zoom*TILE)+2,halfH=viewH/(2*camera.zoom*TILE)+2;
      const inView=(x,y)=>Math.abs(x-camera.x)<=halfW&&Math.abs(y-camera.y)<=halfH;
      const clock=state.elapsed+Math.max(0,(now-state.receivedAt)/1000);
      for(const t of state.tiles){
        if(!t.unseen&&(t.building||t.resource)&&inView(t.x+.5,t.y+.5))scene.push({depth:t.y*TILE+25,t});
      }
      for(const u of state.units){
        const pos=visualPosition(u,now);
        if(inView(pos.x,pos.y)||selected.has(u.id))scene.push({depth:pos.y*TILE+pos.offsetY+3,u,pos});
      }
      scene.sort((a,b)=>a.depth-b.depth);
      for(const {t,u,pos} of scene){
        if(u){drawUnit(u,pos,clock);continue;}
        ctx.globalAlpha=t.remembered?.66:1;
        if(t.building)drawBuilding(t.building,t.x*TILE,t.y*TILE,t.building.owner);
        else drawResource(t);
        ctx.globalAlpha=1;
      }
      drawGeneralTarget();
      drawEffects(clock);
      drawOrderMarker(now);
      if(selectedTile){const x=selectedTile.x*TILE,y=selectedTile.y*TILE;ctx.strokeStyle='#fff0a5';ctx.lineWidth=2/camera.zoom;ctx.setLineDash([4/camera.zoom,3/camera.zoom]);ctx.strokeRect(x+2,y+2,TILE-4,TILE-4);ctx.setLineDash([])}
      if(drag?.select&&drag.moved){const r=canvas.getBoundingClientRect(),x1=drag.x-r.left,y1=drag.y-r.top,x2=(drag.currentX||drag.x)-r.left,y2=(drag.currentY||drag.y)-r.top;ctx.setTransform(dpr,0,0,dpr,0,0);ctx.strokeStyle='#fff0a5';ctx.lineWidth=1.5;ctx.setLineDash([4,3]);ctx.strokeRect(Math.min(x1,x2),Math.min(y1,y2),Math.abs(x2-x1),Math.abs(y2-y1));ctx.setLineDash([])}drawMinimap()
    }
    let currentAccount=null,registerMode=false,authBusy=false,historyRequest=0;
    let accountReady=false,hasEntered=false,editingAccount=false;
    let accountReturnFocus=null,historyReturnFocus=null;
    async function accountApi(path,body){
      const response=await fetch(path,{
        method:body?'POST':'GET',credentials:'same-origin',signal:AbortSignal.timeout(12000),
        ...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
      });
      const data=await response.json();
      if(!response.ok)throw new Error(data.error||'服務暫時無法連線。');
      return data;
    }
    const AVATAR_SIGILS={compass:'✧',sword:'⚔',shield:'⛨',crown:'♛',leaf:'❧',anchor:'⚓'};
    const AVATAR_LABELS={compass:'星羅盤',sword:'交叉雙劍',shield:'守護盾',crown:'王冠',leaf:'月桂葉',anchor:'船錨'};
    const AVATAR_COLORS={mint:'#276354',blue:'#285b82',rose:'#864a60',gold:'#8b6c32',violet:'#655181'};
    let profileDraftAvatar='compass:mint',profileImage=null,profileReturnFocus=null,profileRequest=0,profileBusy=false;
    function renderAvatar(node,value){
      node.replaceChildren();node.style.background='';
      if(typeof value==='string'&&/^commander:(captain|scout|observer|guardian|engineer|medic)$/.test(value)){delete node.dataset.portrait;CommanderPortraits.render(node,value.split(':')[1]);}
      else if(typeof value==='string'&&/^data:image\/(png|jpeg|webp);base64,/.test(value)){
        const img=document.createElement('img');img.src=value;img.alt='自訂指揮官頭像';node.appendChild(img);
      }else{
        const [sigil,color]=(value||'compass:mint').split(':');
        node.textContent=AVATAR_SIGILS[sigil]||AVATAR_SIGILS.compass;node.style.background=AVATAR_COLORS[color]||AVATAR_COLORS.mint;
      }
    }
    function refreshProfileIdentity(){
      const avatar=currentAccount?.avatar||readLocal('windwardGuestProfile',{}).avatar||'compass:mint';
      renderAvatar($('lobbyAvatar'),avatar);renderAvatar($('accountAvatar'),avatar);
    }
    function applySettings(settings){
      preferences={...DEFAULT_SETTINGS,...settings};
      document.documentElement.classList.toggle('reduce-motion',!!preferences.reduceMotion);needsDraw=true;
    }
    function setProfileTab(tab){
      for(const id of ['Info','Avatar','Settings']){
        $(`profile${id}Tab`).setAttribute('aria-selected',String(id===tab));
        $(`profile${id}Tab`).tabIndex=id===tab?0:-1;
        $(id==='Avatar'?'profileAvatarPanel':`profile${id}`).hidden=id!==tab;
      }
    }
    function updateAvatarPreview(){
      renderAvatar($('profileAvatar'),profileDraftAvatar);
      const [sigil,color]=profileDraftAvatar.split(':');
      for(const button of $('avatarChoices').children)button.setAttribute('aria-pressed',String(button.dataset.avatar===profileDraftAvatar||!button.dataset.avatar&&button.dataset.sigil===sigil));
      for(const button of $('avatarColors').children)button.setAttribute('aria-pressed',String(button.dataset.color===color));
    }
    function fillSettings(values){
      $('settingIncome').checked=values.showIncome;$('settingMotion').checked=values.reduceMotion;
      $('settingCamera').value=values.cameraSpeed;$('settingZoom').value=values.startZoom;
    }
    async function openProfile(){
      profileReturnFocus=document.activeElement;gameMenu.open=false;profileImage=null;
      const guest=readLocal('windwardGuestProfile',{}),user=currentAccount;
      profileDraftAvatar=user?.avatar||guest.avatar||'compass:mint';
      $('profileName').value=user?.name||$('nameInput').value||'群島指揮官';
      $('profileBio').value=user?.bio||guest.bio||'';
      setText('profileCaption',user?.name||'訪客指揮官');setText('profileAccount',user?'@'+user.username:'僅保存在這個瀏覽器');
      const date=user?.createdAt?new Date(user.createdAt):null;
      setText('profileJoined',date&&!isNaN(date)?new Intl.DateTimeFormat('zh-TW',{dateStyle:'medium'}).format(date):user?'指揮官成員':'訪客模式');
      setText('profileRecord',user?'讀取戰績中…':'登入後保存戰績');
      $('profileHistory').hidden=!user;
      $('avatarFile').value='';$('avatarZoom').value=1;$('avatarZoom').disabled=true;
      fillSettings(preferences);updateAvatarPreview();setProfileTab('Info');
      setText('profileStatus',user?'修改後按儲存，同步至你的雲端帳號。':'訪客資料與設定只儲存在目前瀏覽器。');
      $('profileModal').classList.remove('hidden');lockForAccountModal();$('profileInfoTab').focus();
      const request=++profileRequest;
      if(user)try{
        const data=await accountApi('/api/history');if(request!==profileRequest)return;
        setText('profileRecord',`${data.totals.played}場 · ${data.totals.wins}勝 ${data.totals.losses}敗 ${data.totals.draws}和`);
      }catch{if(request===profileRequest)setText('profileRecord','暫時無法讀取');}
    }
    function closeProfile(){
      if(profileBusy)return;
      profileRequest++;$('profileModal').classList.add('hidden');profileImage=null;lockForAccountModal();profileReturnFocus?.focus();
    }
    for(const id of ['openProfile','lobbyAvatar','accountAvatar','profileInGame','lobbyProfileNav'])$(id).onclick=openProfile;
    $('closeProfile').onclick=closeProfile;
    $('profileModal').onclick=event=>{if(event.target===$('profileModal'))closeProfile();};
    for(const [i,tab] of ['Info','Avatar','Settings'].entries()){
      const button=$(`profile${tab}Tab`);button.onclick=()=>setProfileTab(tab);
      button.onkeydown=event=>{
        if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
        event.preventDefault();const tabs=['Info','Avatar','Settings'];
        const next=event.key==='Home'?0:event.key==='End'?2:(i+(event.key==='ArrowRight'?1:2))%3;
        setProfileTab(tabs[next]);$(`profile${tabs[next]}Tab`).focus();
      };
    }
    $('profileHistory').onclick=()=>{closeProfile();showHistory();};
    $('resetSettings').onclick=()=>{fillSettings(DEFAULT_SETTINGS);setText('profileStatus','已恢復預設值，按儲存後生效。');};
    for(const [sigil,label] of Object.entries(AVATAR_LABELS)){
      const button=document.createElement('button');button.type='button';button.dataset.sigil=sigil;button.textContent=AVATAR_SIGILS[sigil];button.setAttribute('aria-label',label);
      button.onclick=()=>{profileImage=null;$('avatarZoom').disabled=true;const color=profileDraftAvatar.split(':')[1];profileDraftAvatar=sigil+':'+(AVATAR_COLORS[color]?color:'mint');updateAvatarPreview();};$('avatarChoices').appendChild(button);
    }
    for(const [color,background] of Object.entries(AVATAR_COLORS)){
      const button=document.createElement('button');button.type='button';button.dataset.color=color;button.style.background=background;button.setAttribute('aria-label',({mint:'翡翠綠',blue:'海洋藍',rose:'玫瑰紅',gold:'暖金',violet:'星紫'})[color]);
      button.onclick=()=>{profileImage=null;$('avatarZoom').disabled=true;const sigil=profileDraftAvatar.split(':')[0];profileDraftAvatar=(AVATAR_SIGILS[sigil]?sigil:'compass')+':'+color;updateAvatarPreview();};$('avatarColors').appendChild(button);
    }
    function cropAvatar(){
      if(!profileImage)return;
      const c=document.createElement('canvas');c.width=c.height=160;const size=Math.min(profileImage.width,profileImage.height)/Number($('avatarZoom').value);
      c.getContext('2d').drawImage(profileImage,(profileImage.width-size)/2,(profileImage.height-size)/2,size,size,0,0,160,160);
      profileDraftAvatar=c.toDataURL('image/webp',.8);updateAvatarPreview();
    }
    $('avatarZoom').oninput=cropAvatar;
    $('avatarFile').onchange=async()=>{
      const file=$('avatarFile').files[0];if(!file)return;
      if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>4*1024*1024){setText('profileStatus','請選擇4MB以內的 PNG、JPG 或 WebP 圖片。');return;}
      const request=profileRequest,url=URL.createObjectURL(file),img=new Image();
      try{
        await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=reject;img.src=url;});
        if(request!==profileRequest)return;
        profileImage=img;$('avatarZoom').disabled=false;$('avatarZoom').value=1;cropAvatar();setText('profileStatus','圖片已載入，可調整縮放；按儲存後套用。');
      }catch{setText('profileStatus','圖片無法讀取，請換一張再試。');}finally{URL.revokeObjectURL(url);}
    };
    $('saveProfile').onclick=async()=>{
      if(profileBusy)return;
      const name=$('profileName').value.trim(),bio=$('profileBio').value.trim();
      if(!name||name.length>16||bio.length>120){setText('profileStatus','請填寫1–16字名稱，簡介最多120字。');setProfileTab('Info');return;}
      const settings={showIncome:$('settingIncome').checked,reduceMotion:$('settingMotion').checked,cameraSpeed:Number($('settingCamera').value),startZoom:Number($('settingZoom').value)};
      profileBusy=true;$('saveProfile').disabled=true;$('closeProfile').disabled=true;setText('profileStatus','正在儲存…');
      try{
        if(currentAccount){const data=await accountApi('/api/profile',{name,bio,avatar:profileDraftAvatar,settings});currentAccount=data.user;}
        else{localStorage.setItem('windwardGuestProfile',JSON.stringify({name,avatar:profileDraftAvatar,bio}));localStorage.setItem('windwardSettings',JSON.stringify(settings));$('nameInput').value=name;}
        applySettings(settings);refreshAccountEntry();refreshProfileIdentity();
        setText('profileCaption',name);setText('profileStatus',currentAccount?'已儲存至雲端；頭像與設定已套用。':'已儲存於這個瀏覽器。');
      }catch(error){setText('profileStatus',error.message||'無法儲存，請重試。');}
      finally{profileBusy=false;$('saveProfile').disabled=false;$('closeProfile').disabled=false;}
    };
    let friendsData={friends:[],incoming:[],outgoing:[]},friendsTab='List',friendsReturnFocus=null,friendsRequest=0,friendsBusy=false,friendsPoll=null,pendingFriendInviteId='',battleInvite=null,inviteTimer=null,matchTimer=null;
    function friendRow(user,actions=[]){
      const row=document.createElement('div');row.className='friend-row';
      const avatar=document.createElement('div');avatar.className='commander-avatar compact';renderAvatar(avatar,user.avatar);
      const person=document.createElement('div');person.className='friend-person';
      const name=document.createElement('strong');name.textContent=user.name;
      const account=document.createElement('small');account.textContent='@'+user.username+(user.online===undefined?'':user.online?' · 在線':' · 離線');person.append(name,account);
      const tools=document.createElement('div');tools.className='friend-actions';
      for(const action of actions){const b=document.createElement('button');b.type='button';b.textContent=action.label;b.disabled=!!action.disabled;b.onclick=()=>action.run(b);tools.appendChild(b);}
      row.append(avatar,person,tools);return row;
    }
    function renderFriends(){
      setText('openFriends',friendsData.incoming.length?`好友 · ${friendsData.incoming.length}`:'好友');
      for(const tab of ['List','Incoming','Outgoing']){
        const button=$(`friends${tab}Tab`),key=tab==='List'?'friends':tab.toLowerCase();
        button.setAttribute('aria-selected',String(tab===friendsTab));button.tabIndex=tab===friendsTab?0:-1;
        button.textContent=({List:'好友名單',Incoming:'收到申請',Outgoing:'已送出'})[tab]+` (${friendsData[key].length})`;
      }
      $('friendRows').setAttribute('aria-labelledby',`friends${friendsTab}Tab`);$('friendRows').replaceChildren();
      const rows=friendsData[friendsTab==='List'?'friends':friendsTab.toLowerCase()];
      for(const user of rows){
        const actions=friendsTab==='Incoming'?[{label:'接受',run:()=>friendAction('accept',user)},{label:'拒絕',run:()=>friendAction('reject',user)}]:friendsTab==='Outgoing'?[{label:'取消申請',run:()=>friendAction('cancel',user)}]:[
          {label:'邀請對戰',disabled:!user.online||!!state||ws?.readyState!==1,run:()=>inviteFriend(user)},
          {label:'移除好友',run:button=>{if(button.dataset.confirm==='yes')friendAction('remove',user);else{button.dataset.confirm='yes';button.textContent='確認移除？';setTimeout(()=>{button.dataset.confirm='';button.textContent='移除好友';},4000);}}}
        ];
        $('friendRows').appendChild(friendRow(user,actions));
      }
      if(!rows.length){const empty=document.createElement('p');empty.className='friend-empty';empty.textContent=friendsTab==='List'?'尚無好友，搜尋帳號或顯示名稱即可送出申請。':friendsTab==='Incoming'?'目前沒有收到好友申請。':'目前沒有等待回覆的申請。';$('friendRows').appendChild(empty);}
    }
    async function loadFriends(silent=false){
      if(friendsBusy||$('friendSearchButton').disabled)return;const request=++friendsRequest;
      if(!silent)setText('friendsStatus','正在讀取好友名單…');
      try{const data=await accountApi('/api/friends');if(request!==friendsRequest)return;friendsData=data;renderFriends();if(!silent)setText('friendsStatus','已更新好友名單。');}
      catch(error){if(request===friendsRequest)setText('friendsStatus',error.message);}
    }
    function openFriends(){
      if(!currentAccount){showAccount();showToast('請先登入使用好友功能。');return;}
      friendsReturnFocus=document.activeElement;gameMenu.open=false;$('friendSearchResult').replaceChildren();$('friendSearchInput').value='';
      $('friendsModal').classList.remove('hidden');friendsTab='List';renderFriends();lockForAccountModal();$('friendSearchInput').focus();
      loadFriends();clearInterval(friendsPoll);friendsPoll=setInterval(()=>loadFriends(true),15000);
    }
    function closeFriends(){if(friendsBusy)return;friendsRequest++;clearInterval(friendsPoll);$('friendsModal').classList.add('hidden');lockForAccountModal();friendsReturnFocus?.focus();}
    $('openFriends').onclick=openFriends;$('friendsInGame').onclick=openFriends;$('closeFriends').onclick=closeFriends;
    $('lobbyFriendsNav').onclick=openFriends;
    $('refreshFriends').onclick=()=>loadFriends();$('friendsModal').onclick=event=>{if(event.target===$('friendsModal'))closeFriends();};
    for(const [i,tab] of ['List','Incoming','Outgoing'].entries()){
      const button=$(`friends${tab}Tab`);button.onclick=()=>{friendsTab=tab;renderFriends();};
      button.onkeydown=event=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;event.preventDefault();const tabs=['List','Incoming','Outgoing'],next=event.key==='Home'?0:event.key==='End'?2:(i+(event.key==='ArrowRight'?1:2))%3;friendsTab=tabs[next];renderFriends();$(`friends${friendsTab}Tab`).focus();};
    }
    async function friendAction(action,user){
      if(friendsBusy)return;friendsBusy=true;friendsRequest++;$('closeFriends').disabled=true;
      for(const b of $('friendsModal').querySelectorAll('button'))b.disabled=true;
      try{friendsData=await accountApi('/api/friends',{action,username:user.username,accountId:user.id});$('friendSearchResult').replaceChildren();setText('friendsStatus',({request:'已送出好友申請。',accept:'已成為好友。',reject:'已拒絕申請。',cancel:'已取消申請。',remove:'已移除好友。'})[action]);}
      catch(error){setText('friendsStatus',error.message);}
      finally{friendsBusy=false;for(const b of $('friendsModal').querySelectorAll('button'))b.disabled=false;renderFriends();}
    }
    $('friendSearchForm').onsubmit=async event=>{
      event.preventDefault();if(friendsBusy||$('friendSearchButton').disabled)return;
      const request=++friendsRequest;$('friendSearchButton').disabled=true;$('friendSearchResult').replaceChildren();setText('friendsStatus','搜尋中…');
      try{
        const data=await accountApi('/api/friends/search?q='+encodeURIComponent($('friendSearchInput').value.trim()));if(request!==friendsRequest)return;
        const users=data.users||(data.user?[data.user]:[]);
        if(!users.length){setText('friendsStatus','找不到符合的玩家。請確認對方已註冊，或改用登入帳號；不會列出自己。');return;}
        for(const user of users){
          const relation=friendsData.friends.some(u=>u.id===user.id)?'已是好友':friendsData.incoming.some(u=>u.id===user.id)?'對方已申請，請查看收到申請':friendsData.outgoing.some(u=>u.id===user.id)?'已送出申請':'';
          $('friendSearchResult').appendChild(friendRow(user,[{label:relation||'加為好友',disabled:!!relation,run:()=>friendAction('request',user)}]));
        }
        setText('friendsStatus',data.hasMore?'先顯示 10 位玩家，請輸入更完整的名字或帳號縮小範圍。':`找到 ${users.length} 位玩家，請確認 @帳號後加入好友。`);
      }catch(error){if(request===friendsRequest)setText('friendsStatus',error.message);}finally{$('friendSearchButton').disabled=false;}
    };
    function inviteFriend(user){
      if(state||ws?.readyState!==1){showToast('請先返回大廳再邀請好友。');return;}
      closeFriends();
      if(room){send('friendInvite',{accountId:user.id});return;}
      pendingFriendInviteId=user.id;startJoin('create',$('createRoom'));
    }
    function showBattleInvite(message){
      battleInvite={...message,until:performance.now()+Math.min(60000,message.expiresInMs||60000)};
      renderAvatar($('inviteAvatar'),message.from.avatar);setText('inviteName',message.from.name);$('friendInviteBanner').hidden=false;
      clearTimeout(inviteTimer);inviteTimer=setTimeout(()=>{$('friendInviteBanner').hidden=true;battleInvite=null;},60000);
    }
    $('dismissBattleInvite').onclick=()=>{$('friendInviteBanner').hidden=true;battleInvite=null;};
    $('acceptBattleInvite').onclick=()=>{
      if(!battleInvite||performance.now()>battleInvite.until){showToast('邀請已過期。');return;}
      if(room||state){showToast('請先離開目前房間，再接受邀請。');return;}
      if(friendsBusy||profileBusy){showToast('正在儲存操作，請稍後接受邀請。');return;}
      if(!$('profileModal').classList.contains('hidden'))closeProfile();
      if(!$('historyModal').classList.contains('hidden'))closeHistory();
      if(!$('accountModal').classList.contains('hidden'))closeAccount();
      closeFriends();$('roomInput').value=battleInvite.room;$('friendInviteBanner').hidden=true;battleInvite=null;startJoin('join',$('joinRoom'));
    };
    function renderWaitingMembers(members){
      if(!members)return;
      for(let p=0;p<2;p++){
        const node=$(p===0?'waitingHost':'waitingGuest');node.replaceChildren();const member=members[p];
        if(!member){node.textContent=p===0?'等待房主':'等待好友加入';continue;}
        node.classList.add('waiting-member');const avatar=document.createElement('div');avatar.className='commander-avatar compact';renderAvatar(avatar,member.avatar);
        const label=document.createElement('div');label.textContent=member.name;const type=document.createElement('small');type.textContent=member.ai?'AI 守軍':member.guest?'訪客指揮官':'指揮官';label.appendChild(type);node.append(avatar,label);
      }
    }
    function showMatch(message){
      const members=message.members||[];
      for(let p=0;p<2;p++){
        const character=members[p]?.character||(members[p]?.ai?'guardian':'captain');
        let image=$('matchGeneral'+p);
        if(!image){image=document.createElement('img');image.id='matchGeneral'+p;image.className='match-general-art';$('matchAvatar'+p).before(image);}
        image.src='/assets/commanders/'+(['captain','scout','observer','guardian','engineer','medic'].includes(character)?character:'captain')+'.png';
        image.alt=commanderUI?.catalogue(character)?.name||'出戰將軍';
      }
      for(let p=0;p<2;p++){const user=members[p]||{name:'指揮官',avatar:'compass:mint'};renderAvatar($('matchAvatar'+p),user.avatar);setText('matchName'+p,user.name);setText('matchType'+p,user.ai?'AI 守軍':p===slot?'我方指揮官':'對手');}
      const enemy=members[1-slot];if(enemy){renderAvatar($('opponentAvatar'),enemy.avatar);setText('opponentName',enemy.name);$('opponentBadge').hidden=false;}
      clearInterval(matchTimer);const until=performance.now()+Math.min(3500,Math.max(0,message.startsInMs||0));
      if(message.startsInMs<=0)return;
      $('matchFound').classList.remove('hidden');lockForAccountModal();$('matchFound').focus();
      const tick=()=>{const left=Math.max(0,Math.ceil((until-performance.now())/1000));setText('matchCountdown',left?`${left} 秒後展開戰局`:'出征！');if(!left){clearInterval(matchTimer);$('matchFound').classList.add('hidden');lockForAccountModal();if(!$('game').inert)canvas.focus();}};
      tick();matchTimer=setInterval(tick,150);
    }
    let tutorialRunning=false,tutorialWaiting=false,tutorialStep=0,tutorialBusy=false,tutorialTimer=null,tutorialInitialVillagers=4,tutorialReturnFocus=null,tutorialError='',tutorialSnoozed=false;
    const TUTORIAL_STEPS=[
      {title:'歡迎來到群島，指揮官',body:'從4名村民開始，自己選擇基地位置。基地完工後才能建造其他建築；摧毀敵方基地即可獲勝，建城前失去所有村民也會戰敗。接下來用一場不計戰績的練習，實際學會操作。',action:'開始練習教學'},
      {title:'移動你的村民',body:'左鍵點人物可以選取，再左鍵點附近的空地移動。開局已幫你選好村民；也可拖曳框選或按 Shift 加選。手機先選人物，再按「下達指令」並點空地。',action:'選取村民',target:'#unitActions'},
      {title:'自己選擇基地位置',body:'按「主基地」，再點目前視野內的空地放置。避開人物、水域與資源格；可以先移動村民探索，再決定建在哪裡。主基地花費木80、石40。',action:'準備放置基地',target:'[data-building="base"]'},
      {title:'等待基地完工',body:'村民會走到工地旁施工，多位村民可加快進度。基地完工後才解鎖兵營、農場、採集站與防禦建築。施工若中斷，可選工地繼續建造。',action:''},
      {title:'從基地招募村民',body:'按「招募村民」花費糧45，13秒後從基地旁加入部隊。招募面板會顯示訓練佇列；出口被擋住時，先把附近人物移開。',action:'招募一名村民',target:'#hireVillager'},
      {title:'讓經濟持續運作',body:'選村民後，左鍵點樹木、礦石或莓果即可採集。頂部圖示顯示資源，滑鼠移上去可看名稱。農場自動產糧，採集站讓附近村民採集加速。',action:'選取村民',target:'#wood'},
      {title:'建立你的兵營',body:'基地完工後，在視野內空地建兵營（木100、石35）。記得留出通路；兵營完工後才可訓練戰鬥單位。',action:'準備放置兵營',target:'[data-building="barracks"]'},
      {title:'招募第一支戰鬥部隊',body:'右鍵兵營或開啟招募面板選兵種。劍士適合近戰，弓箭手可以越牆射擊，長槍兵克制攻城車，攻城車擅長拆建築。先訓練一名劍士。',action:'開啟兵營招募',target:'#trainButtons'},
      {title:'準備好出征了',body:'選部隊後左鍵點敵人或敵方建築即可攻擊，必須先偵察到目標。右鍵自家城門可開關，中鍵拖曳／WASD移動鏡頭，滾輪縮放。你可以繼續這場練習，或從選單返回大廳。',action:'完成教學'}
    ];
    function tutorialKey(){return 'windwardTutorial:'+(currentAccount?.id||'guest');}
    function hasFinishedTutorial(){return !!currentAccount?.settings?.tutorialCompleted||readLocal(tutorialKey(),false)===true;}
    function clearTutorialTarget(){for(const node of document.querySelectorAll('.tutorial-target'))node.classList.remove('tutorial-target');}
    function showTutorialStep(){
      const step=TUTORIAL_STEPS[tutorialStep],intro=tutorialStep===0;
      $('tutorialShell').hidden=false;$('tutorialShell').classList.toggle('is-intro',intro);
      $('tutorialCard').setAttribute('role',intro?'dialog':'region');if(intro)$('tutorialCard').setAttribute('aria-modal','true');else $('tutorialCard').removeAttribute('aria-modal');
      setText('tutorialStep',intro?'指揮官入門':`實戰教學 ${tutorialStep} / 8`);setText('tutorialTitle',step.title);setText('tutorialBody',step.body);
      $('tutorialAction').hidden=!step.action;$('tutorialAction').disabled=tutorialBusy||intro&&(!state&&(ws?.readyState!==1||lobbyBusy||!!room));
      setText('tutorialAction',step.action);$('tutorialSkip').disabled=tutorialBusy;
      if(intro&&state){setText('tutorialBody','你可以在目前戰局查看操作步驟，這場戰局仍依原模式計算戰績。若想從零開始，請返回大廳後再開啟教學，便可進入不計戰績的練習。');setText('tutorialAction','在本場查看步驟');}
      if(!tutorialBusy)setText('tutorialStatus',tutorialError||(intro&&room&&!state?'請先離開目前的等待房間，再開始教學。':tutorialStep===3&&ownBase()?`施工進度 ${Math.min(100,Math.floor(ownBase().progress/ownBase().buildTime*100))}%`:tutorialStep>0&&tutorialStep<8?'完成上方操作後，會自動進入下一步。':''));
      clearTutorialTarget();const target=step.target&&document.querySelector(step.target);if(target&&target.getClientRects().length)target.classList.add('tutorial-target');
    }
    function openTutorial(){
      if(state?.ended){showToast('請先返回大廳，再開始教學。');return;}
      gameMenu.open=false;closeLobbyTools();tutorialReturnFocus=document.activeElement;
      tutorialRunning=true;tutorialWaiting=false;tutorialStep=0;tutorialError='';tutorialSnoozed=false;$('tutorialDismiss').hidden=true;showTutorialStep();lockForAccountModal();$('tutorialCard').focus();
    }
    function updateTutorial(){
      if(state?.tutorial&&!tutorialRunning&&!tutorialSnoozed&&!hasFinishedTutorial()){
        tutorialRunning=true;tutorialWaiting=true;tutorialStep=1;
        clearInterval(tutorialTimer);tutorialTimer=setInterval(updateTutorial,250);
      }
      if(!tutorialRunning||tutorialStep===0&&!tutorialWaiting)return;
      if(state?.ended){$('tutorialShell').hidden=true;clearTutorialTarget();return;}
      const blocked=['accountModal','historyModal','profileModal','friendsModal','matchFound'].some(id=>!$(id).classList.contains('hidden'))||!guide.classList.contains('hidden');
      if(!state||blocked){$('tutorialShell').hidden=true;clearTutorialTarget();return;}
      if(tutorialWaiting){tutorialWaiting=false;tutorialStep=1;tutorialInitialVillagers=state.units.filter(u=>u.owner===slot&&u.type==='villager').length;}
      const base=ownBase(),owned=state.units.filter(u=>u.owner===slot),barracks=state.buildings.find(b=>b.type==='barracks');
      const done=step=>step===1?(!!base||owned.some(u=>u.moving&&['move','attackMove'].includes(u.order?.kind))):step===2?!!base:step===3?base&&!base.underConstruction:step===4?base?.queue.some(q=>q.unit==='villager')||owned.filter(u=>u.type==='villager').length>tutorialInitialVillagers:step===5?owned.some(u=>u.order?.kind==='gather'):step===6?barracks&&!barracks.underConstruction:step===7?barracks?.queue.some(q=>q.unit!=='villager')||owned.some(u=>!['villager','general'].includes(u.type)):false;
      while(tutorialStep<8&&done(tutorialStep))tutorialStep++;
      showTutorialStep();
    }
    function selectTutorialVillagers(){
      selected=new Set(state.units.filter(u=>u.owner===slot&&u.type==='villager').map(u=>u.id));selectedTile=null;renderUI();
    }
    $('tutorialAction').onclick=()=>{
      if(tutorialBusy)return;
      if(tutorialStep===0){
        tutorialWaiting=true;$('tutorialShell').hidden=true;lockForAccountModal();
        clearInterval(tutorialTimer);tutorialTimer=setInterval(updateTutorial,250);
        if(!state)startJoin('practice',$('practice'),true);else updateTutorial();return;
      }
      if(tutorialStep===8){finishTutorial();return;}
      if([1,2,5,6].includes(tutorialStep))selectTutorialVillagers();
      if(tutorialStep===2||tutorialStep===6){generalTarget=false;pendingBuild=tutorialStep===2?'base':'barracks';autoBarracks=false;attackMode=false;orderMode=false;renderUI();canvas.focus();}
      else if(tutorialStep===4)$('hireVillager').click();
      else if(tutorialStep===7){const b=state.buildings.find(b=>b.type==='barracks'&&!b.underConstruction);if(b)openRecruitmentAt(tileState(b.x,b.y));}
    };
    async function finishTutorial(){
      if(tutorialBusy)return;tutorialBusy=true;tutorialError='';$('tutorialDismiss').hidden=true;setText('tutorialStatus','正在儲存教學進度…');$('tutorialAction').disabled=true;$('tutorialSkip').disabled=true;
      try{
        if(currentAccount){const data=await accountApi('/api/tutorial',{});currentAccount.settings={...currentAccount.settings,...data.settings};}
        localStorage.setItem(tutorialKey(),'true');tutorialRunning=false;tutorialWaiting=false;$('tutorialShell').hidden=true;clearInterval(tutorialTimer);clearTutorialTarget();lockForAccountModal();
        if(state&&!$('game').inert)canvas.focus();else tutorialReturnFocus?.focus();showToast('教學進度已保存，可隨時從選單重新開啟。');
      }catch(error){tutorialError='教學進度尚未儲存：'+error.message+' 可重試或暫時關閉，下次登入仍會提醒。';setText('tutorialStatus',tutorialError);$('tutorialDismiss').hidden=false;}
      finally{tutorialBusy=false;$('tutorialAction').disabled=false;$('tutorialSkip').disabled=false;}
    }
    $('tutorialSkip').onclick=finishTutorial;$('tutorialInLobby').onclick=openTutorial;$('tutorialInGame').onclick=openTutorial;
    $('tutorialDismiss').onclick=()=>{tutorialSnoozed=true;tutorialRunning=false;tutorialWaiting=false;$('tutorialShell').hidden=true;clearInterval(tutorialTimer);clearTutorialTarget();lockForAccountModal();};
    function lockForAccountModal(){
      const profileOpen=!$('profileModal').classList.contains('hidden')||!$('friendsModal').classList.contains('hidden');
      const tutorialIntro=!$('tutorialShell').hidden&&$('tutorialShell').classList.contains('is-intro');
      const modalOpen=tutorialIntro||profileOpen||!$('matchFound').classList.contains('hidden')||!$('accountModal').classList.contains('hidden')||!$('historyModal').classList.contains('hidden');
      $('lobbyPage').inert=modalOpen||!guide.classList.contains('hidden');
      $('game').inert=modalOpen||!state||!!state.ended||!guide.classList.contains('hidden');
      $('result').inert=modalOpen;
      $('accountModal').inert=profileOpen||!$('historyModal').classList.contains('hidden')||!guide.classList.contains('hidden');
      $('historyModal').inert=profileOpen;
      const drawerOpen=!$('entryDrawer').hidden;
      for(const selector of ['.entry-header','.entry-layout','.entry-footer'])document.querySelector(selector).inert=drawerOpen;
      keys.clear();
    }
    function showAccount(openDrawer=true){
      accountReturnFocus=document.activeElement;
      editingAccount=false;
      $('entryDrawer').setAttribute('aria-labelledby','accountTitle');
      refreshAccountEntry();
      $('accountModal').classList.remove('hidden');
      $('entryDrawer').hidden=!openDrawer;
      lockForAccountModal();
      (openDrawer?(currentAccount?$('accountSubmit'):$('accountUsername')):$('titleStart')).focus();
    }
    function closeAccount(){
      if(authBusy)return;
      if(currentAccount&&editingAccount){editingAccount=false;refreshAccountEntry();$('accountSubmit').focus();return;}
      if(hasEntered){enterLobby();return;}
      $('entryDrawer').hidden=true;
      $('accountPassword').value='';
      lockForAccountModal();$('titleStart').focus();
    }
    function enterLobby(){
      if(!accountReady||authBusy)return;
      $('accountModal').classList.add('hidden');
      $('entryDrawer').hidden=true;
      $('accountPassword').value='';
      const firstEntry=!hasEntered;
      if(firstEntry){hasEntered=true;$('lobbyPage').hidden=false;connect();}
      commanderUI?.load();
      lockForAccountModal();
      if(state&&!$('game').hidden)(state.ended?$('resultAgain'):canvas).focus();
      else if(accountReturnFocus?.isConnected&&!accountReturnFocus.closest('#accountModal'))accountReturnFocus.focus();
      else $('lobbyTitle').focus();
      if(firstEntry&&currentAccount&&!hasFinishedTutorial()&&!sessionStorage.getItem('frontierRoom'))openTutorial();
    }
    function refreshAccountEntry(){
      refreshProfileIdentity();
      const member=!!currentAccount&&!editingAccount;
      $('accountModal').dataset.account=member?'member':'guest';
      $('entryCredentials').hidden=member;
      $('entryIdentity').hidden=!member;
      $('guestPlay').hidden=!!currentAccount;
      $('guestPlay').disabled=!accountReady;
      $('entryLogout').hidden=!currentAccount;
      $('closeAccount').hidden=!(hasEntered||currentAccount&&editingAccount);
      setText('closeAccount',editingAccount?'取消切換':'返回大廳');
      $('accountSubmit').type=member?'button':'submit';
      $('accountSubmit').disabled=!accountReady||authBusy;
      $('titleStart').disabled=!accountReady;
      setText('entryHeaderAccount',currentAccount?currentAccount.name+' · 已登入':'尚未登入');
      setText('lobbyCommander',currentAccount?currentAccount.name:readLocal('windwardGuestProfile',{}).name||'群島指揮官');
      setText('accountTitle',member?'歡迎回到群島':registerMode?'建立指揮官帳號':'指揮官登入');
      setText('entryButtonText',member?'進入遊戲':registerMode?'建立並啟航':'登入遊戲');
      setText('accountButton',currentAccount?currentAccount.name:'登入／註冊');
      $('logoutButton').hidden=!currentAccount;
      if(currentAccount){
        setText('entryDisplayName',currentAccount.name);
        setText('entryUsername','@'+currentAccount.username);
        $('nameInput').value=currentAccount.name;
        $('nameInput').readOnly=true;
      }
    }
    function selectAccountTab(register){
      registerMode=register;
      $('loginTab').setAttribute('aria-selected',!register);
      $('registerTab').setAttribute('aria-selected',register);
      $('registerNameField').hidden=!register;
      $('accountPassword').autocomplete=register?'new-password':'current-password';
      setText('accountTitle',register?'建立指揮官帳號':'指揮官登入');
      setText('entryButtonText',register?'建立並啟航':'登入遊戲');
      setText('accountStatus','');
    }
    $('loginTab').onclick=()=>selectAccountTab(false);
    $('registerTab').onclick=()=>selectAccountTab(true);
    $('accountButton').onclick=()=>showAccount();
    $('entryAccount').onclick=()=>showAccount();
    $('entryDrawerClose').onclick=closeAccount;
    $('titleStart').onclick=()=>{if(currentAccount)enterLobby();else showAccount();};
    $('accountSubmit').onclick=event=>{if(currentAccount&&!editingAccount){event.preventDefault();enterLobby();}};
    $('entryChange').onclick=()=>{
      editingAccount=true;selectAccountTab(false);refreshAccountEntry();
      $('accountUsername').value=currentAccount.username;$('accountPassword').value='';$('accountUsername').focus();
    };
    $('guestPlay').onclick=enterLobby;
    function closeLobbyTools(){
      $('lobbyTools').classList.remove('is-open');$('lobbyToolsToggle').setAttribute('aria-expanded','false');
    }
    $('lobbyToolsToggle').onclick=()=>{
      const open=$('lobbyTools').classList.toggle('is-open');$('lobbyToolsToggle').setAttribute('aria-expanded',String(open));
    };
    $('lobbyTools').addEventListener('click',event=>{if(event.target.closest('button'))closeLobbyTools();});
    document.addEventListener('pointerdown',event=>{if(!event.target.closest('.lobby-top'))closeLobbyTools();});
    document.addEventListener('keydown',event=>{
      if(event.key==='Escape'&&$('lobbyTools').classList.contains('is-open')){closeLobbyTools();$('lobbyToolsToggle').focus();}
    });
    $('closeAccount').onclick=closeAccount;
    $('accountForm').onsubmit=async event=>{
      event.preventDefault();
      if(authBusy)return;
      authBusy=true;
      for(const button of $('accountModal').querySelectorAll('button'))button.disabled=true;
      setText('accountStatus',registerMode?'正在建立帳號…':'正在登入…');
      try{
        await accountApi(registerMode?'/api/register':'/api/login',{
          username:$('accountUsername').value,password:$('accountPassword').value,name:$('accountName').value
        });
        clearSavedRoom();
        localStorage.setItem('windwardLastAccount',$('accountUsername').value.trim());
        sessionStorage.setItem('windwardEnterAfterAuth','true');
        location.reload();
      }catch(error){
        setText('accountStatus',error.name==='TimeoutError'?'登入連線逾時，請重試。':error.message);
      }finally{
        authBusy=false;
        for(const button of $('accountModal').querySelectorAll('button'))button.disabled=false;
        $('accountPassword').value='';
      }
    };
    async function logoutAccount(){
      $('logoutButton').disabled=true;
      $('entryLogout').disabled=true;
      try{
        await accountApi('/api/logout',{});
        clearSavedRoom();
        sessionStorage.removeItem('windwardEnterAfterAuth');
        location.reload();
      }catch(error){showToast(error.message);$('logoutButton').disabled=false;$('entryLogout').disabled=false;}
    }
    $('logoutButton').onclick=logoutAccount;
    $('entryLogout').onclick=logoutAccount;
    async function loadHistory(){
      const request=++historyRequest;
      setText('historyStatus','正在讀取戰績…');
      $('historyRetry').hidden=true;
      $('historyList').replaceChildren();
      $('historySummary').replaceChildren();
      if(!currentAccount){
        setText('historyStatus','登入後可保存並查看對局紀錄。');
        return;
      }
      try{
        const data=await accountApi('/api/history');
        if(request!==historyRequest)return;
        const {played,wins,losses,draws}=data.totals;
        setText('historySummary',`${played} 場　勝 ${wins}　敗 ${losses}　平手 ${draws}`);
        const dateFormat=new Intl.DateTimeFormat('zh-TW',{dateStyle:'short',timeStyle:'short'});
        const labels={win:'勝利',loss:'戰敗',draw:'平手'};
        for(const match of data.matches){
          const li=document.createElement('li');
          li.className='history-row';
          const result=document.createElement('strong');
          result.className=`history-${match.result}`;
          result.textContent=labels[match.result];
          const opponent=document.createElement('div');
          opponent.className='history-opponent';
          opponent.textContent=`對手　${match.opponent}`;
          const mode=document.createElement('small');
          mode.textContent=match.mode==='ai'?'AI 練習':'1 對 1 對戰';
          opponent.appendChild(mode);
          const time=document.createElement('small');
          time.textContent=`${dateFormat.format(new Date(match.finishedAt))} · ${formatTime(match.duration)}`;
          li.append(result,opponent,time);
          $('historyList').appendChild(li);
        }
        setText('historyStatus',data.matches.length?'顯示最近 50 場已結束的對局。':'還沒有已結束的對局，完成第一場對戰後就會出現在這裡。');
      }catch(error){
        if(request!==historyRequest)return;
        setText('historyStatus',error.name==='TimeoutError'?'戰績讀取逾時，請重試。':error.message);
        $('historyRetry').hidden=false;
      }
    }
    function showHistory(){
      if(!currentAccount){showAccount();return;}
      historyReturnFocus=document.activeElement;
      gameMenu.open=false;
      $('historyModal').classList.remove('hidden');
      lockForAccountModal();
      $('closeHistory').focus();
      loadHistory();
    }
    function closeHistory(){
      historyRequest++;
      $('historyModal').classList.add('hidden');
      lockForAccountModal();
      if(historyReturnFocus?.isConnected)historyReturnFocus.focus();
    }
    $('showHistory').onclick=showHistory;
    $('lobbyHistoryNav').onclick=showHistory;
    $('showHistoryGame').onclick=showHistory;
    $('resultHistory').onclick=showHistory;
    $('closeHistory').onclick=closeHistory;
    $('historyRetry').onclick=loadHistory;
    for(const [id,close] of [['accountModal',closeAccount],['historyModal',closeHistory]]){
      $(id).addEventListener('click',event=>{if(event.target===$(id))close();});
    }
    document.addEventListener('keydown',event=>{
      if(!guide.classList.contains('hidden'))return;
      const modal=!$('tutorialShell').hidden&&$('tutorialShell').classList.contains('is-intro')?$('tutorialCard'):!$('friendsModal').classList.contains('hidden')?$('friendsModal'):!$('profileModal').classList.contains('hidden')?$('profileModal'):!$('accountModal').classList.contains('hidden')&&!$('entryDrawer').hidden?$('entryDrawer'):!$('historyModal').classList.contains('hidden')?$('historyModal'):null;
      if(!modal)return;
      if(event.key==='Escape'){
        event.preventDefault();event.stopImmediatePropagation();
        if(modal.id==='tutorialCard')finishTutorial();else if(modal.id==='friendsModal')closeFriends();else if(modal.id==='profileModal')closeProfile();else if(modal.id==='entryDrawer')closeAccount();else closeHistory();
      }
      if(event.key==='Tab'){
        const focusable=[...modal.querySelectorAll('button,input,textarea,select')].filter(node=>!node.disabled&&node.getClientRects().length);
        const first=focusable[0],last=focusable.at(-1);
        if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
        else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
      }
    },true);
    for(let i=0;i<16;i++){
      const spark=document.createElement('i');
      spark.style.setProperty('--x',`${(i*37)%100}%`);
      spark.style.setProperty('--delay',`${i*.07}s`);
      $('resultSparks').appendChild(spark);
    }
    async function bootAccount(){
      if(location.protocol==='file:'){
        accountReady=true;
        showAccount(false);
        const openWebsite=()=>location.assign('https://pixel-frontier-rts.onrender.com/');
        $('titleStart').onclick=openWebsite;
        $('entryAccount').onclick=openWebsite;
        $('titleStart').querySelector('strong').textContent='前往線上遊戲';
        $('titleStart').querySelector('small').textContent='OPEN ONLINE GAME';
        setText('entryHeaderAccount','線上登入');
        setText('entryConnection','本機檔案預覽 · 登入與對戰請前往正式網站');
        document.querySelector('.title-tagline').textContent='目前是本機預覽，點擊下方即可前往線上遊戲。';
        return;
      }
      $('accountUsername').value=localStorage.getItem('windwardLastAccount')||'';
      setText('accountStatus','正在確認帳號狀態…');
      try{
        const data=await accountApi('/api/account');
        currentAccount=data.user;
        applySettings(currentAccount?(currentAccount.settings||{}):readLocal('windwardSettings',{}));
        if(!currentAccount&&readLocal('windwardGuestProfile',{}).name)$('nameInput').value=readLocal('windwardGuestProfile',{}).name;
        setText('accountStatus',data.available?'': '帳號服務正在準備，可先以訪客進入。');
        setText('entryConnection',data.available?'雲端連線已就緒':'可使用訪客模式');
      }catch{setText('accountStatus','帳號服務暫時無法連線，可先以訪客進入。');setText('entryConnection','可使用訪客模式');}
      accountReady=true;
      showAccount(false);
      const enterAfterAuth=sessionStorage.getItem('windwardEnterAfterAuth');
      sessionStorage.removeItem('windwardEnterAfterAuth');
      if(enterAfterAuth&&currentAccount)enterLobby();
    }

    function focusGeneral(id=state?.general?.unitId){
      const unit=state?.units.find(u=>u.id===id&&u.owner===slot);if(!unit)return showToast('先完成主基地，再部署將軍。');
      cancelTargetMode();selected=new Set([unit.id]);selectedTile=null;camera.x=unit.x;camera.y=unit.y;clampCamera();renderUI();canvas.focus();
    }
    function targetGeneralSkill(){
      if(!state||state.ended||!state.general?.unitId)return showToast('請先部署將軍。');
      if(state.general.skillReadyIn>0)return showToast('將軍技能仍在冷卻中。');
      const previous=generalTarget;cancelTargetMode();generalTarget=!previous;renderUI();canvas.focus();
    }
    function drawGeneralTarget(){
      if(!generalTarget||!hoverPoint||!state?.general)return;
      const leader=state.units.find(u=>u.id===state.general.unitId),c=commanderUI?.catalogue(state.general.character);
      if(!leader||!c)return;
      const p=screenToTile(hoverPoint),x=p.x+.5,y=p.y+.5;
      const valid=p.x>=0&&p.y>=0&&p.x<SIZE&&p.y<SIZE&&Math.hypot(x-leader.x,y-leader.y)<=c.skill.range&&(c.skill.target==='any'||tileState(p.x,p.y)?.visible);
      ctx.save();ctx.strokeStyle=valid?'#e5dda0':'#ff8b7e';ctx.lineWidth=1/camera.zoom;ctx.setLineDash([5/camera.zoom,5/camera.zoom]);ctx.beginPath();ctx.arc(leader.x*TILE,leader.y*TILE,c.skill.range*TILE,0,Math.PI*2);ctx.stroke();ctx.setLineDash([]);ctx.beginPath();ctx.arc(x*TILE,y*TILE,c.skill.radius*TILE,0,Math.PI*2);ctx.fillStyle=valid?'#e4e3a22f':'#ff8b7e2f';ctx.fill();ctx.stroke();ctx.restore();
    }
    commanderUI=CommanderUI.create({api:accountApi,account:()=>currentAccount,state:()=>state,slot:()=>slot,notify:showToast,command,focus:focusGeneral,target:targetGeneralSkill,targeting:()=>generalTarget});
    for(const [id,name] of [['captain','鳴嵐'],['scout','莉緹'],['observer','霧羽'],['guardian','凜夏'],['engineer','柚芽'],['medic','芙蕾']]){
      const button=document.createElement('button');button.type='button';button.className='portrait-avatar';button.dataset.avatar='commander:'+id;button.dataset.name=name;button.setAttribute('aria-label',name+'角色頭像');
      CommanderPortraits.render(button,id);
      button.onclick=()=>{profileImage=null;$('avatarZoom').disabled=true;profileDraftAvatar='commander:'+id;updateAvatarPreview();};$('avatarChoices').appendChild(button);
    }

    setupBuildActions();resize();bootAccount();requestAnimationFrame(loop);
  })();
