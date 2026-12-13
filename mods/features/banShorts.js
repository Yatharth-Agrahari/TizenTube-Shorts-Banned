// Hard-ban YouTube Shorts across feeds, sidebar, channel tabs, search, and playback.
(function initBanShorts() {
  const SHORTS_MARKERS = [
    'reelShelfRenderer',
    'shortsLockupViewModel',
    'reelWatchEndpoint',
    'reelItemRenderer',
    'FEshorts',
    'TILE_CONTENT_TYPE_SHORTS',
    'TILE_STYLE_YTSHORTS',
    '/shorts/',
    'reelPlayerOverlayRenderer'
  ];

  function hasShortsMarker(str) {
    for (let i = 0; i < SHORTS_MARKERS.length; i++) {
      if (str.includes(SHORTS_MARKERS[i])) return true;
    }
    return false;
  }

  function isShortsEndpoint(ep) {
    if (!ep || typeof ep !== 'object') return false;
    if (ep.reelWatchEndpoint) return true;
    const browse = ep.browseEndpoint;
    if (browse) {
      if (browse.browseId === 'FEshorts') return true;
      if (typeof browse.canonicalBaseUrl === 'string' && browse.canonicalBaseUrl.endsWith('/shorts')) {
        return true;
      }
    }
    return false;
  }

  function isShortItem(item) {
    if (!item || typeof item !== 'object') return false;

    // Direct Shorts shelves and lockups
    if (item.reelShelfRenderer || item.shortsLockupViewModel || item.reelItemRenderer) {
      return true;
    }

    // Sidebar / pivot / guide entries
    if (
      isShortsEndpoint(item.pivotBarItemRenderer?.navigationEndpoint) ||
      isShortsEndpoint(item.guideEntryRenderer?.navigationEndpoint) ||
      isShortsEndpoint(item.navigationEndpoint) ||
      isShortsEndpoint(item.endpoint) ||
      isShortsEndpoint(item.onSelectCommand)
    ) {
      return true;
    }

    // Channel "Shorts" tab
    if (isShortsEndpoint(item.tabRenderer?.endpoint)) {
      return true;
    }

    // TV tiles (Home, Search, Subscriptions, History, Channels, Related)
    const tile = item.tileRenderer;
    if (tile) {
      if (
        tile.contentType === 'TILE_CONTENT_TYPE_SHORTS' ||
        tile.style === 'TILE_STYLE_YTSHORTS' ||
        isShortsEndpoint(tile.onSelectCommand)
      ) {
        return true;
      }
    }

    // Rich items / grid / compact / lockup renderers
    const rich = item.richItemRenderer?.content;
    if (rich && (rich.shortsLockupViewModel || rich.reelItemRenderer || isShortItem(rich))) {
      return true;
    }

    if (
      isShortsEndpoint(item.gridVideoRenderer?.navigationEndpoint) ||
      isShortsEndpoint(item.compactVideoRenderer?.navigationEndpoint) ||
      isShortsEndpoint(item.lockupViewModel?.rendererContext?.commandContext?.onTap?.innertubeCommand)
    ) {
      return true;
    }

    return false;
  }

  function stripShorts(node) {
    if (!node || typeof node !== 'object') return node;

    // Layer 3a: Block Short playback even if cast or opened via direct link
    const canonicalUrl = node.microformat?.playerMicroformatRenderer?.canonicalUrl;
    if (typeof canonicalUrl === 'string' && canonicalUrl.includes('/shorts/') && node.playabilityStatus) {
      node.playabilityStatus = {
        status: 'UNPLAYABLE',
        reason: 'YouTube Shorts are disabled on this device.'
      };
      delete node.streamingData;
      return node;
    }

    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) {
        const entry = node[i];
        if (isShortItem(entry)) {
          node.splice(i, 1);
          continue;
        }
        stripShorts(entry);

        // Remove shelves left completely empty after stripping their Shorts items
        const shelfItems = entry?.shelfRenderer?.content?.horizontalListRenderer?.items;
        if (Array.isArray(shelfItems) && shelfItems.length === 0) {
          node.splice(i, 1);
        }
      }
      return node;
    }

    for (const key of Object.keys(node)) {
      if (key === 'reelShelfRenderer' || key === 'shortsLockupViewModel') {
        delete node[key];
      } else {
        stripShorts(node[key]);
      }
    }
    return node;
  }

  // Layer 1 & 2: Intercept JSON.parse (catches all YouTube TV XHR + browse/search/guide/continuation responses)
  const origParse = JSON.parse;
  JSON.parse = function patchedParse(text, reviver) {
    const parsed = origParse.call(this, text, reviver);
    if (typeof text === 'string' && hasShortsMarker(text)) {
      try {
        return stripShorts(parsed);
      } catch (e) {
        return parsed;
      }
    }
    return parsed;
  };

  // Layer 3b: Block Shorts reel API calls at the fetch layer
  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = async function patchedFetch(input, init) {
      const url = typeof input === 'string' ? input : input?.url || '';
      if (url.includes('/youtubei/v1/reel/')) {
        return new Response(
          JSON.stringify({ status: 'REEL_ITEM_WATCH_STATUS_UNAVAILABLE' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      const response = await origFetch.apply(this, arguments);
      if (url.includes('/youtubei/v1/')) {
        const clone = response.clone();
        const text = await clone.text();
        if (hasShortsMarker(text)) {
          try {
            const cleaned = stripShorts(origParse(text));
            return new Response(JSON.stringify(cleaned), {
              status: response.status,
              statusText: response.statusText,
              headers: response.headers
            });
          } catch (e) {
            return response;
          }
        }
      }
      return response;
    };
  }
})();
