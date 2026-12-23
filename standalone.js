/*
 * Phone / browser mode for the billing sheet.
 * When billing.html is opened from the "Open / edit on your phone" link
 * (billing.html?card=ID), there is no Trello Power-Up around it. This file stands
 * in for the Power-Up connection, using the Trello REST API with a one-time
 * "Sign in with Trello" token saved in this browser.
 */
(function () {
  'use strict';
  var params = new URLSearchParams(window.location.search);
  var cardId = params.get('card');
  var insideTrello = window.parent !== window;
  if (!cardId || insideTrello) return;

  var CFG = window.SWING_CONFIG;
  var TOKEN_KEY = 'swingTrelloToken';
  window.SWING_STANDALONE = true;

  function store(k, v) { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} }
  function load(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }

  // Coming back from Trello's sign-in page: #token=…
  var frag = new URLSearchParams(window.location.hash.slice(1));
  if (frag.get('token')) {
    store(TOKEN_KEY, frag.get('token'));
    history.replaceState(null, '', window.location.pathname + window.location.search);
  }
  function token() { return load(TOKEN_KEY); }

  function authorizeUrl() {
    return 'https://trello.com/1/authorize?expiration=never&scope=read,write&response_type=token' +
      '&callback_method=fragment&name=' + encodeURIComponent(CFG.appName) +
      '&key=' + encodeURIComponent(CFG.appKey) +
      '&return_url=' + encodeURIComponent(window.location.origin + window.location.pathname + window.location.search);
  }
  function signIn() { window.location.href = authorizeUrl(); return new Promise(function () {}); }

  function notAuth() { var e = new Error('NOT_AUTHORIZED'); e.code = 'NOT_AUTHORIZED'; return e; }
  function api(path) {
    var sep = path.indexOf('?') < 0 ? '?' : '&';
    return fetch('https://api.trello.com/1/' + path + sep + 'key=' + encodeURIComponent(CFG.appKey) +
      '&token=' + encodeURIComponent(token() || ''))
      .then(function (r) {
        if (r.status === 401) { store(TOKEN_KEY, null); showSignIn('Your Trello sign-in expired. Please sign in again.'); throw notAuth(); }
        if (r.status === 404) throw new Error('This card could not be found. It may have been deleted, or you may not have access to it.');
        if (!r.ok) throw new Error('Trello did not respond (' + r.status + '). Check your connection and try again.');
        return r.json();
      });
  }

  var never = new Promise(function () {});
  var cardPromise = null;
  function card() {
    if (!token()) return never;
    return cardPromise || (cardPromise = api('cards/' + encodeURIComponent(cardId) +
      '?fields=name,desc,idList,idBoard,shortLink,url,start,due,dueComplete,address,locationName&pluginData=true&customFieldItems=true'));
  }

  var t = {
    get: function (scope, vis, key) {
      if (scope !== 'card') return Promise.resolve(undefined);
      return card().then(function (c) {
        var found;
        (c.pluginData || []).forEach(function (p) {
          try { var v = JSON.parse(p.value); if (v && v[key]) found = v[key]; } catch (e) {}
        });
        return found;
      });
    },
    // Power-Up storage can only be written from inside Trello; on the phone the
    // sheet is saved in the card description instead (done on every save).
    set: function () { return Promise.resolve(); },
    card: function () {
      return card().then(function (c) {
        return { id: c.id, name: c.name, desc: c.desc, idList: c.idList, idBoard: c.idBoard, shortLink: c.shortLink, url: c.url, start: c.start, due: c.due, dueComplete: c.dueComplete,
                 address: c.address, locationName: c.locationName, customFieldItems: c.customFieldItems || [] };
      });
    },
    board: function () {
      return card().then(function (c) {
        return Promise.all([api('boards/' + c.idBoard + '/customFields').catch(function () { return []; }),
                            api('boards/' + c.idBoard + '?fields=name').catch(function () { return {}; })]);
      }).then(function (r) { return { customFields: r[0] || [], name: (r[1] && r[1].name) || '' }; });
    },
    list: function () {
      return card().then(function (c) { return api('lists/' + c.idList + '?fields=name'); });
    },
    member: function () { return api('members/me?fields=fullName'); },
    getRestApi: function () {
      return {
        isAuthorized: function () { return Promise.resolve(!!token()); },
        authorize: signIn,
        getToken: function () { return Promise.resolve(token()); },
        clearToken: function () { try { localStorage.removeItem('swingTrelloToken'); } catch (e) {} return Promise.resolve(); }
      };
    },
    closeModal: function () {
      if (history.length > 1) history.back(); else window.close();
    },
    modal: function () { return Promise.resolve(); },
    signUrl: function (u) { return u; },
    sizeTo: function () { return Promise.resolve(); },
    render: function (fn) { fn(); }
  };

  window.TrelloPowerUp = { iframe: function () { return t; }, initialize: function () {} };

  function showSignIn(msg) {
    function draw() {
      var page = document.getElementById('page');
      if (!page) return;
      page.textContent = '';
      var box = document.createElement('section');
      box.className = 'panel signin';
      var h = document.createElement('h2'); h.textContent = 'Sign in with Trello';
      var p = document.createElement('p');
      p.textContent = msg || 'To open and edit this billing sheet on your phone, sign in with your Trello account once. You will come right back here.';
      var b = document.createElement('button'); b.type = 'button'; b.className = 'btn primary'; b.textContent = 'Sign in with Trello';
      b.addEventListener('click', signIn);
      box.appendChild(h); box.appendChild(p); box.appendChild(b);
      page.appendChild(box);
      document.body.classList.add('needs-signin');
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', draw); else draw();
  }

  if (!token()) showSignIn();
})();
