const { useState, useEffect, useRef, useMemo } = (typeof React !== 'undefined' && React) ? React : {};

const OFFICIAL_SERVER_HOST = 'http://st.xn--aejo-gqa.de:80';

function getOrCreateDeviceId() {
  let id = '';
  try {
    id = localStorage.getItem('tvgo_device_id') || '';
  } catch (_) {}
  if (!/^TVGO-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(id)) {
    const rand = () => Math.random().toString(36).substring(2, 6).toUpperCase().padEnd(4, 'X');
    id = `TVGO-${rand()}-${rand()}`;
    try {
      localStorage.setItem('tvgo_device_id', id);
    } catch (_) {}
  }
  return id;
}

const ADULT_REGEX = /\b(xxx|adult|adulto|adultos|porno|porn|erotic|erotico|eróticos|hentai|onlyfans|playboy|brazzers|venus|sex|hot\s*tv)\b|(\+18|18\+)/i;

function isAdultText(str) {
  return Boolean(str && ADULT_REGEX.test(String(str)));
}

function decodeBase64Utf8(str) {
  if (!str) return '';
  const clean = String(str).trim();
  try {
    const bin = atob(clean);
    let pct = '';
    for (let i = 0; i < bin.length; i++) {
      pct += '%' + ('00' + bin.charCodeAt(i).toString(16)).slice(-2);
    }
    return decodeURIComponent(pct);
  } catch (_) {
    try { return atob(clean); } catch (__) { return clean; }
  }
}

function formatEpgClock(ms) {
  if (!ms || !Number.isFinite(ms)) return '';
  try {
    return new Date(ms).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
  } catch (_) {
    return '';
  }
}

function inferAudioPref(track, idx) {
  if (track) {
    const lang = String(track.lang || '').toLowerCase();
    const label = String(track.label || '').toLowerCase();
    if (/^(spa|es|lat)/.test(lang) || /esp|lat|spa|cast/.test(label)) return 'es';
    if (/^(eng|en)/.test(lang) || /eng|ing|orig/.test(label)) return 'en';
  }
  if (idx === 0) return 'es';
  if (idx === 1) return 'en';
  return `track:${idx}`;
}

function matchPreferredAudioTrack(tracks, pref) {
  if (!Array.isArray(tracks) || tracks.length === 0 || !pref || pref === 'auto') return -1;
  if (/^track:\d+$/.test(pref)) {
    const wanted = parseInt(pref.split(':')[1], 10);
    const hit = tracks.find((t) => t.index === wanted && !t.broken);
    return hit ? hit.index : -1;
  }
  const rx = pref === 'es' ? /^(spa|es|lat)|esp|lat|spa|cast/i : /^(eng|en)|eng|ing|orig/i;
  const hit = tracks.find((t) => !t.broken && (rx.test(String(t.lang || '')) || rx.test(String(t.label || ''))));
  if (hit) return hit.index;
  if (pref === 'en' && tracks[1] && !tracks[1].broken) return tracks[1].index;
  if (pref === 'es' && tracks[0] && !tracks[0].broken) return tracks[0].index;
  return -1;
}

function getZoneFocusables(zoneName) {
  const zone = document.querySelector(`[data-zone="${zoneName}"]`);
  if (!zone) return [];
  const selector = 'button:not(:disabled):not([tabindex="-1"]), a[href]:not([tabindex="-1"]), input:not(:disabled):not([tabindex="-1"]), [tabindex="0"]';
  return Array.from(zone.querySelectorAll(selector)).filter((el) => {
    if (el.offsetParent === null) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });
}

function getSubzoneFocusables(subzoneName) {
  const zone = document.querySelector(`[data-subzone="${subzoneName}"]`);
  if (!zone) return [];
  const selector = 'button:not(:disabled):not([tabindex="-1"]), a[href]:not([tabindex="-1"]), input:not(:disabled):not([tabindex="-1"]), [tabindex="0"]';
  return Array.from(zone.querySelectorAll(selector)).filter((el) => {
    if (el.offsetParent === null) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });
}

function getFsSubzoneFocusables(fsOverlay, subzoneName) {
  const zone = fsOverlay ? fsOverlay.querySelector(`[data-fs-subzone="${subzoneName}"]`) : null;
  if (!zone) return [];
  const selector = 'button:not(:disabled):not([tabindex="-1"]), a[href]:not([tabindex="-1"]), input:not(:disabled):not([tabindex="-1"]), [tabindex="0"]';
  return Array.from(zone.querySelectorAll(selector)).filter((el) => {
    if (el.offsetParent === null) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });
}

function focusPlayerDefault() {
  const eps = getSubzoneFocusables('series-episodes');
  if (eps.length > 0) {
    return focusElementSmooth(eps.find((el) => el.getAttribute('data-active') === 'true') || eps[0]);
  }
  const seasons = getSubzoneFocusables('series-seasons');
  if (seasons.length > 0) {
    return focusElementSmooth(seasons.find((el) => el.getAttribute('data-active') === 'true') || seasons[0]);
  }
  const actions = getSubzoneFocusables('player-actions');
  if (actions.length > 0) return focusElementSmooth(actions[0]);
  const allPlayer = getZoneFocusables('player');
  if (allPlayer.length > 0) return focusElementSmooth(allPlayer[0]);
  return false;
}

function focusElementSmooth(el) {
  if (!el) return false;
  try {
    el.focus({ preventScroll: true });
  } catch (_) {
    el.focus();
  }
  try {
    let scroller = el.parentElement;
    while (scroller && scroller !== document.body && scroller !== document.documentElement) {
      const style = window.getComputedStyle(scroller);
      if ((style.overflowY === 'auto' || style.overflowY === 'scroll') && scroller.scrollHeight > scroller.clientHeight + 4) {
        const er = el.getBoundingClientRect();
        const sr = scroller.getBoundingClientRect();
        if (er.top < sr.top + 10) {
          scroller.scrollTop -= (sr.top + 10 - er.top);
        } else if (er.bottom > sr.bottom - 10) {
          scroller.scrollTop += (er.bottom - (sr.bottom - 10));
        }
        return true;
      }
      scroller = scroller.parentElement;
    }
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  } catch (_) {}
  return true;
}

function moveDpadFocus(direction) {
  const active = document.activeElement;
  const fsOverlay = document.querySelector('[data-zone="fs-overlay"]');

  if (fsOverlay) {
    // 1) Popover de Audio o Configuración abierto
    const popBtns = getFsSubzoneFocusables(fsOverlay, 'fs-popover');
    if (popBtns.length > 0) {
      const idx = popBtns.indexOf(active);
      if (idx === -1) {
        return focusElementSmooth(popBtns.find((b) => b.getAttribute('data-active') === 'true') || popBtns[0]);
      }
      if ((direction === 38 || direction === 37) && idx > 0) return focusElementSmooth(popBtns[idx - 1]);
      if ((direction === 40 || direction === 39) && idx < popBtns.length - 1) return focusElementSmooth(popBtns[idx + 1]);
      return true;
    }

    // 2) Drawer de canales Live en pantalla completa
    const fsCatsEl = fsOverlay.querySelector('[data-zone="fs-live-cats"]');
    const fsChEl = fsOverlay.querySelector('[data-zone="fs-live-channels"]');
    if (fsCatsEl || fsChEl) {
      const currentFsZone = active && active.closest ? active.closest('[data-zone]')?.getAttribute('data-zone') : null;
      if (currentFsZone === 'fs-live-cats' || currentFsZone === 'fs-live-channels') {
        const list = Array.from(fsOverlay.querySelectorAll(`[data-zone="${currentFsZone}"] button:not(:disabled)`)).filter(el => el.offsetParent !== null);
        const idx = list.indexOf(active);
        if (direction === 38 && idx > 0) return focusElementSmooth(list[idx - 1]);
        if (direction === 40 && idx >= 0 && idx < list.length - 1) return focusElementSmooth(list[idx + 1]);
        if (direction === 39 && currentFsZone === 'fs-live-cats' && fsChEl) {
          const chBtns = Array.from(fsChEl.querySelectorAll('button:not(:disabled)')).filter(el => el.offsetParent !== null);
          const nonClose = chBtns.filter(b => b.getAttribute('data-role') !== 'close-btn');
          const target = nonClose.find(b => b.getAttribute('data-active') === 'true') || nonClose[0] || chBtns[0];
          if (target) return focusElementSmooth(target);
        }
        if (direction === 37 && currentFsZone === 'fs-live-channels' && fsCatsEl) {
          const catBtns = Array.from(fsCatsEl.querySelectorAll('button:not(:disabled)')).filter(el => el.offsetParent !== null);
          const nonClose = catBtns.filter(b => b.getAttribute('data-role') !== 'close-btn');
          const target = nonClose.find(b => b.getAttribute('data-active') === 'true') || nonClose[0] || catBtns[0];
          if (target) return focusElementSmooth(target);
        }
        return true;
      }
      if (fsChEl) {
        const chBtns = Array.from(fsChEl.querySelectorAll('button:not(:disabled)')).filter(el => el.offsetParent !== null);
        const nonClose = chBtns.filter(b => b.getAttribute('data-role') !== 'close-btn');
        const target = nonClose.find(b => b.getAttribute('data-active') === 'true') || nonClose[0] || chBtns[0];
        if (target) return focusElementSmooth(target);
      }
      return true;
    }

    // 3) Drawer de episodios en pantalla completa (Series)
    const epDrawer = fsOverlay.querySelector('[data-fs-subzone="fs-ep-drawer"]');
    if (epDrawer) {
      const headerBtns = getFsSubzoneFocusables(fsOverlay, 'fs-ep-header');
      const seasonBtns = getFsSubzoneFocusables(fsOverlay, 'fs-ep-seasons');
      const epBtns = getFsSubzoneFocusables(fsOverlay, 'fs-ep-list');
      const curSub = active && active.closest ? active.closest('[data-fs-subzone]')?.getAttribute('data-fs-subzone') : null;

      if (curSub === 'fs-ep-header') {
        const idx = headerBtns.indexOf(active);
        if (direction === 37 && idx > 0) return focusElementSmooth(headerBtns[idx - 1]);
        if (direction === 39 && idx >= 0 && idx < headerBtns.length - 1) return focusElementSmooth(headerBtns[idx + 1]);
        if (direction === 40) {
          const target = seasonBtns.find(b => b.getAttribute('data-active') === 'true') || seasonBtns[0]
            || epBtns.find(b => b.getAttribute('data-active') === 'true') || epBtns[0];
          if (target) return focusElementSmooth(target);
        }
        return true;
      }

      if (curSub === 'fs-ep-seasons') {
        const idx = seasonBtns.indexOf(active);
        if (direction === 37 && idx > 0) return focusElementSmooth(seasonBtns[idx - 1]);
        if (direction === 39 && idx >= 0 && idx < seasonBtns.length - 1) return focusElementSmooth(seasonBtns[idx + 1]);
        if (direction === 38 && headerBtns.length > 0) return focusElementSmooth(headerBtns[0]);
        if (direction === 40 && epBtns.length > 0) {
          return focusElementSmooth(epBtns.find(b => b.getAttribute('data-active') === 'true') || epBtns[0]);
        }
        return true;
      }

      if (curSub === 'fs-ep-list') {
        const idx = epBtns.indexOf(active);
        if (direction === 38) {
          if (idx > 0) return focusElementSmooth(epBtns[idx - 1]);
          const target = seasonBtns.find(b => b.getAttribute('data-active') === 'true') || seasonBtns[0] || headerBtns[0];
          if (target) return focusElementSmooth(target);
          return true;
        }
        if (direction === 40 && idx >= 0 && idx < epBtns.length - 1) return focusElementSmooth(epBtns[idx + 1]);
        return true;
      }

      const fallback = epBtns.find(b => b.getAttribute('data-active') === 'true') || epBtns[0]
        || seasonBtns.find(b => b.getAttribute('data-active') === 'true') || seasonBtns[0]
        || headerBtns[0];
      if (fallback) focusElementSmooth(fallback);
      return true;
    }

    // 4) Barra inferior Live en pantalla completa
    const liveBtns = getFsSubzoneFocusables(fsOverlay, 'fs-live-bar');
    if (liveBtns.length > 0) {
      const idx = liveBtns.indexOf(active);
      if (idx === -1) {
        return focusElementSmooth(liveBtns.find(b => b.getAttribute('data-action') === 'toggle-live-drawer') || liveBtns[0]);
      }
      if (direction === 37 && idx > 0) return focusElementSmooth(liveBtns[idx - 1]);
      if (direction === 39 && idx < liveBtns.length - 1) return focusElementSmooth(liveBtns[idx + 1]);
      return true;
    }

    // 5) HUD VOD (Cine / Series) en pantalla completa
    const vodOrder = ['fs-vod-top', 'fs-ended-prompt', 'fs-vod-row1', 'fs-vod-row2'];
    const vodRows = vodOrder
      .map((name) => ({ name, items: getFsSubzoneFocusables(fsOverlay, name) }))
      .filter((r) => r.items.length > 0);
    if (vodRows.length > 0) {
      const curSub = active && active.closest ? active.closest('[data-fs-subzone]')?.getAttribute('data-fs-subzone') : null;
      const rowIdx = vodRows.findIndex((r) => r.name === curSub);
      if (rowIdx === -1) {
        const row1 = vodRows.find((r) => r.name === 'fs-vod-row1') || vodRows[0];
        const target = row1.items.find((b) => b.getAttribute('data-action') === 'toggle-play') || row1.items[0];
        if (target) focusElementSmooth(target);
        return true;
      }
      const curRow = vodRows[rowIdx].items;
      const idx = curRow.indexOf(active);
      if (direction === 37 && idx > 0) return focusElementSmooth(curRow[idx - 1]);
      if (direction === 39 && idx >= 0 && idx < curRow.length - 1) return focusElementSmooth(curRow[idx + 1]);
      if ((direction === 38 && rowIdx > 0) || (direction === 40 && rowIdx < vodRows.length - 1)) {
        const targetRow = vodRows[direction === 38 ? rowIdx - 1 : rowIdx + 1].items;
        let best = targetRow[0];
        try {
          const ax = active.getBoundingClientRect().left;
          let bestDist = Infinity;
          targetRow.forEach((btn) => {
            const dist = Math.abs(btn.getBoundingClientRect().left - ax);
            if (dist < bestDist) {
              bestDist = dist;
              best = btn;
            }
          });
        } catch (_) {}
        if (best) return focusElementSmooth(best);
      }
      return true;
    }

    // 6) Fallback para overlay de error en pantalla completa
    const errBtns = Array.from(fsOverlay.querySelectorAll('button:not(:disabled)')).filter((el) => el.offsetParent !== null);
    if (errBtns.length > 0) {
      const idx = errBtns.indexOf(active);
      if (idx === -1) return focusElementSmooth(errBtns[0]);
      if ((direction === 37 || direction === 38) && idx > 0) return focusElementSmooth(errBtns[idx - 1]);
      if ((direction === 39 || direction === 40) && idx < errBtns.length - 1) return focusElementSmooth(errBtns[idx + 1]);
    }
    return true;
  }

  // Modal PIN Parental: atrapar foco D-Pad dentro del modal
  const pinModalEl = document.querySelector('[data-zone="pin-modal"]');
  if (pinModalEl) {
    const keypadBtns = getSubzoneFocusables('pin-keypad');
    if (keypadBtns.length > 0) {
      const idx = keypadBtns.indexOf(active);
      if (idx === -1) return focusElementSmooth(keypadBtns[0]);
      if (direction === 37 && idx > 0) return focusElementSmooth(keypadBtns[idx - 1]);
      if (direction === 39 && idx < keypadBtns.length - 1) return focusElementSmooth(keypadBtns[idx + 1]);
      if (direction === 38) {
        return focusElementSmooth(keypadBtns[idx - 3 >= 0 ? idx - 3 : idx]);
      }
      if (direction === 40) {
        return focusElementSmooth(keypadBtns[idx + 3 < keypadBtns.length ? idx + 3 : idx]);
      }
      return true;
    }
    const setBtns = getSubzoneFocusables('pin-settings');
    if (setBtns.length > 0) {
      const idx = setBtns.indexOf(active);
      if (idx === -1) return focusElementSmooth(setBtns[0]);
      if ((direction === 38 || direction === 37) && idx > 0) return focusElementSmooth(setBtns[idx - 1]);
      if ((direction === 40 || direction === 39) && idx < setBtns.length - 1) return focusElementSmooth(setBtns[idx + 1]);
    }
    return true;
  }

  // Modal Favoritos / Historial en Home: atrapar foco D-Pad dentro del modal
  const homePanelEl = document.querySelector('[data-zone="home-panel"]');
  if (homePanelEl) {
    const headerBtns = getSubzoneFocusables('home-panel-header');
    const tabBtns = getSubzoneFocusables('home-panel-tabs');
    const listBtns = getSubzoneFocusables('home-panel-list');
    const curSub = active && active.closest ? active.closest('[data-subzone]')?.getAttribute('data-subzone') : null;

    const focusListDefault = () => {
      if (listBtns.length > 0) return focusElementSmooth(listBtns[0]);
      if (tabBtns.length > 0) return focusElementSmooth(tabBtns.find((b) => b.getAttribute('data-active') === 'true') || tabBtns[0]);
      if (headerBtns.length > 0) return focusElementSmooth(headerBtns[0]);
      return true;
    };

    if (curSub === 'home-panel-header') {
      const idx = headerBtns.indexOf(active);
      if (direction === 37 && idx > 0) return focusElementSmooth(headerBtns[idx - 1]);
      if (direction === 39 && idx >= 0 && idx < headerBtns.length - 1) return focusElementSmooth(headerBtns[idx + 1]);
      if (direction === 40) {
        if (tabBtns.length > 0) return focusElementSmooth(tabBtns.find((b) => b.getAttribute('data-active') === 'true') || tabBtns[0]);
        if (listBtns.length > 0) return focusElementSmooth(listBtns[0]);
      }
      return true;
    }

    if (curSub === 'home-panel-tabs') {
      const idx = tabBtns.indexOf(active);
      if (direction === 37 && idx > 0) return focusElementSmooth(tabBtns[idx - 1]);
      if (direction === 39 && idx >= 0 && idx < tabBtns.length - 1) return focusElementSmooth(tabBtns[idx + 1]);
      if (direction === 38 && headerBtns.length > 0) return focusElementSmooth(headerBtns[0]);
      if (direction === 40 && listBtns.length > 0) return focusElementSmooth(listBtns[0]);
      return true;
    }

    if (curSub === 'home-panel-list') {
      const idx = listBtns.indexOf(active);
      if (idx === -1) return focusListDefault();
      if (direction === 37) {
        if (idx > 0) return focusElementSmooth(listBtns[idx - 1]);
        return true;
      }
      if (direction === 39) {
        if (idx < listBtns.length - 1) return focusElementSmooth(listBtns[idx + 1]);
        return true;
      }
      const curR = active.getBoundingClientRect();
      const cx = curR.left + curR.width / 2;
      const cy = curR.top + curR.height / 2;
      let best = null;
      let bestScore = Infinity;
      for (const el of listBtns) {
        if (el === active) continue;
        const r = el.getBoundingClientRect();
        const ex = r.left + r.width / 2;
        const ey = r.top + r.height / 2;
        const dy = ey - cy;
        if (direction === 38 && dy < -10) {
          const score = -dy + Math.abs(ex - cx) * 1.4;
          if (score < bestScore) { bestScore = score; best = el; }
        } else if (direction === 40 && dy > 10) {
          const score = dy + Math.abs(ex - cx) * 1.4;
          if (score < bestScore) { bestScore = score; best = el; }
        }
      }
      if (best) return focusElementSmooth(best);
      if (direction === 38) {
        if (tabBtns.length > 0) return focusElementSmooth(tabBtns.find((b) => b.getAttribute('data-active') === 'true') || tabBtns[0]);
        if (headerBtns.length > 0) return focusElementSmooth(headerBtns[0]);
      }
      return true;
    }

    return focusListDefault();
  }

  const currentZoneEl = active && active.closest ? active.closest('[data-zone]') : null;
  const currentZone = currentZoneEl ? currentZoneEl.getAttribute('data-zone') : null;

  // Navegación inteligente por columnas en TV (Categorías <-> Canales <-> Reproductor <-> Header)
  if (currentZone === 'categories' || currentZone === 'channels') {
    const list = getZoneFocusables(currentZone);
    const idx = list.indexOf(active);

    if (direction === 38) { // Arriba
      if (idx > 0) return focusElementSmooth(list[idx - 1]);
      const headerItems = getZoneFocusables('header');
      const activeHeader = headerItems.find(el => el.getAttribute('data-active') === 'true') || headerItems[0];
      if (activeHeader) return focusElementSmooth(activeHeader);
      return false;
    }
    if (direction === 40) { // Abajo
      if (idx >= 0 && idx < list.length - 1) return focusElementSmooth(list[idx + 1]);
      return false;
    }
    if (direction === 39) { // Derecha
      if (currentZone === 'categories') {
        const targetZone = document.querySelector('[data-zone="channels"]') ? 'channels' : 'catalog';
        const targetList = getZoneFocusables(targetZone);
        const activeTarget = targetList.find(el => el.getAttribute('data-active') === 'true')
          || targetList.find(el => el.tagName !== 'INPUT' && el.getAttribute('data-role') !== 'search-btn')
          || targetList[0];
        if (activeTarget) return focusElementSmooth(activeTarget);
      } else if (currentZone === 'channels') {
        return focusPlayerDefault();
      }
      return false;
    }
    if (direction === 37) { // Izquierda
      if (currentZone === 'channels') {
        const catList = getZoneFocusables('categories');
        const activeCat = catList.find(el => el.getAttribute('data-active') === 'true')
          || catList.find(el => el.tagName !== 'INPUT' && el.getAttribute('data-role') !== 'search-btn')
          || catList[0];
        if (activeCat) return focusElementSmooth(activeCat);
      }
      return false;
    }
  }

  if (currentZone === 'player') {
    const returnToChannels = () => {
      const chList = getZoneFocusables('channels');
      const activeCh = chList.find(el => el.getAttribute('data-active') === 'true')
        || chList.find(el => el.tagName !== 'INPUT' && el.getAttribute('data-role') !== 'search-btn')
        || chList[0];
      if (activeCh) return focusElementSmooth(activeCh);
      return false;
    };
    const focusHeader = () => {
      const headerItems = getZoneFocusables('header');
      const activeHeader = headerItems.find(el => el.getAttribute('data-active') === 'true') || headerItems[0];
      if (activeHeader) return focusElementSmooth(activeHeader);
      return false;
    };

    const currentSubzone = active && active.closest ? active.closest('[data-subzone]')?.getAttribute('data-subzone') : null;

    if (currentSubzone === 'series-episodes') {
      const eps = getSubzoneFocusables('series-episodes');
      const idx = eps.indexOf(active);
      if (direction === 38) {
        if (idx > 0) return focusElementSmooth(eps[idx - 1]);
        const seasons = getSubzoneFocusables('series-seasons');
        if (seasons.length > 0) {
          return focusElementSmooth(seasons.find(el => el.getAttribute('data-active') === 'true') || seasons[0]);
        }
        const actions = getSubzoneFocusables('player-actions');
        if (actions.length > 0) return focusElementSmooth(actions[0]);
        return focusHeader();
      }
      if (direction === 40) {
        if (idx >= 0 && idx < eps.length - 1) return focusElementSmooth(eps[idx + 1]);
        return false;
      }
      if (direction === 37) return returnToChannels();
      if (direction === 39) {
        const actions = getSubzoneFocusables('player-actions');
        if (actions.length > 0) return focusElementSmooth(actions[0]);
      }
      return false;
    }

    if (currentSubzone === 'series-seasons') {
      const seasons = getSubzoneFocusables('series-seasons');
      const idx = seasons.indexOf(active);
      if (direction === 37) {
        if (idx > 0) return focusElementSmooth(seasons[idx - 1]);
        return returnToChannels();
      }
      if (direction === 39) {
        if (idx >= 0 && idx < seasons.length - 1) return focusElementSmooth(seasons[idx + 1]);
        return false;
      }
      if (direction === 40) {
        const eps = getSubzoneFocusables('series-episodes');
        if (eps.length > 0) {
          return focusElementSmooth(eps.find(el => el.getAttribute('data-active') === 'true') || eps[0]);
        }
        return false;
      }
      if (direction === 38) {
        const actions = getSubzoneFocusables('player-actions');
        if (actions.length > 0) return focusElementSmooth(actions[0]);
        return focusHeader();
      }
      return false;
    }

    if (currentSubzone === 'player-actions') {
      const actions = getSubzoneFocusables('player-actions');
      const idx = actions.indexOf(active);
      if (direction === 37) {
        if (idx > 0) return focusElementSmooth(actions[idx - 1]);
        return returnToChannels();
      }
      if (direction === 39) {
        if (idx >= 0 && idx < actions.length - 1) return focusElementSmooth(actions[idx + 1]);
        return false;
      }
      if (direction === 40) {
        const seasons = getSubzoneFocusables('series-seasons');
        if (seasons.length > 0) {
          return focusElementSmooth(seasons.find(el => el.getAttribute('data-active') === 'true') || seasons[0]);
        }
        const eps = getSubzoneFocusables('series-episodes');
        if (eps.length > 0) {
          return focusElementSmooth(eps.find(el => el.getAttribute('data-active') === 'true') || eps[0]);
        }
        return false;
      }
      if (direction === 38) return focusHeader();
      return false;
    }

    if (direction === 37) return returnToChannels();
    if (direction === 38) return focusHeader();
    if (direction === 40) return focusPlayerDefault();
    return false;
  }

  if (currentZone === 'home-cards') {
    const cards = getZoneFocusables('home-cards');
    const idx = cards.indexOf(active);
    if (direction === 37 && idx > 0) return focusElementSmooth(cards[idx - 1]);
    if (direction === 39 && idx >= 0 && idx < cards.length - 1) return focusElementSmooth(cards[idx + 1]);
    if (direction === 40) {
      const actions = getZoneFocusables('home-actions');
      if (actions.length > 0) return focusElementSmooth(idx >= 2 && actions[1] ? actions[1] : actions[0]);
    }
    if (direction === 38) {
      const topList = getZoneFocusables('home-top');
      if (topList.length > 0) return focusElementSmooth(topList[0]);
    }
    return false;
  }

  if (currentZone === 'home-actions') {
    const actions = getZoneFocusables('home-actions');
    const idx = actions.indexOf(active);
    if (direction === 37 && idx > 0) return focusElementSmooth(actions[idx - 1]);
    if (direction === 39 && idx >= 0 && idx < actions.length - 1) return focusElementSmooth(actions[idx + 1]);
    if (direction === 38) {
      const cards = getZoneFocusables('home-cards');
      if (cards.length > 0) return focusElementSmooth(idx === 1 && cards[2] ? cards[2] : cards[0]);
    }
    return false;
  }

  if (currentZone === 'home-top') {
    const topList = getZoneFocusables('home-top');
    const idx = topList.indexOf(active);
    if (direction === 37 && idx > 0) return focusElementSmooth(topList[idx - 1]);
    if (direction === 39 && idx >= 0 && idx < topList.length - 1) return focusElementSmooth(topList[idx + 1]);
    if (direction === 40) {
      const cards = getZoneFocusables('home-cards');
      if (cards.length > 0) return focusElementSmooth(cards[0]);
    }
    return false;
  }

  if (currentZone === 'header') {
    const headerList = getZoneFocusables('header');
    const idx = headerList.indexOf(active);
    if (direction === 37 && idx > 0) return focusElementSmooth(headerList[idx - 1]);
    if (direction === 39 && idx >= 0 && idx < headerList.length - 1) return focusElementSmooth(headerList[idx + 1]);
    if (direction === 40) {
      const catList = getZoneFocusables('categories');
      const target = catList.find(el => el.getAttribute('data-active') === 'true')
        || catList.find(el => el.tagName !== 'INPUT' && el.getAttribute('data-role') !== 'search-btn')
        || catList[0];
      if (target) return focusElementSmooth(target);
    }
    return false;
  }

  const selector = 'button:not(:disabled):not([tabindex="-1"]), a[href]:not([tabindex="-1"]), input:not(:disabled):not([tabindex="-1"]), [tabindex="0"]';
  const searchRoot = fsOverlay || document;
  const candidates = Array.from(searchRoot.querySelectorAll(selector)).filter((el) => {
    if (el.offsetParent === null) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });
  if (candidates.length === 0) return false;

  if (!active || active === document.body || !candidates.includes(active)) {
    const catList = !fsOverlay ? getZoneFocusables('categories') : [];
    if (catList.length > 0) {
      const catTarget = catList.find(el => el.getAttribute('data-active') === 'true')
        || catList.find(el => el.tagName !== 'INPUT' && el.getAttribute('data-role') !== 'search-btn')
        || catList[0];
      if (catTarget) return focusElementSmooth(catTarget);
    }
    return focusElementSmooth(candidates[0]);
  }

  const cur = active.getBoundingClientRect();
  const cx = cur.left + cur.width / 2;
  const cy = cur.top + cur.height / 2;

  let best = null;
  let bestScore = Infinity;

  for (const el of candidates) {
    if (el === active) continue;
    const r = el.getBoundingClientRect();
    const ex = r.left + r.width / 2;
    const ey = r.top + r.height / 2;
    const dx = ex - cx;
    const dy = ey - cy;

    let valid = false;
    let primary = 0;
    let secondary = 0;

    if (direction === 37 && dx < -4) { valid = true; primary = -dx; secondary = Math.abs(dy); }
    else if (direction === 39 && dx > 4) { valid = true; primary = dx; secondary = Math.abs(dy); }
    else if (direction === 38 && dy < -4) { valid = true; primary = -dy; secondary = Math.abs(dx); }
    else if (direction === 40 && dy > 4) { valid = true; primary = dy; secondary = Math.abs(dx); }

    if (!valid) continue;
    const score = primary + secondary * 2.2;
    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }

  if (best) {
    return focusElementSmooth(best);
  }
  return false;
}

