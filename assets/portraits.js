/* Face framing is shared by DOM portraits and canvas markers. Original art stays intact. */
window.CommanderPortraits = (() => {
  const frames = Object.freeze({
    captain:  {width:1086, height:1448, crop:[440,65,310,310]},
    scout:    {width:1024, height:1536, crop:[465,145,340,340]},
    observer: {width:1024, height:1536, crop:[435,85,310,310]},
    guardian: {width:1086, height:1448, crop:[285,220,300,300]},
    engineer: {width:1024, height:1536, crop:[300,90,350,350]},
    medic:    {width:1024, height:1536, crop:[345,70,350,350]}
  });
  function markup(id) {
    const f = frames[id];
    if (!f) return '';
    return `<svg class="commander-portrait" viewBox="${f.crop.join(' ')}" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false"><image href="/assets/commanders/${id}.png" width="${f.width}" height="${f.height}"/></svg>`;
  }
  function render(node, id) {
    if (node.dataset.portrait === id && node.firstElementChild) return;
    node.innerHTML = markup(id);
    node.dataset.portrait = id;
  }
  function source(id, image) {
    const f = frames[id] || frames.captain;
    return f.crop.map((n, i) => n * (i % 2 ? image.naturalHeight / f.height : image.naturalWidth / f.width));
  }
  return {markup, render, source};
})();
