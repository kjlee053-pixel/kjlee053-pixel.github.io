// 예약 저장소. 실제는 Firestore(KJ 만세력과 같은 Firebase 프로젝트), ?demo=1 이면 저장하지 않는 시험용.
//
// Firestore 구조 — 규칙은 KJfortune-android 저장소의 firestore.rules
//   booking_settings/public   여는 시간·상담 종류 등. 누구나 읽고 관리자만 쓴다
//   booking_slots/{YYYYMMDD-HHMM}  찬 칸. { bookingId, day } 또는 관리자가 막은 { blocked:true, day }. 누구나 읽는다
//                                   (이름·연락처는 없다). 문서 id 가 칸이라 같은 칸에 두 예약이 들어갈 수 없다
//   bookings/{id}              예약 내용. 손님은 새로 쓰기만, 읽기·고치기·지우기는 관리자만
//                              status: new(선입금이면 입금 대기) · ok(확정) · expired(입금 기한이 지나 서버가 칸을 풂).
//                              price(상담료)·payer(입금자 이름), claimed(손님이 [입금했어요]를 누름 — 서버가 기한으로 풀지 않는다), ck(열쇠)·ckv(누를 때 보낸 열쇠)
//   booking_busy/public        숙소(마음엔뜰) 손님이 머무는 날 { days:[YYYYMMDD], report, updatedAt }. 서버(functions/booking_ical)가 쓴다
//   booking_private/gcal       상담 일정을 적을 구글 캘린더 { calendarId }, gcal_status 는 서버가 적는 연결 결과. 관리자만
//   booking_private/ical       숙소 달력 iCal 링크 { urls(숙박 사이트), calendarUrls(어머님 구글 캘린더 iCal), calendarIds(서버가 바로 읽는 캘린더), blockCheckout }. 관리자만
import { FIREBASE, DEFAULTS, APPCHECK_SITE_KEY } from './config.js';
import { busyOf } from './slots.js';

export const configured = !!(FIREBASE.apiKey && FIREBASE.projectId);
const SDK = 'https://www.gstatic.com/firebasejs/10.14.1/';

export function mergeSettings(s) {
  const out = { ...DEFAULTS, ...(s || {}) };
  out.weekly = { ...DEFAULTS.weekly, ...((s && s.weekly) || {}) };
  // Firestore 는 배열 안의 배열을 못 담아, 여는 시간은 '08:00-20:00' 글로 저장한다(packSettings) — 읽을 때 [시작, 끝]으로 되돌린다
  for (const k of Object.keys(out.weekly)) out.weekly[k] = (out.weekly[k] || []).map((r) => (typeof r === 'string' ? r.split('-') : r));
  // 상담료를 넣기 전에 저장한 설정이면(prices 없음) 상담 종류는 새 목록으로 — 한 번 저장하면 그 값이 앞선다
  if (s && !s.prices) { out.types = DEFAULTS.types; out.birthRequired = DEFAULTS.birthRequired; }
  out.account = { ...DEFAULTS.account, ...((s && s.account) || {}) };
  // 옛 판으로 저장된 설정 고쳐 읽기(2026-12-18). 관리 화면에서 저장하면 v 가 3 이 되어 그때부터는 저장한 값을 그대로 쓴다
  //   v 없음: 21일로 저장돼 있어 90일로(사용자 "3월까지는 선택할 수 있도록")
  //   v 2: 토·일을 쉬게 하던 때 저장한 것 — 토·일이 둘 다 비어 있으면 다시 연다(사용자 "원래대로 돌려놔줘")
  if (s && !(s.v >= 2)) out.daysAhead = DEFAULTS.daysAhead;
  if (s && s.v === 2 && !out.weekly[0].length && !out.weekly[6].length) { out.weekly[0] = DEFAULTS.weekly[0]; out.weekly[6] = DEFAULTS.weekly[6]; }
  return out;
}

// 저장할 모양 — 여는 시간의 [시작, 끝]을 '시작-끝' 글로(2026-12-18 설정 저장이 '배열 안의 배열'로 막혀서)
export function packSettings(s) {
  const weekly = {};
  for (const [k, list] of Object.entries(s.weekly || {})) weekly[k] = (list || []).map((r) => (Array.isArray(r) ? r.join('-') : r));
  return { ...s, weekly };
}

export async function openStore(demo) {
  if (demo) return demoStore();
  if (!configured) return null;
  return fireStore();
}