function extractXtreamFromUrl(rawUrl) {
  if (!rawUrl) return null;
  try {
    const uMatch = rawUrl.match(/[?&]username=([^&]+)/i);
    const pMatch = rawUrl.match(/[?&]password=([^&]+)/i);
    const hostMatch = rawUrl.match(/^(https?:\/\/[^\/?#]+)/i);
    if (uMatch && pMatch && hostMatch) {
      return {
        host: hostMatch[1],
        username: decodeURIComponent(uMatch[1]),
        password: decodeURIComponent(pMatch[1])
      };
    }
  } catch (_) {}
  return null;
}

function formatDuration(totalSec) {
  if (!Number.isFinite(totalSec) || totalSec <= 0) return '00:00';
  const sec = Math.floor(totalSec);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function formatExpDate(rawExp) {
  if (!rawExp) return '';
  const num = Number(rawExp);
  if (Number.isFinite(num) && num > 100000000) {
    try {
      const d = new Date(num * 1000);
      return d.toLocaleDateString('es-CL', { month: 'long', day: 'numeric', year: 'numeric' });
    } catch (_) {}
  }
  return String(rawExp);
}

function detectTvPlatform() {
  try {
    if (window.AndroidTvBridge) return 'ANDROID_TV';
    if (typeof window.tizen !== 'undefined') return 'SAMSUNG_TIZEN';
    if (typeof window.webOS !== 'undefined') return 'LG_WEBOS';
    const ua = navigator.userAgent || '';
    if (/Tizen/i.test(ua)) return 'SAMSUNG_TIZEN';
    if (/Web0S|webOS/i.test(ua)) return 'LG_WEBOS';
    if (/Android TV|GoogleTV|AFT[A-Z0-9]+|SmartTV|BRAVIA/i.test(ua)) return 'ANDROID_TV';
  } catch (_) {}
  return 'WEB';
}

function registerTizenRemoteKeys() {
  try {
    if (window.tizen && window.tizen.tvinputdevice && typeof window.tizen.tvinputdevice.registerKey === 'function') {
      const keys = [
        'MediaPlay', 'MediaPause', 'MediaPlayPause', 'MediaStop',
        'MediaRewind', 'MediaFastForward', 'ChannelUp', 'ChannelDown',
        'ColorF0Red', 'ColorF1Green', 'ColorF2Yellow', 'ColorF3Blue'
      ];
      keys.forEach((k) => {
        try { window.tizen.tvinputdevice.registerKey(k); } catch (_) {}
      });
    }
  } catch (_) {}
}

function exitTvApp() {
  try {
    if (window.AndroidTvBridge && typeof window.AndroidTvBridge.exitApp === 'function') {
      window.AndroidTvBridge.exitApp();
      return true;
    }
  } catch (_) {}
  try {
    if (window.tizen && window.tizen.application && typeof window.tizen.application.getCurrentApplication === 'function') {
      window.tizen.application.getCurrentApplication().exit();
      return true;
    }
  } catch (_) {}
  try {
    if (window.webOS && typeof window.webOS.platformBack === 'function') {
      window.webOS.platformBack();
      return true;
    }
  } catch (_) {}
  try {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type: 'TVGO_EXIT_APP' }, '*');
      return true;
    }
  } catch (_) {}
  try {
    const platform = detectTvPlatform();
    if (platform === 'LG_WEBOS' || platform === 'SAMSUNG_TIZEN') {
      window.close();
      return true;
    }
  } catch (_) {}
  return false;
}

function App() {
  const [tvPlatform] = useState(detectTvPlatform);
  const isSmartTv = tvPlatform !== 'WEB';
  const [deviceId] = useState(getOrCreateDeviceId);
  const [devicePin, setDevicePin] = useState(() => {
    try {
      return localStorage.getItem('tvgo_device_pin') || '----';
    } catch (_) {
      return '----';
    }
  });
  const [deviceAccess, setDeviceAccess] = useState({ allowed: true, status: 'TRIAL', daysLeft: 12 });

  const [adminNotice, setAdminNotice] = useState(null);
  const [dismissedNotice, setDismissedNotice] = useState(false);
  const lastNoticeKeyRef = useRef('');

  const [favorites, setFavorites] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('tvgo_favorites') || '[]');
    } catch (_) {
      return [];
    }
  });
  const [watchHistory, setWatchHistory] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('tvgo_history') || '[]');
    } catch (_) {
      return [];
    }
  });
  const [resumeMap, setResumeMap] = useState(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem('tvgo_resume_progress_v1') || '{}');
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_) {
      return {};
    }
  });
  const [autoNextEpisode, setAutoNextEpisode] = useState(() => {
    try {
      return localStorage.getItem('tvgo_auto_next_ep') !== 'false';
    } catch (_) {
      return true;
    }
  });
  const [homePanelTab, setHomePanelTab] = useState('ALL');
  const [parentalEnabled, setParentalEnabled] = useState(() => {
    try { return localStorage.getItem('tvgo_parental_enabled') !== 'false'; } catch (_) { return true; }
  });
  const [parentalPin, setParentalPin] = useState(() => {
    try {
      const p = localStorage.getItem('tvgo_parental_pin') || '0000';
      return /^\d{4}$/.test(p) ? p : '0000';
    } catch (_) { return '0000'; }
  });
  const [parentalUnlocked, setParentalUnlocked] = useState(false);
  const [pinModal, setPinModal] = useState(null);
  const pendingAdultActionRef = useRef(null);
  const [preferredAudio, setPreferredAudio] = useState(() => {
    try { return localStorage.getItem('tvgo_preferred_audio') || 'auto'; } catch (_) { return 'auto'; }
  });
  const [liveEpg, setLiveEpg] = useState({ loading: false, now: null, next: null });
  const epgCacheRef = useRef({});
  const profileHydratedRef = useRef(false);
  const profileSyncTimerRef = useRef(null);
  const pendingClearedIdsRef = useRef([]);

  const updatePreferredAudio = (nextPref) => {
    const clean = nextPref || 'auto';
    setPreferredAudio(clean);
    try { localStorage.setItem('tvgo_preferred_audio', clean); } catch (_) {}
  };

  useEffect(() => {
    try { localStorage.setItem('tvgo_parental_enabled', parentalEnabled ? 'true' : 'false'); } catch (_) {}
  }, [parentalEnabled]);

  useEffect(() => {
    try { localStorage.setItem('tvgo_parental_pin', parentalPin); } catch (_) {}
  }, [parentalPin]);

  const [activeServerHost, setActiveServerHost] = useState(OFFICIAL_SERVER_HOST);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  const [auth, setAuth] = useState(false);
  const [viewMode, setViewMode] = useState('HOME');
  const [isPlayerFullscreen, setIsPlayerFullscreen] = useState(false);
  const wasNativeFsRef = useRef(false);
  const [accountInfo, setAccountInfo] = useState({ username: '', expDate: '', status: '' });
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);
  const [masterSearchOpen, setMasterSearchOpen] = useState(false);
  const [masterQuery, setMasterQuery] = useState('');
  const [homePanel, setHomePanel] = useState(null);

  const [activeTab, setActiveTab] = useState('LIVE');
  const [categories, setCategories] = useState({ LIVE: [], MOVIES: [], SERIES: [] });
  const [selectedCategory, setSelectedCategory] = useState('ALL');

  const [liveCatalog, setLiveCatalog] = useState([]);
  const [moviesCatalog, setMoviesCatalog] = useState([]);
  const [seriesCatalog, setSeriesCatalog] = useState([]);

  const [visibleLimit, setVisibleLimit] = useState(120);
  const [seriesEpisodes, setSeriesEpisodes] = useState([]);
  const [selectedSerieInfo, setSelectedSerieInfo] = useState(null);
  const [selectedSeason, setSelectedSeason] = useState('1');
  const [seriesLoading, setSeriesLoading] = useState(false);
  const episodesListRef = useRef(null);

  useEffect(() => {
    if (episodesListRef.current) {
      episodesListRef.current.scrollTop = 0;
    }
  }, [selectedSeason, selectedSerieInfo?.id]);

  const [activeItem, setActiveItem] = useState(null);
  const [focusedIndex, setFocusedIndex] = useState(0);
  const [search, setSearch] = useState('');
  const [catSearch, setCatSearch] = useState('');
  const [catSearchOpen, setCatSearchOpen] = useState(false);
  const [itemSearchOpen, setItemSearchOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingStatus, setLoadingStatus] = useState('');
  const [clockText, setClockText] = useState(() => {
    const d = new Date();
    return {
      time: d.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' }),
      date: d.toLocaleDateString('es-CL', { month: 'long', day: 'numeric', year: 'numeric' })
    };
  });

  useEffect(() => {
    const tick = setInterval(() => {
      const d = new Date();
      setClockText({
        time: d.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' }),
        date: d.toLocaleDateString('es-CL', { month: 'long', day: 'numeric', year: 'numeric' })
      });
    }, 30000);
    return () => clearInterval(tick);
  }, []);

  const restoreBackgroundFocus = () => {
    [90, 260].forEach((ms) => {
      setTimeout(() => {
        if (document.querySelector('[data-zone="fs-overlay"]')) return;
        const active = document.activeElement;
        const inBg = active && active.closest && (active.closest('[data-zone="player"]') || active.closest('[data-zone="channels"]'));
        if (inBg) return;
        if (!focusPlayerDefault()) {
          const ch = getZoneFocusables('channels');
          if (ch.length > 0) focusElementSmooth(ch.find((el) => el.getAttribute('data-active') === 'true') || ch[0]);
        }
      }, ms);
    });
  };

  useEffect(() => {
    const onFsChange = () => {
      const isNative = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
      if (isNative) {
        wasNativeFsRef.current = true;
      } else if (wasNativeFsRef.current) {
        wasNativeFsRef.current = false;
        setIsPlayerFullscreen(false);
        restoreBackgroundFocus();
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
    };
  }, []);

  const enterFullscreen = () => {
    setIsPlayerFullscreen(true);
    try {
      const rootEl = document.documentElement;
      if (!document.fullscreenElement && !document.webkitFullscreenElement) {
        if (rootEl.requestFullscreen) rootEl.requestFullscreen().catch(() => {});
        else if (rootEl.webkitRequestFullscreen) rootEl.webkitRequestFullscreen();
      }
    } catch (_) {}
  };

  const exitFullscreen = () => {
    setIsPlayerFullscreen(false);
    wasNativeFsRef.current = false;
    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      } else if (document.webkitFullscreenElement && document.webkitExitFullscreen) {
        document.webkitExitFullscreen();
      }
    } catch (_) {}
    restoreBackgroundFocus();
  };

  const triggerVideoFullscreen = () => {
    if (isPlayerFullscreen) exitFullscreen();
    else enterFullscreen();
  };

  const APP_VERSION = '6.12';
  const connectingRef = useRef(false);

  const fetchJsonViaProxy = async (actionUrl, retries = 2) => {
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const res = await fetch(`/proxy?url=${encodeURIComponent(actionUrl)}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return await res.json();
      } catch (err) {
        if (attempt === retries) throw err;
        await new Promise(r => setTimeout(r, 400 * (attempt + 1)));
      }
    }
    return [];
  };

  const connectWithPlaylist = async (pl) => {
    if (connectingRef.current) return;
    connectingRef.current = true;
    setLoading(true);
    try {
      let targetType = pl.type;
      let targetHost = pl.host;
      let targetUser = pl.username;
      let targetPass = pl.password;

      if (targetType === 'M3U' && pl.m3uUrl) {
        const detected = extractXtreamFromUrl(pl.m3uUrl);
        if (detected) {
          targetType = 'XTREAM';
          targetHost = detected.host;
          targetUser = detected.username;
          targetPass = detected.password;
        }
      }

      const finalHost = (targetHost || OFFICIAL_SERVER_HOST).trim().replace(/\/+$/, '');
      setActiveServerHost(finalHost);
      setUsername(targetUser);
      setPassword(targetPass);

      const baseApi = `${finalHost}/player_api.php?username=${encodeURIComponent(targetUser)}&password=${encodeURIComponent(targetPass)}`;

      // 1. Cargar info de cuenta y categorías de las 3 secciones (En Vivo, Cine y Series)
      setLoadingStatus('Cargando categorías de TV, Cine y Series...');
      const [accountData, liveCats, vodCats, serCats] = await Promise.all([
        fetchJsonViaProxy(baseApi, 0).catch(() => null),
        fetchJsonViaProxy(`${baseApi}&action=get_live_categories`).catch(() => []),
        fetchJsonViaProxy(`${baseApi}&action=get_vod_categories`).catch(() => []),
        fetchJsonViaProxy(`${baseApi}&action=get_series_categories`).catch(() => [])
      ]);

      if (accountData && accountData.user_info) {
        setAccountInfo({
          username: accountData.user_info.username || targetUser || '',
          expDate: formatExpDate(accountData.user_info.exp_date),
          status: accountData.user_info.status || 'Active'
        });
      } else if (targetUser) {
        setAccountInfo((prev) => ({ ...prev, username: prev.username || targetUser }));
      }

      const liveCatMap = {};
      const vodCatMap = {};
      const serCatMap = {};
      if (Array.isArray(liveCats)) liveCats.forEach(c => { liveCatMap[String(c.category_id)] = c.category_name; });
      if (Array.isArray(vodCats)) vodCats.forEach(c => { vodCatMap[String(c.category_id)] = c.category_name; });
      if (Array.isArray(serCats)) serCats.forEach(c => { serCatMap[String(c.category_id)] = c.category_name; });

      setCategories({
        LIVE: Array.isArray(liveCats) ? liveCats : [],
        MOVIES: Array.isArray(vodCats) ? vodCats : [],
        SERIES: Array.isArray(serCats) ? serCats : []
      });

      // 2. Cargar Canales en Vivo y Series primero (catálogos ultraligeros en caché Gzip)
      setLoadingStatus('Cargando canales en vivo y series...');
      const [liveData, seriesData] = await Promise.all([
        fetchJsonViaProxy(`${baseApi}&action=get_live_streams`).catch(() => []),
        fetchJsonViaProxy(`${baseApi}&action=get_series`).catch(() => [])
      ]);

      if (Array.isArray(liveData)) {
        const mappedLive = liveData.map((ch, idx) => ({
          type: 'LIVE',
          id: `live-${ch.stream_id || idx}`,
          streamId: ch.stream_id,
          title: ch.name || `Canal ${idx + 1}`,
          logo: ch.stream_icon || '',
          categoryId: String(ch.category_id || ''),
          categoryName: liveCatMap[String(ch.category_id || '')] || 'TV en Vivo',
          streamUrl: `${finalHost}/live/${targetUser}/${targetPass}/${ch.stream_id}.ts`,
          hlsUrl: `${finalHost}/live/${targetUser}/${targetPass}/${ch.stream_id}.m3u8`
        }));
        setLiveCatalog(mappedLive);
      }

      if (Array.isArray(seriesData)) {
        setSeriesCatalog(seriesData.map((s, idx) => ({
          type: 'SERIE',
          id: `serie-${s.series_id || idx}`,
          seriesId: s.series_id,
          title: s.name || `Serie ${idx + 1}`,
          logo: s.cover || '',
          categoryId: String(s.category_id || ''),
          categoryName: serCatMap[String(s.category_id || '')] || 'Series'
        })));
      }

      // 3. Cargar catálogo de Películas (excluyendo cualquier ítem que pertenezca a categorías de Series)
      setLoadingStatus('Cargando catálogo de Películas...');
      const moviesData = await fetchJsonViaProxy(`${baseApi}&action=get_vod_streams`).catch(() => []);
      if (Array.isArray(moviesData)) {
        const pureMovies = moviesData.filter((m) => {
          if (!m) return false;
          if (m.series_id || m.stream_type === 'series') return false;
          const cid = String(m.category_id || '');
          if (serCatMap[cid] && !vodCatMap[cid]) return false;
          return true;
        });

        const normMovieKey = (t) => (t || '').replace(/\(\s*4k\s*\)|\(\s*uhd\s*\)|\(\s*2160p\s*\)|\b4k\b/gi, '').replace(/\s+/g, ' ').trim().toLowerCase();
        const fhdByTitle = {};
        pureMovies.forEach((m) => {
          const name = m.name || '';
          const catName = vodCatMap[String(m.category_id || '')] || '';
          const is4k = /4k|2160p|uhd/i.test(name) || /4k/i.test(catName);
          if (!is4k && m.stream_id) {
            const ext = (m.container_extension || 'mp4').toLowerCase();
            const key = normMovieKey(name);
            if (key && !fhdByTitle[key]) {
              fhdByTitle[key] = `${finalHost}/movie/${targetUser}/${targetPass}/${m.stream_id}.${ext}`;
            }
          }
        });

        setMoviesCatalog(pureMovies.map((m, idx) => {
          const ext = (m.container_extension || 'mp4').toLowerCase();
          const name = m.name || `Película ${idx + 1}`;
          const catName = vodCatMap[String(m.category_id || '')] || 'Películas';
          const is4k = /4k|2160p|uhd/i.test(name) || /4k/i.test(catName);
          const primaryUrl = `${finalHost}/movie/${targetUser}/${targetPass}/${m.stream_id}.${ext}`;
          const fhdCounterpart = is4k ? (fhdByTitle[normMovieKey(name)] || null) : null;
          return {
            type: 'MOVIE',
            id: `movie-${m.stream_id || idx}`,
            streamId: m.stream_id,
            title: name,
            logo: m.stream_icon || '',
            ext,
            categoryId: String(m.category_id || ''),
            categoryName: catName,
            streamUrl: primaryUrl,
            fhdStreamUrl: (fhdCounterpart && fhdCounterpart !== primaryUrl) ? fhdCounterpart : null
          };
        }));
      }

      setLastUpdatedAt(Date.now());
      if (!authRef.current) {
        setViewMode('HOME');
      }
      setAuth(true);
      try {
        if (pl && typeof pl === 'object') {
          localStorage.setItem('tvgo_saved_playlist', JSON.stringify(pl));
        }
      } catch (_) {}
    } catch (err) {
      alert('Error al conectar con la lista: ' + err.message);
    } finally {
      connectingRef.current = false;
      setLoading(false);
      setLoadingStatus('');
    }
  };

  const authRef = useRef(auth);
  useEffect(() => { authRef.current = auth; }, [auth]);

  const getSavedPlaylistLocal = () => {
    try {
      const raw = localStorage.getItem('tvgo_saved_playlist');
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && (parsed.m3uUrl || (parsed.host && parsed.username && parsed.password))) {
        return parsed;
      }
    } catch (_) {}
    return null;
  };

  const syncWithServer = async (autoConnect = true, isSessionStart = false) => {
    const savedPlaylist = getSavedPlaylistLocal();
    const savedPin = (() => {
      try { return localStorage.getItem('tvgo_device_pin') || ''; } catch (_) { return ''; }
    })();

    try {
      const screenSize = (window.screen && window.screen.width && window.screen.height)
        ? `${window.screen.width}x${window.screen.height}`
        : '';
      const res = await fetch('/api/device/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId,
          isSessionStart: Boolean(isSessionStart),
          clientHints: {
            screenSize,
            isAutomated: Boolean(navigator.webdriver),
            hasTizen: Boolean(window.tizen),
            hasWebOS: Boolean(window.webOS)
          },
          ...(savedPin && /^\d{4}$/.test(savedPin) ? { savedPin } : {}),
          ...(savedPlaylist ? { savedPlaylist } : {})
        })
      });
      const data = await res.json();
      if (data.serverVersion && data.serverVersion !== APP_VERSION) {
        window.location.replace('/?_v=' + Date.now());
        return;
      }
      if (data.devicePin) {
        setDevicePin(data.devicePin);
        try { localStorage.setItem('tvgo_device_pin', data.devicePin); } catch (_) {}
      }
      if (data.access) {
        setDeviceAccess(data.access);
        if (!data.access.allowed) {
          setActiveItem(null);
          setAuth(false);
        }
      }

      if (data.adminNotice && data.adminNotice.active && data.adminNotice.text) {
        const noticeKey = `${data.adminNotice.target || ''}|${data.adminNotice.style || ''}|${data.adminNotice.updatedAt || ''}|${data.adminNotice.text}`;
        setAdminNotice(data.adminNotice);
        if (lastNoticeKeyRef.current !== noticeKey) {
          lastNoticeKeyRef.current = noticeKey;
          setDismissedNotice(false);
        }
      } else {
        lastNoticeKeyRef.current = '';
        setAdminNotice(null);
      }

      if (data.playlist) {
        try {
          localStorage.setItem('tvgo_saved_playlist', JSON.stringify(data.playlist));
        } catch (_) {}
      } else if (data.playlistCleared) {
        try {
          localStorage.removeItem('tvgo_saved_playlist');
        } catch (_) {}
      }

      const effectivePlaylist = data.playlist || (!data.playlistCleared ? savedPlaylist : null);
      if (effectivePlaylist && data.access?.allowed !== false && autoConnect && !authRef.current && !connectingRef.current) {
        connectWithPlaylist(effectivePlaylist);
      }
    } catch (_) {
      // Si el servidor está reiniciando durante un despliegue, mantener la lista ya cargada localmente
      if (savedPlaylist && autoConnect && !authRef.current && !connectingRef.current) {
        connectWithPlaylist(savedPlaylist);
      }
    }
  };

  useEffect(() => {
    // Limpiar Service Workers y caché antigua del WebView al iniciar
    try {
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.getRegistrations().then((regs) => {
          regs.forEach((r) => r.unregister());
        }).catch(() => {});
      }
      if (window.caches && typeof window.caches.keys === 'function') {
        window.caches.keys().then((keys) => {
          keys.forEach((k) => window.caches.delete(k));
        }).catch(() => {});
      }
    } catch (_) {}

    try {
      if (typeof window.__tvgoRegisterWebMcp === 'function') window.__tvgoRegisterWebMcp();
    } catch (_) {}

    registerTizenRemoteKeys();
    syncWithServer(true, true);
    // Polling cada 10 segundos: si aún no entra, conecta automáticamente apenas se cargue la lista desde el portal
    const interval = setInterval(() => {
      syncWithServer(!authRef.current, false);
    }, 10000);
    return () => clearInterval(interval);
  }, []);

  const filteredItemsRef = useRef([]);

  useEffect(() => {
    const handleKeyDown = (e) => {
      let keyCode = e.keyCode || e.which;
      if (!keyCode || keyCode === 0) {
        if (e.key === 'ArrowLeft') keyCode = 37;
        else if (e.key === 'ArrowUp') keyCode = 38;
        else if (e.key === 'ArrowRight') keyCode = 39;
        else if (e.key === 'ArrowDown') keyCode = 40;
        else if (e.key === 'Enter') keyCode = 13;
      }
      const activeEl = document.activeElement;
      const isInput = activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA');

      const isBackKey = (
        keyCode === 4 ||
        keyCode === 461 ||
        keyCode === 10009 ||
        keyCode === 27 ||
        (keyCode === 8 && !isInput) ||
        e.key === 'Escape' ||
        e.key === 'GoBack' ||
        e.key === 'BrowserBack'
      );

      if (isBackKey) {
        if (pinModal) {
          e.preventDefault();
          pendingAdultActionRef.current = null;
          setPinModal(null);
          return;
        }
        if (masterSearchOpen) {
          e.preventDefault();
          setMasterSearchOpen(false);
          return;
        }
        if (homePanel) {
          e.preventDefault();
          setHomePanel(null);
          return;
        }
        if (isPlayerFullscreen) {
          if (e.defaultPrevented) return;
          e.preventDefault();
          exitFullscreen();
          return;
        }
        if (document.fullscreenElement || document.webkitFullscreenElement) {
          e.preventDefault();
          if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
          else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
          return;
        }
        if (adminNotice && !dismissedNotice) {
          e.preventDefault();
          setDismissedNotice(true);
          return;
        }
        if (auth && viewMode === 'HOME') {
          if (exitTvApp()) {
            e.preventDefault();
          }
          return;
        }
        if (activeItem) {
          e.preventDefault();
          setActiveItem(null);
          return;
        }
        if (selectedSerieInfo) {
          e.preventDefault();
          setSelectedSerieInfo(null);
          setSeriesEpisodes([]);
          return;
        }
        if (auth && viewMode === 'BROWSE') {
          e.preventDefault();
          setViewMode('HOME');
          return;
        }
        if (exitTvApp()) {
          e.preventDefault();
        }
        return;
      }

      if (pinModal && !isInput) {
        if (pinModal.mode === 'UNLOCK' || pinModal.mode === 'DISABLE_VERIFY' || pinModal.mode === 'CHANGE_NEW') {
          if (keyCode >= 48 && keyCode <= 57) {
            e.preventDefault();
            e.stopPropagation();
            handlePinDigit(String(keyCode - 48));
            return;
          }
          if (keyCode >= 96 && keyCode <= 105) {
            e.preventDefault();
            e.stopPropagation();
            handlePinDigit(String(keyCode - 96));
            return;
          }
          if (keyCode === 8) {
            e.preventDefault();
            e.stopPropagation();
            handlePinBackspace();
            return;
          }
        }
      }

      // Teclas multimedia Smart TV (Samsung Tizen, LG webOS, Google TV)
      const activeVideo = document.querySelector('video');
      if (activeVideo && !isInput && !masterSearchOpen && !homePanel) {
        if (keyCode === 415 || e.key === 'MediaPlay') {
          e.preventDefault();
          activeVideo.play().catch(() => {});
          return;
        }
        if (keyCode === 19 || e.key === 'MediaPause') {
          e.preventDefault();
          activeVideo.pause();
          return;
        }
        if (keyCode === 179 || keyCode === 10252 || e.key === 'MediaPlayPause' || (isPlayerFullscreen && keyCode === 32)) {
          e.preventDefault();
          if (activeVideo.paused) activeVideo.play().catch(() => {});
          else activeVideo.pause();
          return;
        }
        if (keyCode === 413 || e.key === 'MediaStop') {
          e.preventDefault();
          if (isPlayerFullscreen) exitFullscreen();
          setActiveItem(null);
          return;
        }
        if (keyCode === 406 || e.key === 'f' || e.key === 'F') {
          e.preventDefault();
          triggerVideoFullscreen();
          return;
        }
      }

      // Cambio rápido de canal (Channel Up / Down o PageUp / PageDown) en TV en Vivo
      if (auth && activeTab === 'LIVE' && !isInput && (keyCode === 427 || keyCode === 428 || keyCode === 33 || keyCode === 34)) {
        const list = filteredItemsRef.current || [];
        if (list.length > 0) {
          e.preventDefault();
          const curIdx = activeItem ? list.findIndex((it) => it.id === activeItem.id) : -1;
          const isNext = (keyCode === 427 || keyCode === 33);
          const nextIdx = curIdx < 0 ? 0 : (isNext ? (curIdx + 1) % list.length : (curIdx - 1 + list.length) % list.length);
          setActiveItem(list[nextIdx]);
          return;
        }
      }

      if (keyCode >= 37 && keyCode <= 40) {
        if (e.defaultPrevented) return;
        if (isInput) {
          if (keyCode === 37 || keyCode === 39) {
            if (activeEl.value && activeEl.value.length > 0) return;
            e.preventDefault();
            try { activeEl.blur(); } catch (_) {}
            setCatSearchOpen(false);
            setItemSearchOpen(false);
            moveDpadFocus(keyCode);
            return;
          }
          if (keyCode === 40 && !masterSearchOpen) {
            e.preventDefault();
            const zName = activeEl.closest ? activeEl.closest('[data-zone]')?.getAttribute('data-zone') : null;
            try { activeEl.blur(); } catch (_) {}
            setCatSearchOpen(false);
            setItemSearchOpen(false);
            if (zName) {
              const zList = getZoneFocusables(zName);
              const target = zList.find(el => el.tagName !== 'INPUT' && el.getAttribute('data-role') !== 'search-btn') || zList[0];
              if (target) focusElementSmooth(target);
              return;
            }
          }
        }
        e.preventDefault();
        e.stopPropagation();
        moveDpadFocus(keyCode);
        return;
      }

      if (keyCode === 13 && isInput && !masterSearchOpen) {
        e.preventDefault();
        e.stopPropagation();
        const zName = activeEl.closest ? activeEl.closest('[data-zone]')?.getAttribute('data-zone') : null;
        try { activeEl.blur(); } catch (_) {}
        setCatSearchOpen(false);
        setItemSearchOpen(false);
        if (zName) {
          const zList = getZoneFocusables(zName);
          const target = zList.find(el => el.tagName !== 'INPUT' && el.getAttribute('data-role') !== 'search-btn') || zList[0];
          if (target) focusElementSmooth(target);
        }
        return;
      }

      if (keyCode === 13 && activeEl && !isInput) {
        if (activeEl.tagName === 'DIV' || activeEl.getAttribute('tabindex') === '0') {
          e.preventDefault();
          activeEl.click();
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown, true);
    return () => document.removeEventListener('keydown', handleKeyDown, true);
  }, [adminNotice, dismissedNotice, activeItem, selectedSerieInfo, auth, activeTab, viewMode, isPlayerFullscreen, masterSearchOpen, homePanel, pinModal]);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/device/profile?deviceId=${encodeURIComponent(deviceId)}`)
      .then((res) => res.json())
      .then((data) => {
        if (cancelled || !data || !data.ok || !data.profile) return;
        const srv = data.profile;
        if (Array.isArray(srv.favorites)) {
          setFavorites((prev) => {
            const merged = Array.from(new Set([...(srv.favorites || []), ...(prev || [])]));
            try { localStorage.setItem('tvgo_favorites', JSON.stringify(merged)); } catch (_) {}
            return merged;
          });
        }
        if (srv.resumeMap && typeof srv.resumeMap === 'object') {
          setResumeMap((prev) => {
            const merged = { ...(prev || {}) };
            for (const [k, v] of Object.entries(srv.resumeMap)) {
              if (!v || !v.id || (v.timeSec || 0) < 10) continue;
              const localRec = merged[k];
              if (!localRec || (v.updatedAt || 0) > (localRec.updatedAt || 0)) {
                merged[k] = v;
              }
            }
            try { localStorage.setItem('tvgo_resume_progress_v1', JSON.stringify(merged)); } catch (_) {}
            return merged;
          });
        }
        if (typeof srv.parentalEnabled === 'boolean') {
          setParentalEnabled(srv.parentalEnabled);
        }
        if (typeof srv.parentalPin === 'string' && /^\d{4}$/.test(srv.parentalPin)) {
          setParentalPin(srv.parentalPin);
        }
        if (typeof srv.preferredAudio === 'string' && srv.preferredAudio) {
          updatePreferredAudio(srv.preferredAudio);
        }
        if (typeof srv.autoNextEpisode === 'boolean') {
          setAutoNextEpisode(srv.autoNextEpisode);
          try { localStorage.setItem('tvgo_auto_next_ep', srv.autoNextEpisode ? 'true' : 'false'); } catch (_) {}
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) profileHydratedRef.current = true;
      });
    return () => { cancelled = true; };
  }, [deviceId]);

  useEffect(() => {
    if (!profileHydratedRef.current) return;
    if (profileSyncTimerRef.current) clearTimeout(profileSyncTimerRef.current);
    profileSyncTimerRef.current = setTimeout(() => {
      const clearIds = pendingClearedIdsRef.current.splice(0, pendingClearedIdsRef.current.length);
      fetch('/api/device/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId,
          favorites,
          resumeMap,
          clearResumeIds: clearIds,
          parentalEnabled,
          parentalPin,
          preferredAudio,
          autoNextEpisode
        })
      }).catch(() => {});
    }, 1200);
    return () => {
      if (profileSyncTimerRef.current) clearTimeout(profileSyncTimerRef.current);
    };
  }, [deviceId, favorites, resumeMap, parentalEnabled, parentalPin, preferredAudio, autoNextEpisode]);

  useEffect(() => {
    if (!pinModal) return;
    const t = setTimeout(() => {
      const keypad = getSubzoneFocusables('pin-keypad');
      if (keypad.length > 0) { focusElementSmooth(keypad[0]); return; }
      const settings = getSubzoneFocusables('pin-settings');
      if (settings.length > 0) focusElementSmooth(settings[0]);
    }, 60);
    return () => clearTimeout(t);
  }, [pinModal?.mode]);

  useEffect(() => {
    if (!auth || activeTab !== 'LIVE' || !activeItem || activeItem.type !== 'LIVE' || !activeItem.streamId) {
      setLiveEpg({ loading: false, now: null, next: null });
      return;
    }
    const sid = String(activeItem.streamId);
    const cached = epgCacheRef.current[sid];
    if (cached && (Date.now() - cached.fetchedAt) < 5 * 60 * 1000) {
      setLiveEpg({ loading: false, now: cached.now, next: cached.next });
      return;
    }
    let cancelled = false;
    setLiveEpg({ loading: true, now: null, next: null });
    const epgUrl = `${activeServerHost}/player_api.php?username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}&action=get_short_epg&stream_id=${encodeURIComponent(sid)}&limit=4`;
    fetchJsonViaProxy(epgUrl, 1)
      .then((data) => {
        if (cancelled) return;
        const listings = Array.isArray(data?.epg_listings) ? data.epg_listings : [];
        const nowMs = Date.now();
        const parsed = listings.map((ev) => {
          const sMs = ev.start_timestamp ? Number(ev.start_timestamp) * 1000 : (ev.start ? Date.parse(ev.start.replace(' ', 'T')) : 0);
          const eMs = ev.stop_timestamp ? Number(ev.stop_timestamp) * 1000 : (ev.end ? Date.parse(ev.end.replace(' ', 'T')) : 0);
          return {
            title: decodeBase64Utf8(ev.title || ''),
            description: decodeBase64Utf8(ev.description || ''),
            startMs: sMs,
            endMs: eMs,
            startLabel: formatEpgClock(sMs),
            endLabel: formatEpgClock(eMs)
          };
        }).filter((x) => x.title);

        let nowProg = parsed.find((p) => p.startMs && p.endMs && nowMs >= p.startMs && nowMs <= p.endMs) || parsed[0] || null;
        let nextProg = null;
        if (nowProg) {
          const nIdx = parsed.indexOf(nowProg);
          nextProg = parsed[nIdx + 1] || null;
          if (nowProg.startMs && nowProg.endMs > nowProg.startMs) {
            nowProg = {
              ...nowProg,
              progressPct: Math.max(0, Math.min(100, Math.round(((nowMs - nowProg.startMs) / (nowProg.endMs - nowProg.startMs)) * 100)))
            };
          } else {
            nowProg = { ...nowProg, progressPct: 0 };
          }
        }
        epgCacheRef.current[sid] = { fetchedAt: Date.now(), now: nowProg, next: nextProg };
        setLiveEpg({ loading: false, now: nowProg, next: nextProg });
      })
      .catch(() => {
        if (!cancelled) setLiveEpg({ loading: false, now: null, next: null });
      });
    return () => { cancelled = true; };
  }, [auth, activeTab, activeItem?.id, activeItem?.streamId, activeServerHost, username, password]);

  useEffect(() => {
    if (!auth || !deviceAccess.allowed) return;
    const timer = setTimeout(() => {
      if (viewMode === 'BROWSE') {
        const catList = getZoneFocusables('categories');
        const target =
          catList.find((el) => el.getAttribute('data-active') === 'true') ||
          catList.find((el) => el.tagName !== 'INPUT' && el.getAttribute('data-role') !== 'search-btn') ||
          catList[0];
        if (target) focusElementSmooth(target);
      } else if (viewMode === 'HOME') {
        const homeCards = getZoneFocusables('home-cards');
        if (homeCards.length > 0) focusElementSmooth(homeCards[0]);
      }
    }, 80);
    return () => clearTimeout(timer);
  }, [auth, deviceAccess.allowed, viewMode, activeTab]);

  useEffect(() => {
    if (!auth || !deviceAccess.allowed) return;
    if (homePanel) {
      const timer = setTimeout(() => {
        const listBtns = getSubzoneFocusables('home-panel-list');
        if (listBtns.length > 0) { focusElementSmooth(listBtns[0]); return; }
        const tabBtns = getSubzoneFocusables('home-panel-tabs');
        if (tabBtns.length > 0) { focusElementSmooth(tabBtns.find((b) => b.getAttribute('data-active') === 'true') || tabBtns[0]); return; }
        const hdrBtns = getSubzoneFocusables('home-panel-header');
        if (hdrBtns.length > 0) focusElementSmooth(hdrBtns[0]);
      }, 60);
      return () => clearTimeout(timer);
    }
    if (viewMode === 'HOME') {
      const timer = setTimeout(() => {
        const acts = getZoneFocusables('home-actions');
        const cards = getZoneFocusables('home-cards');
        if (acts.length > 0 && document.activeElement === document.body) {
          focusElementSmooth(acts[0]);
        } else if (cards.length > 0 && document.activeElement === document.body) {
          focusElementSmooth(cards[0]);
        }
      }, 60);
      return () => clearTimeout(timer);
    }
  }, [homePanel, homePanelTab, auth, deviceAccess.allowed, viewMode]);

  const recordHistory = (item) => {
    if (!item || !item.id || item.type === 'SERIE') return;
    setWatchHistory((prev) => {
      const entry = {
        id: item.id,
        type: item.type,
        streamId: item.streamId,
        title: item.title,
        shortTitle: item.shortTitle || '',
        logo: item.logo || '',
        categoryId: item.categoryId || '',
        categoryName: item.categoryName || '',
        ext: item.ext || '',
        streamUrl: item.streamUrl || '',
        fhdStreamUrl: item.fhdStreamUrl || null,
        seasonNum: item.seasonNum || '',
        episodeNum: item.episodeNum || '',
        playedAt: Date.now()
      };
      const updated = [entry, ...prev.filter((h) => h.id !== item.id)].slice(0, 30);
      try { localStorage.setItem('tvgo_history', JSON.stringify(updated)); } catch (_) {}
      return updated;
    });
  };

  const toggleAutoNextEpisode = () => {
    setAutoNextEpisode((prev) => {
      const next = !prev;
      try { localStorage.setItem('tvgo_auto_next_ep', next ? 'true' : 'false'); } catch (_) {}
      return next;
    });
  };

  const persistResumeMap = (nextObj) => {
    try {
      const keys = Object.keys(nextObj);
      if (keys.length > 60) {
        const sorted = keys.sort((a, b) => (nextObj[b]?.updatedAt || 0) - (nextObj[a]?.updatedAt || 0)).slice(0, 60);
        const trimmed = {};
        sorted.forEach((k) => { trimmed[k] = nextObj[k]; });
        localStorage.setItem('tvgo_resume_progress_v1', JSON.stringify(trimmed));
        return trimmed;
      }
      localStorage.setItem('tvgo_resume_progress_v1', JSON.stringify(nextObj));
    } catch (_) {}
    return nextObj;
  };

  const savePlaybackProgress = (entryItem, timeSec, durationSec) => {
    if (!entryItem || !entryItem.id || entryItem.type === 'LIVE' || entryItem.type === 'SERIE') return;
    const t = Math.floor(Number(timeSec) || 0);
    const d = Math.floor(Number(durationSec) || 0);
    if (t < 10) return;

    setResumeMap((prev) => {
      const next = { ...prev };
      if (d > 60 && t >= d * 0.94) {
        delete next[entryItem.id];
        if (entryItem.seriesItemId && next[entryItem.seriesItemId]?.episodeId === entryItem.id) {
          delete next[entryItem.seriesItemId];
        }
        return persistResumeMap(next);
      }
      const rec = {
        id: entryItem.id,
        type: entryItem.type,
        streamId: entryItem.streamId,
        title: entryItem.title,
        shortTitle: entryItem.shortTitle || '',
        logo: entryItem.logo || '',
        categoryId: entryItem.categoryId || '',
        categoryName: entryItem.categoryName || '',
        ext: entryItem.ext || '',
        streamUrl: entryItem.streamUrl || '',
        fhdStreamUrl: entryItem.fhdStreamUrl || null,
        seriesId: entryItem.seriesId || null,
        seriesItemId: entryItem.seriesItemId || null,
        seriesTitle: entryItem.seriesTitle || '',
        seasonNum: entryItem.seasonNum || '',
        episodeNum: entryItem.episodeNum || '',
        timeSec: t,
        durationSec: d,
        updatedAt: Date.now()
      };
      next[entryItem.id] = rec;
      if (entryItem.type === 'EPISODE' && entryItem.seriesItemId) {
        next[entryItem.seriesItemId] = {
          ...rec,
          id: entryItem.seriesItemId,
          episodeId: entryItem.id,
          isSeriesPointer: true
        };
      }
      return persistResumeMap(next);
    });
  };

  const clearPlaybackProgress = (id, extraId = null) => {
    if (!id && !extraId) return;
    if (id) pendingClearedIdsRef.current.push(id);
    if (extraId) pendingClearedIdsRef.current.push(extraId);
    setResumeMap((prev) => {
      const next = { ...prev };
      if (id) delete next[id];
      if (extraId) delete next[extraId];
      return persistResumeMap(next);
    });
  };

  const isLockedAdult = Boolean(parentalEnabled && !parentalUnlocked);

  const requireParentalUnlock = (reasonMsg, onSuccess) => {
    if (!isLockedAdult) {
      if (onSuccess) onSuccess();
      return;
    }
    pendingAdultActionRef.current = onSuccess || null;
    setPinModal({
      mode: 'UNLOCK',
      digits: '',
      error: '',
      message: reasonMsg || 'Ingresa tu PIN para acceder al contenido +18'
    });
  };

  const handlePinBackspace = () => {
    setPinModal((prev) => (prev ? { ...prev, digits: prev.digits.slice(0, -1), error: '' } : null));
  };

  const handlePinDigit = (digit) => {
    setPinModal((prev) => {
      if (!prev) return null;
      if (prev.digits.length >= 4) return prev;
      const nextDigits = prev.digits + String(digit);
      if (nextDigits.length < 4) {
        return { ...prev, digits: nextDigits, error: '' };
      }
      if (prev.mode === 'UNLOCK') {
        if (nextDigits === parentalPin) {
          setParentalUnlocked(true);
          const pendingAct = pendingAdultActionRef.current;
          pendingAdultActionRef.current = null;
          setTimeout(() => { if (pendingAct) pendingAct(); }, 60);
          return null;
        }
        return { ...prev, digits: '', error: 'PIN incorrecto. Inténtalo de nuevo.' };
      }
      if (prev.mode === 'DISABLE_VERIFY') {
        if (nextDigits === parentalPin) {
          setParentalEnabled(false);
          setParentalUnlocked(false);
          return { mode: 'SETTINGS', digits: '', error: '', message: 'Control parental desactivado.' };
        }
        return { ...prev, digits: '', error: 'PIN incorrecto. No se desactivó el bloqueo.' };
      }
      if (prev.mode === 'CHANGE_NEW') {
        setParentalPin(nextDigits);
        return { mode: 'SETTINGS', digits: '', error: '', message: `Nuevo PIN guardado (${nextDigits}).` };
      }
      return { ...prev, digits: nextDigits };
    });
  };

  const toggleFavorite = (itemId, e) => {
    if (e) e.stopPropagation();
    setFavorites(prev => {
      const updated = prev.includes(itemId) ? prev.filter(id => id !== itemId) : [...prev, itemId];
      try { localStorage.setItem('tvgo_favorites', JSON.stringify(updated)); } catch (_) {}
      return updated;
    });
  };

  const handleSelectItem = async (item, opts = {}) => {
    if (!item) return;
    if (item.type === 'SERIE') {
      setSelectedSerieInfo(item);
      setSeriesEpisodes([]);
      setActiveItem(null);
      setSeriesLoading(true);
      try {
        fetch(`/api/media/stop?deviceId=${encodeURIComponent(deviceId)}`).catch(() => {});
        const infoUrl = `${activeServerHost}/player_api.php?username=${encodeURIComponent(username)}&password=${encodeURIComponent(password)}&action=get_series_info&series_id=${item.seriesId}`;
        let data = null;
        try {
          data = await fetchJsonViaProxy(infoUrl);
        } catch (_) {
          data = await fetchJsonViaProxy(infoUrl);
        }
        const episodesObj = data?.episodes || {};
        const epList = [];
        const seasonKeys = Object.keys(episodesObj)
          .filter((k) => Array.isArray(episodesObj[k]) && episodesObj[k].length > 0)
          .sort((a, b) => Number(a) - Number(b));
        seasonKeys.forEach((seasonNum) => {
          const cleanSeason = String(seasonNum).trim();
          const seasonArr = [...(episodesObj[seasonNum] || [])].sort(
            (a, b) => Number(a.episode_num || 0) - Number(b.episode_num || 0)
          );
          seasonArr.forEach((ep) => {
            const ext = (ep.container_extension || 'mp4').toLowerCase();
            const epNum = ep.episode_num || 1;
            const cleanEpTitle = ep.title || `Capítulo ${epNum}`;
            epList.push({
              type: 'EPISODE',
              id: `ep-${ep.id}`,
              streamId: ep.id,
              seriesId: item.seriesId,
              seriesItemId: item.id,
              seriesTitle: item.title,
              logo: item.logo || '',
              categoryName: item.categoryName || '',
              seasonNum: cleanSeason,
              episodeNum: epNum,
              shortTitle: `E${epNum} · ${cleanEpTitle}`,
              title: `${item.title} - T${cleanSeason}:E${epNum} - ${cleanEpTitle}`,
              ext,
              streamUrl: `${activeServerHost}/series/${username}/${password}/${ep.id}.${ext}`
            });
          });
        });
        setSeriesEpisodes(epList);
        const savedEpId = opts.fromStart ? null : (opts.resumeEpisodeId || resumeMap[item.id]?.episodeId || null);
        const resumeEp = savedEpId ? epList.find((e) => e.id === savedEpId) : null;
        if (resumeEp) {
          setSelectedSeason(String(resumeEp.seasonNum).trim());
          setActiveItem(resumeEp);
          recordHistory(resumeEp);
          if (opts.autoFullscreen) enterFullscreen();
        } else {
          if (seasonKeys.length > 0) {
            setSelectedSeason(String(seasonKeys[0]).trim());
          }
          if (epList.length > 0) {
            setActiveItem(epList[0]);
            recordHistory(epList[0]);
            if (opts.autoFullscreen) enterFullscreen();
          }
        }
      } catch (_) {
        alert('No se pudieron obtener los capítulos.');
      } finally {
        setSeriesLoading(false);
      }
    } else {
      setActiveItem(item);
      recordHistory(item);
      if (opts.autoFullscreen) enterFullscreen();
    }
  };

  const currentEpisodeIndex = useMemo(() => {
    if (!activeItem || activeItem.type !== 'EPISODE') return -1;
    return seriesEpisodes.findIndex((ep) => ep.id === activeItem.id);
  }, [seriesEpisodes, activeItem]);

  const hasNextEpisode = Boolean(
    activeItem?.type === 'EPISODE' &&
    currentEpisodeIndex >= 0 &&
    currentEpisodeIndex < seriesEpisodes.length - 1
  );

  const handleNextEpisode = () => {
    if (!hasNextEpisode) return;
    const nextEp = seriesEpisodes[currentEpisodeIndex + 1];
    if (!nextEp) return;
    setSelectedSeason(String(nextEp.seasonNum || '1').trim());
    setActiveItem(nextEp);
    recordHistory(nextEp);
  };

  const handleZapLiveChannel = (delta) => {
    const list = filteredItemsRef.current && filteredItemsRef.current.length > 0 ? filteredItemsRef.current : liveCatalog;
    if (!list || list.length === 0) return;
    const curIdx = activeItem ? list.findIndex((it) => it.id === activeItem.id) : -1;
    const nextIdx = curIdx < 0 ? 0 : (curIdx + delta + list.length) % list.length;
    const target = list[nextIdx];
    if (target) {
      setActiveItem(target);
      recordHistory(target);
    }
  };

  const seriesSeasons = useMemo(() => {
    const set = new Set();
    seriesEpisodes.forEach(ep => set.add(String(ep.seasonNum || '1').trim()));
    return Array.from(set).sort((a, b) => Number(a) - Number(b));
  }, [seriesEpisodes]);

  const seasonCounts = useMemo(() => {
    const counts = {};
    seriesEpisodes.forEach((ep) => {
      const s = String(ep.seasonNum || '1').trim();
      counts[s] = (counts[s] || 0) + 1;
    });
    return counts;
  }, [seriesEpisodes]);

  const currentSeasonEpisodes = useMemo(() => {
    return seriesEpisodes.filter(ep => String(ep.seasonNum || '1').trim() === String(selectedSeason).trim());
  }, [seriesEpisodes, selectedSeason]);

  const currentCatalog = useMemo(() => {
    if (activeTab === 'LIVE') return liveCatalog;
    if (activeTab === 'MOVIES') return moviesCatalog;
    if (activeTab === 'SERIES') return seriesCatalog;
    return [];
  }, [activeTab, liveCatalog, moviesCatalog, seriesCatalog]);

  const currentCategories = useMemo(() => categories[activeTab] || [], [categories, activeTab]);

  const categoryCounts = useMemo(() => {
    const map = {};
    for (const it of currentCatalog) {
      const cid = String(it.categoryId || '');
      map[cid] = (map[cid] || 0) + 1;
    }
    return map;
  }, [currentCatalog]);

  const filteredCategories = useMemo(() => {
    const q = catSearch.trim().toLowerCase();
    if (!q) return currentCategories;
    return currentCategories.filter(cat => cat.category_name.toLowerCase().includes(q));
  }, [currentCategories, catSearch]);

  const currentTabFavorites = useMemo(() => {
    return currentCatalog.filter(item => favorites.includes(item.id));
  }, [currentCatalog, favorites]);

  const filteredItems = useMemo(() => {
    let list = currentCatalog;
    if (selectedCategory === 'FAVORITES') {
      list = currentTabFavorites;
      if (isLockedAdult) {
        list = list.filter((item) => !isAdultText(item.categoryName) && !isAdultText(item.title));
      }
    } else if (selectedCategory !== 'ALL') {
      list = list.filter(item => String(item.categoryId) === String(selectedCategory));
    } else if (isLockedAdult) {
      list = list.filter((item) => !isAdultText(item.categoryName) && !isAdultText(item.title));
    }
    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter(item => item.title.toLowerCase().includes(q));
    }
    return list;
  }, [currentCatalog, currentTabFavorites, selectedCategory, search, isLockedAdult]);

  useEffect(() => {
    filteredItemsRef.current = filteredItems;
  }, [filteredItems]);

  const visibleItems = useMemo(() => filteredItems.slice(0, visibleLimit), [filteredItems, visibleLimit]);

  const liveCategoryCounts = useMemo(() => {
    const map = {};
    for (const it of liveCatalog) {
      const cid = String(it.categoryId || '');
      map[cid] = (map[cid] || 0) + 1;
    }
    return map;
  }, [liveCatalog]);

  const allFavoritesItems = useMemo(() => {
    if (!favorites || favorites.length === 0) return [];
    const favSet = new Set(favorites);
    return [
      ...liveCatalog.filter((x) => favSet.has(x.id)),
      ...moviesCatalog.filter((x) => favSet.has(x.id)),
      ...seriesCatalog.filter((x) => favSet.has(x.id))
    ].filter((x) => !isLockedAdult || (!isAdultText(x.categoryName) && !isAdultText(x.title)));
  }, [favorites, liveCatalog, moviesCatalog, seriesCatalog, isLockedAdult]);

  const continueWatchingItems = useMemo(() => {
    const entries = Object.values(resumeMap || {});
    if (entries.length === 0) return [];
    const favSet = new Set(favorites || []);
    const seriesPtrIds = new Set(entries.filter((e) => e && e.isSeriesPointer && e.episodeId).map((e) => e.episodeId));
    return entries
      .filter((e) => {
        if (!e || !e.id || (e.timeSec || 0) < 10) return false;
        if (e.type === 'EPISODE' && !e.isSeriesPointer && seriesPtrIds.has(e.id)) return false;
        return e.type === 'MOVIE' || e.type === 'EPISODE' || e.isSeriesPointer;
      })
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .map((e) => ({
        ...e,
        isFavorite: favSet.has(e.seriesItemId || e.id)
      }));
  }, [resumeMap, favorites]);

  const masterSearchResults = useMemo(() => {
    const q = masterQuery.trim().toLowerCase();
    if (q.length < 2) return { live: [], movies: [], series: [] };
    const allow = (x) => !isLockedAdult || (!isAdultText(x.categoryName) && !isAdultText(x.title));
    return {
      live: liveCatalog.filter((x) => x.title.toLowerCase().includes(q) && allow(x)).slice(0, 12),
      movies: moviesCatalog.filter((x) => x.title.toLowerCase().includes(q) && allow(x)).slice(0, 12),
      series: seriesCatalog.filter((x) => x.title.toLowerCase().includes(q) && allow(x)).slice(0, 12)
    };
  }, [masterQuery, liveCatalog, moviesCatalog, seriesCatalog, isLockedAdult]);

  const minsSinceUpdate = lastUpdatedAt ? Math.max(0, Math.floor((Date.now() - lastUpdatedAt) / 60000)) : 0;

  const handleTabChange = (newTab) => {
    fetch(`/api/hls/stop?deviceId=${encodeURIComponent(deviceId)}`).catch(() => {});
    fetch(`/api/media/stop?deviceId=${encodeURIComponent(deviceId)}`).catch(() => {});
    exitFullscreen();
    setViewMode('BROWSE');
    setHomePanel(null);
    setMasterSearchOpen(false);
    setActiveTab(newTab);
    setSelectedCategory('ALL');
    setSearch('');
    setCatSearch('');
    setCatSearchOpen(false);
    setItemSearchOpen(false);
    setVisibleLimit(120);
    setSeriesEpisodes([]);
    setSelectedSerieInfo(null);
    setActiveItem(null);
  };

  const goToHome = () => {
    fetch(`/api/hls/stop?deviceId=${encodeURIComponent(deviceId)}`).catch(() => {});
    fetch(`/api/media/stop?deviceId=${encodeURIComponent(deviceId)}`).catch(() => {});
    exitFullscreen();
    setCatSearchOpen(false);
    setItemSearchOpen(false);
    setActiveItem(null);
    setSelectedSerieInfo(null);
    setSeriesEpisodes([]);
    setViewMode('HOME');
  };

  const handleCategoryClick = (catId) => {
    const cid = String(catId);
    const catObj = currentCategories.find((c) => String(c.category_id) === cid);
    if (isLockedAdult && catObj && isAdultText(catObj.category_name)) {
      requireParentalUnlock(`Contenido protegido (${catObj.category_name})`, () => {
        setSelectedCategory(cid);
        setVisibleLimit(120);
      });
      return;
    }
    if (selectedCategory === cid) {
      const chList = getZoneFocusables('channels');
      const target = chList.find((el) => el.getAttribute('data-active') === 'true')
        || chList.find((el) => el.tagName !== 'INPUT' && el.getAttribute('data-role') !== 'search-btn')
        || chList[0];
      if (target) focusElementSmooth(target);
      return;
    }
    setSelectedCategory(cid);
    setVisibleLimit(120);
  };

  const handleResumeItem = (entry, fromStart = false) => {
    if (!entry) return;
    setMasterSearchOpen(false);
    setHomePanel(null);
    const epId = entry.episodeId || (entry.type === 'EPISODE' ? entry.id : null);
    if (fromStart) {
      clearPlaybackProgress(epId || entry.id, entry.seriesItemId || (entry.isSeriesPointer ? entry.id : null));
    }
    if (entry.type === 'MOVIE') {
      const freshMovie = moviesCatalog.find((m) => m.id === entry.id) || entry;
      setActiveTab('MOVIES');
      setViewMode('BROWSE');
      setSelectedCategory('ALL');
      setSearch('');
      setActiveItem(freshMovie);
      recordHistory(freshMovie);
      enterFullscreen();
      return;
    }
    if (entry.type === 'SERIE' || entry.type === 'EPISODE' || entry.isSeriesPointer) {
      const parentSerie =
        seriesCatalog.find((s) => s.id === (entry.seriesItemId || (entry.type === 'SERIE' ? entry.id : ''))) ||
        (entry.seriesId ? seriesCatalog.find((s) => String(s.seriesId) === String(entry.seriesId)) : null);
      setActiveTab('SERIES');
      setViewMode('BROWSE');
      setSelectedCategory('ALL');
      setSearch('');
      if (parentSerie) {
        handleSelectItem(parentSerie, {
          resumeEpisodeId: fromStart ? null : epId,
          fromStart,
          autoFullscreen: true
        });
      } else {
        setActiveItem(entry);
        recordHistory(entry);
        enterFullscreen();
      }
    }
  };

  const handleOpenQuickItem = (entry) => {
    if (!entry) return;
    setMasterSearchOpen(false);
    setHomePanel(null);
    const savedProg = resumeMap[entry.id];
    if (savedProg && savedProg.timeSec >= 10 && (entry.type === 'MOVIE' || entry.type === 'SERIE' || entry.type === 'EPISODE')) {
      handleResumeItem(savedProg.isSeriesPointer ? savedProg : entry, false);
      return;
    }
    exitFullscreen();
    if (entry.type === 'LIVE') {
      setActiveTab('LIVE');
      setViewMode('BROWSE');
      setSelectedCategory('ALL');
      setSearch('');
      setActiveItem(entry);
      recordHistory(entry);
    } else if (entry.type === 'MOVIE') {
      setActiveTab('MOVIES');
      setViewMode('BROWSE');
      setSelectedCategory('ALL');
      setSearch('');
      setActiveItem(entry);
      recordHistory(entry);
    } else if (entry.type === 'SERIE') {
      setActiveTab('SERIES');
      setViewMode('BROWSE');
      setSelectedCategory('ALL');
      setSearch('');
      handleSelectItem(entry);
    } else if (entry.type === 'EPISODE') {
      setActiveTab('SERIES');
      setViewMode('BROWSE');
      setActiveItem(entry);
      recordHistory(entry);
    }
  };

  const isLiveTvShell = auth && deviceAccess.allowed;
  const isHomeScreen = isLiveTvShell && viewMode === 'HOME';

  return (
    <div className={`${isLiveTvShell ? 'h-screen overflow-hidden' : 'min-h-screen'} flex flex-col bg-[#060913]`}>
      {/* HEADER OTT COMPACTO EN UNA SOLA LÍNEA (MODO BROWSE / LOGIN) */}
      {!isHomeScreen && (
      <header
        data-zone="header"
        className="sticky top-0 z-50 shrink-0 backdrop-blur-xl bg-gradient-to-r from-[#091224] via-[#0B1730] to-[#0B1E3D] border-b border-cyan-500/20 px-3 sm:px-5 py-2 flex items-center justify-between gap-2 shadow-xl"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-cyan-500 via-violet-600 to-indigo-600 flex items-center justify-center font-black text-white text-xs shadow-lg shadow-cyan-500/25 shrink-0">
            TV
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h1 className="text-sm sm:text-base font-black tracking-tight text-white whitespace-nowrap">
                Full Premium <span className="text-cyan-300">TvGo</span>
              </h1>
              <span className="px-1.5 py-0.2 rounded bg-cyan-500/20 border border-cyan-400/40 text-[0.6rem] font-mono font-black text-cyan-300">
                v{APP_VERSION}
              </span>
              {auth && (
                <span className="text-slate-400 text-xs font-semibold hidden sm:inline">
                  | {activeTab === 'LIVE' ? 'En Vivo' : activeTab === 'MOVIES' ? 'Cine' : 'Series'}
                </span>
              )}
            </div>
            <div className="text-[0.68rem] text-slate-400 font-mono truncate">{deviceId}</div>
          </div>
        </div>

        {auth && (
          <nav className="flex items-center bg-slate-950/70 p-0.5 rounded-xl border border-slate-700/60 gap-1 shrink-0 overflow-x-auto no-scrollbar">
            <button
              onClick={goToHome}
              className="px-2.5 py-1.5 rounded-lg bg-transparent font-bold text-xs transition flex items-center gap-1 whitespace-nowrap text-cyan-200 hover:bg-white/10 hover:text-white"
            >
              <span>🏠</span> Inicio
            </button>
            <button
              data-active={activeTab === 'LIVE' ? 'true' : 'false'}
              onClick={() => handleTabChange('LIVE')}
              className={`px-3 py-1.5 rounded-lg font-bold text-xs transition flex items-center gap-1.5 whitespace-nowrap ${
                activeTab === 'LIVE' ? 'bg-gradient-to-r from-cyan-400 to-sky-500 text-slate-950 font-black shadow-md' : 'bg-transparent text-slate-200 hover:bg-white/10 hover:text-white'
              }`}
            >
              <span>📺</span> En Vivo <span className="text-[0.68rem] px-1.5 py-0.2 rounded-full bg-black/25 font-mono">{liveCatalog.length}</span>
            </button>
            <button
              data-active={activeTab === 'MOVIES' ? 'true' : 'false'}
              onClick={() => handleTabChange('MOVIES')}
              className={`px-3 py-1.5 rounded-lg font-bold text-xs transition flex items-center gap-1.5 whitespace-nowrap ${
                activeTab === 'MOVIES' ? 'bg-gradient-to-r from-cyan-400 to-sky-500 text-slate-950 font-black shadow-md' : 'bg-transparent text-slate-200 hover:bg-white/10 hover:text-white'
              }`}
            >
              <span>🍿</span> Cine <span className="text-[0.68rem] px-1.5 py-0.2 rounded-full bg-black/25 font-mono">{moviesCatalog.length}</span>
            </button>
            <button
              data-active={activeTab === 'SERIES' ? 'true' : 'false'}
              onClick={() => handleTabChange('SERIES')}
              className={`px-3 py-1.5 rounded-lg font-bold text-xs transition flex items-center gap-1.5 whitespace-nowrap ${
                activeTab === 'SERIES' ? 'bg-gradient-to-r from-cyan-400 to-sky-500 text-slate-950 font-black shadow-md' : 'bg-transparent text-slate-200 hover:bg-white/10 hover:text-white'
              }`}
            >
              <span>📂</span> Series <span className="text-[0.68rem] px-1.5 py-0.2 rounded-full bg-black/25 font-mono">{seriesCatalog.length}</span>
            </button>
          </nav>
        )}

        <div className="flex items-center gap-2 shrink-0">
          <div className="hidden md:flex flex-col items-end text-right leading-tight pr-1">
            <span className="text-xs font-bold text-white font-mono">{clockText.time}</span>
            <span className="text-[0.72rem] text-cyan-200/80 capitalize">{clockText.date}</span>
          </div>

          {!isSmartTv && (
            <a
              href="/client.html"
              target="_blank"
              rel="noopener noreferrer"
              className="px-2.5 py-1.5 rounded-lg bg-violet-600/20 hover:bg-violet-600/30 border border-violet-500/40 text-violet-200 text-xs font-bold transition whitespace-nowrap"
            >
              📱 Portal
            </a>
          )}

          <button
            data-action="open-parental"
            onClick={() => setPinModal({ mode: 'SETTINGS', digits: '', error: '', message: '' })}
            title="Control parental (+18)"
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-bold transition whitespace-nowrap ${
              isLockedAdult
                ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                : 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
            }`}
          >
            {isLockedAdult ? '🔒 Parental' : '🔓 +18'}
          </button>

          <button
            onClick={() => window.location.replace('/?_v=' + Date.now())}
            title="Actualizar aplicación"
            className="px-2 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/30 border border-cyan-400/30 text-cyan-200 text-xs font-bold transition whitespace-nowrap"
          >
            🔄
          </button>

          {auth && (
            <button
              onClick={() => { setAuth(false); setViewMode('HOME'); }}
              className="px-2.5 py-1.5 rounded-lg bg-rose-950/60 hover:bg-rose-900/70 border border-rose-700/50 text-xs font-bold text-rose-200 whitespace-nowrap"
            >
              Salir
            </button>
          )}
        </div>
      </header>
      )}

      {/* MODAL CONTROL PARENTAL / PIN (+18) */}
      {pinModal && (
        <div className="fixed inset-0 z-[130] bg-black/85 backdrop-blur-md flex items-center justify-center p-4">
          <div
            data-zone="pin-modal"
            className="w-full max-w-md bg-[#07152B] border border-cyan-400/50 rounded-2xl p-5 shadow-2xl space-y-4 text-white"
          >
            <div className="flex items-center justify-between gap-2 border-b border-cyan-500/20 pb-2.5">
              <div className="min-w-0">
                <h3 className="text-base sm:text-lg font-black text-white">
                  {pinModal.mode === 'SETTINGS'
                    ? '🛡 Control Parental (+18)'
                    : pinModal.mode === 'CHANGE_NEW'
                      ? '🔑 Nuevo PIN Parental (4 dígitos)'
                      : pinModal.mode === 'DISABLE_VERIFY'
                        ? '🔓 Ingresa tu PIN para desactivar'
                        : '🔒 Contenido Protegido (+18)'}
                </h3>
                {pinModal.message && (
                  <p className="text-xs text-cyan-300 font-semibold mt-0.5">{pinModal.message}</p>
                )}
              </div>
            </div>

            {pinModal.mode === 'SETTINGS' ? (
              <div data-subzone="pin-settings" className="space-y-2.5">
                <div className="p-3 rounded-xl bg-slate-900/90 border border-cyan-500/20 flex items-center justify-between text-xs sm:text-sm">
                  <span className="text-slate-300 font-semibold">Estado bloqueo +18:</span>
                  <span className={`font-black ${parentalEnabled ? (parentalUnlocked ? 'text-cyan-300' : 'text-amber-300') : 'text-emerald-300'}`}>
                    {parentalEnabled ? (parentalUnlocked ? 'Desbloqueado (sesión)' : 'Activado con PIN') : 'Desactivado'}
                  </span>
                </div>
                <button
                  data-action="pin-toggle-enabled"
                  onClick={() => {
                    if (parentalEnabled) {
                      setPinModal({ mode: 'DISABLE_VERIFY', digits: '', error: '', message: `PIN actual por defecto: 0000` });
                    } else {
                      setParentalEnabled(true);
                      setParentalUnlocked(false);
                      setPinModal((prev) => ({ ...prev, message: 'Control parental activado.' }));
                    }
                  }}
                  className={`w-full py-2.5 px-4 rounded-xl font-black text-xs sm:text-sm transition ${
                    parentalEnabled
                      ? 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                      : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                  }`}
                >
                  {parentalEnabled ? '🔓 Desactivar bloqueo +18 (requiere PIN)' : '🔒 Activar bloqueo +18'}
                </button>
                <button
                  data-action="pin-change"
                  onClick={() => setPinModal({ mode: 'CHANGE_NEW', digits: '', error: '', message: 'Marca 4 dígitos para el nuevo PIN' })}
                  className="w-full py-2.5 px-4 rounded-xl bg-sky-500/20 hover:bg-sky-500/35 border border-sky-400/40 text-sky-200 font-bold text-xs sm:text-sm"
                >
                  🔑 Cambiar PIN (actual: {parentalPin})
                </button>
                {parentalEnabled && parentalUnlocked && (
                  <button
                    data-action="pin-relock"
                    onClick={() => {
                      setParentalUnlocked(false);
                      setPinModal((prev) => ({ ...prev, message: 'Sesión bloqueada nuevamente.' }));
                    }}
                    className="w-full py-2.5 px-4 rounded-xl bg-rose-600/30 hover:bg-rose-600/45 border border-rose-400/40 text-rose-200 font-bold text-xs sm:text-sm"
                  >
                    🔒 Bloquear contenido +18 ahora
                  </button>
                )}
                <button
                  data-action="pin-close"
                  onClick={() => { pendingAdultActionRef.current = null; setPinModal(null); }}
                  className="w-full py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs sm:text-sm"
                >
                  ✕ Cerrar (Volver)
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-center gap-3 py-2">
                  {[0, 1, 2, 3].map((i) => (
                    <div
                      key={i}
                      className={`w-11 h-12 rounded-xl border-2 flex items-center justify-center text-lg font-black ${
                        i < pinModal.digits.length
                          ? 'bg-sky-400/25 border-sky-400 text-white'
                          : 'bg-slate-900 border-slate-700 text-slate-500'
                      }`}
                    >
                      {i < pinModal.digits.length ? '●' : '○'}
                    </div>
                  ))}
                </div>
                {pinModal.error && (
                  <div className="text-center text-xs font-bold text-rose-400">{pinModal.error}</div>
                )}
                <div className="text-center text-[0.72rem] text-slate-400">
                  PIN predeterminado: <strong className="text-cyan-300">0000</strong>
                </div>
                <div data-subzone="pin-keypad" className="grid grid-cols-3 gap-2">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                    <button
                      key={d}
                      data-digit={d}
                      onClick={() => handlePinDigit(d)}
                      className="py-2.5 rounded-xl bg-slate-900 hover:bg-sky-500/30 border border-cyan-500/25 text-base font-black text-white"
                    >
                      {d}
                    </button>
                  ))}
                  <button
                    data-action="pin-back"
                    onClick={handlePinBackspace}
                    className="py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-sm font-black text-amber-300"
                  >
                    ⌫ Borrar
                  </button>
                  <button
                    data-digit="0"
                    onClick={() => handlePinDigit('0')}
                    className="py-2.5 rounded-xl bg-slate-900 hover:bg-sky-500/30 border border-cyan-500/25 text-base font-black text-white"
                  >
                    0
                  </button>
                  <button
                    data-action="pin-cancel"
                    onClick={() => { pendingAdultActionRef.current = null; setPinModal(null); }}
                    className="py-2.5 rounded-xl bg-rose-900/50 hover:bg-rose-800/60 border border-rose-500/40 text-sm font-bold text-rose-200"
                  >
                    ✕ Salir
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* BANNER O MODAL DE MENSAJE PERSONALIZADO / COMUNICADO GLOBAL */}
      {adminNotice && !dismissedNotice && adminNotice.style === 'MODAL' && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="max-w-lg w-full bg-[#0F1426] border border-violet-500/60 rounded-3xl p-6 shadow-2xl text-white space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <span className="text-2xl">📢</span>
                <h3 className="text-base sm:text-lg font-black text-violet-200">
                  Mensaje de Full Premium TvGo
                </h3>
              </div>
              <button
                onClick={() => setDismissedNotice(true)}
                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-xs font-bold"
              >
                ✕
              </button>
            </div>

            <p className="text-sm sm:text-base text-slate-100 leading-relaxed whitespace-pre-line">
              {adminNotice.text}
            </p>

            {adminNotice.showWhatsApp && (
              <div className="p-3.5 rounded-2xl bg-emerald-950/60 border border-emerald-500/40 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-emerald-200">
                  <span className="block font-bold uppercase text-[0.72rem] text-emerald-400">Soporte y Activaciones WhatsApp</span>
                  <span className="font-mono font-bold text-sm text-white">+56 9 7942 9123</span>
                  <span className="block text-[0.78rem] text-emerald-300/80 mt-0.5">Tu ID: {deviceId}</span>
                </div>
                <a
                  href={`https://wa.me/56979429123?text=${encodeURIComponent(`Hola! Vi el aviso en Full Premium TvGo. Mi pantalla es ${deviceId} (PIN ${devicePin})`)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold transition"
                >
                  💬 Abrir WhatsApp
                </a>
              </div>
            )}

            <div className="pt-1 flex justify-end">
              <button
                autoFocus
                onClick={() => setDismissedNotice(true)}
                className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white text-sm font-black shadow-lg transition"
              >
                Entendido
              </button>
            </div>
          </div>
        </div>
      )}

      {adminNotice && !dismissedNotice && adminNotice.style !== 'MODAL' && (
        <div className="bg-gradient-to-r from-violet-900 via-indigo-900 to-purple-900 border-b border-violet-500/50 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-white shadow-2xl animate-fade-in">
          <div className="flex items-center gap-3 max-w-4xl">
            <span className="text-xl animate-bounce">📢</span>
            <span className="font-semibold leading-relaxed">
              <strong className="text-violet-200 uppercase font-black mr-1">Mensaje Full Premium:</strong>
              {adminNotice.text}
            </span>
          </div>
          <div className="flex items-center gap-2 ml-auto">
            {adminNotice.showWhatsApp && (
              <a
                href={`https://wa.me/56979429123?text=${encodeURIComponent(`Hola! Vi el aviso en Full Premium TvGo. Mi pantalla es ${deviceId}`)}`}
                target="_blank"
                rel="noreferrer"
                className="px-2.5 py-1 rounded-full bg-emerald-600/90 hover:bg-emerald-500 text-white text-[0.78rem] font-bold whitespace-nowrap transition"
              >
                💬 WhatsApp +56 9 7942 9123
              </a>
            )}
            <button
              onClick={() => setDismissedNotice(true)}
              className="px-2.5 py-1 rounded-lg bg-black/40 hover:bg-black/60 text-slate-300 hover:text-white text-xs font-bold"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* CUERPO PRINCIPAL */}
      <main className={`flex-1 w-full ${isLiveTvShell ? 'relative min-h-0 overflow-y-auto md:overflow-hidden p-0' : 'max-w-[1850px] mx-auto p-2.5 sm:p-4'}`}>
        {!deviceAccess.allowed ? (
          <div className="min-h-[calc(100vh-64px)] flex items-center justify-center p-2">
            <div className="w-full max-w-xl bg-[#0A0D1A] border border-rose-500/40 rounded-3xl p-5 shadow-2xl space-y-3.5 text-center">
              <div className="flex items-center justify-center gap-3">
                <div className="w-10 h-10 bg-rose-600/20 border border-rose-500/40 rounded-xl flex items-center justify-center font-black text-lg text-rose-400">
                  🔒
                </div>
                <h2 className="text-xl font-black text-white">
                  {deviceAccess.status === 'BLOCKED_ADMIN' ? 'Pantalla Bloqueada' : 'Periodo de Prueba Finalizado'}
                </h2>
              </div>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                {deviceAccess.reason || 'Activa tu licencia anual (365 días) para continuar disfrutando de Full Premium TvGo.'}
              </p>

              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 rounded-2xl bg-slate-900/90 border border-slate-800 text-center space-y-0.5">
                  <span className="text-[0.72rem] font-extrabold uppercase text-slate-400">ID de esta Pantalla</span>
                  <div className="text-base font-mono font-black text-cyan-300 select-all tracking-wider">{deviceId}</div>
                </div>
                <div className="p-3 rounded-2xl bg-slate-900/90 border border-slate-800 text-center space-y-0.5">
                  <span className="text-[0.72rem] font-extrabold uppercase text-slate-400">Tu Clave PIN Fijo</span>
                  <div className="text-xl font-mono font-black text-emerald-400 tracking-widest">{devicePin}</div>
                </div>
              </div>

              <div className="p-3 rounded-2xl bg-slate-900/60 border border-slate-800 text-xs text-slate-300 space-y-0.5">
                <div>Ingresa a <strong className="text-cyan-300">app.fullpremiumtvcl.com/client.html</strong> con tu ID y PIN para activar tu año.</div>
                <div className="text-[0.78rem] text-slate-400">Soporte: WhatsApp <strong>+56979429123</strong> | <strong>activations@app.fullpremiumtvcl.com</strong></div>
              </div>

              <button
                autoFocus
                onClick={() => syncWithServer(true)}
                disabled={loading}
                className="w-full py-3 rounded-2xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 text-slate-950 font-black text-sm shadow-xl transition flex items-center justify-center gap-2"
              >
                <span>🔄</span> {loading ? loadingStatus : 'Verificar Activación'}
              </button>
            </div>
          </div>
        ) : !auth ? (
          <div className="min-h-[calc(100vh-64px)] flex items-center justify-center p-2">
            <div className="w-full max-w-xl bg-[#0A1326] border border-cyan-500/25 rounded-3xl p-5 shadow-2xl space-y-3.5">
              <div className="text-center space-y-1">
                <div className="flex items-center justify-center gap-2.5">
                  <div className="w-10 h-10 bg-gradient-to-tr from-cyan-500 to-indigo-600 rounded-xl flex items-center justify-center font-black text-base text-white shadow-lg shadow-cyan-500/25">
                    TV
                  </div>
                  <h2 className="text-xl font-black text-white">Full Premium TvGo</h2>
                </div>
                <p className="text-xs text-slate-300 max-w-md mx-auto">
                  Tu pantalla está lista. Carga tus listas remotamente sin digitar contraseñas en tu televisor.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 rounded-2xl bg-slate-950/70 border border-cyan-500/20 text-center space-y-0.5">
                  <span className="text-[0.72rem] font-extrabold uppercase text-slate-400">ID de esta Pantalla</span>
                  <div className="text-base font-mono font-black text-cyan-300 select-all tracking-wider">{deviceId}</div>
                </div>

                <div className="p-3 rounded-2xl bg-slate-950/70 border border-cyan-500/20 text-center space-y-0.5">
                  <span className="text-[0.72rem] font-extrabold uppercase text-slate-400">Tu Clave PIN Fijo</span>
                  <div className="text-xl font-mono font-black text-emerald-400 tracking-widest">{devicePin}</div>
                </div>
              </div>

              <div className="p-3 rounded-2xl bg-cyan-950/30 border border-cyan-500/25 text-xs text-slate-200 space-y-1">
                <div className="font-bold text-white flex items-center gap-1.5">
                  <span>📲</span> ¿Cómo cargar tus listas?
                </div>
                <ol className="list-decimal list-inside space-y-0.5 text-[0.78rem] text-slate-300">
                  <li>Entra desde tu celular a: <strong className="text-cyan-300">app.fullpremiumtvcl.com/client.html</strong></li>
                  <li>Digita tu <strong>ID</strong> y <strong>PIN</strong> fijo que ves arriba.</li>
                  <li>Guarda tu cuenta Xtream o enlace — entrará automáticamente o presiona el botón de abajo.</li>
                </ol>
              </div>

              <form
                action="/api/device/config"
                method="get"
                onSubmit={(e) => { e.preventDefault(); syncWithServer(true); }}
                toolname="sync_device_screen"
                tooldescription="Sincroniza y verifica el estado de activación y lista asignada de la pantalla actual de Full Premium TvGo."
              >
                <input type="hidden" name="deviceId" value={deviceId} />
                <button
                  autoFocus
                  type="submit"
                  disabled={loading}
                  className="w-full py-3 rounded-2xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 text-slate-950 font-black text-sm shadow-xl transition flex items-center justify-center gap-2"
                >
                  <span>🔄</span> {loading ? loadingStatus : 'Sincronizar y Entrar'}
                </button>
              </form>

              <div className="text-center text-[0.72rem] text-slate-400 space-y-1.5">
                <div>
                  Soporte: WhatsApp <strong className="text-slate-200">+56979429123</strong> | <strong className="text-slate-200">activaciones@app.fullpremiumtvcl.com</strong>
                </div>
                <nav aria-label="Información legal y de contacto" className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[0.68rem]">
                  <a href="/about" className="text-cyan-300 hover:underline">Acerca de</a>
                  <a href="/contact" className="text-cyan-300 hover:underline">Contacto</a>
                  <a href="/terms" className="text-cyan-300 hover:underline">Términos</a>
                  <a href="/privacy" className="text-cyan-300 hover:underline">Privacidad</a>
                  <a href="/client.html" className="text-cyan-300 hover:underline">Portal</a>
                </nav>
              </div>
            </div>
          </div>
        ) : viewMode === 'HOME' ? (
          /* PANTALLA PRINCIPAL / HOME LAUNCHER ESTILO SMART TV (IMAGEN 1) */
          <div className="h-full min-h-0 md:absolute md:top-0 md:right-0 md:bottom-0 md:left-0 flex flex-col justify-between bg-[radial-gradient(ellipse_at_top,_#0D2D6B_0%,_#071940_50%,_#030A1C_100%)] text-white px-5 sm:px-8 py-4 select-none overflow-y-auto md:overflow-hidden">
            {/* BARRA SUPERIOR HOME */}
            <div data-zone="home-top" className="flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-cyan-400 via-sky-500 to-indigo-600 flex items-center justify-center font-black text-slate-950 text-sm shadow-lg shadow-cyan-500/30 shrink-0">
                  ▶
                </div>
                <div className="leading-tight">
                  <div className="flex items-center gap-1.5">
                    <h1 className="text-base sm:text-lg font-black tracking-tight text-white whitespace-nowrap">
                      TVGO<span className="text-cyan-300 font-semibold">PLAY</span>
                    </h1>
                    <span className="px-1.5 py-0.5 rounded bg-cyan-400/20 border border-cyan-300/40 text-[0.65rem] font-mono font-black text-cyan-200">
                      v{APP_VERSION}
                    </span>
                  </div>
                  <div className="text-[0.68rem] text-cyan-200/80 font-mono">{deviceId}</div>
                </div>
              </div>

              <div className="flex items-center gap-3 sm:gap-5 text-xs sm:text-sm">
                <div className="hidden sm:flex items-center gap-2.5 font-semibold text-slate-100">
                  <span className="font-mono font-bold">{clockText.time}</span>
                  <span className="text-cyan-200/90 capitalize">{clockText.date}</span>
                </div>
                <button
                  onClick={() => { setMasterQuery(''); setMasterSearchOpen(true); }}
                  className="px-3 py-1.5 rounded-xl bg-slate-900/70 hover:bg-slate-800/80 border border-cyan-400/35 text-white font-bold text-xs sm:text-sm flex items-center gap-2 transition"
                >
                  <span>🔍</span> Búsqueda maestra
                </button>
                <button
                  data-action="open-parental"
                  onClick={() => setPinModal({ mode: 'SETTINGS', digits: '', error: '', message: '' })}
                  className={`px-3 py-1.5 rounded-xl border font-bold text-xs sm:text-sm flex items-center gap-1.5 transition ${
                    isLockedAdult
                      ? 'bg-amber-500/20 border-amber-400/45 text-amber-200'
                      : 'bg-emerald-500/20 border-emerald-400/45 text-emerald-200'
                  }`}
                >
                  <span>{isLockedAdult ? '🔒' : '🔓'}</span> Parental
                </button>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  onClick={() => window.location.replace('/?_v=' + Date.now())}
                  title="Actualizar aplicación"
                  className="w-9 h-9 rounded-xl bg-slate-900/70 hover:bg-slate-800/80 border border-cyan-400/30 text-white flex items-center justify-center text-sm transition"
                >
                  🔄
                </button>
                {!isSmartTv && (
                  <a
                    href="/client.html"
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Portal de cliente"
                    className="px-3 h-9 rounded-xl bg-slate-900/70 hover:bg-slate-800/80 border border-cyan-400/30 text-white flex items-center justify-center text-xs font-bold transition"
                  >
                    📱 Portal
                  </a>
                )}
                <button
                  onClick={() => setAuth(false)}
                  title="Cerrar sesión"
                  className="px-3 h-9 rounded-xl bg-rose-600/35 hover:bg-rose-600/55 border border-rose-400/45 text-xs font-bold text-white transition"
                >
                  Salir
                </button>
              </div>
            </div>

            {/* 3 TARJETAS PRINCIPALES: TV EN VIVO · CINE · SERIES */}
            <div className="flex-1 min-h-0 flex flex-col items-center justify-center gap-5 py-2">
              <div data-zone="home-cards" className="grid grid-cols-1 sm:grid-cols-3 gap-4 sm:gap-6 w-full max-w-5xl">
                {[
                  {
                    key: 'LIVE',
                    title: 'TV EN VIVO',
                    subtitle: 'ON LINE',
                    count: `${liveCatalog.length} canales`,
                    grad: 'from-sky-500 via-blue-700 to-[#081A42]',
                    glow: 'shadow-sky-500/30'
                  },
                  {
                    key: 'MOVIES',
                    title: 'CINE',
                    subtitle: 'ESTRENOS FullHD 4K',
                    count: `${moviesCatalog.length} títulos`,
                    grad: 'from-cyan-500 via-blue-800 to-[#081A42]',
                    glow: 'shadow-cyan-500/30'
                  },
                  {
                    key: 'SERIES',
                    title: 'SERIES',
                    subtitle: 'TEMPORADAS Y CAPÍTULOS',
                    count: `${seriesCatalog.length} series`,
                    grad: 'from-indigo-500 via-blue-800 to-[#081A42]',
                    glow: 'shadow-indigo-500/30'
                  }
                ].map((card, idx) => (
                  <button
                    key={card.key}
                    autoFocus={idx === 0}
                    onClick={() => handleTabChange(card.key)}
                    className={`group relative rounded-2xl bg-gradient-to-b ${card.grad} border-2 border-cyan-300/35 hover:border-white focus:border-white shadow-2xl ${card.glow} overflow-hidden flex flex-col justify-between transition transform hover:scale-[1.03] focus:scale-[1.04]`}
                  >
                    <div className="px-4 pt-5 pb-4 flex flex-col items-center justify-center text-center relative">
                      <div className="w-24 h-24 sm:w-28 sm:h-28 rounded-3xl rotate-45 bg-gradient-to-tr from-white/25 to-white/5 border border-white/35 shadow-inner flex items-center justify-center mb-3 group-hover:scale-105 transition">
                        <div className="-rotate-45 flex flex-col items-center justify-center px-2">
                          <span className="text-base sm:text-xl font-black tracking-tight text-white drop-shadow leading-tight">
                            {card.title}
                          </span>
                        </div>
                      </div>
                      <span className="text-[0.7rem] sm:text-xs font-extrabold tracking-wider text-cyan-100 uppercase drop-shadow">
                        {card.subtitle}
                      </span>
                      <span className="mt-1 text-[0.68rem] font-mono font-bold px-2.5 py-0.5 rounded-full bg-[#040B1A]/70 text-white border border-white/15">
                        {card.count}
                      </span>
                    </div>
                    <div className="w-full bg-[#050E22]/90 px-3 py-2 flex items-center justify-between text-[0.7rem] text-slate-100 border-t border-white/15">
                      <span className="truncate">actualización: {minsSinceUpdate} min</span>
                      <span
                        role="button"
                        tabIndex={-1}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          const saved = getSavedPlaylistLocal();
                          if (saved) connectWithPlaylist(saved);
                        }}
                        className="w-6 h-6 rounded-md bg-cyan-400 text-slate-950 font-black flex items-center justify-center text-xs hover:bg-cyan-300"
                        title="Sincronizar catálogo"
                      >
                        🔄
                      </span>
                    </div>
                  </button>
                ))}
              </div>

              {/* BOTONES SECUNDARIOS DE ALTO CONTRASTE: FAVORITOS + HISTORIAL */}
              <div data-zone="home-actions" className="mt-8 sm:mt-10 grid grid-cols-2 gap-4 sm:gap-6 w-full max-w-3xl shrink-0">
                <button
                  onClick={() => {
                    setHomePanelTab(allFavoritesItems.length === 0 && continueWatchingItems.length > 0 ? 'RESUME' : 'ALL');
                    setHomePanel('FAVORITES');
                  }}
                  className="py-3 px-5 rounded-xl bg-[#0B2246] hover:bg-[#133468] text-white font-extrabold text-xs sm:text-sm shadow-xl border-2 border-cyan-400/50 focus:border-cyan-300 flex items-center justify-center gap-2.5 transition"
                >
                  <span className="text-amber-400 text-base">⭐</span>
                  <span className="tracking-wide uppercase">
                    Favoritos ({allFavoritesItems.length}){continueWatchingItems.length > 0 ? ` · ▶ ${continueWatchingItems.length}` : ''}
                  </span>
                </button>
                <button
                  onClick={() => setHomePanel('HISTORY')}
                  className="py-3 px-5 rounded-xl bg-[#0B2246] hover:bg-[#133468] text-white font-extrabold text-xs sm:text-sm shadow-xl border-2 border-cyan-400/50 focus:border-cyan-300 flex items-center justify-center gap-2.5 transition"
                >
                  <span className="text-cyan-300 text-base">🕘</span>
                  <span className="tracking-wide uppercase">Historial ({watchHistory.length})</span>
                </button>
              </div>
            </div>

            {/* PIE HOME: EXPIRACIÓN Y CONECTADO */}
            <div className="flex items-center justify-between text-xs sm:text-sm font-semibold text-cyan-100/90 pt-2 border-t border-white/10 shrink-0">
              <div>
                <span className="uppercase font-black text-white">EXPIRACIÓN:</span>{' '}
                <span>{accountInfo.expDate || (deviceAccess.expiresAt ? new Date(deviceAccess.expiresAt).toLocaleDateString('es-CL', { month: 'long', day: 'numeric', year: 'numeric' }) : 'Activa')}</span>
              </div>
              <div>
                <span className="text-cyan-200/80">Conectado:</span>{' '}
                <strong className="text-white">{accountInfo.username || deviceId}</strong>
              </div>
            </div>

            {/* MODAL BÚSQUEDA MAESTRA */}
            {masterSearchOpen && (
              <div className="fixed inset-0 z-[120] bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
                <div className="w-full max-w-3xl max-h-[85vh] bg-[#07152B] border border-cyan-400/40 rounded-2xl p-4 flex flex-col gap-3 shadow-2xl">
                  <div className="flex items-center gap-2">
                    <input
                      autoFocus
                      type="text"
                      value={masterQuery}
                      onChange={(e) => setMasterQuery(e.target.value)}
                      placeholder="Buscar canales, películas o series..."
                      className="flex-1 px-3.5 py-2.5 rounded-xl bg-[#0B2246] border border-cyan-400/40 text-sm text-white placeholder-slate-400 focus:outline-none"
                    />
                    <button
                      onClick={() => setMasterSearchOpen(false)}
                      className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-white"
                    >
                      Cerrar (ESC)
                    </button>
                  </div>
                  <div className="flex-1 min-h-0 overflow-y-auto space-y-4 pr-1">
                    {masterQuery.trim().length < 2 ? (
                      <div className="py-10 text-center text-xs text-slate-400">
                        Escribe al menos 2 letras para buscar en TV en Vivo, Cine y Series.
                      </div>
                    ) : (
                      <>
                        {[
                          { label: '📺 TV EN VIVO', items: masterSearchResults.live },
                          { label: '🍿 CINE', items: masterSearchResults.movies },
                          { label: '📂 SERIES', items: masterSearchResults.series }
                        ].map((grp) => grp.items.length > 0 && (
                          <div key={grp.label} className="space-y-1.5">
                            <div className="text-xs font-black text-cyan-300">{grp.label} ({grp.items.length})</div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                              {grp.items.map((it) => (
                                <button
                                  key={it.id}
                                  onClick={() => handleOpenQuickItem(it)}
                                  className="px-3 py-2 rounded-xl bg-slate-900/90 hover:bg-cyan-500/20 text-left text-xs font-bold text-white flex items-center justify-between gap-2"
                                >
                                  <span className="truncate">{it.title}</span>
                                  <span className="text-[0.72rem] text-cyan-300 shrink-0">{it.categoryName}</span>
                                </button>
                              ))}
                            </div>
                          </div>
                        ))}
                        {masterSearchResults.live.length === 0 && masterSearchResults.movies.length === 0 && masterSearchResults.series.length === 0 && (
                          <div className="py-10 text-center text-xs text-slate-400">
                            Sin coincidencias para "{masterQuery}".
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* MODAL FAVORITOS (CON REANUDAR) / HISTORIAL DESDE HOME */}
            {homePanel && (
              <div className="fixed inset-0 z-[120] bg-black/85 backdrop-blur-md flex items-center justify-center p-4">
                <div
                  data-zone="home-panel"
                  className="w-full max-w-4xl max-h-[85vh] bg-[#07152B] border border-cyan-400/40 rounded-2xl p-4 sm:p-5 flex flex-col gap-3 shadow-2xl"
                >
                  <div data-subzone="home-panel-header" className="flex items-center justify-between gap-3 shrink-0">
                    <h3 className="text-base sm:text-lg font-black text-white">
                      {homePanel === 'FAVORITES'
                        ? `⭐ Favoritos y Continuar Viendo`
                        : `🕘 Historial reciente (${watchHistory.length})`}
                    </h3>
                    <button
                      onClick={() => setHomePanel(null)}
                      className="px-4 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs sm:text-sm font-bold text-white"
                    >
                      Cerrar (Volver)
                    </button>
                  </div>

                  {homePanel === 'FAVORITES' && (
                    <div data-subzone="home-panel-tabs" className="flex items-center gap-2 border-b border-cyan-500/20 pb-2.5 shrink-0">
                      <button
                        data-active={homePanelTab === 'ALL' ? 'true' : 'false'}
                        onClick={() => setHomePanelTab('ALL')}
                        className={`px-3.5 py-2 rounded-xl text-xs sm:text-sm font-black transition ${
                          homePanelTab === 'ALL'
                            ? 'bg-sky-400 text-slate-950 shadow-lg'
                            : 'bg-slate-900/90 text-slate-200 hover:bg-white/10'
                        }`}
                      >
                        ⭐ Favoritos ({allFavoritesItems.length})
                      </button>
                      <button
                        data-active={homePanelTab === 'RESUME' ? 'true' : 'false'}
                        onClick={() => setHomePanelTab('RESUME')}
                        className={`px-3.5 py-2 rounded-xl text-xs sm:text-sm font-black transition ${
                          homePanelTab === 'RESUME'
                            ? 'bg-amber-400 text-slate-950 shadow-lg'
                            : 'bg-slate-900/90 text-slate-200 hover:bg-white/10'
                        }`}
                      >
                        ▶ Continuar viendo ({continueWatchingItems.length})
                      </button>
                    </div>
                  )}

                  <div data-subzone="home-panel-list" className="flex-1 min-h-0 overflow-y-auto space-y-3 pr-1">
                    {homePanel === 'FAVORITES' && homePanelTab === 'RESUME' ? (
                      continueWatchingItems.length === 0 ? (
                        <div className="py-10 text-center text-xs sm:text-sm text-slate-400">
                          Todavía no tienes películas o series pausadas a medias. Reproduce una película o capítulo al menos 10 segundos para poder reanudarlo aquí.
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {continueWatchingItems.map((it) => {
                            const pct = it.durationSec > 0 ? Math.min(100, Math.round((it.timeSec / it.durationSec) * 100)) : 25;
                            return (
                              <div
                                key={`resume-${it.id}`}
                                className="p-3 rounded-xl bg-slate-900/95 border border-cyan-500/25 flex flex-col gap-2"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0 flex-1">
                                    <div className="text-xs sm:text-sm font-black text-white truncate">
                                      {it.seriesTitle ? `${it.seriesTitle}` : it.title}
                                    </div>
                                    <div className="text-[0.72rem] text-cyan-300 font-semibold truncate mt-0.5">
                                      {it.seasonNum
                                        ? `T${it.seasonNum}:E${it.episodeNum} · ${it.shortTitle || it.title}`
                                        : (it.categoryName || 'Película')}
                                    </div>
                                  </div>
                                  <span className="text-[0.68rem] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 font-bold shrink-0">
                                    {formatDuration(it.timeSec)}{it.durationSec > 0 ? ` / ${formatDuration(it.durationSec)}` : ''}
                                  </span>
                                </div>
                                <div className="w-full h-1.5 bg-white/15 rounded-full overflow-hidden">
                                  <div className="h-full bg-amber-400 rounded-full" style={{ width: `${pct}%` }} />
                                </div>
                                <div className="flex items-center gap-2 pt-0.5">
                                  <button
                                    data-action="resume-item"
                                    onClick={() => handleResumeItem(it, false)}
                                    className="flex-1 py-1.5 px-3 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 font-black text-xs flex items-center justify-center gap-1.5"
                                  >
                                    ▶ Reanudar en {formatDuration(it.timeSec)}
                                  </button>
                                  <button
                                    data-action="restart-item"
                                    onClick={() => handleResumeItem(it, true)}
                                    className="py-1.5 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 font-bold text-xs shrink-0"
                                  >
                                    ↺ Inicio
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )
                    ) : homePanel === 'FAVORITES' ? (
                      <>
                        {continueWatchingItems.length > 0 && (
                          <div className="space-y-2 pb-2 border-b border-cyan-500/20">
                            <div className="text-xs font-black uppercase tracking-wider text-amber-300 flex items-center justify-between">
                              <span>▶ Reanudar donde lo dejaste</span>
                              <span className="text-[0.72rem] text-cyan-300 font-semibold">{continueWatchingItems.length} disponibles</span>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              {continueWatchingItems.slice(0, 4).map((it) => {
                                const pct = it.durationSec > 0 ? Math.min(100, Math.round((it.timeSec / it.durationSec) * 100)) : 25;
                                return (
                                  <button
                                    key={`quick-resume-${it.id}`}
                                    data-action="resume-item"
                                    onClick={() => handleResumeItem(it, false)}
                                    className="px-3 py-2.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/40 text-left flex flex-col gap-1.5"
                                  >
                                    <div className="flex items-center justify-between gap-2 w-full">
                                      <span className="text-xs font-black text-white truncate">
                                        {it.seriesTitle ? `${it.seriesTitle} (T${it.seasonNum}:E${it.episodeNum})` : it.title}
                                      </span>
                                      <span className="text-[0.72rem] font-black text-amber-300 shrink-0">
                                        ▶ {formatDuration(it.timeSec)}
                                      </span>
                                    </div>
                                    <div className="w-full h-1 bg-white/15 rounded-full overflow-hidden">
                                      <div className="h-full bg-amber-400 rounded-full" style={{ width: `${pct}%` }} />
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                        {allFavoritesItems.length === 0 ? (
                          <div className="py-8 text-center text-xs sm:text-sm text-slate-400">
                            Aún no has guardado favoritos. Marca ☆ en cualquier canal, película o serie (o usa la pestaña ▶ Continuar viendo).
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {allFavoritesItems.map((it) => {
                              const prog = resumeMap[it.id];
                              const hasProg = Boolean(prog && prog.timeSec >= 10 && it.type !== 'LIVE');
                              const pct = hasProg && prog.durationSec > 0 ? Math.min(100, Math.round((prog.timeSec / prog.durationSec) * 100)) : 25;
                              return (
                                <button
                                  key={`${it.id}-fav`}
                                  onClick={() => handleOpenQuickItem(it)}
                                  className="px-3 py-2.5 rounded-xl bg-slate-900/90 hover:bg-cyan-500/20 text-left text-xs font-bold text-white flex flex-col gap-1.5 border border-slate-800"
                                >
                                  <div className="flex items-center justify-between gap-2 w-full">
                                    <span className="truncate">{it.title}</span>
                                    <span className="text-[0.72rem] px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 shrink-0">
                                      {it.type === 'LIVE' ? 'TV' : it.type === 'MOVIE' ? 'Cine' : 'Serie'}
                                    </span>
                                  </div>
                                  {hasProg && (
                                    <>
                                      <div className="text-[0.7rem] font-black text-amber-300 truncate">
                                        ▶ Reanudar {prog.seasonNum ? `T${prog.seasonNum}:E${prog.episodeNum} · ` : ''}{formatDuration(prog.timeSec)}
                                      </div>
                                      <div className="w-full h-1 bg-white/15 rounded-full overflow-hidden">
                                        <div className="h-full bg-amber-400 rounded-full" style={{ width: `${pct}%` }} />
                                      </div>
                                    </>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </>
                    ) : watchHistory.length === 0 ? (
                      <div className="py-10 text-center text-xs sm:text-sm text-slate-400">
                        Aún no has reproducido canales, películas o capítulos.
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {watchHistory.map((it) => {
                          const prog = resumeMap[it.id];
                          const hasProg = Boolean(prog && prog.timeSec >= 10 && it.type !== 'LIVE');
                          return (
                            <button
                              key={`${it.id}-${it.playedAt || ''}`}
                              onClick={() => handleOpenQuickItem(it)}
                              className="px-3 py-2.5 rounded-xl bg-slate-900/90 hover:bg-cyan-500/20 text-left text-xs font-bold text-white flex items-center justify-between gap-2 border border-slate-800"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="truncate">{it.title}</div>
                                {hasProg && (
                                  <div className="text-[0.68rem] font-black text-amber-300 mt-0.5">
                                    ▶ Reanudar {formatDuration(prog.timeSec)}
                                  </div>
                                )}
                              </div>
                              <span className="text-[0.72rem] px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 shrink-0">
                                {it.type === 'LIVE' ? 'TV' : it.type === 'MOVIE' ? 'Cine' : 'Serie'}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : activeTab === 'LIVE' ? (
          /* REPRODUCTOR DE TV EN VIVO — ESTILO GUÍA SMART TV 3 COLUMNAS FIJAS (ALTURA CONTROLADA PARA SCROLL INTERNO EN CHROMIUM 69) */
          <div className="flex flex-col md:flex-row md:absolute md:top-0 md:right-0 md:bottom-0 md:left-0 min-h-0 overflow-y-auto md:overflow-hidden bg-gradient-to-br from-[#07152B] via-[#091D3A] to-[#0B2A52]">
            {/* COLUMNA 1: CATEGORÍAS (25%) */}
            <aside
              data-zone="categories"
              className="w-full md:w-1/4 h-[32vh] md:h-full min-h-0 overflow-hidden flex flex-col bg-[#051022] border-b md:border-b-0 md:border-r border-cyan-500/20 shrink-0"
            >
              <div className="p-2 border-b border-cyan-500/20 shrink-0">
                {isSmartTv && !catSearchOpen ? (
                  <button
                    type="button"
                    data-role="search-btn"
                    onClick={() => setCatSearchOpen(true)}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg bg-[#0A1D38] border border-cyan-500/25 text-xs text-slate-300 hover:border-cyan-400 focus:bg-sky-500/35 focus:text-white truncate"
                  >
                    {catSearch ? `🔍 "${catSearch}" (OK editar)` : '🔍 Buscar en categorías'}
                  </button>
                ) : (
                  <input
                    autoFocus={isSmartTv && catSearchOpen}
                    type="text"
                    placeholder="🔍 Buscar en categorías"
                    value={catSearch}
                    onChange={e => setCatSearch(e.target.value)}
                    onBlur={() => { if (isSmartTv) setCatSearchOpen(false); }}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[#0A1D38] border border-cyan-500/25 text-xs text-white placeholder-slate-400 focus:outline-none focus:border-cyan-400"
                  />
                )}
              </div>
              <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-800/40">
                <button
                  data-active={selectedCategory === 'FAVORITES' ? 'true' : 'false'}
                  onClick={() => handleCategoryClick('FAVORITES')}
                  className={`w-full text-left px-3 py-2 text-xs font-bold transition flex items-center justify-between gap-2 ${
                    selectedCategory === 'FAVORITES'
                      ? 'bg-gradient-to-r from-cyan-400 to-sky-500 text-slate-950 font-black'
                      : 'bg-transparent text-slate-100 hover:bg-cyan-500/20 hover:text-white focus:bg-sky-500/35 focus:text-white'
                  }`}
                >
                  <span className="truncate">⭐ FAVORITOS</span>
                  <span className="text-[0.7rem] font-mono shrink-0 opacity-90">{currentTabFavorites.length}</span>
                </button>
                <button
                  data-active={selectedCategory === 'ALL' ? 'true' : 'false'}
                  onClick={() => handleCategoryClick('ALL')}
                  className={`w-full text-left px-3 py-2 text-xs font-bold transition flex items-center justify-between gap-2 ${
                    selectedCategory === 'ALL'
                      ? 'bg-gradient-to-r from-cyan-400 to-sky-500 text-slate-950 font-black'
                      : 'bg-transparent text-slate-100 hover:bg-cyan-500/20 hover:text-white focus:bg-sky-500/35 focus:text-white'
                  }`}
                >
                  <span className="truncate">🌐 TODOS LOS CANALES</span>
                  <span className="text-[0.7rem] font-mono shrink-0 opacity-90">{currentCatalog.length}</span>
                </button>
                {filteredCategories.map(cat => {
                  const cid = String(cat.category_id);
                  const isCatActive = selectedCategory === cid;
                  const count = categoryCounts[cid] || 0;
                  return (
                    <button
                      key={cat.category_id}
                      data-active={isCatActive ? 'true' : 'false'}
                      onClick={() => handleCategoryClick(cid)}
                      className={`w-full text-left px-3 py-2 text-xs font-semibold transition flex items-center justify-between gap-2 ${
                        isCatActive
                          ? 'bg-gradient-to-r from-cyan-400 to-sky-500 text-slate-950 font-black'
                          : 'bg-transparent text-slate-100 hover:bg-cyan-500/20 hover:text-white focus:bg-sky-500/35 focus:text-white'
                      }`}
                    >
                      <span className="truncate">
                        {isLockedAdult && isAdultText(cat.category_name) ? `🔒 ${cat.category_name}` : cat.category_name}
                      </span>
                      <span className="text-[0.7rem] font-mono shrink-0 opacity-85">{count}</span>
                    </button>
                  );
                })}
              </div>
            </aside>

            {/* COLUMNA 2: CANALES (33%) */}
            <section
              data-zone="channels"
              className="w-full md:w-1/3 h-[45vh] md:h-full min-h-0 overflow-hidden flex flex-col bg-[#081930] border-b md:border-b-0 md:border-r border-cyan-500/20 shrink-0"
            >
              <div className="p-2 border-b border-cyan-500/20 shrink-0">
                {isSmartTv && !itemSearchOpen ? (
                  <button
                    type="button"
                    data-role="search-btn"
                    onClick={() => setItemSearchOpen(true)}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg bg-[#0A1D38] border border-cyan-500/25 text-xs text-slate-300 hover:border-cyan-400 focus:bg-sky-500/35 focus:text-white truncate"
                  >
                    {search ? `🔍 "${search}" (OK editar)` : '🔍 Buscar canal...'}
                  </button>
                ) : (
                  <input
                    autoFocus={isSmartTv && itemSearchOpen}
                    type="text"
                    placeholder="🔍 Buscar canal..."
                    value={search}
                    onChange={e => { setSearch(e.target.value); setVisibleLimit(120); }}
                    onBlur={() => { if (isSmartTv) setItemSearchOpen(false); }}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[#0A1D38] border border-cyan-500/25 text-xs text-white placeholder-slate-400 focus:outline-none focus:border-cyan-400"
                  />
                )}
              </div>
              <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-800/50">
                {visibleItems.map((item, idx) => {
                  const isFav = favorites.includes(item.id);
                  const isSelected = activeItem?.id === item.id;
                  return (
                    <button
                      type="button"
                      key={item.id}
                      id={`item-${idx}`}
                      data-active={isSelected ? 'true' : 'false'}
                      onClick={() => {
                        setFocusedIndex(idx);
                        if (isSelected) {
                          triggerVideoFullscreen();
                        } else {
                          handleSelectItem(item);
                        }
                      }}
                      className={`w-full text-left px-2.5 py-2 cursor-pointer transition flex items-center justify-between gap-2.5 ${
                        isSelected
                          ? 'bg-gradient-to-r from-cyan-400 to-sky-500 text-slate-950 font-black shadow-md'
                          : 'bg-transparent hover:bg-cyan-500/15 focus:bg-sky-500/35 focus:text-white text-slate-100'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <div className="w-8 h-8 rounded-lg bg-slate-950/90 p-0.5 flex items-center justify-center shrink-0 border border-slate-700/60">
                          {item.logo ? (
                            <img src={item.logo} alt="" className="w-full h-full object-contain" loading="lazy" onError={e => { e.target.style.display = 'none'; }} />
                          ) : (
                            <span className="text-[0.62rem] font-black text-cyan-400">TV</span>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-bold truncate leading-tight">{item.title}</div>
                          <div className={`text-[0.68rem] truncate ${isSelected ? 'text-slate-900 font-semibold' : 'text-slate-400'}`}>
                            {isSelected ? '▶ En reproducción · OK para pantalla completa' : item.categoryName}
                          </div>
                        </div>
                      </div>
                      {isFav && (
                        <span className="text-xs shrink-0" title="Favorito">⭐</span>
                      )}
                    </button>
                  );
                })}
                {visibleItems.length < filteredItems.length && (
                  <button
                    onClick={() => setVisibleLimit(prev => prev + 120)}
                    className="w-full py-2.5 text-center text-xs font-bold text-cyan-300 bg-[#0A1D38] hover:bg-cyan-500/20"
                  >
                    Cargar más canales ({filteredItems.length - visibleItems.length} restantes)...
                  </button>
                )}
              </div>
            </section>

            {/* COLUMNA 3: REPRODUCTOR PREVIEW + INFO DEL CANAL (42%) */}
            <section
              data-zone="player"
              className="w-full md:flex-1 md:h-full min-h-0 flex flex-col p-3 gap-3 bg-gradient-to-b from-[#0A2246]/70 to-[#061326]/90 overflow-y-auto"
            >
              <VideoPlayer
                item={activeItem}
                isLiveMode={true}
                isSmartTv={isSmartTv}
                deviceId={deviceId}
                isFullscreen={isPlayerFullscreen}
                onEnterFullscreen={enterFullscreen}
                onExitFullscreen={exitFullscreen}
                isFavorite={activeItem ? favorites.includes(activeItem.id) : false}
                onToggleFavorite={activeItem ? () => toggleFavorite(activeItem.id) : null}
                liveCategories={categories.LIVE}
                liveCatalog={liveCatalog}
                liveCategoryCounts={liveCategoryCounts}
                watchHistory={watchHistory}
                favorites={favorites}
                onSelectChannel={(ch) => {
                  setActiveItem(ch);
                  recordHistory(ch);
                }}
                onZapChannel={handleZapLiveChannel}
                liveEpg={liveEpg}
                isLockedAdult={isLockedAdult}
                onRequestParentalUnlock={requireParentalUnlock}
              />

              {activeItem ? (
                <div className="p-3 rounded-2xl bg-[#07152B]/90 border border-cyan-500/25 space-y-2.5 shadow-xl">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="px-1.5 py-0.5 rounded bg-rose-600 text-[0.65rem] font-black uppercase text-white tracking-wider">EN VIVO</span>
                        <span className="text-[0.78rem] text-cyan-300 font-semibold truncate">{activeItem.categoryName}</span>
                      </div>
                      <h3 className="text-sm font-black text-white truncate mt-1">{activeItem.title}</h3>
                    </div>
                  </div>

                  {/* GUÍA EPG EN VIVO */}
                  <div data-role="epg-box" className="p-2.5 rounded-xl bg-slate-950/70 border border-cyan-500/20 space-y-1.5">
                    {liveEpg.loading ? (
                      <div className="text-[0.72rem] text-cyan-300 font-semibold">Cargando guía de programación (EPG)...</div>
                    ) : liveEpg.now ? (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-black text-white truncate">📺 Ahora: {liveEpg.now.title}</span>
                          {(liveEpg.now.startLabel || liveEpg.now.endLabel) && (
                            <span className="text-[0.7rem] font-mono text-cyan-300 shrink-0">
                              {liveEpg.now.startLabel}–{liveEpg.now.endLabel}
                            </span>
                          )}
                        </div>
                        <div className="w-full h-1 bg-white/15 rounded-full overflow-hidden">
                          <div className="h-full bg-cyan-400 rounded-full" style={{ width: `${liveEpg.now.progressPct || 15}%` }} />
                        </div>
                        {liveEpg.next && (
                          <div className="text-[0.72rem] text-slate-300 truncate">
                            ⏭ Siguiente: {liveEpg.next.title}{liveEpg.next.startLabel ? ` (${liveEpg.next.startLabel})` : ''}
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="text-[0.72rem] text-slate-400">Guía EPG no disponible para este canal</div>
                    )}
                  </div>

                  <div data-subzone="player-actions" className="flex items-center gap-2 pt-1">
                    <button
                      onClick={triggerVideoFullscreen}
                      className="flex-1 py-2 px-3 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 text-slate-950 font-black text-xs shadow-lg transition flex items-center justify-center gap-1.5"
                    >
                      <span>⛶</span> Pantalla Completa
                    </button>
                    <button
                      onClick={(e) => toggleFavorite(activeItem.id, e)}
                      className="py-2 px-3 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-cyan-500/30 text-white text-xs font-bold transition whitespace-nowrap"
                    >
                      {favorites.includes(activeItem.id) ? '⭐ Guardado' : '☆ Favorito'}
                    </button>
                  </div>

                  <div className="text-[0.72rem] text-slate-400 pt-1 border-t border-slate-800/80 flex flex-wrap gap-x-3 gap-y-1">
                    <span><strong className="text-cyan-300">◀ ▶</strong> Cambiar columna</span>
                    <span><strong className="text-cyan-300">OK ×2</strong> Pantalla completa</span>
                    <span><strong className="text-cyan-300">CH +/−</strong> Siguiente canal</span>
                  </div>
                </div>
              ) : (
                <div className="p-4 rounded-2xl bg-[#07152B]/70 border border-cyan-500/20 text-center text-xs text-slate-300">
                  Selecciona un canal de la lista para iniciar la reproducción.
                </div>
              )}
            </section>
          </div>
        ) : (
          /* CINE Y SERIES — BLOQUES INDEPENDIENTES POR SECCIÓN (key={activeTab}) */
          <div key={`tab-${activeTab}`} className="flex flex-col md:flex-row md:absolute md:top-0 md:right-0 md:bottom-0 md:left-0 min-h-0 overflow-y-auto md:overflow-hidden bg-gradient-to-br from-[#07152B] via-[#091D3A] to-[#0B2A52]">
            {/* COLUMNA 1: GÉNEROS CINE / SERIES (25%) */}
            <aside
              data-zone="categories"
              className="w-full md:w-1/4 h-[32vh] md:h-full min-h-0 overflow-hidden flex flex-col bg-[#051022] border-b md:border-b-0 md:border-r border-cyan-500/20 shrink-0"
            >
              <div className="p-2 border-b border-cyan-500/20 shrink-0">
                {isSmartTv && !catSearchOpen ? (
                  <button
                    type="button"
                    data-role="search-btn"
                    onClick={() => setCatSearchOpen(true)}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg bg-[#0A1D38] border border-cyan-500/25 text-xs text-slate-300 hover:border-cyan-400 focus:bg-sky-500/35 focus:text-white truncate"
                  >
                    {catSearch ? `🔍 "${catSearch}" (OK editar)` : (activeTab === 'MOVIES' ? '🔍 Buscar género cine...' : '🔍 Buscar género series...')}
                  </button>
                ) : (
                  <input
                    autoFocus={isSmartTv && catSearchOpen}
                    type="text"
                    placeholder={activeTab === 'MOVIES' ? '🔍 Buscar género cine...' : '🔍 Buscar género series...'}
                    value={catSearch}
                    onChange={e => setCatSearch(e.target.value)}
                    onBlur={() => { if (isSmartTv) setCatSearchOpen(false); }}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[#0A1D38] border border-cyan-500/25 text-xs text-white placeholder-slate-400 focus:outline-none focus:border-cyan-400"
                  />
                )}
              </div>
              <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-800/40">
                <button
                  data-active={selectedCategory === 'FAVORITES' ? 'true' : 'false'}
                  onClick={() => handleCategoryClick('FAVORITES')}
                  className={`w-full text-left px-3 py-2 text-xs font-bold transition flex items-center justify-between gap-2 ${
                    selectedCategory === 'FAVORITES'
                      ? 'bg-gradient-to-r from-cyan-400 to-sky-500 text-slate-950 font-black'
                      : 'bg-transparent text-slate-100 hover:bg-cyan-500/20 hover:text-white focus:bg-sky-500/35 focus:text-white'
                  }`}
                >
                  <span className="truncate">⭐ MI LISTA</span>
                  <span className="text-[0.7rem] font-mono shrink-0 opacity-90">{currentTabFavorites.length}</span>
                </button>
                <button
                  data-active={selectedCategory === 'ALL' ? 'true' : 'false'}
                  onClick={() => handleCategoryClick('ALL')}
                  className={`w-full text-left px-3 py-2 text-xs font-bold transition flex items-center justify-between gap-2 ${
                    selectedCategory === 'ALL'
                      ? 'bg-gradient-to-r from-cyan-400 to-sky-500 text-slate-950 font-black'
                      : 'bg-transparent text-slate-100 hover:bg-cyan-500/20 hover:text-white focus:bg-sky-500/35 focus:text-white'
                  }`}
                >
                  <span className="truncate">🌐 TODOS LOS TÍTULOS</span>
                  <span className="text-[0.7rem] font-mono shrink-0 opacity-90">{currentCatalog.length}</span>
                </button>
                {filteredCategories.map(cat => {
                  const cid = String(cat.category_id);
                  const isCatActive = selectedCategory === cid;
                  const count = categoryCounts[cid] || 0;
                  return (
                    <button
                      key={cat.category_id}
                      data-active={isCatActive ? 'true' : 'false'}
                      onClick={() => handleCategoryClick(cid)}
                      className={`w-full text-left px-3 py-2 text-xs font-semibold transition flex items-center justify-between gap-2 ${
                        isCatActive
                          ? 'bg-gradient-to-r from-cyan-400 to-sky-500 text-slate-950 font-black'
                          : 'bg-transparent text-slate-100 hover:bg-cyan-500/20 hover:text-white focus:bg-sky-500/35 focus:text-white'
                      }`}
                    >
                      <span className="truncate">
                        {isLockedAdult && isAdultText(cat.category_name) ? `🔒 ${cat.category_name}` : cat.category_name}
                      </span>
                      <span className="text-[0.7rem] font-mono shrink-0 opacity-85">{count}</span>
                    </button>
                  );
                })}
              </div>
            </aside>

            {/* COLUMNA 2: CATÁLOGO DE PELÍCULAS O SERIES (33%) */}
            <section
              data-zone="channels"
              className="w-full md:w-1/3 h-[45vh] md:h-full min-h-0 overflow-hidden flex flex-col bg-[#081930] border-b md:border-b-0 md:border-r border-cyan-500/20 shrink-0"
            >
              <div className="p-2 border-b border-cyan-500/20 shrink-0">
                {isSmartTv && !itemSearchOpen ? (
                  <button
                    type="button"
                    data-role="search-btn"
                    onClick={() => setItemSearchOpen(true)}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg bg-[#0A1D38] border border-cyan-500/25 text-xs text-slate-300 hover:border-cyan-400 focus:bg-sky-500/35 focus:text-white truncate"
                  >
                    {search ? `🔍 "${search}" (OK editar)` : (activeTab === 'MOVIES' ? '🔍 Buscar película...' : '🔍 Buscar serie...')}
                  </button>
                ) : (
                  <input
                    autoFocus={isSmartTv && itemSearchOpen}
                    type="text"
                    placeholder={activeTab === 'MOVIES' ? '🔍 Buscar película...' : '🔍 Buscar serie...'}
                    value={search}
                    onChange={e => { setSearch(e.target.value); setVisibleLimit(120); }}
                    onBlur={() => { if (isSmartTv) setItemSearchOpen(false); }}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[#0A1D38] border border-cyan-500/25 text-xs text-white placeholder-slate-400 focus:outline-none focus:border-cyan-400"
                  />
                )}
              </div>
              <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-800/50">
                {visibleItems.map((item, idx) => {
                  const isFav = favorites.includes(item.id);
                  const isDual = /dual/i.test(item.title || '');
                  const isSelected = activeTab === 'MOVIES'
                    ? activeItem?.id === item.id
                    : selectedSerieInfo?.id === item.id;
                  return (
                    <button
                      type="button"
                      key={item.id}
                      id={`vod-item-${idx}`}
                      data-active={isSelected ? 'true' : 'false'}
                      onClick={() => {
                        setFocusedIndex(idx);
                        if (activeTab === 'MOVIES' && isSelected) {
                          triggerVideoFullscreen();
                        } else if (activeTab === 'SERIES' && isSelected) {
                          focusPlayerDefault();
                        } else {
                          handleSelectItem(item);
                        }
                      }}
                      className={`w-full text-left px-2.5 py-2 cursor-pointer transition flex items-center justify-between gap-2.5 ${
                        isSelected
                          ? 'bg-gradient-to-r from-cyan-400 to-sky-500 text-slate-950 font-black shadow-md'
                          : 'bg-transparent hover:bg-cyan-500/15 focus:bg-sky-500/35 focus:text-white text-slate-100'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <div className="w-9 h-12 rounded-lg bg-slate-950/90 overflow-hidden flex items-center justify-center shrink-0 border border-slate-700/60">
                          {item.logo ? (
                            <img src={item.logo} alt="" className="w-full h-full object-cover" loading="lazy" onError={e => { e.target.style.display = 'none'; }} />
                          ) : (
                            <span className="text-xs font-black text-cyan-400">🎬</span>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-bold truncate leading-tight">{item.title}</div>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            {isDual && (
                              <span className={`px-1.5 py-0.2 rounded text-[0.6rem] font-black uppercase ${
                                isSelected ? 'bg-slate-950 text-cyan-300' : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                              }`}>
                                🔊 DUAL
                              </span>
                            )}
                            <span className={`text-[0.68rem] truncate ${isSelected ? 'text-slate-900 font-semibold' : 'text-slate-400'}`}>
                              {activeTab === 'MOVIES'
                                ? (isSelected ? '▶ Reproduciendo · OK pantalla completa' : item.categoryName)
                                : (isSelected ? '📂 Viendo temporadas a la derecha →' : item.categoryName)}
                            </span>
                          </div>
                        </div>
                      </div>
                      {isFav && (
                        <span className="text-xs shrink-0" title="Favorito">⭐</span>
                      )}
                    </button>
                  );
                })}
                {visibleItems.length < filteredItems.length && (
                  <button
                    onClick={() => setVisibleLimit(prev => prev + 120)}
                    className="w-full py-2.5 text-center text-xs font-bold text-cyan-300 bg-[#0A1D38] hover:bg-cyan-500/20"
                  >
                    Cargar más títulos ({filteredItems.length - visibleItems.length} restantes)...
                  </button>
                )}
              </div>
            </section>

            {/* COLUMNA 3: REPRODUCTOR DE CINE (CON CAMBIO DE AUDIO) O TEMPORADAS/CAPÍTULOS DE SERIES (42%) */}
            <section
              data-zone="player"
              className={`w-full md:flex-1 md:h-full min-h-0 flex flex-col bg-gradient-to-b from-[#0A2246]/70 to-[#061326]/90 overflow-y-auto ${
                activeTab === 'SERIES' ? 'p-2 gap-1.5' : 'p-3 gap-2.5'
              }`}
            >
              {activeTab === 'MOVIES' ? (
                <>
                  <VideoPlayer
                    item={activeItem}
                    isLiveMode={false}
                    isSmartTv={isSmartTv}
                    deviceId={deviceId}
                    isFullscreen={isPlayerFullscreen}
                    onEnterFullscreen={enterFullscreen}
                    onExitFullscreen={exitFullscreen}
                    isFavorite={activeItem ? favorites.includes(activeItem.id) : false}
                    onToggleFavorite={activeItem ? () => toggleFavorite(activeItem.id) : null}
                    resumeTimeSec={activeItem ? (resumeMap[activeItem.id]?.timeSec || 0) : 0}
                    onProgressSave={savePlaybackProgress}
                    onClearProgress={clearPlaybackProgress}
                    preferredAudio={preferredAudio}
                    onPreferredAudioChange={updatePreferredAudio}
                  />
                  {activeItem ? (
                    <div className="p-3 rounded-2xl bg-[#07152B]/90 border border-cyan-500/25 space-y-2.5 shadow-xl">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="px-1.5 py-0.5 rounded bg-violet-600 text-[0.65rem] font-black uppercase text-white tracking-wider">CINE VOD</span>
                          <span className="text-[0.78rem] text-cyan-300 font-semibold truncate">{activeItem.categoryName}</span>
                        </div>
                        <h3 className="text-sm font-black text-white truncate mt-1">{activeItem.title}</h3>
                      </div>

                      <div data-subzone="player-actions" className="flex items-center gap-2 pt-1">
                        <button
                          onClick={triggerVideoFullscreen}
                          className="flex-1 py-2 px-3 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 text-slate-950 font-black text-xs shadow-lg transition flex items-center justify-center gap-1.5"
                        >
                          <span>⛶</span> Pantalla Completa
                        </button>
                        <button
                          onClick={(e) => toggleFavorite(activeItem.id, e)}
                          className="py-2 px-3 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-cyan-500/30 text-white text-xs font-bold transition whitespace-nowrap"
                        >
                          {favorites.includes(activeItem.id) ? '⭐ Guardado' : '☆ Favorito'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="p-4 rounded-2xl bg-[#07152B]/70 border border-cyan-500/20 text-center text-xs text-slate-300">
                      Selecciona una película de la columna central para reproducirla en la minipantalla y elegir idioma de audio.
                    </div>
                  )}
                </>
              ) : (
                /* PANEL DERECHO DE SERIES: MINIPANTALLA SIEMPRE VISIBLE ARRIBA + TEMPORADAS + CAPÍTULOS ABAJO */
                <>
                  <div className="space-y-1 shrink-0">
                    <VideoPlayer
                      item={activeItem}
                      isLiveMode={false}
                      isSmartTv={isSmartTv}
                      deviceId={deviceId}
                      compact={true}
                      isFullscreen={isPlayerFullscreen}
                      onEnterFullscreen={enterFullscreen}
                      onExitFullscreen={exitFullscreen}
                      isFavorite={selectedSerieInfo ? favorites.includes(selectedSerieInfo.id) : false}
                      onToggleFavorite={selectedSerieInfo ? () => toggleFavorite(selectedSerieInfo.id) : null}
                      seriesInfo={selectedSerieInfo}
                      seriesSeasons={seriesSeasons}
                      seasonCounts={seasonCounts}
                      seriesEpisodes={seriesEpisodes}
                      selectedSeason={selectedSeason}
                      onSelectSeason={setSelectedSeason}
                      onSelectEpisode={(ep) => {
                        setActiveItem(ep);
                        recordHistory(ep);
                      }}
                      hasNextEpisode={hasNextEpisode}
                      onNextEpisode={handleNextEpisode}
                      resumeTimeSec={activeItem ? (resumeMap[activeItem.id]?.timeSec || 0) : 0}
                      onProgressSave={savePlaybackProgress}
                      onClearProgress={clearPlaybackProgress}
                      autoNextEpisode={autoNextEpisode}
                      onToggleAutoNextEpisode={toggleAutoNextEpisode}
                      nextEpisodeTitle={hasNextEpisode ? (seriesEpisodes[currentEpisodeIndex + 1]?.shortTitle || seriesEpisodes[currentEpisodeIndex + 1]?.title || '') : ''}
                      preferredAudio={preferredAudio}
                      onPreferredAudioChange={updatePreferredAudio}
                    />
                  </div>

                  {selectedSerieInfo ? (
                    <div className="flex-1 min-h-0 overflow-hidden flex flex-col bg-[#07152B]/90 border border-cyan-500/25 rounded-2xl p-2 gap-1.5">
                      <div className="flex items-center justify-between gap-2 pb-1 border-b border-slate-800/80 shrink-0">
                        <div className="min-w-0">
                          <h3 className="text-xs sm:text-sm font-black text-white truncate">{selectedSerieInfo.title}</h3>
                          <p className="text-[0.68rem] text-cyan-300 font-semibold truncate">
                            {seriesLoading
                              ? 'Cargando temporadas y capítulos...'
                              : `${seriesSeasons.length} Temporada(s) · ${seriesEpisodes.length} Capítulos · Viendo T${selectedSeason} (${currentSeasonEpisodes.length})`}
                          </p>
                        </div>
                        <div data-subzone="player-actions" className="flex items-center gap-1.5 shrink-0">
                          {activeItem && activeItem.type === 'EPISODE' && (
                            <button
                              onClick={triggerVideoFullscreen}
                              className="px-2.5 py-1 rounded-lg bg-gradient-to-r from-cyan-500 to-blue-600 text-slate-950 font-black text-[0.7rem] shrink-0"
                            >
                              ⛶ Agrandar
                            </button>
                          )}
                          <button
                            data-action="toggle-auto-next"
                            onClick={toggleAutoNextEpisode}
                            className={`px-2 py-1 rounded-lg border text-[0.7rem] font-bold shrink-0 transition ${
                              autoNextEpisode
                                ? 'bg-emerald-500/25 border-emerald-400/60 text-emerald-200'
                                : 'bg-slate-900 border-slate-700 text-slate-300'
                            }`}
                            title="Reproducir siguiente episodio automáticamente al finalizar"
                          >
                            {autoNextEpisode ? '🔁 Auto-sig: ON' : '⏸ Auto-sig: OFF'}
                          </button>
                          <button
                            onClick={(e) => toggleFavorite(selectedSerieInfo.id, e)}
                            className="px-2.5 py-1 rounded-lg bg-slate-900 border border-cyan-500/30 text-[0.7rem] font-bold text-white shrink-0"
                          >
                            {favorites.includes(selectedSerieInfo.id) ? '⭐ Guardada' : '☆ Favorito'}
                          </button>
                        </div>
                      </div>

                      {/* BARRA DE TEMPORADAS */}
                      {seriesSeasons.length > 0 && (
                        <div data-subzone="series-seasons" className="flex items-center gap-1.5 overflow-x-auto pb-1 shrink-0">
                          {seriesSeasons.map(sNum => (
                            <button
                              key={sNum}
                              data-active={String(selectedSeason) === String(sNum) ? 'true' : 'false'}
                              onClick={() => setSelectedSeason(String(sNum))}
                              className={`px-2.5 py-1 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition ${
                                String(selectedSeason) === String(sNum)
                                  ? 'bg-gradient-to-r from-cyan-400 to-sky-500 text-slate-950 font-black shadow'
                                  : 'bg-slate-900/90 text-slate-200 hover:bg-cyan-500/20 focus:bg-sky-500/35 focus:text-white'
                              }`}
                            >
                              Temporada {sNum} ({seasonCounts[sNum] || 0})
                            </button>
                          ))}
                        </div>
                      )}

                      {/* LISTA DE CAPÍTULOS DE LA TEMPORADA */}
                      <div
                        ref={episodesListRef}
                        data-subzone="series-episodes"
                        data-role="episodes-list"
                        className="flex-1 min-h-0 overflow-y-auto space-y-1 pr-1"
                      >
                        {seriesLoading ? (
                          <div className="py-6 text-center text-xs text-cyan-300 font-bold">
                            Cargando capítulos de la serie...
                          </div>
                        ) : currentSeasonEpisodes.length === 0 ? (
                          <div className="py-4 text-center text-xs text-slate-400">
                            No hay capítulos disponibles en esta temporada.
                          </div>
                        ) : (
                          currentSeasonEpisodes.map((ep) => {
                            const isEpPlaying = activeItem?.id === ep.id;
                            return (
                              <button
                                key={ep.id}
                                data-active={isEpPlaying ? 'true' : 'false'}
                                onClick={() => {
                                  if (isEpPlaying) {
                                    triggerVideoFullscreen();
                                  } else {
                                    setActiveItem(ep);
                                    recordHistory(ep);
                                  }
                                }}
                                className={`w-full px-3 py-1.5 rounded-xl text-left text-xs font-bold transition flex items-center justify-between gap-2 ${
                                  isEpPlaying
                                    ? 'bg-gradient-to-r from-cyan-400 to-sky-500 text-slate-950 font-black shadow'
                                    : 'bg-slate-900/70 hover:bg-cyan-500/15 focus:bg-sky-500/35 focus:text-white text-slate-100'
                                }`}
                              >
                                <span className="truncate">▶ {ep.shortTitle || ep.title}</span>
                                <span className="text-[0.68rem] shrink-0 opacity-85">
                                  {isEpPlaying ? 'OK ×2 Agrandar' : `T${ep.seasonNum}`}
                                </span>
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="p-4 rounded-2xl bg-[#07152B]/70 border border-cyan-500/20 text-center text-xs text-slate-300">
                      Selecciona una serie de la columna central para ver sus temporadas y reproducir en la minipantalla.
                    </div>
                  )}
                </>
              )}
            </section>
          </div>
        )}
      </main>
    </div>
  );
}

// REPRODUCTOR UNIVERSAL SMART TV v6.1 (SERVIDOR HLS ON-DEMAND + OVERLAY LIVE + HUD CINE/SERIES)
const BLACK_POSTER = 'data:image/gif;base64,R0lGODlhAQABAIAAAAUEBAAAACwAAAAAAQABAAACAkQBADs=';

const ASPECT_MODES = [
  { id: 'contain', label: 'Ajustar', cls: 'object-contain' },
  { id: 'cover', label: 'Llenar', cls: 'object-cover' },
  { id: 'fill', label: 'Estirar 16:9', cls: 'object-fill' }
];

const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2];

function VideoPlayer({
  item,
  isLiveMode,
  isSmartTv = false,
  deviceId,
  compact = false,
  isFullscreen = false,
  onEnterFullscreen = null,
  onExitFullscreen = null,
  isFavorite = false,
  onToggleFavorite = null,
  liveCategories = [],
  liveCatalog = [],
  liveCategoryCounts = {},
  watchHistory = [],
  favorites = [],
  onSelectChannel = null,
  onZapChannel = null,
  seriesInfo = null,
  seriesSeasons = [],
  seasonCounts = {},
  seriesEpisodes = [],
  selectedSeason = '1',
  onSelectSeason = null,
  onSelectEpisode = null,
  hasNextEpisode = false,
  onNextEpisode = null,
  resumeTimeSec = 0,
  onProgressSave = null,
  onClearProgress = null,
  autoNextEpisode = true,
  onToggleAutoNextEpisode = null,
  nextEpisodeTitle = '',
  preferredAudio = 'auto',
  onPreferredAudioChange = null,
  liveEpg = null,
  isLockedAdult = false,
  onRequestParentalUnlock = null
}) {
  const videoRef = useRef(null);
  const autoAudioAppliedForRef = useRef('');
  const hlsRef = useRef(null);
  const abortRef = useRef(null);
  const hlsSessionRef = useRef('');
  const playIdRef = useRef('');
  const nativeFallbackRef = useRef(false);
  const hudTimerRef = useRef(null);
  const toastTimerRef = useRef(null);
  const prevItemRef = useRef(null);
  const itemRef = useRef(item);
  itemRef.current = item;
  const onProgressSaveRef = useRef(onProgressSave);
  onProgressSaveRef.current = onProgressSave;
  const latestTimeRef = useRef(0);
  const latestDurRef = useRef(0);
  const lastSavedSecRef = useRef(0);
  const pendingResumeSeekRef = useRef(null);
  const endedTriggeredForRef = useRef('');
  const seekOffsetRef = useRef(0);
  const effectiveDurationRef = useRef(0);
  const triggerEpisodeEndedRef = useRef(null);

  const [status, setStatus] = useState('IDLE');
  const [statusNote, setStatusNote] = useState('Conectando señal...');
  const [errorDetail, setErrorDetail] = useState('');
  const [needsUnmute, setNeedsUnmute] = useState(false);
  const [pcVolume, setPcVolume] = useState(() => {
    try {
      const saved = parseFloat(localStorage.getItem('tvgo_pc_volume'));
      if (Number.isFinite(saved) && saved >= 0 && saved <= 1) return saved;
    } catch (_) {}
    return 1;
  });
  const [isMutedUi, setIsMutedUi] = useState(false);
  const userVolumeRef = useRef(pcVolume);
  const userMutedRef = useRef(false);
  const autoMutedByPolicyRef = useRef(false);
  const audioCtxRef = useRef(null);
  userVolumeRef.current = pcVolume;
  const [audioTracks, setAudioTracks] = useState([]);
  const [selectedAudioTrack, setSelectedAudioTrack] = useState(0);
  const [useFhdCompat, setUseFhdCompat] = useState(true);
  const [forceTranscode, setForceTranscode] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  // Estados de controles avanzados Pantalla Completa (v6.0)
  const [isPaused, setIsPaused] = useState(false);
  const [localTime, setLocalTime] = useState(0);
  const [localDuration, setLocalDuration] = useState(0);
  const [serverDurationSec, setServerDurationSec] = useState(0);
  const [seekOffsetSec, setSeekOffsetSec] = useState(0);
  const [aspectIdx, setAspectIdx] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [hudVisible, setHudVisible] = useState(true);
  const [seekToast, setSeekToast] = useState('');
  const [liveDrawerOpen, setLiveDrawerOpen] = useState(false);
  const [liveDrawerCat, setLiveDrawerCat] = useState('ALL');
  const [episodesDrawerOpen, setEpisodesDrawerOpen] = useState(false);
  const [audioMenuOpen, setAudioMenuOpen] = useState(false);
  const [settingsMenuOpen, setSettingsMenuOpen] = useState(false);
  const [endedNextPrompt, setEndedNextPrompt] = useState(false);
  const [autoNextCountdown, setAutoNextCountdown] = useState(null);
  const [pendingSeekSec, setPendingSeekSec] = useState(null);
  const pendingSeekRef = useRef(null);
  const seekDebounceTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (seekDebounceTimerRef.current) clearTimeout(seekDebounceTimerRef.current);
    };
  }, []);

  const displayTime = pendingSeekSec !== null ? pendingSeekSec : (seekOffsetSec + localTime);
  const effectiveDuration = Math.max(serverDurationSec || 0, seekOffsetSec + (Number.isFinite(localDuration) ? localDuration : 0));
  const aspectObj = ASPECT_MODES[aspectIdx] || ASPECT_MODES[0];
  seekOffsetRef.current = seekOffsetSec;
  effectiveDurationRef.current = effectiveDuration;

  const hudLockRef = useRef(false);
  hudLockRef.current = Boolean(isPaused || liveDrawerOpen || episodesDrawerOpen || audioMenuOpen || settingsMenuOpen);

  const showToast = (msg) => {
    setSeekToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setSeekToast(''), 2200);
  };

  const triggerEpisodeEnded = () => {
    if (isLiveMode || !hasNextEpisode || !onNextEpisode) return;
    const epKey = item?.id || '';
    if (epKey && endedTriggeredForRef.current === epKey) return;
    endedTriggeredForRef.current = epKey;
    if (epKey && onClearProgress) onClearProgress(epKey, item?.seriesItemId || null);
    setEndedNextPrompt(true);
    setHudVisible(true);
    if (autoNextEpisode) {
      setAutoNextCountdown(5);
    }
  };
  triggerEpisodeEndedRef.current = triggerEpisodeEnded;

  useEffect(() => {
    if (!autoNextEpisode) {
      setAutoNextCountdown(null);
    }
  }, [autoNextEpisode]);

  useEffect(() => {
    if (!endedNextPrompt || autoNextCountdown === null) return;
    if (autoNextCountdown <= 0) {
      setAutoNextCountdown(null);
      setEndedNextPrompt(false);
      if (onNextEpisode) onNextEpisode();
      return;
    }
    const t = setTimeout(() => {
      setAutoNextCountdown((c) => (c !== null ? c - 1 : null));
    }, 1000);
    return () => clearTimeout(t);
  }, [autoNextCountdown, endedNextPrompt]);

  const touchHud = () => {
    setHudVisible(true);
    if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
    hudTimerRef.current = setTimeout(() => {
      if (!hudLockRef.current) {
        setHudVisible(false);
      }
    }, 10000);
  };

  useEffect(() => {
    if (isFullscreen) {
      setHudVisible(true);
      touchHud();
    } else {
      setLiveDrawerOpen(false);
      setEpisodesDrawerOpen(false);
      setAudioMenuOpen(false);
      setSettingsMenuOpen(false);
      if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
    }
  }, [isFullscreen]);

  const activeStreamUrl = useMemo(() => {
    if (!item?.streamUrl) return '';
    if (useFhdCompat && item.fhdStreamUrl) return item.fhdStreamUrl;
    return item.streamUrl;
  }, [item, useFhdCompat]);

  const liveDrawerChannels = useMemo(() => {
    if (!isLiveMode) return [];
    const allow = (c) => !isLockedAdult || (!isAdultText(c.categoryName) && !isAdultText(c.title));
    if (liveDrawerCat === 'FAVORITES') {
      const favSet = new Set(favorites || []);
      return liveCatalog.filter((c) => favSet.has(c.id) && allow(c));
    }
    if (liveDrawerCat === 'HISTORY') {
      return (watchHistory || []).filter((h) => h.type === 'LIVE' && allow(h));
    }
    if (liveDrawerCat === 'ALL') {
      return liveCatalog.filter(allow).slice(0, 200);
    }
    return liveCatalog.filter((c) => String(c.categoryId) === String(liveDrawerCat));
  }, [isLiveMode, liveDrawerCat, liveCatalog, favorites, watchHistory, isLockedAdult]);

  const fsSeasonEpisodes = useMemo(() => {
    return (seriesEpisodes || []).filter((ep) => String(ep.seasonNum || '1').trim() === String(selectedSeason).trim());
  }, [seriesEpisodes, selectedSeason]);

  const cleanup = () => {
    if (!isLiveMode && itemRef.current && latestTimeRef.current >= 10 && onProgressSaveRef.current) {
      onProgressSaveRef.current(itemRef.current, latestTimeRef.current, latestDurRef.current);
    }
    if (abortRef.current) {
      try { abortRef.current.abort(); } catch (_) {}
      abortRef.current = null;
    }
    const activeSid = hlsSessionRef.current;
    if (activeSid) {
      hlsSessionRef.current = '';
      fetch(`/api/hls/stop?sessionId=${encodeURIComponent(activeSid)}`).catch(() => {});
    }
    if (hlsRef.current) {
      try {
        hlsRef.current.stopLoad();
        hlsRef.current.detachMedia();
        hlsRef.current.destroy();
      } catch (_) {}
      hlsRef.current = null;
    }
    if (videoRef.current) {
      try {
        videoRef.current.pause();
        videoRef.current.removeAttribute('src');
        videoRef.current.load();
      } catch (_) {}
    }
  };

  const attemptPlay = (video) => {
    if (!video) return;
    const targetVol = isSmartTv ? 1.0 : (userVolumeRef.current > 0 ? userVolumeRef.current : 1.0);
    try {
      video.volume = targetVol;
      video.muted = !isSmartTv && userMutedRef.current;
    } catch (_) {}
    const p = video.play();
    if (p && p.then) {
      p.then(() => {
        setStatus('PLAYING');
        setIsPaused(false);
        if (video.muted && !userMutedRef.current) {
          autoMutedByPolicyRef.current = true;
          setNeedsUnmute(true);
          setIsMutedUi(true);
        } else {
          autoMutedByPolicyRef.current = false;
          setNeedsUnmute(false);
          setIsMutedUi(Boolean(video.muted || video.volume === 0));
        }
      }).catch((err) => {
        if (err && err.name === 'NotAllowedError') {
          autoMutedByPolicyRef.current = true;
          video.muted = true;
          setNeedsUnmute(true);
          setIsMutedUi(true);
          const p2 = video.play();
          if (p2 && p2.then) {
            p2.then(() => {
              setStatus('PLAYING');
              setIsPaused(false);
            }).catch(() => {});
          }
        }
      });
    }
  };

  useEffect(() => {
    const prev = prevItemRef.current;
    if (prev && prev.id && prev.id !== item?.id && !isLiveMode && prev.type !== 'LIVE' && latestTimeRef.current >= 10 && onProgressSaveRef.current) {
      onProgressSaveRef.current(prev, latestTimeRef.current, latestDurRef.current);
    }
    prevItemRef.current = item || null;

    const isDualTitle = /dual/i.test(item?.title || '');
    const initAudioTrack = (!isLiveMode && item?.type !== 'LIVE' && preferredAudio === 'en' && isDualTitle) ? 1 : 0;
    autoAudioAppliedForRef.current = '';
    setSelectedAudioTrack(initAudioTrack);
    setForceTranscode(false);
    setErrorDetail('');
    const initSeek = (!isLiveMode && item?.type !== 'LIVE' && resumeTimeSec >= 10) ? Math.floor(resumeTimeSec) : 0;
    pendingResumeSeekRef.current = initSeek !== seekOffsetRef.current ? initSeek : null;
    setSeekOffsetSec(initSeek);
    seekOffsetRef.current = initSeek;
    latestTimeRef.current = initSeek;
    lastSavedSecRef.current = initSeek;
    latestDurRef.current = 0;
    setLocalTime(0);
    setLocalDuration(0);
    setServerDurationSec(0);
    setPlaybackRate(1);
    setIsPaused(false);
    setEndedNextPrompt(false);
    setAutoNextCountdown(null);
    if (seekDebounceTimerRef.current) {
      clearTimeout(seekDebounceTimerRef.current);
      seekDebounceTimerRef.current = null;
    }
    pendingSeekRef.current = null;
    setPendingSeekSec(null);
    endedTriggeredForRef.current = '';
    nativeFallbackRef.current = false;

    if (initSeek > 0 && item?.streamUrl) {
      showToast(`⏩ Reanudando en ${formatDuration(initSeek)}`);
    }

    if (item?.categoryId) {
      setLiveDrawerCat(String(item.categoryId));
    }

    if (!item?.streamUrl) {
      setAudioTracks([]);
      setStatus('IDLE');
      return;
    }

    if (!isLiveMode && item.type !== 'LIVE' && isDualTitle) {
      setAudioTracks([
        { index: 0, label: 'Español / Latino (Pista 1)' },
        { index: 1, label: 'Inglés / Original (Pista 2)' }
      ]);
    } else {
      setAudioTracks([]);
    }
  }, [item, useFhdCompat]);

  useEffect(() => {
    if (pendingResumeSeekRef.current !== null && seekOffsetSec !== pendingResumeSeekRef.current) {
      return;
    }
    pendingResumeSeekRef.current = null;
    cleanup();
    const video = videoRef.current;
    if (!activeStreamUrl || !video) {
      setStatus('IDLE');
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    nativeFallbackRef.current = false;

    const playId = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    playIdRef.current = playId;

    const targetUrlToPlay = activeStreamUrl;
    const isAvi = item?.ext === 'avi' || /\.avi(\?|$)/i.test(targetUrlToPlay);
    const isUnlinked4k = (/4k|2160p/i.test(item?.title || '') || /4k/i.test(item?.categoryName || '')) && !(useFhdCompat && item?.fhdStreamUrl);
    const needsTranscode = Boolean(forceTranscode || isAvi || isUnlinked4k);

    setStatus('LOADING');
    setErrorDetail('');
    setNeedsUnmute(false);
    setStatusNote(seekOffsetSec > 0 ? `Saltando a ${formatDuration(seekOffsetSec)}...` : (needsTranscode ? 'Optimizando video para tu Smart TV...' : 'Conectando señal...'));

    video.volume = isSmartTv ? 1.0 : (userVolumeRef.current > 0 ? userVolumeRef.current : 1.0);
    video.muted = !isSmartTv && userMutedRef.current;

    const startParams = new URLSearchParams({
      url: targetUrlToPlay,
      audioTrack: String(selectedAudioTrack),
      deviceId: deviceId || '',
      playId
    });
    if (!isLiveMode && item?.type !== 'LIVE' && seekOffsetSec > 0) {
      startParams.set('start', String(Math.floor(seekOffsetSec)));
    }
    if (needsTranscode) {
      startParams.set('transcodeVideo', '1');
    }

    fetch(`/api/hls/start?${startParams.toString()}`, { signal: controller.signal })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok || !data.playlistUrl) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }
        return data;
      })
      .then((data) => {
        if (controller.signal.aborted || !videoRef.current) return;

        hlsSessionRef.current = data.sessionId || '';
        if (!isLiveMode && item?.type !== 'LIVE') {
          if (Array.isArray(data.audioTracks) && data.audioTracks.length > 0) {
            setAudioTracks(data.audioTracks);
            if (preferredAudio && preferredAudio !== 'auto' && autoAudioAppliedForRef.current !== item?.id && data.audioTracks.length > 1) {
              autoAudioAppliedForRef.current = item?.id || 'applied';
              const matchedIdx = matchPreferredAudioTrack(data.audioTracks, preferredAudio);
              if (matchedIdx >= 0 && matchedIdx !== selectedAudioTrack) {
                setSelectedAudioTrack(matchedIdx);
                showToast(`🔊 Audio preferido: ${data.audioTracks[matchedIdx].label}`);
              }
            }
          }
          if (data.durationSec && data.durationSec > 0) {
            setServerDurationSec(data.durationSec);
          }
        }

        const fullPlaylistUrl = window.location.origin + data.playlistUrl;
        const isLive = Boolean(data.isLive || isLiveMode || item?.type === 'LIVE');

        if (window.Hls && window.Hls.isSupported()) {
          let netRetries = 0;
          let mediaRetries = 0;
          const hlsConfig = isLive
            ? {
                enableWorker: false,
                lowLatencyMode: false,
                maxBufferLength: 10,
                maxMaxBufferLength: 16,
                maxBufferSize: 15 * 1000 * 1000,
                backBufferLength: 6,
                liveSyncDurationCount: 2,
                liveMaxLatencyDurationCount: 8,
                startPosition: -1
              }
            : {
                enableWorker: false,
                lowLatencyMode: false,
                maxBufferLength: 30,
                maxMaxBufferLength: 60,
                maxBufferSize: 45 * 1000 * 1000,
                backBufferLength: 45,
                maxBufferHole: 0.8,
                nudgeOffset: 0.2,
                nudgeMaxRetry: 6,
                manifestLoadingTimeOut: 12000,
                fragLoadingTimeOut: 15000,
                fragLoadingMaxRetry: 4,
                liveSyncDurationCount: 3,
                liveMaxLatencyDurationCount: Infinity,
                maxLiveSyncPlaybackRate: 1,
                startPosition: 0
              };
          const hls = new window.Hls(hlsConfig);

          hlsRef.current = hls;
          hls.loadSource(fullPlaylistUrl);
          hls.attachMedia(video);

          const ensureHlsAudioTrack = () => {
            try {
              if (hls.audioTracks && hls.audioTracks.length > 0 && hls.audioTrack < 0) {
                hls.audioTrack = 0;
              }
            } catch (_) {}
          };

          hls.on(window.Hls.Events.AUDIO_TRACKS_UPDATED, () => {
            if (!controller.signal.aborted) {
              ensureHlsAudioTrack();
            }
          });

          hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
            if (!controller.signal.aborted) {
              ensureHlsAudioTrack();
              video.playbackRate = playbackRate;
              attemptPlay(video);
            }
          });

          hls.on(window.Hls.Events.BUFFER_EOS, () => {
            if (controller.signal.aborted || isLive) return;
            const absT = seekOffsetRef.current + (video.currentTime || 0);
            const absD = effectiveDurationRef.current || 0;
            if (absT > 15 && (video.ended || (absD > 0 && absT >= absD - 5))) {
              if (triggerEpisodeEndedRef.current) triggerEpisodeEndedRef.current();
            }
          });

          hls.on(window.Hls.Events.ERROR, (_, errData) => {
            if (controller.signal.aborted || !errData || !errData.fatal) return;

            if (errData.type === window.Hls.ErrorTypes.NETWORK_ERROR && netRetries < 2) {
              netRetries++;
              hls.startLoad();
              return;
            }
            if (errData.type === window.Hls.ErrorTypes.MEDIA_ERROR && mediaRetries < 2) {
              mediaRetries++;
              hls.recoverMediaError();
              return;
            }

            if (!needsTranscode) {
              try { hls.destroy(); } catch (_) {}
              hlsRef.current = null;
              setForceTranscode(true);
              return;
            }

            if (!nativeFallbackRef.current) {
              nativeFallbackRef.current = true;
              try { hls.destroy(); } catch (_) {}
              hlsRef.current = null;
              video.src = fullPlaylistUrl;
              video.load();
              attemptPlay(video);
              return;
            }

            setErrorDetail(errData.details || errData.type || 'Error HLS');
            setStatus('ERROR');
          });
        } else {
          video.src = fullPlaylistUrl;
          video.load();
          attemptPlay(video);
        }
      })
      .catch((err) => {
        if (controller.signal.aborted || (err && err.name === 'AbortError')) return;
        if (!needsTranscode) {
          setForceTranscode(true);
          return;
        }
        setErrorDetail(err?.message || 'Error al iniciar transmisión');
        setStatus('ERROR');
      });

    return () => {
      cleanup();
    };
  }, [activeStreamUrl, selectedAudioTrack, seekOffsetSec, forceTranscode, reloadNonce]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const handlePlaying = () => {
      try { video.style.visibility = 'visible'; } catch (_) {}
      setStatus('PLAYING');
      setIsPaused(false);
      setEndedNextPrompt(false);
      if (video.muted && !userMutedRef.current) {
        autoMutedByPolicyRef.current = true;
        setNeedsUnmute(true);
        setIsMutedUi(true);
      }
    };
    const handleVolumeChange = () => {
      const mutedNow = Boolean(video.muted || video.volume === 0);
      setIsMutedUi(mutedNow);
      if (!video.muted && video.volume > 0) {
        autoMutedByPolicyRef.current = false;
        setNeedsUnmute(false);
        if (!isSmartTv) {
          const v = Math.max(0, Math.min(1, video.volume));
          userVolumeRef.current = v;
          setPcVolume(v);
          try { localStorage.setItem('tvgo_pc_volume', String(v)); } catch (_) {}
        }
      }
    };
    const handlePause = () => {
      setIsPaused(true);
      if (!isLiveMode && itemRef.current && latestTimeRef.current >= 10 && onProgressSaveRef.current) {
        onProgressSaveRef.current(itemRef.current, latestTimeRef.current, latestDurRef.current);
        lastSavedSecRef.current = latestTimeRef.current;
      }
    };
    const handleLoadedData = () => {
      try { video.style.visibility = 'visible'; } catch (_) {}
      if (video.readyState >= 2) setStatus('PLAYING');
      if (Number.isFinite(video.duration) && video.duration > 0) {
        setLocalDuration(video.duration);
      }
    };
    const handleTimeUpdate = () => {
      const curLocal = video.currentTime || 0;
      setLocalTime(curLocal);
      if (Number.isFinite(video.duration) && video.duration > 0) {
        setLocalDuration(video.duration);
      }
      if (curLocal > 0 || video.readyState >= 2) {
        setStatus((prev) => (prev === 'LOADING' ? 'PLAYING' : prev));
      }
      const absTime = seekOffsetRef.current + curLocal;
      const absDur = Math.max(effectiveDurationRef.current || 0, seekOffsetRef.current + (Number.isFinite(video.duration) ? video.duration : 0));
      latestTimeRef.current = absTime;
      latestDurRef.current = absDur;
      if (!isLiveMode && itemRef.current && absTime >= 10 && Math.abs(absTime - lastSavedSecRef.current) >= 5) {
        lastSavedSecRef.current = absTime;
        if (onProgressSaveRef.current) {
          onProgressSaveRef.current(itemRef.current, absTime, absDur);
        }
      }
    };
    const handleEnded = () => {
      setIsPaused(true);
      if (!isLiveMode && hasNextEpisode && onNextEpisode && (seekOffsetRef.current + (video.currentTime || 0)) > 15) {
        if (triggerEpisodeEndedRef.current) triggerEpisodeEndedRef.current();
      }
    };
    const handleError = () => {
      if (hlsRef.current || !video.getAttribute('src')) return;
      if (!forceTranscode) {
        setForceTranscode(true);
      } else {
        setErrorDetail(video.error?.message || `MEDIA_ERR_${video.error?.code || 'UNKNOWN'}`);
        setStatus('ERROR');
      }
    };

    video.addEventListener('playing', handlePlaying);
    video.addEventListener('pause', handlePause);
    video.addEventListener('loadeddata', handleLoadedData);
    video.addEventListener('canplay', handleLoadedData);
    video.addEventListener('canplaythrough', handleLoadedData);
    video.addEventListener('durationchange', handleLoadedData);
    video.addEventListener('timeupdate', handleTimeUpdate);
    video.addEventListener('ended', handleEnded);
    video.addEventListener('error', handleError);
    video.addEventListener('volumechange', handleVolumeChange);

    const handleUnload = () => cleanup();
    window.addEventListener('pagehide', handleUnload);
    window.addEventListener('beforeunload', handleUnload);

    return () => {
      video.removeEventListener('playing', handlePlaying);
      video.removeEventListener('pause', handlePause);
      video.removeEventListener('loadeddata', handleLoadedData);
      video.removeEventListener('canplay', handleLoadedData);
      video.removeEventListener('canplaythrough', handleLoadedData);
      video.removeEventListener('durationchange', handleLoadedData);
      video.removeEventListener('timeupdate', handleTimeUpdate);
      video.removeEventListener('ended', handleEnded);
      video.removeEventListener('error', handleError);
      video.removeEventListener('volumechange', handleVolumeChange);
      window.removeEventListener('pagehide', handleUnload);
      window.removeEventListener('beforeunload', handleUnload);
    };
  }, [item, forceTranscode, hasNextEpisode, isLiveMode, seekOffsetSec]);

  useEffect(() => {
    if (videoRef.current) {
      try { videoRef.current.playbackRate = playbackRate; } catch (_) {}
    }
  }, [playbackRate]);

  const togglePlayPause = () => {
    const v = videoRef.current;
    if (!v) return;
    touchHud();
    if (v.paused) {
      v.play().catch(() => {});
      showToast('▶ Reproduciendo');
    } else {
      v.pause();
      showToast('⏸ Pausado');
    }
  };

  const seekTo = (targetAbsoluteSec, immediate = false) => {
    const v = videoRef.current;
    if (!v || isLiveMode) return;
    touchHud();
    const maxBound = effectiveDuration > 0 ? Math.max(0, effectiveDuration - 2) : Math.max(0, targetAbsoluteSec);
    const clamped = Math.max(0, Math.min(Math.floor(targetAbsoluteSec), maxBound || Math.floor(targetAbsoluteSec)));
    const localTarget = clamped - seekOffsetRef.current;

    if (pendingSeekRef.current === null) {
      let handledInBuffer = false;
      try {
        if (v.seekable && v.seekable.length > 0 && localTarget >= 0) {
          for (let i = 0; i < v.seekable.length; i++) {
            if (localTarget >= v.seekable.start(i) && localTarget <= v.seekable.end(i) - 0.4) {
              v.currentTime = localTarget;
              setLocalTime(localTarget);
              latestTimeRef.current = clamped;
              handledInBuffer = true;
              break;
            }
          }
        }
      } catch (_) {}
      if (handledInBuffer) return;
    }

    pendingSeekRef.current = clamped;
    setPendingSeekSec(clamped);
    if (seekDebounceTimerRef.current) {
      clearTimeout(seekDebounceTimerRef.current);
      seekDebounceTimerRef.current = null;
    }

    const commitSeek = () => {
      const finalTarget = pendingSeekRef.current;
      pendingSeekRef.current = null;
      setPendingSeekSec(null);
      seekDebounceTimerRef.current = null;
      if (finalTarget === null || finalTarget === undefined) return;
      latestTimeRef.current = finalTarget;
      lastSavedSecRef.current = finalTarget;
      setLocalTime(0);
      setSeekOffsetSec(finalTarget);
    };

    if (immediate) {
      commitSeek();
    } else {
      seekDebounceTimerRef.current = setTimeout(commitSeek, 420);
    }
  };

  const seekBy = (deltaSec) => {
    const curLocal = videoRef.current ? (videoRef.current.currentTime || 0) : localTime;
    const base = pendingSeekRef.current !== null ? pendingSeekRef.current : (seekOffsetRef.current + curLocal);
    const nextSec = Math.max(0, base + deltaSec);
    showToast(`${deltaSec > 0 ? '⏩' : '⏪'} ${formatDuration(nextSec)} (${deltaSec > 0 ? '+' : ''}${deltaSec}s)`);
    seekTo(nextSec, false);
  };

  const cycleAspect = () => {
    touchHud();
    const next = (aspectIdx + 1) % ASPECT_MODES.length;
    setAspectIdx(next);
    showToast(`📐 ${ASPECT_MODES[next].label}`);
  };

  const cycleSpeed = () => {
    touchHud();
    const curIdx = PLAYBACK_RATES.indexOf(playbackRate);
    const nextRate = PLAYBACK_RATES[(curIdx + 1) % PLAYBACK_RATES.length];
    setPlaybackRate(nextRate);
    showToast(`⚡ Velocidad ${nextRate}x`);
  };

  const handleSelectAudioTrack = (idx) => {
    touchHud();
    if (!isLiveMode && displayTime > 15) {
      setSeekOffsetSec(Math.floor(displayTime));
      setLocalTime(0);
    }
    setSelectedAudioTrack(idx);
    if (onPreferredAudioChange) {
      onPreferredAudioChange(inferAudioPref(audioTracks[idx], idx));
    }
    setAudioMenuOpen(false);
    showToast(`🔊 Audio Pista ${idx + 1} (recordado)`);
  };

  const unlockAudioContext = () => {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtxRef.current) {
        audioCtxRef.current = new AC();
      }
      if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
        const res = audioCtxRef.current.resume();
        if (res && typeof res.catch === 'function') res.catch(() => {});
      }
    } catch (_) {}
  };

  const applyUnmute = (showNotice = false) => {
    const v = videoRef.current;
    if (!v) return;
    const nextVol = userVolumeRef.current > 0 ? userVolumeRef.current : 1.0;
    userVolumeRef.current = nextVol;
    userMutedRef.current = false;
    autoMutedByPolicyRef.current = false;
    try {
      v.muted = false;
      v.volume = nextVol;
    } catch (_) {}
    setPcVolume(nextVol);
    setNeedsUnmute(false);
    setIsMutedUi(false);
    unlockAudioContext();
    if (v.paused && activeStreamUrl) {
      try {
        const p = v.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch (_) {}
    }
    if (showNotice) showToast('🔊 Sonido activado');
  };

  const handleUnmute = () => {
    applyUnmute(false);
  };

  const toggleMute = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.muted || v.volume === 0 || autoMutedByPolicyRef.current) {
      applyUnmute(true);
    } else {
      userMutedRef.current = true;
      autoMutedByPolicyRef.current = false;
      try { v.muted = true; } catch (_) {}
      setIsMutedUi(true);
      setNeedsUnmute(false);
      showToast('🔇 Audio silenciado');
    }
  };

  const handleVolumeChange = (nextVolRaw) => {
    const nextVol = Math.max(0, Math.min(1, Number(nextVolRaw) || 0));
    userVolumeRef.current = nextVol;
    setPcVolume(nextVol);
    try { localStorage.setItem('tvgo_pc_volume', String(nextVol)); } catch (_) {}
    const v = videoRef.current;
    if (v) {
      try { v.volume = nextVol; } catch (_) {}
      if (nextVol > 0) {
        userMutedRef.current = false;
        autoMutedByPolicyRef.current = false;
        try { v.muted = false; } catch (_) {}
        setNeedsUnmute(false);
        setIsMutedUi(false);
        unlockAudioContext();
      } else {
        userMutedRef.current = true;
        try { v.muted = true; } catch (_) {}
        setIsMutedUi(true);
      }
    }
  };

  useEffect(() => {
    if (isSmartTv || (!needsUnmute && !autoMutedByPolicyRef.current)) return;
    const onFirstGesture = () => {
      applyUnmute(true);
    };
    window.addEventListener('pointerdown', onFirstGesture, true);
    window.addEventListener('keydown', onFirstGesture, true);
    return () => {
      window.removeEventListener('pointerdown', onFirstGesture, true);
      window.removeEventListener('keydown', onFirstGesture, true);
    };
  }, [isSmartTv, needsUnmute]);

  useEffect(() => {
    if (isSmartTv) return;
    const onPcMuteKey = (e) => {
      const tag = e.target && e.target.tagName ? String(e.target.tagName).toLowerCase() : '';
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if (e.key === 'm' || e.key === 'M') {
        if (!videoRef.current || !activeStreamUrl) return;
        e.preventDefault();
        toggleMute();
      }
    };
    window.addEventListener('keydown', onPcMuteKey);
    return () => window.removeEventListener('keydown', onPcMuteKey);
  }, [isSmartTv, activeStreamUrl]);

  useEffect(() => {
    if (!isFullscreen) return;
    const t = setTimeout(() => {
      const fsOverlay = document.querySelector('[data-zone="fs-overlay"]');
      if (!fsOverlay) return;
      const active = document.activeElement;

      if (audioMenuOpen || settingsMenuOpen) {
        const popBtns = getFsSubzoneFocusables(fsOverlay, 'fs-popover');
        if (popBtns.length > 0 && (!active || !popBtns.includes(active))) {
          focusElementSmooth(popBtns.find((b) => b.getAttribute('data-active') === 'true') || popBtns[0]);
        }
        return;
      }

      if (isLiveMode && liveDrawerOpen) {
        const inDrawer = active && active.closest && (active.closest('[data-zone="fs-live-cats"]') || active.closest('[data-zone="fs-live-channels"]'));
        if (!inDrawer) {
          const chBtns = Array.from(fsOverlay.querySelectorAll('[data-zone="fs-live-channels"] button:not(:disabled)')).filter((el) => el.offsetParent !== null);
          const nonClose = chBtns.filter((b) => b.getAttribute('data-role') !== 'close-btn');
          const target = nonClose.find((b) => b.getAttribute('data-active') === 'true') || nonClose[0] || chBtns[0];
          if (target) focusElementSmooth(target);
        }
        return;
      }

      if (!isLiveMode && episodesDrawerOpen) {
        const epDrawer = fsOverlay.querySelector('[data-fs-subzone="fs-ep-drawer"]');
        if (epDrawer && (!active || !epDrawer.contains(active))) {
          const epBtns = getFsSubzoneFocusables(fsOverlay, 'fs-ep-list');
          const seasonBtns = getFsSubzoneFocusables(fsOverlay, 'fs-ep-seasons');
          const headerBtns = getFsSubzoneFocusables(fsOverlay, 'fs-ep-header');
          const target = epBtns.find((b) => b.getAttribute('data-active') === 'true') || epBtns[0]
            || seasonBtns.find((b) => b.getAttribute('data-active') === 'true') || seasonBtns[0]
            || headerBtns[0];
          if (target) focusElementSmooth(target);
        }
        return;
      }

      if (hudVisible) {
        if (isLiveMode) {
          const liveBtns = getFsSubzoneFocusables(fsOverlay, 'fs-live-bar');
          if (liveBtns.length > 0 && (!active || !liveBtns.includes(active))) {
            focusElementSmooth(liveBtns.find((b) => b.getAttribute('data-action') === 'toggle-live-drawer') || liveBtns[0]);
          }
        } else {
          if (endedNextPrompt) {
            const endedBtns = getFsSubzoneFocusables(fsOverlay, 'fs-ended-prompt');
            const curSub = active && active.closest ? active.closest('[data-fs-subzone]')?.getAttribute('data-fs-subzone') : null;
            if (endedBtns.length > 0 && curSub !== 'fs-ended-prompt') {
              focusElementSmooth(endedBtns.find((b) => b.getAttribute('data-action') === 'play-next-now') || endedBtns[0]);
              return;
            }
          }
          const curSub = active && active.closest ? active.closest('[data-fs-subzone]')?.getAttribute('data-fs-subzone') : null;
          const inVodHud = curSub === 'fs-vod-top' || curSub === 'fs-ended-prompt' || curSub === 'fs-vod-row1' || curSub === 'fs-vod-row2';
          if (!inVodHud) {
            const endedBtns = getFsSubzoneFocusables(fsOverlay, 'fs-ended-prompt');
            if (endedBtns.length > 0) {
              focusElementSmooth(endedBtns[0]);
              return;
            }
            const row1 = getFsSubzoneFocusables(fsOverlay, 'fs-vod-row1');
            const target = row1.find((b) => b.getAttribute('data-action') === 'toggle-play') || row1[0]
              || getFsSubzoneFocusables(fsOverlay, 'fs-vod-row2')[0]
              || getFsSubzoneFocusables(fsOverlay, 'fs-vod-top')[0];
            if (target) focusElementSmooth(target);
          }
        }
      }
    }, 60);
    return () => clearTimeout(t);
  }, [isFullscreen, isLiveMode, hudVisible, liveDrawerOpen, episodesDrawerOpen, audioMenuOpen, settingsMenuOpen, endedNextPrompt]);

  useEffect(() => {
    if (!isFullscreen) return;
    const onFsKeyDown = (e) => {
      let code = e.keyCode || e.which;
      if (!code || code === 0) {
        if (e.key === 'ArrowLeft') code = 37;
        else if (e.key === 'ArrowUp') code = 38;
        else if (e.key === 'ArrowRight') code = 39;
        else if (e.key === 'ArrowDown') code = 40;
        else if (e.key === 'Enter') code = 13;
      }
      const isBack = code === 4 || code === 461 || code === 10009 || code === 27 || code === 8 || e.key === 'Escape' || e.key === 'GoBack' || e.key === 'BrowserBack';
      if (isBack) {
        if (audioMenuOpen) { e.preventDefault(); e.stopPropagation(); setAudioMenuOpen(false); return; }
        if (settingsMenuOpen) { e.preventDefault(); e.stopPropagation(); setSettingsMenuOpen(false); return; }
        if (episodesDrawerOpen) { e.preventDefault(); e.stopPropagation(); setEpisodesDrawerOpen(false); return; }
        if (liveDrawerOpen) { e.preventDefault(); e.stopPropagation(); setLiveDrawerOpen(false); return; }
        return;
      }

      if (!isLiveMode) {
        if (code === 412 || e.key === 'MediaRewind') {
          e.preventDefault();
          e.stopPropagation();
          touchHud();
          seekBy(-10);
          return;
        }
        if (code === 417 || e.key === 'MediaFastForward') {
          e.preventDefault();
          e.stopPropagation();
          touchHud();
          seekBy(10);
          return;
        }
      }

      const anyUiOpen = Boolean(hudVisible || liveDrawerOpen || episodesDrawerOpen || audioMenuOpen || settingsMenuOpen);
      if (!anyUiOpen && ((code >= 37 && code <= 40) || code === 13)) {
        e.preventDefault();
        e.stopPropagation();
        touchHud();
        return;
      }

      touchHud();
    };
    window.addEventListener('keydown', onFsKeyDown, true);
    return () => window.removeEventListener('keydown', onFsKeyDown, true);
  }, [isFullscreen, isLiveMode, hudVisible, liveDrawerOpen, episodesDrawerOpen, audioMenuOpen, settingsMenuOpen, displayTime, effectiveDuration, seekOffsetSec]);

  const sliderMax = effectiveDuration > 0 ? Math.max(1, Math.floor(effectiveDuration)) : Math.max(60, Math.floor(displayTime + 30));
  const sliderPct = Math.min(100, Math.max(0, (displayTime / sliderMax) * 100));

  return (
    <div className={isFullscreen ? '' : (compact ? 'space-y-1.5 w-full' : 'space-y-2 w-full')}>
      <div
        data-zone={isFullscreen ? 'fs-overlay' : undefined}
        onMouseMove={isFullscreen ? touchHud : undefined}
        className={
          isFullscreen
            ? 'fixed inset-0 z-[100] w-screen h-screen bg-black flex flex-col justify-center overflow-hidden select-none'
            : 'bg-transparent relative border border-cyan-500/35 w-full flex flex-col justify-center'
        }
      >
        <div
          className={
            isFullscreen
              ? 'relative w-full h-full bg-black flex items-center justify-center'
              : (compact ? 'relative w-full h-[28vh] min-h-[160px] max-h-[290px] bg-transparent' : 'relative w-full pb-[56.25%] bg-transparent')
          }
        >
          <video
            ref={videoRef}
            controls={!isSmartTv && !isLiveMode && !isFullscreen}
            playsInline
            className={`${isFullscreen ? 'w-full h-full bg-black' : 'absolute top-0 left-0 w-full h-full'} ${aspectObj.cls} cursor-pointer`}
            onClick={() => {
              if (needsUnmute) {
                handleUnmute();
                return;
              }
              if (isFullscreen) {
                touchHud();
                if (isLiveMode) {
                  setLiveDrawerOpen((prev) => !prev);
                } else if (!episodesDrawerOpen) {
                  togglePlayPause();
                }
              } else if (item && onEnterFullscreen) {
                onEnterFullscreen();
              }
            }}
          />

          {!item && (
            <div className="absolute inset-0 bg-[#050C1A] flex flex-col items-center justify-center p-4 text-center pointer-events-none">
              <div className="w-10 h-10 rounded-2xl bg-cyan-500/15 border border-cyan-400/30 flex items-center justify-center text-cyan-300 font-black text-sm mb-2">
                TV
              </div>
              <span className="text-xs text-slate-300 font-bold">
                {isLiveMode ? 'Selecciona un canal para ver en la minipantalla' : 'Selecciona un título o capítulo para reproducir aquí'}
              </span>
            </div>
          )}

          {needsUnmute && (
            <button
              onClick={() => applyUnmute(true)}
              className="absolute top-3 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs sm:text-sm shadow-2xl flex items-center gap-2 whitespace-nowrap border border-amber-200"
            >
              <span>🔇 Sonido silenciado — Clic para activar audio</span>
            </button>
          )}

          {item && status === 'LOADING' && (
            <div className="absolute inset-0 bg-black/75 flex flex-col items-center justify-center pointer-events-none z-20">
              <div className="w-10 h-10 border-4 border-cyan-400 border-t-transparent rounded-full animate-spin mb-2"></div>
              <span className="text-xs sm:text-sm text-cyan-300 font-bold">
                {statusNote}
              </span>
            </div>
          )}

          {item && status === 'ERROR' && (
            <div className="absolute inset-0 bg-black/90 flex flex-col items-center justify-center p-4 text-center space-y-2 z-30">
              <p className="text-amber-400 font-bold text-xs sm:text-sm">Señal temporalmente no disponible</p>
              {errorDetail && (
                <p className="text-[0.72rem] text-slate-400 font-mono max-w-xs truncate">{errorDetail}</p>
              )}
              <div className="flex items-center gap-2 pt-1">
                <button
                  onClick={() => {
                    setForceTranscode(true);
                    setReloadNonce((n) => n + 1);
                  }}
                  className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-black shadow-xl"
                >
                  🔄 Reconectar (Modo Compatible)
                </button>
                {isFullscreen && onExitFullscreen && (
                  <button
                    onClick={onExitFullscreen}
                    className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold"
                  >
                    Salir
                  </button>
                )}
              </div>
            </div>
          )}

          {/* TOAST VISUAL DE SEEK / ASPECTO / VELOCIDAD EN PANTALLA COMPLETA */}
          {isFullscreen && seekToast && (
            <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-40 px-5 py-2.5 rounded-2xl bg-black/80 border border-white/20 text-white font-black text-base shadow-2xl pointer-events-none">
              {seekToast}
            </div>
          )}

          {/* HUD PANTALLA COMPLETA — IMAGEN 2 (TV EN VIVO + DRAWER LATERAL DE CANALES) */}
          {isFullscreen && isLiveMode && (
            <>
              {liveDrawerOpen && (
                <div className="absolute inset-y-0 left-0 z-30 w-[72%] sm:w-[58%] max-w-[740px] bg-black/85 backdrop-blur-md border-r border-white/15 flex shadow-2xl">
                  {/* SUBCOLUMNA CATEGORÍAS */}
                  <div data-zone="fs-live-cats" className="w-[44%] h-full flex flex-col border-r border-white/15 bg-black/40">
                    <div className="p-2.5 border-b border-white/15 flex items-center justify-between gap-2 shrink-0">
                      <button
                        data-role="close-btn"
                        onClick={() => setLiveDrawerOpen(false)}
                        className="flex items-center gap-2 text-xs sm:text-sm font-black text-white hover:text-cyan-300"
                      >
                        <span className="w-7 h-7 rounded-full bg-indigo-600/80 flex items-center justify-center text-xs">←</span>
                        <span>Lista de canales</span>
                      </button>
                    </div>
                    <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-white/5">
                      {[
                        { id: 'ALL', label: 'TODO', count: liveCatalog.length },
                        { id: 'FAVORITES', label: 'FAVORITOS', count: liveCatalog.filter((c) => (favorites || []).includes(c.id)).length },
                        { id: 'HISTORY', label: 'CHANNELS HISTORY', count: (watchHistory || []).filter((h) => h.type === 'LIVE').length }
                      ].map((special) => (
                        <button
                          key={special.id}
                          data-active={liveDrawerCat === special.id ? 'true' : 'false'}
                          onClick={() => {
                            if (liveDrawerCat === special.id) {
                              const ch = document.querySelector('[data-zone="fs-live-channels"] button:not([data-role="close-btn"]):not(:disabled)');
                              if (ch) focusElementSmooth(ch);
                            } else {
                              setLiveDrawerCat(special.id);
                            }
                          }}
                          className={`w-full px-3 py-2 text-left text-xs font-bold flex items-center justify-between gap-2 transition ${
                            liveDrawerCat === special.id ? 'bg-amber-500 text-slate-950 font-black' : 'text-slate-200 hover:bg-white/10 focus:bg-sky-500/40 focus:text-white'
                          }`}
                        >
                          <span className="truncate">{special.label}</span>
                          <span className="text-[0.78rem] font-mono shrink-0">{special.count}</span>
                        </button>
                      ))}
                      {liveCategories.map((cat) => {
                        const cid = String(cat.category_id);
                        const activeCat = liveDrawerCat === cid;
                        const catLocked = Boolean(isLockedAdult && isAdultText(cat.category_name));
                        return (
                          <button
                            key={cid}
                            data-active={activeCat ? 'true' : 'false'}
                            onClick={() => {
                              if (catLocked && onRequestParentalUnlock) {
                                onRequestParentalUnlock(`Contenido protegido (${cat.category_name})`, () => setLiveDrawerCat(cid));
                                return;
                              }
                              if (activeCat) {
                                const ch = document.querySelector('[data-zone="fs-live-channels"] button:not([data-role="close-btn"]):not(:disabled)');
                                if (ch) focusElementSmooth(ch);
                              } else {
                                setLiveDrawerCat(cid);
                              }
                            }}
                            className={`w-full px-3 py-2 text-left text-xs font-semibold flex items-center justify-between gap-2 transition ${
                              activeCat ? 'bg-amber-500 text-slate-950 font-black' : 'text-slate-200 hover:bg-white/10 focus:bg-sky-500/40 focus:text-white'
                            }`}
                          >
                            <span className="truncate">
                        {catLocked ? `🔒 ${cat.category_name}` : cat.category_name}
                      </span>
                            <span className="text-[0.78rem] font-mono shrink-0">{liveCategoryCounts[cid] || 0}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* SUBCOLUMNA CANALES */}
                  <div data-zone="fs-live-channels" className="w-[56%] h-full flex flex-col bg-black/25">
                    <div className="px-3 py-2.5 border-b border-white/15 flex items-center justify-between text-[0.78rem] font-bold text-cyan-300 shrink-0">
                      <span>{liveDrawerChannels.length} canales</span>
                      <button
                        data-role="close-btn"
                        onClick={() => setLiveDrawerOpen(false)}
                        className="px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-white"
                      >
                        Ocultar
                      </button>
                    </div>
                    <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-white/5">
                      {liveDrawerChannels.map((ch) => {
                        const isCurrent = item?.id === ch.id;
                        return (
                          <button
                            key={ch.id}
                            data-active={isCurrent ? 'true' : 'false'}
                            onClick={() => {
                              if (isCurrent) {
                                setLiveDrawerOpen(false);
                              } else if (onSelectChannel) {
                                onSelectChannel(ch);
                              }
                            }}
                            className={`w-full px-2.5 py-2 text-left flex items-center gap-2.5 transition ${
                              isCurrent
                                ? 'bg-sky-400 text-slate-950 font-black'
                                : 'text-white hover:bg-white/10 focus:bg-sky-500/40 focus:text-white'
                            }`}
                          >
                            <div className="w-8 h-8 rounded bg-slate-950/90 p-0.5 flex items-center justify-center shrink-0">
                              {ch.logo ? (
                                <img src={ch.logo} alt="" className="w-full h-full object-contain" loading="lazy" onError={e => { e.target.style.display = 'none'; }} />
                              ) : (
                                <span className="text-[0.65rem] font-black text-cyan-400">TV</span>
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-bold truncate">{ch.title}</div>
                              <div className={`text-[0.72rem] truncate ${isCurrent ? 'text-slate-900/80 font-semibold' : 'text-slate-400'}`}>
                                {isCurrent ? '▶ Viendo ahora · Clic para ocultar lista' : ch.categoryName}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* BARRA INFERIOR LIVE PANTALLA COMPLETA */}
              {hudVisible && !liveDrawerOpen && (
                <div data-fs-subzone="fs-live-bar" className="absolute inset-x-0 bottom-0 z-30 bg-gradient-to-t from-black/95 via-black/75 to-transparent pt-10 pb-4 px-5 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <button
                      onClick={onExitFullscreen}
                      className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 text-white font-black flex items-center justify-center text-sm shrink-0"
                      title="Volver a columnas"
                    >
                      ←
                    </button>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="px-1.5 py-0.5 rounded bg-rose-600 text-[0.65rem] font-black text-white">EN VIVO</span>
                        <span className="text-[0.78rem] text-cyan-300 truncate">{item?.categoryName}</span>
                      </div>
                      <div className="text-sm font-black text-white truncate">{item?.title}</div>
                      {liveEpg && liveEpg.now && (
                        <div className="text-[0.74rem] text-cyan-200 truncate mt-0.5">
                          📺 Ahora: {liveEpg.now.title}
                          {(liveEpg.now.startLabel || liveEpg.now.endLabel) ? ` (${liveEpg.now.startLabel}–${liveEpg.now.endLabel})` : ''}
                          {liveEpg.next ? ` · ⏭ ${liveEpg.next.title}` : ''}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      data-action="toggle-live-drawer"
                      onClick={() => setLiveDrawerOpen(true)}
                      className="px-3.5 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-black text-xs flex items-center gap-1.5 shadow-lg"
                    >
                      <span>☰</span> Lista de canales
                    </button>
                    {onZapChannel && (
                      <>
                        <button
                          onClick={() => onZapChannel(-1)}
                          className="px-3 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white font-bold text-xs"
                        >
                          ◀ Anterior
                        </button>
                        <button
                          onClick={() => onZapChannel(1)}
                          className="px-3 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white font-bold text-xs"
                        >
                          Siguiente ▶
                        </button>
                      </>
                    )}
                    <button
                      onClick={cycleAspect}
                      className="px-3 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white font-bold text-xs"
                    >
                      📐 {aspectObj.label}
                    </button>
                    {!isSmartTv && (
                      <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/15 text-white">
                        <button
                          type="button"
                          onClick={toggleMute}
                          title={isMutedUi || pcVolume === 0 ? 'Activar audio (M)' : 'Silenciar (M)'}
                          className="text-xs font-black hover:text-cyan-300"
                        >
                          {isMutedUi || pcVolume === 0 ? '🔇' : '🔊'}
                        </button>
                        <input
                          type="range"
                          min="0"
                          max="1"
                          step="0.05"
                          value={isMutedUi ? 0 : pcVolume}
                          onChange={(e) => handleVolumeChange(e.target.value)}
                          aria-label="Volumen"
                          className="w-20 accent-cyan-400 cursor-pointer"
                        />
                        <span className="text-[0.68rem] font-mono w-8 text-right">{isMutedUi ? '0%' : `${Math.round(pcVolume * 100)}%`}</span>
                      </div>
                    )}
                    {onToggleFavorite && (
                      <button
                        onClick={onToggleFavorite}
                        className="px-3 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white font-bold text-xs"
                      >
                        {isFavorite ? '⭐ Guardado' : '☆ Favorito'}
                      </button>
                    )}
                    <button
                      onClick={onExitFullscreen}
                      className="px-3 py-2 rounded-xl bg-rose-600/80 hover:bg-rose-500 text-white font-bold text-xs"
                    >
                      ✕ Salir
                    </button>
                  </div>
                </div>
              )}
            </>
          )}

          {/* HUD PANTALLA COMPLETA — IMAGEN 3 (CINE) E IMAGEN 4 (SERIES) */}
          {isFullscreen && !isLiveMode && (
            <>
              {/* TOP BAR HUD */}
              {hudVisible && (
                <div data-fs-subzone="fs-vod-top" className="absolute inset-x-0 top-0 z-30 bg-gradient-to-b from-black/90 via-black/55 to-transparent px-5 py-4 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <button
                      onClick={onExitFullscreen}
                      className="w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white font-black flex items-center justify-center text-lg shrink-0"
                      title="Volver"
                    >
                      ←
                    </button>
                    <div className="min-w-0">
                      <h2 className="text-sm sm:text-base font-black text-white truncate">{item?.title}</h2>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() => {
                        touchHud();
                        setForceTranscode(true);
                        setReloadNonce((n) => n + 1);
                        showToast('🔄 Modo Compatible');
                      }}
                      title="Reconectar en Modo Compatible"
                      className="w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center text-sm font-bold"
                    >
                      🔄
                    </button>
                    {(audioTracks.length > 1 || /dual/i.test(item?.title || '')) && (
                      <button
                        onClick={() => {
                          touchHud();
                          setAudioMenuOpen((prev) => !prev);
                          setSettingsMenuOpen(false);
                          setEpisodesDrawerOpen(false);
                        }}
                        title="Idioma / Audio"
                        className="px-3 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center gap-1.5 text-xs font-bold"
                      >
                        <span>🔊</span>
                        <span className="hidden sm:inline">Audio</span>
                      </button>
                    )}
                    <button
                      onClick={() => {
                        touchHud();
                        setSettingsMenuOpen((prev) => !prev);
                        setAudioMenuOpen(false);
                        setEpisodesDrawerOpen(false);
                      }}
                      title="Opciones de reproducción"
                      className="w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center text-base font-bold"
                    >
                      ⚙
                    </button>
                  </div>
                </div>
              )}

              {/* POPOVER DE IDIOMA / AUDIO EN PANTALLA COMPLETA */}
              {audioMenuOpen && (
                <div data-fs-subzone="fs-popover" className="absolute top-16 right-5 z-40 w-72 rounded-2xl bg-[#07152B]/95 border border-cyan-400/40 p-3 shadow-2xl space-y-2">
                  <div className="flex items-center justify-between text-xs font-black text-cyan-300">
                    <span>🔊 Seleccionar Idioma / Audio</span>
                    <button onClick={() => setAudioMenuOpen(false)} className="text-slate-300 hover:text-white">✕</button>
                  </div>
                  {preferredAudio && preferredAudio !== 'auto' && (
                    <div className="flex items-center justify-between gap-2 text-[0.7rem] px-2 py-1 rounded-lg bg-emerald-500/15 border border-emerald-400/30 text-emerald-200">
                      <span>Preferido: {preferredAudio === 'es' ? 'Español / Latino' : preferredAudio === 'en' ? 'Inglés / Original' : preferredAudio.replace('track:', 'Pista ')}</span>
                      {onPreferredAudioChange && (
                        <button onClick={() => onPreferredAudioChange('auto')} className="underline font-bold text-white">Auto</button>
                      )}
                    </div>
                  )}
                  <div className="space-y-1.5">
                    {(audioTracks.length > 1
                      ? audioTracks
                      : [
                          { index: 0, label: 'Español / Latino (Pista 1)' },
                          { index: 1, label: 'Inglés / Original (Pista 2)' }
                        ]
                    ).map((tr) => (
                      <button
                        key={tr.index}
                        data-active={selectedAudioTrack === tr.index ? 'true' : 'false'}
                        onClick={() => handleSelectAudioTrack(tr.index)}
                        className={`w-full px-3 py-2 rounded-xl text-left text-xs font-bold transition ${
                          selectedAudioTrack === tr.index
                            ? 'bg-sky-400 text-slate-950 font-black'
                            : 'bg-slate-900 text-slate-200 hover:bg-white/10 focus:bg-sky-500/40 focus:text-white'
                        }`}
                      >
                        {tr.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* POPOVER CONFIGURACIÓN (VELOCIDAD / ASPECTO / FAVORITO) */}
              {settingsMenuOpen && (
                <div data-fs-subzone="fs-popover" className="absolute top-16 right-5 z-40 w-72 rounded-2xl bg-[#07152B]/95 border border-cyan-400/40 p-3 shadow-2xl space-y-3">
                  <div className="flex items-center justify-between text-xs font-black text-cyan-300">
                    <span>⚙ Opciones del Reproductor</span>
                    <button onClick={() => setSettingsMenuOpen(false)} className="text-slate-300 hover:text-white">✕</button>
                  </div>
                  <div className="space-y-1.5">
                    <div className="text-[0.78rem] font-bold text-slate-300">Velocidad de reproducción</div>
                    <div className="flex flex-wrap gap-1.5">
                      {PLAYBACK_RATES.map((r) => (
                        <button
                          key={r}
                          data-active={playbackRate === r ? 'true' : 'false'}
                          onClick={() => { touchHud(); setPlaybackRate(r); showToast(`⚡ ${r}x`); }}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold ${
                            playbackRate === r ? 'bg-sky-400 text-slate-950 font-black' : 'bg-slate-900 text-slate-200 hover:bg-white/10 focus:bg-sky-500/40 focus:text-white'
                          }`}
                        >
                          {r}x
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <div className="text-[0.78rem] font-bold text-slate-300">Relación de aspecto</div>
                    <div className="flex flex-wrap gap-1.5">
                      {ASPECT_MODES.map((m, idx) => (
                        <button
                          key={m.id}
                          data-active={aspectIdx === idx ? 'true' : 'false'}
                          onClick={() => { touchHud(); setAspectIdx(idx); showToast(`📐 ${m.label}`); }}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold ${
                            aspectIdx === idx ? 'bg-sky-400 text-slate-950 font-black' : 'bg-slate-900 text-slate-200 hover:bg-white/10 focus:bg-sky-500/40 focus:text-white'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* PANEL DE EPISODIOS DENTRO DE PANTALLA COMPLETA (SERIES - IMAGEN 4) */}
              {episodesDrawerOpen && seriesEpisodes.length > 0 && (
                <div data-fs-subzone="fs-ep-drawer" className="absolute inset-y-0 left-0 z-40 w-[78%] sm:w-[460px] bg-black/90 backdrop-blur-md border-r border-white/15 p-4 flex flex-col gap-3 shadow-2xl">
                  <div data-fs-subzone="fs-ep-header" className="flex items-center justify-between gap-2 pb-2 border-b border-white/15 shrink-0">
                    <div className="min-w-0">
                      <div className="text-sm font-black text-white truncate">{seriesInfo?.title || 'Episodios'}</div>
                      <div className="text-[0.78rem] text-cyan-300 font-semibold">
                        Temporada {selectedSeason} · {fsSeasonEpisodes.length} capítulos
                      </div>
                    </div>
                    <button
                      onClick={() => setEpisodesDrawerOpen(false)}
                      className="px-3 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-bold text-white shrink-0"
                    >
                      Cerrar
                    </button>
                  </div>

                  {seriesSeasons.length > 0 && (
                    <div data-fs-subzone="fs-ep-seasons" className="flex items-center gap-1.5 overflow-x-auto pb-1 shrink-0">
                      {seriesSeasons.map((sNum) => (
                        <button
                          key={sNum}
                          data-active={String(selectedSeason) === String(sNum) ? 'true' : 'false'}
                          onClick={() => {
                            if (String(selectedSeason) === String(sNum)) {
                              const epBtn = document.querySelector('[data-fs-subzone="fs-ep-list"] button:not(:disabled)');
                              if (epBtn) focusElementSmooth(epBtn);
                            } else if (onSelectSeason) {
                              onSelectSeason(String(sNum));
                            }
                          }}
                          className={`px-3 py-1 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 ${
                            String(selectedSeason) === String(sNum)
                              ? 'bg-sky-400 text-slate-950 font-black'
                              : 'bg-slate-900 text-slate-200 hover:bg-white/15 focus:bg-sky-500/40 focus:text-white'
                          }`}
                        >
                          Temporada {sNum} ({seasonCounts[sNum] || 0})
                        </button>
                      ))}
                    </div>
                  )}

                  <div data-fs-subzone="fs-ep-list" className="flex-1 min-h-0 overflow-y-auto space-y-1.5 pr-1">
                    {fsSeasonEpisodes.map((ep) => {
                      const isEpCur = item?.id === ep.id;
                      return (
                        <button
                          key={ep.id}
                          data-active={isEpCur ? 'true' : 'false'}
                          onClick={() => {
                            if (onSelectEpisode) onSelectEpisode(ep);
                            setEpisodesDrawerOpen(false);
                          }}
                          className={`w-full px-3 py-2 rounded-xl text-left text-xs font-bold flex items-center justify-between gap-2 transition ${
                            isEpCur
                              ? 'bg-sky-400 text-slate-950 font-black'
                              : 'bg-slate-900/85 text-slate-100 hover:bg-white/15 focus:bg-sky-500/40 focus:text-white'
                          }`}
                        >
                          <span className="truncate">▶ {ep.shortTitle || ep.title}</span>
                          <span className="text-[0.72rem] shrink-0 opacity-85">T{ep.seasonNum}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* AVISO AL TERMINAR CAPÍTULO (CON CUENTA REGRESIVA AUTOMÁTICA) */}
              {endedNextPrompt && hasNextEpisode && onNextEpisode && (
                <div
                  data-fs-subzone="fs-ended-prompt"
                  className="absolute bottom-36 right-6 z-40 rounded-2xl bg-[#07152B]/95 border border-cyan-400/60 p-3.5 shadow-2xl flex flex-col sm:flex-row items-start sm:items-center gap-3 max-w-md"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-xs sm:text-sm font-black text-white">
                      {autoNextCountdown !== null
                        ? `⏭ Siguiente episodio en ${autoNextCountdown}s...`
                        : 'Capítulo finalizado'}
                    </div>
                    {nextEpisodeTitle && (
                      <div className="text-[0.72rem] text-cyan-300 font-semibold truncate mt-0.5">{nextEpisodeTitle}</div>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      data-action="play-next-now"
                      onClick={() => {
                        setAutoNextCountdown(null);
                        setEndedNextPrompt(false);
                        onNextEpisode();
                      }}
                      className="px-3.5 py-1.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-black text-xs"
                    >
                      ⏭ Reproducir ahora
                    </button>
                    <button
                      data-action="cancel-auto-next"
                      onClick={() => {
                        setAutoNextCountdown(null);
                        setEndedNextPrompt(false);
                      }}
                      className="px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white font-bold text-xs"
                    >
                      ✕ Cancelar
                    </button>
                  </div>
                </div>
              )}

              {/* BOTTOM BAR HUD (CINE / SERIES) */}
              {hudVisible && (
                <div className="absolute inset-x-0 bottom-0 z-30 bg-gradient-to-t from-black/95 via-black/80 to-transparent pt-10 pb-4 px-5 space-y-3">
                  {/* FILA 1: PLAY/PAUSE, -10s, +10s, TIEMPOS Y BARRA DE PROGRESO */}
                  <div data-fs-subzone="fs-vod-row1" className="flex items-center gap-2.5 sm:gap-3">
                    <button
                      onClick={togglePlayPause}
                      data-action="toggle-play"
                      className="w-10 h-10 rounded-full bg-sky-400 hover:bg-sky-300 text-slate-950 font-black flex items-center justify-center text-base shadow-lg shrink-0"
                      title={isPaused ? 'Reproducir' : 'Pausar'}
                    >
                      {isPaused ? '▶' : '⏸'}
                    </button>
                    <button
                      onClick={() => seekBy(-30)}
                      data-action="seek-back-30"
                      className="px-2.5 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white font-extrabold text-xs shrink-0"
                      title="Retroceder 30 segundos"
                    >
                      ⏪ -30s
                    </button>
                    <button
                      onClick={() => seekBy(-10)}
                      data-action="seek-back"
                      className="px-2.5 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white font-extrabold text-xs shrink-0"
                      title="Retroceder 10 segundos"
                    >
                      -10s
                    </button>
                    <button
                      onClick={() => seekBy(10)}
                      data-action="seek-fwd"
                      className="px-2.5 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white font-extrabold text-xs shrink-0"
                      title="Adelantar 10 segundos"
                    >
                      +10s
                    </button>
                    <button
                      onClick={() => seekBy(30)}
                      data-action="seek-fwd-30"
                      className="px-2.5 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white font-extrabold text-xs shrink-0"
                      title="Adelantar 30 segundos"
                    >
                      +30s ⏩
                    </button>

                    <span className="text-xs font-mono font-bold text-white w-14 text-right shrink-0">
                      {formatDuration(displayTime)}
                    </span>

                    <div className="flex-1 relative flex items-center">
                      <div className="w-full h-1.5 bg-white/25 rounded-full overflow-hidden pointer-events-none">
                        <div className="h-full bg-sky-400 rounded-full" style={{ width: `${sliderPct}%` }} />
                      </div>
                      <input
                        type="range"
                        tabIndex={-1}
                        min={0}
                        max={sliderMax}
                        value={Math.min(Math.floor(displayTime), sliderMax)}
                        onChange={(e) => seekTo(Number(e.target.value))}
                        className="absolute inset-0 w-full opacity-0 cursor-pointer"
                        aria-label="Barra de progreso"
                      />
                    </div>

                    <span className="text-xs font-mono font-bold text-slate-200 w-16 shrink-0">
                      {effectiveDuration > 0 ? formatDuration(effectiveDuration) : '--:--'}
                    </span>
                  </div>

                  {/* FILA 2: EPISODIOS, RELACIÓN DE ASPECTO, VELOCIDAD, AUDIO, SIGUIENTE EPISODIO */}
                  <div data-fs-subzone="fs-vod-row2" className="flex flex-wrap items-center gap-3 text-xs font-bold text-slate-100">
                    {seriesEpisodes.length > 0 && (
                      <button
                        data-action="toggle-episodes"
                        onClick={() => {
                          touchHud();
                          setEpisodesDrawerOpen((prev) => !prev);
                          setAudioMenuOpen(false);
                          setSettingsMenuOpen(false);
                        }}
                        className="px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white font-extrabold flex items-center gap-1.5"
                      >
                        <span>📋</span> EPISODIOS
                      </button>
                    )}
                    <button
                      data-action="cycle-aspect"
                      onClick={cycleAspect}
                      className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold flex items-center gap-1.5"
                    >
                      <span>📐</span> Relación de aspecto ({aspectObj.label})
                    </button>
                    <button
                      data-action="cycle-speed"
                      onClick={cycleSpeed}
                      className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold flex items-center gap-1.5"
                    >
                      <span>⚡</span> Velocidad ({playbackRate}x)
                    </button>
                    {!isSmartTv && (
                      <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white/10 text-white">
                        <button
                          type="button"
                          onClick={toggleMute}
                          title={isMutedUi || pcVolume === 0 ? 'Activar audio (M)' : 'Silenciar (M)'}
                          className="text-xs font-black hover:text-cyan-300"
                        >
                          {isMutedUi || pcVolume === 0 ? '🔇' : '🔊'}
                        </button>
                        <input
                          type="range"
                          min="0"
                          max="1"
                          step="0.05"
                          value={isMutedUi ? 0 : pcVolume}
                          onChange={(e) => handleVolumeChange(e.target.value)}
                          aria-label="Volumen"
                          className="w-20 accent-cyan-400 cursor-pointer"
                        />
                        <span className="text-[0.68rem] font-mono w-8 text-right">{isMutedUi ? '0%' : `${Math.round(pcVolume * 100)}%`}</span>
                      </div>
                    )}
                    {(audioTracks.length > 1 || /dual/i.test(item?.title || '')) && (
                      <button
                        data-action="toggle-audio"
                        onClick={() => {
                          touchHud();
                          setAudioMenuOpen((prev) => !prev);
                          setEpisodesDrawerOpen(false);
                          setSettingsMenuOpen(false);
                        }}
                        className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold flex items-center gap-1.5"
                      >
                        <span>🔊</span> Audio (Pista {selectedAudioTrack + 1})
                      </button>
                    )}
                    {seriesEpisodes.length > 0 && (
                      <button
                        data-action="next-episode"
                        disabled={!hasNextEpisode}
                        onClick={() => {
                          touchHud();
                          if (onNextEpisode) onNextEpisode();
                        }}
                        className={`px-3 py-1.5 rounded-xl font-extrabold flex items-center gap-1.5 ${
                          hasNextEpisode
                            ? 'bg-sky-500/85 hover:bg-sky-400 text-slate-950'
                            : 'bg-white/5 text-slate-500 cursor-not-allowed'
                        }`}
                      >
                        <span>⏭</span> Siguiente episodio
                      </button>
                    )}
                    {seriesEpisodes.length > 0 && onToggleAutoNextEpisode && (
                      <button
                        data-action="toggle-auto-next"
                        onClick={() => {
                          touchHud();
                          onToggleAutoNextEpisode();
                          showToast(!autoNextEpisode ? '🔁 Auto-siguiente ACTIVADO' : '⏸ Auto-siguiente DESACTIVADO');
                        }}
                        className={`px-3 py-1.5 rounded-xl font-bold flex items-center gap-1.5 border ${
                          autoNextEpisode
                            ? 'bg-emerald-500/25 border-emerald-400/60 text-emerald-200'
                            : 'bg-white/10 border-white/15 text-slate-200'
                        }`}
                      >
                        <span>{autoNextEpisode ? '🔁' : '⏸'}</span> Auto-siguiente: {autoNextEpisode ? 'ON' : 'OFF'}
                      </button>
                    )}
                    <button
                      data-action="restart-vod"
                      onClick={() => {
                        touchHud();
                        if (onClearProgress && item?.id) onClearProgress(item.id, item?.seriesItemId || null);
                        seekTo(0, true);
                        showToast('↺ Desde el inicio');
                      }}
                      className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold flex items-center gap-1.5"
                    >
                      <span>↺</span> Inicio
                    </button>
                    {onToggleFavorite && (
                      <button
                        onClick={onToggleFavorite}
                        className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white font-bold ml-auto"
                      >
                        {isFavorite ? '⭐ Guardado' : '☆ Favorito'}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* BARRA DE AUTO-SIGUIENTE EN MINIPANTALLA (SERIES NO-FULLSCREEN) */}
      {!isFullscreen && !isLiveMode && endedNextPrompt && hasNextEpisode && onNextEpisode && (
        <div className="rounded-xl bg-[#07152B]/95 border border-cyan-400/50 px-3 py-1.5 flex items-center justify-between gap-2 shadow-lg">
          <span className="text-[0.75rem] font-black text-white truncate">
            {autoNextCountdown !== null ? `⏭ Siguiente episodio en ${autoNextCountdown}s...` : 'Capítulo finalizado'}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => {
                setAutoNextCountdown(null);
                setEndedNextPrompt(false);
                onNextEpisode();
              }}
              className="px-2.5 py-1 rounded-lg bg-sky-400 hover:bg-sky-300 text-slate-950 font-black text-[0.72rem]"
            >
              ⏭ Siguiente ahora
            </button>
            <button
              onClick={() => {
                setAutoNextCountdown(null);
                setEndedNextPrompt(false);
              }}
              className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-bold text-[0.72rem]"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* CONTROL DE VOLUMEN Y SILENCIO SOLO EN PC (MINIPANTALLA) */}
      {!isFullscreen && !isSmartTv && item && (
        <div className="rounded-xl bg-[#07152B]/90 border border-cyan-500/25 px-3 py-1.5 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={toggleMute}
            className={`px-2.5 py-1 rounded-lg text-[0.72rem] font-black transition flex items-center gap-1.5 ${
              isMutedUi || pcVolume === 0
                ? 'bg-amber-400 hover:bg-amber-300 text-slate-950'
                : 'bg-slate-800 hover:bg-slate-700 text-cyan-200'
            }`}
          >
            <span>{isMutedUi || pcVolume === 0 ? '🔇' : '🔊'}</span>
            <span>{isMutedUi || pcVolume === 0 ? 'Activar audio' : 'Audio activo'}</span>
          </button>
          <div className="flex items-center gap-2 flex-1 max-w-[180px]">
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={isMutedUi ? 0 : pcVolume}
              onChange={(e) => handleVolumeChange(e.target.value)}
              aria-label="Volumen"
              className="w-full accent-cyan-400 cursor-pointer"
            />
            <span className="text-[0.7rem] font-mono text-slate-300 w-9 text-right">
              {isMutedUi ? '0%' : `${Math.round(pcVolume * 100)}%`}
            </span>
          </div>
        </div>
      )}

      {/* SELECTOR DE PISTA DE AUDIO EN MINIPANTALLA (MODO NO-FULLSCREEN) */}
      {!isFullscreen && !isLiveMode && item && (audioTracks.length > 1 || /dual/i.test(item.title || '')) && (
        <div className={`rounded-xl bg-[#07152B]/90 border border-cyan-500/30 flex flex-wrap items-center justify-between ${compact ? 'px-2.5 py-1 gap-1.5' : 'px-3 py-2 gap-2'}`}>
          <span className={`${compact ? 'text-[0.72rem]' : 'text-[0.78rem]'} font-black text-cyan-300 flex items-center gap-1.5`}>
            <span>🔊 Idioma / Audio:</span>
            {preferredAudio && preferredAudio !== 'auto' && (
              <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-bold text-[0.65rem]">
                Auto: {preferredAudio === 'es' ? 'Español' : preferredAudio === 'en' ? 'Inglés' : preferredAudio.replace('track:', 'P')}
              </span>
            )}
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {(audioTracks.length > 1
              ? audioTracks
              : [
                  { index: 0, label: 'Español / Latino (Pista 1)' },
                  { index: 1, label: 'Inglés / Original (Pista 2)' }
                ]
            ).map((tr) => (
              <button
                key={tr.index}
                onClick={() => handleSelectAudioTrack(tr.index)}
                className={`rounded-lg font-bold transition ${compact ? 'px-2 py-0.5 text-[0.72rem]' : 'px-2.5 py-1 text-[0.78rem]'} ${
                  selectedAudioTrack === tr.index
                    ? 'bg-gradient-to-r from-cyan-400 to-sky-500 text-slate-950 font-black shadow'
                    : 'bg-slate-900 text-slate-300 hover:bg-cyan-500/20'
                }`}
              >
                {tr.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

if (typeof React !== 'undefined' && typeof ReactDOM !== 'undefined' && document.getElementById('root')) {
  ReactDOM.createRoot(document.getElementById('root')).render(<App />);
}
