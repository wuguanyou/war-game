/* Collection screens and map HUD. Rules and prices come from the shared catalogue. */
window.CommanderUI = (() => {
  const $ = id => document.getElementById(id);
  function create(bridge) {
    let catalog = [], collection = null, viewed = 'captain', busy = false, ready = false, returnFocus, loadId = 0;
    let guestPick = 'captain';
    try { guestPick = localStorage.getItem('windwardPracticeGeneral') || 'captain'; } catch {}
    const images = {};
    document.querySelector('.lobby-content').insertAdjacentHTML('beforeend', `
      <div class="lobby-character" aria-hidden="true"><img id="lobbyCharacterArt" src="/assets/commanders/captain.png" alt=""></div>
      <section class="lobby-general" aria-label="出戰將軍">
        <p class="eyebrow">YOUR VANGUARD / 出戰將軍</p><h2 id="lobbyGeneralName">鳴嵐</h2>
        <p id="lobbyGeneralRole">作戰隊長 · 蝶影領軍</p><p id="lobbyGeneralLine">以蝶影引路，與前線部隊一同進退。</p>
        <button id="openCommanders" class="roster-launch" type="button"><span>將軍編隊 <small>解鎖角色 · 查看技能</small></span><b aria-hidden="true">↗</b></button>
        <p id="lobbyCollectionStatus" class="collection-note">正在讀取隊伍…</p>
      </section>`);
    document.body.insertAdjacentHTML('beforeend', `
      <dialog id="commanderDialog" class="commander-dialog" aria-labelledby="commanderTitle">
        <header class="roster-head"><div><p class="eyebrow">WINDWARD / PERSONNEL ARCHIVE</p><h2 id="commanderTitle">將軍編隊</h2></div><span id="medalBalance" class="medal-balance"></span><button id="closeCommanders" type="button" aria-label="關閉將軍編隊">×</button></header>
        <div class="roster-layout"><nav id="commanderCards" class="commander-cards" aria-label="選擇將軍"></nav>
          <div class="roster-art-stage"><span class="roster-watermark" aria-hidden="true">風</span><img id="rosterArt" alt=""><div id="rosterIdentity" class="roster-identity"></div></div>
          <section class="roster-dossier"><p class="eyebrow" id="rosterRole"></p><h3 id="rosterName"></h3><p id="rosterStory"></p>
            <div class="skill-description"><span class="ability-mark" aria-hidden="true">◇</span><div><small>周圍支援 · 半徑 4 格</small><p id="rosterPassive"></p></div></div>
            <div class="skill-description"><span class="ability-mark" aria-hidden="true">✦</span><div><small>主動技能</small><h4 id="rosterSkillName"></h4><p id="rosterSkill"></p><p class="skill-facts" id="rosterSkillFacts"></p></div></div>
            <p class="roster-map-note">基地完工後免費部署。選取後點擊地面移動，右鍵敵軍交戰；倒下後休整 40 秒，再由基地出發。</p>
            <button id="commanderAction" class="fantasy-button" type="button">讀取中…</button><p id="commanderFeedback" role="status" aria-live="polite"></p><button id="retryCommanders" class="entry-link" type="button" hidden>重新讀取隊伍</button>
          </section></div>
        <footer class="roster-foot"><p>軍功：AI 勝 25 / 敗 15；玩家對戰勝 40 / 敗或平手 25。滿 60 秒的已保存對局才計入，教學不計。</p><p>首次加入獲 90 軍功 · 解鎖永久保存 · 每場帶一位將軍</p></footer>
      </dialog>`);
    document.querySelector('#game .layout').insertAdjacentHTML('beforeend', `
      <section id="generalHud" class="general-hud" aria-label="將軍指揮" hidden>
        <button id="focusGeneral" class="general-face" type="button" title="選取並定位將軍（H）"><img id="generalHudArt" alt=""></button>
        <div class="general-hud-info"><strong id="generalHudName"></strong><span id="generalHudStatus"></span><progress id="generalHealth" max="520" value="520" aria-label="將軍生命"></progress></div>
        <button id="deployGeneral" type="button">部署將軍</button><button id="castGeneralSkill" type="button"><span id="generalSkillLabel"></span><small id="generalSkillCooldown"></small></button>
        <p id="generalTargetHint" hidden>點地圖指定技能範圍 · Esc／右鍵取消</p>
      </section>`);

    const selected = () => collection?.selected || guestPick;
    function current() { return catalog.find(c => c.id === selected()) || catalog[0]; }
    function updateLobby() {
      const c = current(); if (!c) return;
      if (!$('lobbyCharacterArt').src.endsWith(c.art)) $('lobbyCharacterArt').src = c.art;
      $('lobbyGeneralName').textContent = c.name;
      $('lobbyGeneralRole').textContent = c.role + ' · ' + c.title;
      $('lobbyGeneralLine').textContent = c.description;
      $('lobbyCollectionStatus').textContent = collection ? `${collection.owned.length} / 6 位已加入 · 軍功 ${collection.medals}` : '訪客：單人可試用全員；玩家對戰使用鳴嵐。';
      document.documentElement.style.setProperty('--commander-accent', c.color);
    }
    function render() {
      updateLobby();
      const c = catalog.find(c => c.id === viewed) || current(); if (!c) return;
      const owned = collection?.owned.includes(c.id), active = c.id === selected();
      $('medalBalance').textContent = collection ? `◇ ${collection.medals} 軍功` : '訪客試用';
      $('commanderCards').innerHTML = catalog.map((item, i) => `<button type="button" data-character="${item.id}" aria-pressed="${item.id === c.id}" style="--card-accent:${item.color}"><span class="card-number">0${i + 1}</span><img src="${item.art}" alt=""><span class="card-name">${item.name}<small>${collection?.owned.includes(item.id) ? item.id === selected() ? '出戰中' : '已加入' : collection ? item.cost + ' 軍功解鎖' : '單人試用'}</small></span></button>`).join('');
      $('rosterArt').src = c.art; $('rosterArt').alt = c.name + '全身立繪';
      $('rosterIdentity').textContent = c.title;
      $('rosterRole').textContent = c.role; $('rosterName').textContent = c.name;
      $('rosterStory').textContent = c.description; $('rosterPassive').textContent = c.passive;
      $('rosterSkillName').textContent = c.skill.name; $('rosterSkill').textContent = c.skill.description;
      $('rosterSkillFacts').textContent = `施放 ${c.skill.range} 格 · 範圍 ${c.skill.radius} 格 · 冷卻 ${c.skill.cooldown} 秒`;
      $('commanderAction').textContent = busy ? '正在保存…' : !collection ? active ? '已選為單人試用' : '選為單人試用' : !owned ? `解鎖將軍 · ${c.cost} 軍功` : active ? '已設為出戰將軍' : '設為出戰將軍';
      $('commanderAction').disabled = busy || !ready || (!collection && !!bridge.account()) || active && (!collection || owned) || !!collection && !owned && collection.medals < c.cost;
      $('commanderDialog').style.setProperty('--portrait-accent', c.color);
    }
    async function load() {
      if (busy) return;
      const request = ++loadId;
      ready = false;
      try {
        const [data, saved] = await Promise.all([bridge.api('/assets/commanders/catalog.json'), bridge.account() ? bridge.api('/api/commanders') : Promise.resolve(null)]);
        if (request !== loadId) return;
        catalog = data; collection = saved; ready = true;
        if (!catalog.some(c => c.id === guestPick)) guestPick = 'captain';
        viewed = selected();
        for (const c of catalog) { images[c.id] = new Image(); images[c.id].src = c.art; }
        $('commanderFeedback').textContent = saved ? '選擇一位將軍，準備下一場出征。' : '試用只用於單人練習；登入即可解鎖並保存隊伍。';
        $('retryCommanders').hidden = true; render();
      } catch (error) {
        if (request !== loadId) return;
        $('commanderFeedback').textContent = '隊伍讀取失敗：' + error.message;
        $('retryCommanders').hidden = false; $('commanderAction').disabled = true;
        $('lobbyCollectionStatus').textContent = '隊伍讀取失敗，開啟將軍編隊可重試。';
      }
    }
    function open() {
      returnFocus = document.activeElement;
      if (!$('commanderDialog').open) $('commanderDialog').showModal();
      viewed = selected(); render(); load();
    }
    $('openCommanders').onclick = open;
    $('closeCommanders').onclick = () => $('commanderDialog').close();
    $('commanderDialog').addEventListener('close', () => returnFocus?.focus());
    $('commanderDialog').addEventListener('click', e => { if (e.target === $('commanderDialog')) { const r = e.target.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) e.target.close(); } });
    $('commanderCards').onclick = event => { const card = event.target.closest('[data-character]'); if (card && !busy) { viewed = card.dataset.character; $('commanderFeedback').textContent = ''; render(); $('commanderCards').querySelector(`[data-character="${viewed}"]`).focus(); } };
    $('retryCommanders').onclick = load;
    $('commanderAction').onclick = async () => {
      const c = catalog.find(c => c.id === viewed); if (!c || busy) return;
      if (!bridge.account()) { guestPick = c.id; try { localStorage.setItem('windwardPracticeGeneral', c.id); } catch {} render(); $('commanderFeedback').textContent = '已設定。開始單人戰役即可試用。'; return; }
      busy = true; render();
      try {
        const owned = collection.owned.includes(c.id);
        collection = await bridge.api('/api/commanders/' + (owned ? 'select' : 'unlock'), {character:c.id});
        $('commanderFeedback').textContent = owned ? `${c.name}已設為出戰將軍。` : `${c.name}已加入隊伍！再按「設為出戰將軍」即可出征。`;
      } catch(error) { $('commanderFeedback').textContent = error.message; }
      finally { busy = false; render(); }
    };
    $('deployGeneral').onclick = () => bridge.command('deployGeneral');
    $('focusGeneral').onclick = () => { const id = bridge.state()?.general?.unitId; if (id) bridge.focus(id); else bridge.notify('將軍尚未部署。'); };
    $('castGeneralSkill').onclick = () => bridge.target();
    function updateHUD() {
      const state = bridge.state(), info = state?.general;
      $('generalHud').hidden = !info || state.ended;
      if (!info) return;
      const c = catalog.find(c => c.id === info.character); if (!c) return;
      if (!$('resultGeneralArt').src.endsWith(c.art)) $('resultGeneralArt').src = c.art;
      const unit = state.units.find(u => u.id === info.unitId), ready = info.readyIn <= 0;
      if (!$('generalHudArt').src.endsWith(c.art)) $('generalHudArt').src = c.art;
      $('generalHudName').textContent = c.name + ' · ' + c.role;
      $('generalHudStatus').textContent = unit ? `${Math.ceil(unit.hp)} / ${unit.maxHp} · 支援半徑 4 格` : ready ? '基地完工後可部署' : `休整 ${Math.ceil(info.readyIn)} 秒`;
      $('generalHealth').max = unit?.maxHp || 520; $('generalHealth').value = unit?.hp || 0;
      $('deployGeneral').hidden = !!unit;
      $('deployGeneral').disabled = !ready || !state.buildings.some(b => b.type === 'base' && !b.underConstruction);
      $('castGeneralSkill').disabled = !unit || info.skillReadyIn > 0;
      $('generalSkillLabel').textContent = c.skill.name + ' [Q]';
      $('generalSkillCooldown').textContent = info.skillReadyIn > 0 ? `${Math.ceil(info.skillReadyIn)} 秒` : `指定範圍 · ${c.skill.range} 格`;
      $('castGeneralSkill').title = c.skill.description;
      $('generalTargetHint').hidden = !bridge.targeting();
      $('castGeneralSkill').setAttribute('aria-pressed', String(bridge.targeting()));
    }
    function drawGeneral(ctx, unit, x, y, picked, zoom) {
      const c = catalog.find(c => c.id === unit.character), img = images[unit.character];
      ctx.save(); ctx.translate(x, y);
      if (picked) { ctx.beginPath(); ctx.arc(0,0,4*28,0,Math.PI*2); ctx.fillStyle = (c?.color || '#9ccfff') + '12'; ctx.fill(); ctx.strokeStyle = (c?.color || '#9ccfff') + '88'; ctx.lineWidth = 1/zoom; ctx.stroke(); }
      ctx.fillStyle = '#102538'; ctx.beginPath(); ctx.arc(0,-10,15,0,Math.PI*2); ctx.fill();
      ctx.save();ctx.beginPath();ctx.arc(0,-10,13,0,Math.PI*2);ctx.clip();
      if(img?.complete && img.naturalWidth) {
        const crop = unit.character === 'guardian' ? [.29,.18,.42,.30] : [.25,.04,.5,.34];
        ctx.drawImage(img,img.width*crop[0],img.height*crop[1],img.width*crop[2],img.height*crop[3],-18,-26,36,38);
      }
      ctx.restore();ctx.strokeStyle = unit.owner === bridge.slot() ? c?.color || '#9ccfff' : '#ff8777';ctx.lineWidth = picked ? 3 : 2;ctx.beginPath();ctx.arc(0,-10,14,0,Math.PI*2);ctx.stroke();
      ctx.fillStyle = '#fff3ce';ctx.font='bold 9px sans-serif';ctx.textAlign='center';ctx.fillText('將',0,11);
      ctx.fillStyle = '#15283b';ctx.fillRect(-13,-30,26,4);ctx.fillStyle = c?.color || '#9ccfff';ctx.fillRect(-12,-29,24*Math.max(0,unit.hp/unit.maxHp),2);
      if (unit.shieldUntil > bridge.state().elapsed) {ctx.strokeStyle='#ffc478';ctx.beginPath();ctx.arc(0,-10,18,0,Math.PI*2);ctx.stroke();}
      ctx.restore();
    }
    function catalogue(id) { return catalog.find(c => c.id === id); }
    return {load, open, selected, updateHUD, drawGeneral, catalogue, images, isOpen:()=>$('commanderDialog').open};
  }
  return {create};
})();