async function fireStore() {
  const app = await import(SDK + 'firebase-app.js');
  const fs = await import(SDK + 'firebase-firestore.js');
  const fa = initApp(app);
  // App Check 는 Firestore·로그인보다 먼저 켠다 — 첫 요청부터 토큰이 붙어야 한다
  if (APPCHECK_SITE_KEY && !appCheckOn) {
    const ac = await import(SDK + 'firebase-app-check.js');
    ac.initializeAppCheck(fa, { provider: new ac.ReCaptchaEnterpriseProvider(APPCHECK_SITE_KEY), isTokenAutoRefreshEnabled: true });
    appCheckOn = true;
  }
  const db = fs.getFirestore(fa);
  const SET = fs.doc(db, 'booking_settings', 'public');
  const BUSY = fs.doc(db, 'booking_busy', 'public');
  const ICAL = fs.doc(db, 'booking_private', 'ical');
  const GCAL = fs.doc(db, 'booking_private', 'gcal');
  const GCAL_ST = fs.doc(db, 'booking_private', 'gcal_status');
  const slotsCol = fs.collection(db, 'booking_slots');
  const bookCol = fs.collection(db, 'bookings');
  const takenFrom = (snap) => new Set(snap.docs.map((d) => d.id));
  const rangeQ = (a, b) => fs.query(slotsCol, fs.where(fs.documentId(), '>=', a + '-0000'), fs.where(fs.documentId(), '<=', b + '-2359'));

  const keys = new Map();   // 이 화면에서 만든 예약의 열쇠 — 화면을 닫으면 사라진다
  const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) => x.toString(16).padStart(2, '0')).join('');
  const st = {
    demo: false,
    async settings() { const s = await fs.getDoc(SET); return mergeSettings(s.exists() ? s.data() : null); },
    async taken(fromYmd, toYmd) { return takenFrom(await fs.getDocs(rangeQ(fromYmd, toYmd))); },
    async busy() { const s = await fs.getDoc(BUSY); return busyOf(s.exists() ? s.data() : null); },
    // 칸과 예약을 한 번에 쓴다. 칸이 이미 있으면 규칙이 막아 permission-denied → 'taken'
    // 예약에는 이 화면만 아는 열쇠(ck)를 함께 넣는다 — 칸 문서에 예약 id 가 보여도 남이 [입금했어요]를 대신 찍지 못한다(2026-12-19)
    async book(data) {
      const { atMs, ...rest } = data;
      const write = (ck) => {
        const ref = fs.doc(bookCol);
        const b = fs.writeBatch(db);
        b.set(fs.doc(slotsCol, data.slot), { bookingId: ref.id, day: data.day });
        b.set(ref, { ...rest, ...(ck ? { ck } : {}), at: fs.Timestamp.fromMillis(atMs), status: 'new', createdAt: fs.serverTimestamp() });
        return b.commit().then(() => { if (ck) keys.set(ref.id, ck); return ref.id; });
      };
      const denied = (e) => e && e.code === 'permission-denied';
      try { return await write(newKey()); } catch (e) {
        if (!denied(e)) throw e;
        // 규칙이 아직 옛것이면 열쇠 칸을 막는다 — 열쇠 없이 한 번 더. 그래도 막히면 칸이 찬 것
        try { return await write(null); } catch (e2) {
          if (denied(e2)) throw new Error('taken');
          throw e2;
        }
      }
    },
    // 손님이 [입금했어요]를 누름 — 규칙이 claimed 와 열쇠 확인 칸만 바꾸게 한다
    claim(id) {
      const ref = fs.doc(bookCol, id), ck = keys.get(id);
      return ck ? fs.updateDoc(ref, { claimed: true, ckv: ck }) : fs.updateDoc(ref, { claimed: true });
    },
  };

  // 관리 화면만 쓰는 것 — 로그인 모듈은 이때 불러온다
  st.admin = async () => {
    const au = await import(SDK + 'firebase-auth.js');
    const auth = au.getAuth(fa);
    const toB = (d) => { const v = d.data(); return { id: d.id, ...v, atMs: v.at ? v.at.toMillis() : 0, createdMs: v.createdAt ? v.createdAt.toMillis() : 0 }; };
    return {
      onUser(cb) { return au.onAuthStateChanged(auth, (u) => cb(u ? { uid: u.uid, email: u.email } : null)); },
      signIn() { return au.signInWithPopup(auth, new au.GoogleAuthProvider()); },
      signOut() { return au.signOut(auth); },
      watchBookings(fromMs, cb, onErr) {
        const q = fs.query(bookCol, fs.where('at', '>=', fs.Timestamp.fromMillis(fromMs)), fs.orderBy('at'));
        return fs.onSnapshot(q, (s) => cb(s.docs.map(toB)), onErr);
      },
      watchSlots(fromYmd, toYmd, cb, onErr) {
        return fs.onSnapshot(rangeQ(fromYmd, toYmd), (s) => cb(new Map(s.docs.map((d) => [d.id, d.data()]))), onErr);
      },
      setStatus(id, status) { return fs.updateDoc(fs.doc(bookCol, id), { status }); },
      async cancel(bk) {
        const b = fs.writeBatch(db);
        b.delete(fs.doc(bookCol, bk.id));
        const sref = fs.doc(slotsCol, bk.slot);
        const s = await fs.getDoc(sref);
        if (s.exists() && s.data().bookingId === bk.id) b.delete(sref);
        await b.commit();
      },
      block(id) { return fs.setDoc(fs.doc(slotsCol, id), { blocked: true, day: id.slice(0, 8) }); },
      unblock(id) { return fs.deleteDoc(fs.doc(slotsCol, id)); },
      saveSettings(s) { return fs.setDoc(SET, packSettings(s)); },
      watchBusy(cb, onErr) { return fs.onSnapshot(BUSY, (s) => cb(s.exists() ? s.data() : {}), onErr); },
      async ical() { const s = await fs.getDoc(ICAL); return s.exists() ? s.data() : { urls: [], calendarUrls: [], calendarIds: [], blockCheckout: true }; },
      saveIcal(v) { return fs.setDoc(ICAL, v); },
      // 상담 일정을 적을 사장님 구글 캘린더 — 서버(functions/booking_gcal)가 예약마다 일정을 만든다
      async gcal() { const s = await fs.getDoc(GCAL); return s.exists() ? s.data().calendarId || '' : ''; },
      saveGcal(calendarId) { return fs.setDoc(GCAL, { calendarId }); },
      watchGcalStatus(cb, onErr) { return fs.onSnapshot(GCAL_ST, (s) => cb(s.exists() ? s.data() : {}), onErr); },
    };
  };
  return st;
}

