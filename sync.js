/* 등정 체크 기기 간 동기화 (Supabase RPC). 두 페이지가 공유합니다.
 * 사용: HikeSync.init({ page, get: () => 직렬화 가능한 값, set: v => 화면에 반영 });
 *       체크가 바뀔 때마다 HikeSync.changed() 호출.
 * 서버가 안 되거나 코드를 안 넣어도 기존처럼 이 기기(localStorage)에는 계속 저장됩니다. */
(function () {
  // ▼ Supabase 프로젝트 설정 > API 에서 복사해 넣으세요 (공개 키라 페이지에 넣어도 됩니다)
  var SUPABASE_URL = 'https://cbqlfzkwqwyobticyknw.supabase.co';
  var SUPABASE_KEY = 'sb_publishable_xmXXNrf3Gz3IdGlRMwORPQ_-iPMFuvg';
  // ▲

  var KEY_LS = 'hikesync.key.v1';
  var cfg = null, timer = null, busy = false, again = false, lastOk = '', state = 'off', bar = null;

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function dirtyKey() { return 'hikesync.dirty.' + cfg.page; }
  function isDirty() { return lsGet(dirtyKey()) === '1'; }
  function configured() { return SUPABASE_URL.indexOf('YOUR-') < 0 && SUPABASE_KEY.indexOf('YOUR-') < 0; }
  function syncKey() { return lsGet(KEY_LS) || ''; }

  // jsonb는 키 순서를 바꿔 돌려주므로 비교용으로 키를 정렬해 문자열화
  function canon(v) {
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(function (k) { return JSON.stringify(k) + ':' + canon(v[k]); }).join(',') + '}';
    return JSON.stringify(v);
  }

  // 입력한 코드를 그대로 서버에 보내지 않고 SHA-256 해시(64자)로 바꿔 보낸다.
  // 서버는 코드 원문을 모르고, 짧은 코드(10자~)도 서버의 길이 검사(12자)를 통과한다.
  async function skey(code) {
    var b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('hikesync:' + code));
    return Array.prototype.map.call(new Uint8Array(b), function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
  }

  async function rpc(fn, body, keepalive) {
    var r = await fetch(SUPABASE_URL + '/rest/v1/rpc/' + fn, {
      method: 'POST', keepalive: !!keepalive,
      headers: { 'Content-Type': 'application/json', apikey: SUPABASE_KEY },
      body: JSON.stringify(body)
    });
    if (!r.ok) throw new Error(fn + ' ' + r.status);
    var t = await r.text();
    return t ? JSON.parse(t) : null;
  }

  function paint() {
    if (!bar) return;
    var map = {
      off: ['☁ 동기화 꺼짐 — 눌러서 코드 입력', '#888'],
      busy: ['☁ 동기화 중…', '#888'],
      ok: ['☁ 동기화됨' + (lastOk ? ' ' + lastOk : ''), '#2a7d3f'],
      pending: ['☁ 저장 대기 중…', '#b26a00'],
      err: ['☁ 동기화 실패 — 눌러서 다시 시도 (이 기기에는 저장됨)', '#c0392b'],
      nocfg: ['☁ 서버 설정 전 — 이 기기에만 저장', '#888']
    };
    var m = map[state] || map.off;
    bar.textContent = m[0]; bar.style.color = m[1];
  }
  function setState(s) { state = s; paint(); }
  function stamp() { var d = new Date(); lastOk = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }

  async function push(keepalive) {
    if (!configured() || !syncKey()) return;
    if (busy) { again = true; return; }
    busy = true; setState('busy');
    try {
      await rpc('hike_set', { p_key: await skey(syncKey()), p_page: cfg.page, p_data: cfg.get() }, keepalive);
      lsSet(dirtyKey(), '0'); stamp(); setState('ok');
    } catch (e) { setState('err'); }
    busy = false;
    if (again) { again = false; push(); }
  }

  // 서버 값을 가져와 반영. first=true면(코드를 처음 연결한 직후) 양쪽이 다를 때 사용자에게 묻는다.
  async function pull(first) {
    if (!configured() || !syncKey()) return;
    setState('busy');
    try {
      var r = await rpc('hike_get', { p_key: await skey(syncKey()), p_page: cfg.page });
      var migrated = false;
      if (!r && syncKey().length >= 12) {                                // 해시 방식 이전(원문 코드)으로 저장된 기록이 있으면 옮겨 온다
        r = await rpc('hike_get', { p_key: syncKey(), p_page: cfg.page });
        migrated = !!r;
      }
      var mine = canon(cfg.get());
      if (!r) { lsSet(dirtyKey(), '1'); await push(); return; }       // 서버가 비어 있으면 이 기기 값을 올림
      var theirs = canon(r.data);
      if (theirs === mine) {
        if (migrated) { lsSet(dirtyKey(), '1'); await push(); return; }
        lsSet(dirtyKey(), '0'); stamp(); setState('ok'); return;
      }
      var useRemote = true;
      if (isDirty()) useRemote = false;                                  // 아직 못 올린 내 변경이 있으면 내 값이 우선
      else if (first) useRemote = confirm('서버에 저장된 등정 기록이 있습니다.\n확인 = 서버 기록 불러오기\n취소 = 이 기기 기록으로 덮어쓰기');
      if (useRemote) { cfg.set(r.data); lsSet(dirtyKey(), '0'); stamp(); setState('ok'); if (migrated) { lsSet(dirtyKey(), '1'); await push(); } }
      else { lsSet(dirtyKey(), '1'); await push(); }
    } catch (e) { setState('err'); }
  }

  function onBarClick() {
    if (!configured()) { alert('sync.js 상단의 SUPABASE_URL / SUPABASE_KEY를 먼저 설정해야 합니다.'); return; }
    if (state === 'err' && syncKey()) { pull(false); return; }
    var cur = syncKey();
    var v = prompt('동기화 코드를 입력하세요 (10자 이상).\n모든 기기에서 같은 코드를 쓰면 같은 기록이 보입니다.\n비우고 확인하면 동기화를 끕니다.', cur);
    if (v === null) return;
    v = v.trim();
    if (!v) { lsSet(KEY_LS, ''); setState('off'); return; }
    if (v.length < 10) { alert('코드는 10자 이상이어야 합니다.'); return; }
    var changedKey = v !== cur;
    lsSet(KEY_LS, v);
    pull(changedKey);
  }

  function mountBar() {
    bar = document.createElement('button');
    bar.type = 'button';
    bar.style.cssText = 'position:fixed;right:10px;bottom:10px;z-index:9999;padding:8px 12px;border-radius:999px;' +
      'border:1px solid #8884;background:#fffffff0;font:12.5px/1.2 system-ui,sans-serif;box-shadow:0 1px 6px #0003;cursor:pointer;max-width:90vw';
    bar.addEventListener('click', onBarClick);
    document.body.appendChild(bar);
  }

  window.HikeSync = {
    init: function (c) {
      cfg = c; mountBar();
      if (!configured()) { setState('nocfg'); return; }
      if (!syncKey()) { setState('off'); return; }
      pull(false);
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible') pull(false);       // 다른 기기에서 바꾼 내용을 돌아올 때 반영
        else if (isDirty()) push(true);
      });
      window.addEventListener('pagehide', function () { if (isDirty()) push(true); });
    },
    changed: function () {
      if (!cfg) return;
      lsSet(dirtyKey(), '1');
      if (!configured() || !syncKey()) return;
      setState('pending');
      clearTimeout(timer); timer = setTimeout(function () { push(); }, 700);
    }
  };
})();
