// levelBrowser.js — the three-source level list (Campaign / Community / Yours)
// shared by the main menu's Levels view and the editor's "Load a level" modal.
//
// createLevelBrowser() owns everything UI: tab + sort switching, request-token
// cancellation for the async community fetches, the message line, and the card
// DOM (the .cmCard/.cmBadge/.stats markup styled globally in index.html). What a
// pick *does* is left to the host via callbacks — the main menu plays the level,
// the editor loads it into the canvas — so both share one implementation and one
// look without either dictating the other's behaviour.
//
// buildLevelSelect()/registerBrowserRefresh() let game/net modules ask an open
// browser to re-render (after saving/publishing/removing a level) without
// importing back from the entry module — the browser's owner registers how.

import { icon } from './icons.js';

let refresh = () => {};
export function registerBrowserRefresh(fn){ refresh = fn; }
export function buildLevelSelect(){ refresh(); }

export function escapeHtml(s){
  return String(s==null ? '' : s).replace(/[&<>"']/g,
    c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
export function cmPct(rate){ return rate==null ? '—' : Math.round(rate*100)+'%'; }

const DEFAULT_STRINGS = {
  verb:            'Play',   // used in card aria-labels ("Play …" / "Load …")
  campaignLoading: 'Loading campaign…',
  campaignOffline: 'Campaign is unavailable offline.',
  mineEmpty:       'You haven’t made any levels yet — tap “Make a level” to build one.',
  communityOffline:'Community levels need a connection.',
  communityEmpty:  'No published levels yet — be the first to publish one!',
  featuredEmpty:   'Nothing featured yet — check back soon!',
  loadingList:     'Loading…',
  listError:       'Could not reach the server — try again later.',
  loadingLevel:    'Loading level…',
  levelError:      'Could not load that level — try again.',
};

// cfg:
//   els: { tabs, sorts, list, msg }   — container elements (sorts optional)
//   sources.campaign()          → [levelDef]           (e.g. G.LEVELS)
//   sources.mine()              → [customRec]          (e.g. G.customLevels)
//   sources.communityList(sort) → Promise<[apiLevel]>  (raw list metadata)
//   sources.featuredList(sort)  → Promise<[apiLevel]>  (admin-picked; enables the
//                                 Featured tab — omit it and that tab just shows
//                                 the community list)
//   sources.communityLevel(id)  → Promise<apiLevel>    (full record incl. level_data)
//   hasApi()                    → bool                 (server reachable?)
//   isCurrent(kind, index)      → bool                 (mark the active card)
//   decorateCard(card, info)    → void                 (host add-ons, e.g. a Delete btn)
//   onSelect(info)              → void                 (host handles the pick)
//   strings                     → partial text overrides
export function createLevelBrowser(cfg){
  const { tabs, sorts, list, msg } = cfg.els;
  const sources = cfg.sources;
  const hasApi = cfg.hasApi || (()=>true);
  const isCurrent = cfg.isCurrent || (()=>false);
  const decorateCard = cfg.decorateCard || (()=>{});
  const progressFor = cfg.progressFor || (()=>null);   // player progress marks (✓ / ★)
  const onSelect = cfg.onSelect;
  const S = Object.assign({}, DEFAULT_STRINGS, cfg.strings||{});

  let source = 'campaign', sort = 'new', token = 0;
  let communityLevels = [];                 // last community list rendered

  function showMsg(text){
    msg.textContent = text;
    msg.style.display = text ? '' : 'none';
    if(text) list.innerHTML = '';
  }

  // While a community fetch is in flight, keep the current cards on screen
  // (dimmed, clicks off) instead of swapping to "Loading…" right away — an
  // instant swap makes the whole container blink on every tab/sort switch.
  // Only if the fetch is genuinely slow does the loading message take over.
  let slowTimer = 0;
  function setLoading(on, text){
    clearTimeout(slowTimer);
    list.style.transition = 'opacity .15s';
    list.style.opacity = on ? '.45' : '';
    list.style.pointerEvents = on ? 'none' : '';
    if(on) slowTimer = setTimeout(()=>{ showMsg(text); }, 350);
  }

  // the player's history with a level, as a quiet static badge:
  // ★ all points collected · ✓ beaten · "played" tried but not yet beaten
  function marksHtml(p){
    if(!p || !p.plays) return '';
    if(p.star)     return ' <span class="cmBadge star" title="All points collected">★</span>';
    if(p.wins > 0) return ' <span class="cmBadge done" title="Beaten">✓</span>';
    return ' <span class="cmBadge tried" title="Played, not yet beaten">played</span>';
  }

  // a lightweight card: title + optional badges + a chevron (campaign / your levels)
  function simpleCard({title, badge, marks, current, onPlay, ariaLabel}){
    const card = document.createElement('button');
    card.className = 'cmCard' + (current ? ' current' : '');
    card.setAttribute('aria-label', ariaLabel || (S.verb + ' ' + title));
    const badgeHtml = badge ? ` <span class="cmBadge ${badge.cls}">${escapeHtml(badge.text)}</span>` : '';
    card.innerHTML =
      `<div class="meta"><div class="title">${escapeHtml(title)}${badgeHtml}${marks||''}</div></div>` +
      `<div class="cmGo" aria-hidden="true">${icon('chevron-right')}</div>`;
    card.onclick = ()=> onPlay();
    return card;
  }

  function renderCampaign(){
    showMsg('');
    list.innerHTML = '';
    const items = sources.campaign();
    if(!items.length){
      showMsg(hasApi() ? S.campaignLoading : S.campaignOffline);
      return;
    }
    // levels arrive campaign-by-campaign; a header opens each named group and
    // numbering restarts inside it ("3. …" is level 3 *of that campaign*)
    let group = null, n = 0;
    items.forEach((L,i)=>{
      if((L.campaign || '') !== group){
        group = L.campaign || '';
        n = 0;
        if(group){
          const h = document.createElement('div');
          h.className = 'cmGroup';
          h.textContent = group;
          list.appendChild(h);
        }
      }
      n++;
      const current = isCurrent('campaign', i);
      const card = simpleCard({
        title: `${n}. ${L.name || 'Level'}`,
        badge: current ? {cls:'now', text:'Now'} : null,
        marks: marksHtml(progressFor('campaign', L, i)),
        current, onPlay: ()=> onSelect({kind:'campaign', index:i, level:L}),
      });
      decorateCard(card, {kind:'campaign', index:i, item:L});
      list.appendChild(card);
    });
  }

  function renderMine(){
    showMsg('');
    list.innerHTML = '';
    const items = sources.mine();
    if(!items.length){ showMsg(S.mineEmpty); return; }
    items.forEach((L,i)=>{
      const current = isCurrent('mine', i);
      const card = simpleCard({
        title: L.name || 'Untitled',
        badge: L.published ? {cls:'pub', text:'Published'} : {cls:'draft', text:'Draft'},
        marks: marksHtml(progressFor('mine', L, i)),
        current, onPlay: ()=> onSelect({kind:'mine', index:i, level:L}),
        ariaLabel: `${S.verb} your level ${L.name || 'Untitled'} (${L.published ? 'published' : 'draft'})`,
      });
      decorateCard(card, {kind:'mine', index:i, item:L});
      list.appendChild(card);
    });
  }

  function renderCommunity(levels){
    showMsg('');
    list.innerHTML = '';
    communityLevels = levels;               // remember it so the host can walk "Next level"
    if(!levels.length){ showMsg(source==='featured' ? S.featuredEmpty : S.communityEmpty); return; }
    levels.forEach((lv, i)=>{
      const card = document.createElement('button');
      card.className = 'cmCard';
      card.setAttribute('aria-label',
        `${S.verb} ${lv.title || 'Untitled'} by ${lv.creator_name || 'Unknown'} — `
        + `${lv.votes||0} upvotes, ${lv.plays||0} plays, ${cmPct(lv.win_rate)} win rate`);
      // the featured mark only decorates the general community list — inside the
      // Featured tab it would just repeat the tab's own name on every card
      const feat = (lv.featured && source!=='featured')
        ? ' <span class="cmBadge feat" title="Featured">✦</span>' : '';
      card.innerHTML = `
        <div class="meta">
          <div class="title">${escapeHtml(lv.title || 'Untitled')}${feat}${marksHtml(progressFor('community', lv, i))}</div>
          <div class="by">by ${escapeHtml(lv.creator_name || 'Unknown')}</div>
        </div>
        <div class="stats">
          <div><span class="n">${lv.votes||0}</span><span class="lbl">${icon('thumbs-up')}</span></div>
          <div><span class="n">${lv.plays||0}</span><span class="lbl">plays</span></div>
          <div><span class="n">${cmPct(lv.win_rate)}</span><span class="lbl">win rate</span></div>
          <div><span class="n">${lv.failures||0}</span><span class="lbl">failures</span></div>
        </div>`;
      card.onclick = ()=> pickCommunity(i);
      decorateCard(card, {kind:'community', index:i, item:lv});
      list.appendChild(card);
    });
  }

  // community cards carry only metadata; fetch the full record on click, then
  // hand it to the host. Shares the request token so a tab switch mid-fetch cancels it.
  async function pickCommunity(idx){
    const lv = communityLevels[idx];
    if(!lv) return;
    const t = ++token;
    setLoading(true, S.loadingLevel);
    try{
      const full = await sources.communityLevel(lv.level_id);
      if(t!==token) return;
      setLoading(false);
      onSelect({kind:'community', index:idx, level:full, meta:lv, levels:communityLevels});
    }catch(e){
      if(t!==token) return;
      setLoading(false);
      showMsg(S.levelError);
    }
  }

  async function loadCommunity(s){
    sort = s;
    if(sorts) for(const b of sorts.querySelectorAll('button')){
      const on = b.dataset.sort===s;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    }
    if(!hasApi()){ showMsg(S.communityOffline); return; }
    const t = ++token;
    setLoading(true, S.loadingList);
    try{
      const listFn = (source==='featured' && sources.featuredList)
        ? sources.featuredList : sources.communityList;
      const levels = await listFn(s);
      if(t!==token) return;                 // superseded by a newer request / tab switch
      setLoading(false);
      renderCommunity(levels || []);
    }catch(e){
      if(t!==token) return;
      setLoading(false);
      showMsg(S.listError);
    }
  }

  // render whichever source is active; only Community shows the sort tabs
  function renderSource(){
    setLoading(false);                      // clear any leftover dim from a cancelled fetch
    if(sorts) sorts.style.display =
      (source==='community' || source==='featured') ? 'flex' : 'none';
    if(source==='campaign') renderCampaign();
    else if(source==='mine') renderMine();
    else loadCommunity(sort);               // community + featured share the pipeline
  }

  function selectSource(src){
    source = src;
    for(const b of tabs.querySelectorAll('button')){
      const on = b.dataset.src===src;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    }
    token++;                                // cancel any in-flight community fetch
    renderSource();
  }

  // wire the tab + sort buttons the host handed us
  for(const b of tabs.querySelectorAll('button'))
    b.onclick = ()=> selectSource(b.dataset.src);
  if(sorts) for(const b of sorts.querySelectorAll('button')){
    b.setAttribute('role', 'tab');
    b.onclick = ()=> loadCommunity(b.dataset.sort);
  }

  return {
    selectSource,
    renderSource,
    showMsg,
    cancel: ()=>{ token++; },                // abort any in-flight fetch (e.g. on close)
    source: ()=> source,
    communityLevels: ()=> communityLevels,
  };
}