let appCheckOn = false;
function initApp(app) {
  return app.getApps().length ? app.getApp() : app.initializeApp(FIREBASE);
}

// ── 시험용: 저장하지 않고 이 탭 안에서만 ──
function demoStore() {
  const now = Date.now();
  const slots = new Map();
  const books = new Map();
  let settings = mergeSettings(null);
  settings.account = { bank: '케이뱅크', number: '000-000-000000', holder: '예금주' };   // 시험용 계좌
  let seq = 0;
  const listeners = new Set();
  const fire = () => listeners.forEach((f) => f());
  // 보기 좋게 몇 칸을 미리 채워 둔다
  const kst = new Date(now + 9 * 3600e3);
  const base = Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate()) - 9 * 3600e3;
  const ymdAt = (ms) => { const t = new Date(ms + 9 * 3600e3); return `${t.getUTCFullYear()}${String(t.getUTCMonth() + 1).padStart(2, '0')}${String(t.getUTCDate()).padStart(2, '0')}`; };
  const sample = [[1, '14:00', '일반 사주 상담', '전화 상담', '예시A', '010-1234-5678', '1990.03.15 양력 07:00 · 여성', '이직운이 궁금해요'],
                  [1, '16:00', '타로 - 질문 1', '방문 상담', '예시B', '010-2222-3333', '', ''],
                  [2, '10:00', '작명', '방문 상담', '예시C', '010-4444-5555', '2026.12.01 양력 15:20 · 남성', '아기 이름'],
                  [2, '15:00', '사주 궁합 상담', '전화 상담', '예시D', '010-6666-7777', '1988.07.02 음력 시각 모름 · 남성', ''],
                  [3, '11:00', '타로(무제한) - 30분', '메시지 상담', '예시E', '010-8888-9999', '', '']];
  const state = ['ok', 'new', 'new', 'expired', 'new'];   // 확정 · 입금 대기(입금했다고 알림) · 입금 대기 · 기한 지남
  for (const [dd, hhmm, type, method, name, phone, birth, memo] of sample) {
    const ymd = ymdAt(base + dd * 864e5 + 12 * 3600e3);
    const id = 'demo' + (++seq);
    const slot = `${ymd}-${hhmm.replace(':', '')}`;
    const at = base + dd * 864e5 + (+hhmm.slice(0, 2)) * 3600e3;
    const status = state[seq - 1];
    if (status !== 'expired') slots.set(slot, { bookingId: id, day: ymd });
    books.set(id, { id, slot, day: ymd, time: hhmm, atMs: at, type, method, name, phone, birth, memo, src: 'sms', status,
      price: settings.prices[type], claimed: seq === 2, createdMs: now - seq * 12 * 60e3 });
  }
  const sorted = () => [...books.values()].sort((a, b) => a.atMs - b.atMs);
  // 시험용 숙소 손님: 사흘 뒤 하루 머묾
  // 시험용 숙소 손님: 사흘 뒤 오후 3시 입실, 그다음 날 오전 11시 퇴실 — 앞뒤 3시간까지 막는다
  let busy = { days: [ymdAt(base + 3 * 864e5 + 12 * 3600e3), ymdAt(base + 4 * 864e5 + 12 * 3600e3)],
    spans: [{ a: base + 3 * 864e5 + 12 * 3600e3, b: base + 4 * 864e5 + 14 * 3600e3 }], report: [{ n: 1, ok: true, days: 2 }], updatedAt: '시험용' };
  let gcalId = '', gcalSt = { account: 'server-account@example.iam.gserviceaccount.com' };
  let ical = { urls: ['https://www.airbnb.co.kr/calendar/ical/시험용.ics'], calendarUrls: [], blockCheckout: true };
  const st = {
    demo: true,
    async settings() { return settings; },
    async taken() { return new Set(slots.keys()); },
    async busy() { return busyOf(busy); },
    async book(data) {
      if (slots.has(data.slot)) throw new Error('taken');
      const id = 'demo' + (++seq);
      slots.set(data.slot, { bookingId: id, day: data.day });
      books.set(id, { id, ...data, status: 'new', createdMs: Date.now() });
      fire();
      return id;
    },
    async claim(id) { if (books.has(id)) books.get(id).claimed = true; fire(); },
  };
  st.admin = async () => {
    let user = null; let userCb = () => {};
    return {
      onUser(cb) { userCb = cb; cb(user); return () => {}; },
      async signIn() { user = { uid: 'demo-admin', email: '시험용' }; userCb(user); },
      async signOut() { user = null; userCb(null); },
      watchBookings(fromMs, cb) { const f = () => cb(sorted().filter((b) => b.atMs >= fromMs)); listeners.add(f); f(); return () => listeners.delete(f); },
      watchSlots(a, b, cb) { const f = () => cb(new Map(slots)); listeners.add(f); f(); return () => listeners.delete(f); },
      async setStatus(id, status) { books.get(id).status = status; fire(); },
      async cancel(bk) { books.delete(bk.id); if (slots.get(bk.slot)?.bookingId === bk.id) slots.delete(bk.slot); fire(); },
      async block(id) { slots.set(id, { blocked: true, day: id.slice(0, 8) }); fire(); },
      async unblock(id) { slots.delete(id); fire(); },
      async saveSettings(s) { settings = mergeSettings(JSON.parse(JSON.stringify(packSettings(s)))); fire(); },
      watchBusy(cb) { const f = () => cb(busy); listeners.add(f); f(); return () => listeners.delete(f); },
      async ical() { return ical; },
      async gcal() { return gcalId; },
      async saveGcal(v) { gcalId = v; gcalSt = { ok: !!v, note: v ? '캘린더에 연결됐어요' : '캘린더 ID 가 비어 있어요', account: 'server-account@example.iam.gserviceaccount.com', at: '시험용' }; fire(); },
      watchGcalStatus(cb) { const f = () => cb(gcalSt); listeners.add(f); f(); return () => listeners.delete(f); },
      async saveIcal(v) { ical = v; const all = [...v.urls.map(() => 'stay'), ...(v.calendarUrls || []).map(() => 'calendar'), ...(v.calendarIds || []).map(() => 'api')]; busy = { ...busy, report: all.map((kind, i) => ({ n: i + 1, kind, ok: true, days: busy.days.length })) }; fire(); },
    };
  };
  return st;
}
