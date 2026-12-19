// 사장님 예약 관리 화면 — 구글 로그인, 관리자(firestore.rules 의 ADMIN_UID)만 예약을 읽는다. ?demo=1 은 시험용
import { openStore, configured } from './store.js';
import { dayList, slotList, dayLabel, timeLabel, parseRanges, formatRanges, kstParts, kstMs, ymdOf, won, dueLabel, LIMIT, busyOf } from './slots.js';
import { DEFAULTS } from './config.js';
import { monthCal } from './cal.js';

const DEMO = new URLSearchParams(location.search).get('demo') === '1';
const app = document.getElementById('app');
const WD = ['일', '월', '화', '수', '목', '금', '토'];

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'on') for (const [ev, f] of Object.entries(v)) el.addEventListener(ev, f);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else if (v === true) el.setAttribute(k, '');
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c.nodeType ? c : String(c));
  return el;
}

let store, adm, settings, user = null, tab = 'list';
let bookings = [], slots = new Map(), blockDay = '', blockYm = '', unsub = [];
let denied = false;
let saveMsg = '';
let busyInfo = { days: [] }, icalCfg = null, icalMsg = '';
let gcalId = null, gcalSt = {}, gcalMsg = '';   // 설정 저장 결과 — 저장 뒤 화면을 다시 그려도 남게

const todayStartMs = () => { const p = kstParts(Date.now()); return kstMs(p.y, p.m, p.d); };

async function start() {
  if (DEMO) { const m = document.getElementById('mode'); m.textContent = '시험용 · 저장 안 됨'; m.classList.add('demo'); }
  store = await openStore(DEMO);
  if (!store) return setupHelp();
  // 규칙을 게시하기 전에는 설정을 읽지 못한다 — 그래도 로그인 화면은 떠야 uid 를 볼 수 있다
  try { settings = await store.settings(); } catch (e) { console.error(e); settings = { ...DEFAULTS }; }
  adm = await store.admin();
  adm.onUser(async (u) => {
    user = u; denied = false;
    if (u) { try { settings = await store.settings(); } catch (e) { console.error(e); } }
    listen(); render();
  });
}

function listen() {
  unsub.forEach((f) => f && f()); unsub = [];
  if (!user) return;
  const ds = dayList(settings, Date.now());
  const onErr = (e) => { console.error(e); if (e.code === 'permission-denied') { denied = true; render(); } };
  unsub.push(adm.watchBookings(todayStartMs(), (list) => {
    bookings = list;
    const n = list.filter((b) => b.status === 'new').length;
    document.title = (n ? `(${n}) ` : '') + '예약 관리 | 케이제이포춘';
    render();
  }, onErr));
  unsub.push(adm.watchGcalStatus((v) => { gcalSt = v || {}; if (tab === 'settings') render(); }, onErr));
  unsub.push(adm.watchBusy((v) => { busyInfo = v || { days: [] }; if (tab !== 'list') render(); }, onErr));
  if (ds.length) unsub.push(adm.watchSlots(ds[0].ymd, ds[ds.length - 1].ymd, (m) => { slots = m; if (tab === 'block') render(); }, onErr));
}

function setupHelp() {
  app.replaceChildren(h('h1', { class: 'serif' }, '아직 연결 전이에요'),
    h('p', { class: 'lead' }, 'booking/config.js 의 FIREBASE 에 웹 앱 설정값을 넣으면 이 화면이 열려요. 그 전에는 주소 끝에 ?demo=1 을 붙여 시험해 볼 수 있어요.'));
}

function render() {
  if (!user) {
    app.replaceChildren(h('h1', { class: 'serif', style: 'margin-top:30px' }, '예약 관리'),
      h('p', { class: 'lead' }, '관리자 구글 계정으로 들어가 주세요.'),
      h('p', {}, h('button', { class: 'btn', on: { click: () => adm.signIn().catch((e) => alert('로그인하지 못했어요. ' + (e.code || ''))) } }, 'Google 계정으로 로그인')));
    return;
  }
  if (denied) {
    app.replaceChildren(h('h1', { class: 'serif', style: 'margin-top:30px' }, '관리자 계정이 아니에요'),
      h('p', { class: 'lead' }, `${user.email || ''} 계정은 예약을 볼 수 없어요. Firestore 규칙의 ADMIN_UID 가 아래 값과 같은지 확인해 주세요.`),
      h('p', {}, h('code', {}, user.uid)),
      h('p', {}, h('button', { class: 'btn line', on: { click: () => adm.signOut() } }, '로그아웃')));
    return;
  }
  const tabs = [['list', '예약'], ['block', '시간 막기'], ['settings', '설정']];
  app.replaceChildren(
    h('div', { class: 'tabs', role: 'tablist' }, tabs.map(([k, t]) =>
      h('button', { role: 'tab', 'aria-selected': String(tab === k), on: { click: () => { tab = k; saveMsg = ''; icalMsg = ''; gcalMsg = ''; render(); } } }, t))),
    tab === 'list' ? listView() : tab === 'block' ? blockView() : settingsView(),
    h('p', { class: 'hint', style: 'margin-top:40px' }, `${user.email || ''} 로그인됨 · `,
      h('a', { href: '#', on: { click: (e) => { e.preventDefault(); adm.signOut(); } } }, '로그아웃')));
}

function listView() {
  const link = `https://kjfortune.co.kr/booking/?from=sms`;
  const groups = new Map();
  for (const b of bookings) { if (!groups.has(b.day)) groups.set(b.day, []); groups.get(b.day).push(b); }
  const newN = bookings.filter((b) => b.status === 'new').length;
  // 입금 안내 일괄 전송(2026-12-18 사용자 "예약이 갑자기 몰리면 … 일괄 전송 버튼") — 입금 대기인 손님 모두를 받는 사람으로,
  // 계좌 안내를 적어 둔 문자 창을 연다. 보내기는 사장님이 누른다. 금액·기한은 손님마다 달라 글에 넣지 않는다
  const acc = settings.account || {};
  const waiting = [...new Set(bookings.filter((b) => b.status === 'new' && b.price > 0 && !b.claimed).map((b) => b.phone.replace(/\D/g, '')))];
  const bulkText = `[케이제이포춘] 예약을 받았어요. 예약하신 뒤 ${settings.payHours}시간 안에 ${acc.bank} ${acc.number}${acc.holder ? `(${acc.holder})` : ''}로 상담료를 입금하시면 예약이 확정돼요.`;
  const bulkHref = (/iPhone|iPad|Mac/i.test(navigator.userAgent) ? `sms:/open?addresses=${waiting.join(',')}&body=` : `sms:${waiting.join(',')}?body=`) + encodeURIComponent(bulkText);
  return h('div', {},
    h('p', { class: 'hint', style: 'margin-top:18px' }, '문자로 보낼 예약 링크'),
    h('div', { class: 'linkbox' }, h('input', { type: 'text', value: link, readonly: true }),
      h('button', { class: 'btn small line', on: { click: (e) => { navigator.clipboard?.writeText(link); e.target.textContent = '복사했어요'; } } }, '복사')),
    h('p', { class: 'hint' }, '이 창을 열어 두면 새 예약이 바로 나타나요.' + (newN ? ` 확인 안 한 예약 ${newN}건.` : '')),
    waiting.length > 1 && acc.number && h('p', {}, h('a', { class: 'btn small line', style: 'display:inline-block;text-decoration:none', href: bulkHref }, `입금 안내 일괄 전송 (${waiting.length}명)`)),
    bookings.length === 0 ? h('p', { class: 'empty' }, '오늘부터 잡힌 예약이 없어요.') :
    [...groups].map(([day, list]) => [
      h('div', { class: 'dayhead' }, dayLabel(day), h('small', {}, `${list.length}건`)),
      list.map(bookingCard)]));
}

function bookingCard(b) {
  const tel = b.phone.replace(/\D/g, '');
  // 선입금 — 새 예약은 '입금 대기', 손님이 [입금했어요]를 누르면 '입금했다고 알림', 기한이 지나 서버가 칸을 풀면 '기한 지남'
  const wait = b.status === 'new' && b.price > 0;
  const gone = b.status === 'expired';
  const due = wait && b.createdMs && settings.payHours > 0 ? dueLabel(b.createdMs, settings.payHours, Date.now()) : '';
  const acc = settings.account || {};
  // [문자]를 누르면 문자 창에 입금할 은행·계좌번호가 미리 적힌다(2026-12-18 사용자). 입금 대기면 기한과 금액까지
  const accLine = acc.number ? `${acc.bank} ${acc.number}${acc.holder ? `(${acc.holder})` : ''}` : '';
  const guide = !accLine ? '' : wait
    ? `[케이제이포춘] ${dayLabel(b.day)} ${timeLabel(b.time)} ${b.type} 예약을 받았어요. ${due ? due + '까지 ' : ''}${accLine}로 ${won(b.price)}을 입금하시면 예약이 확정돼요.`
    : `[케이제이포춘] 입금 계좌는 ${accLine}${b.price > 0 ? `, 상담료는 ${won(b.price)}` : ''}이에요.`;
  const sms = `sms:${tel}` + (guide ? `?&body=${encodeURIComponent(guide)}` : '');
  const tag = gone ? h('span', { class: 'tag' }, '기한 지남') : b.status === 'ok' ? h('span', { class: 'tag ok' }, '확정')
    : wait ? h('span', { class: 'tag new' }, b.claimed ? '입금했다고 알림' : '입금 대기') : h('span', { class: 'tag new' }, '새 예약');
  return h('div', { class: 'bk' },
    h('div', { class: 't' }, timeLabel(b.time)),
    h('div', {},
      h('div', { class: 'who' }, b.name, tag),
      h('div', { class: 'meta' }, `${b.type} · ${b.method}`, b.src ? ` · ${b.src}` : ''),
      b.price > 0 && h('div', { class: 'meta' }, `상담료 ${won(b.price)}`, b.payer ? ` · 입금자 ${b.payer}` : '', due && !b.claimed ? ` · ${due}까지` : ''),
      h('div', { class: 'meta' }, h('a', { href: `tel:${tel}` }, b.phone), ' · ', h('a', { href: sms }, '문자')),
      b.birth && h('div', { class: 'meta' }, '생년월일시 ', b.birth),
      b.memo && h('div', { class: 'memo' }, b.memo)),
    h('div', { class: 'act' },
      b.status === 'new' && h('button', { class: 'btn small', on: { click: () => adm.setStatus(b.id, 'ok') } }, wait ? '입금 확인' : '확정'),
      h('button', { class: 'btn small danger', on: { click: () => {
        if (confirm(`${dayLabel(b.day)} ${timeLabel(b.time)} ${b.name} 님 예약을 지울까요? 그 시간은 다시 예약을 받아요.`)) adm.cancel(b).catch((e) => alert('지우지 못했어요. ' + e.message));
      } } }, gone ? '지우기' : '취소')));
}

function blockView() {
  const busyNow = busyOf(busyInfo);
  const stay = busyNow.days;
  const ds = dayList(settings, Date.now(), stay);
  const hasFuture = (d) => d.open && slotList({ ...settings, leadHours: 0 }, d.ymd, Date.now(), new Set()).some((s) => s.state !== 'past');
  if (!blockDay || !ds.some((d) => d.ymd === blockDay)) blockDay = (ds.find(hasFuture) || ds[0])?.ymd || '';
  const list = blockDay ? slotList({ ...settings, leadHours: 0 }, blockDay, Date.now(), new Set()) : [];
  return h('div', {},
    h('p', { class: 'hint', style: 'margin:18px 0 12px' }, '개인 일정이 있는 시간을 눌러 막아 두면 손님 화면에서 고를 수 없어요. 다시 누르면 풀려요. 하루를 통째로 쉬려면 설정의 쉬는 날에 적어 주세요.'),
    monthCal(h, ds, blockYm || blockDay.slice(0, 6), { sel: blockDay, today: ymdOf(kstParts(Date.now())), ok: (d) => d.open,
      onPick: (ymd) => { blockDay = ymd; render(); }, onMonth: (ym) => { blockYm = ym; render(); } }),
    (stay.size > 0 || busyNow.spans.length > 0) && h('p', { class: 'hint' }, '숙소 손님이 머무는 시간(입실 3시간 전부터 퇴실 3시간 뒤까지)은 \'숙소\'로 보이고, 손님 화면에서 고를 수 없어요.'),
    h('p', { style: 'font-weight:700;margin:14px 0 8px' }, blockDay ? dayLabel(blockDay) : ''),
    list.length === 0 ? h('p', { class: 'hint' }, '이 날은 쉬어요.') :
    h('div', { class: 'times blockgrid' }, list.map((s) => {
      const v = slots.get(s.id);
      const lodge = !v && busyNow.spans.some((x) => s.at < x.b && s.at + settings.slotMin * 60e3 > x.a);
      const cls = v ? (v.blocked ? 'chip blocked' : 'chip booked') : 'chip';
      const label = v ? (v.blocked ? `${s.label} 막음` : `${s.label} 예약`) : lodge ? `${s.label} 숙소` : s.label;
      return h('button', { type: 'button', class: cls, disabled: s.state === 'past' && !v?.blocked, on: { click: () => {
        if (v && !v.blocked) { tab = 'list'; render(); return; }
        (v ? adm.unblock(s.id) : adm.block(s.id)).catch((e) => alert('바꾸지 못했어요. ' + e.message));
      } } }, label);
    })));
}

function settingsView() {
  const s = settings;
  const fld = (label, el) => h('label', { class: 'f' }, h('span', {}, label), el);
  const ref = {};
  const inp = (key, value, attrs = {}) => (ref[key] = h('input', { type: 'text', value, ...attrs }));
  const area = (key, value, rows) => { const el = h('textarea', { rows }); el.value = value; return (ref[key] = el); };
  const typeText = s.types.map((t) => ((s.prices || {})[t] ? `${t} = ${s.prices[t]}` : t)).join('\n');
  const closedText = (s.closed || []).map((y) => `${y.slice(0, 4)}-${y.slice(4, 6)}-${y.slice(6)}`).join(', ');
  const err = h('p', { class: saveMsg.startsWith('저장했어요') ? 'hint' : 'err' }, saveMsg);
  const save = async () => {
    err.textContent = ''; saveMsg = '';
    try {
      const weekly = {};
      for (let i = 0; i < 7; i++) weekly[i] = parseRanges(ref['w' + i].value);
      const list = (v) => v.split(',').map((x) => x.trim()).filter(Boolean);
      const num = (k, lo, hi) => { const n = Number(ref[k].value); if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(`숫자는 ${lo}~${hi} 사이로 적어 주세요`); return n; };
      const closed = list(ref.closed.value).map((d) => {
        const m = d.match(/^(\d{4})[-.\/]?(\d{1,2})[-.\/]?(\d{1,2})$/);
        if (!m) throw new Error(`쉬는 날 '${d}' 를 2026-12-25 처럼 적어 주세요`);
        return `${m[1]}${m[2].padStart(2, '0')}${m[3].padStart(2, '0')}`;
      });
      // 상담 종류는 한 줄에 하나, '이름 = 금액'(이름에 쉼표가 들어가도 되게)
      const types = [], prices = {};
      for (const line of ref.types.value.split('\n')) {
        const i = line.lastIndexOf('=');
        const name = (i < 0 ? line : line.slice(0, i)).trim();
        if (!name) continue;
        if (name.length > LIMIT.type) throw new Error(`상담 이름 '${name}' 은 ${LIMIT.type}자까지예요`);
        const p = i < 0 ? 0 : Number(line.slice(i + 1).replace(/[,원\s]/g, ''));
        if (!Number.isInteger(p) || p < 0 || p > 10000000) throw new Error(`'${name}' 의 금액을 숫자로 적어 주세요`);
        types.push(name);
        if (p > 0) prices[name] = p;
      }
      const text = (k, max) => ref[k].value.trim().slice(0, max);
      const next = { v: 3, types, prices, birthRequired: (s.birthRequired || []).filter((t) => types.includes(t)), methods: list(ref.methods.value), weekly,
        payHours: num('payHours', 0, 72), account: { bank: text('bank', 20), number: text('accNo', 30), holder: text('holder', 20) },
        refund: ref.refund.value.split('\n').map((x) => x.trim().slice(0, 100)).filter(Boolean).slice(0, 6),
        slotMin: num('slotMin', 15, 240), daysAhead: num('daysAhead', 1, 90), leadHours: num('leadHours', 0, 72),
        closed: closed.filter((y) => y >= ymdOf(kstParts(Date.now()))), notice: ref.notice.value.trim().slice(0, 200) };
      if (!next.types.length || !next.methods.length) throw new Error('상담 종류와 방식은 하나 이상 적어 주세요');
      await adm.saveSettings(next);
      settings = await store.settings();
      saveMsg = '저장했어요.';
      listen();
      render();
    } catch (e) { err.className = 'err'; err.textContent = e.message; }
  };
  return h('div', { style: 'max-width:640px' },
    h('p', { class: 'hint', style: 'margin:18px 0' }, '여기서 바꾼 값은 손님 화면에 바로 반영돼요.'),
    fld('상담 종류와 상담료 (한 줄에 하나, 이름 = 금액)', area('types', typeText, Math.max(4, s.types.length + 1))),
    fld('상담 방식 (쉼표로 나눠요)', inp('methods', s.methods.join(', '))),
    h('p', { style: 'font-weight:700;margin:20px 0 4px' }, '요일마다 여는 시간'),
    h('p', { class: 'hint', style: 'margin:0 0 10px' }, '10:00-12:00, 13:00-19:00 처럼 적어요. 비우면 그 요일은 쉬어요.'),
    h('div', { class: 'grid7' }, [1, 2, 3, 4, 5, 6, 0].map((i) => [h('b', {}, WD[i]), inp('w' + i, formatRanges(s.weekly[String(i)]))])),
    h('div', { class: 'row2', style: 'margin-top:18px' },
      fld('한 칸 (분)', inp('slotMin', String(s.slotMin), { inputmode: 'numeric' })),
      fld('며칠 앞까지 받기', inp('daysAhead', String(s.daysAhead), { inputmode: 'numeric' })),
      fld('몇 시간 뒤부터 받기', inp('leadHours', String(s.leadHours), { inputmode: 'numeric' }))),
    fld('쉬는 날 (쉼표로 나눠요)', inp('closed', closedText, { placeholder: '2026-12-25, 2027-01-01' })),
    fld('손님 화면 안내 문구', inp('notice', s.notice || '', { maxlength: 200 })),
    h('p', { style: 'font-weight:700;margin:20px 0 4px' }, '선입금'),
    h('p', { class: 'hint', style: 'margin:0 0 10px' }, '예약한 뒤 이 시간 안에 입금이 없으면 예약이 저절로 풀려요. 0 이면 선입금을 받지 않아요.'),
    fld('입금 기한 (시간)', inp('payHours', String(s.payHours), { inputmode: 'numeric' })),
    h('div', { class: 'row2' },
      fld('은행', inp('bank', s.account.bank, { maxlength: 20 })),
      fld('계좌번호', inp('accNo', s.account.number, { maxlength: 30, inputmode: 'numeric' })),
      fld('예금주', inp('holder', s.account.holder, { maxlength: 20 }))),
    fld('환불 규칙 (한 줄에 하나)', area('refund', (s.refund || []).join('\n'), 4)),
    h('p', {}, h('button', { class: 'btn', on: { click: save } }, '저장')), err,
    gcalSection(),
    icalSection());
}

// 상담 일정 → 사장님 구글 캘린더. 예약이 들어오면 서버가 일정을 만들고, 케이제이포춘 앱이 폰 캘린더에서 그 일정을 읽는다
function gcalSection() {
  const box = h('div', { style: 'border-top:1px solid var(--line);margin-top:30px;padding-top:20px' },
    h('p', { style: 'font-weight:700;margin:0 0 4px' }, '상담 일정을 적을 구글 캘린더'));
  if (gcalId === null) {
    adm.gcal().then((v) => { gcalId = v; render(); }).catch((e) => { box.append(h('p', { class: 'err' }, '불러오지 못했어요. ' + e.message)); });
    return box;
  }
  const inp = h('input', { type: 'text', value: gcalId, placeholder: '예) abc123@group.calendar.google.com 또는 내 지메일 주소' });
  box.append(
    h('p', { class: 'hint', style: 'margin:0 0 8px' }, '예약이 들어오면 이 캘린더에 상담 일정이 생겨요. 케이제이포춘 앱의 달력 [일정]은 폰에 동기화된 이 일정을 읽어요.'),
    h('p', { class: 'hint', style: 'margin:0 0 4px' }, '① 구글 캘린더(컴퓨터) → 설정 → 그 캘린더 → \'캘린더 통합\'의 캘린더 ID 를 아래에 넣어요.'),
    h('p', { class: 'hint', style: 'margin:0 0 10px' }, '② 같은 화면 \'특정 사용자와 공유\'에 아래 서버 계정을 \'일정 변경\' 권한으로 추가해요.'),
    gcalSt.account ? h('p', { style: 'margin:0 0 10px;font-size:14px' }, '서버 계정 ', h('code', {}, gcalSt.account))
                   : h('p', { class: 'hint', style: 'margin:0 0 10px' }, '서버 계정은 캘린더 ID 를 한 번 저장하면 1분쯤 뒤 여기에 보여요.'),
    inp,
    h('p', { style: 'margin:10px 0 0' }, h('button', { class: 'btn small', on: { click: async () => {
      const v = inp.value.trim();
      if (v && !/^[^\s@]+@[^\s@]+$/.test(v)) { gcalMsg = '캘린더 ID 는 메일 주소 모양이에요'; render(); return; }
      try { await adm.saveGcal(v); gcalId = v; gcalMsg = '저장했어요. 1분쯤 뒤 연결 결과가 아래에 보여요.'; }
      catch (e) { gcalMsg = '저장하지 못했어요. ' + e.message; }
      render();
    } } }, '캘린더 저장')),
    h('p', { class: gcalMsg.startsWith('저장했어요') ? 'hint' : 'err' }, gcalMsg),
    gcalSt.note ? h('p', { class: gcalSt.ok ? 'hint' : 'err' }, `${gcalSt.note}${gcalSt.at ? ' · ' + String(gcalSt.at).replace('T', ' ').slice(0, 16) : ''}`) : null);
  return box;
}

// 숙소(마음엔뜰) 예약 달력 — iCal 링크를 넣으면 서버가 30분마다 읽어 손님이 머무는 날을 막는다(functions/booking_ical)
function icalSection() {
  const box = h('div', { style: 'border-top:1px solid var(--line);margin-top:30px;padding-top:20px' },
    h('p', { style: 'font-weight:700;margin:0 0 4px' }, '숙소 예약 달력 (마음엔뜰)'));
  // 첫 줄은 구글 캘린더 — 어머님이 숙소 예약을 적으시는 곳(2026-12-17 사용자). 적힌 날만 막는다
  if (!icalCfg) {
    adm.ical().then((v) => { icalCfg = v; render(); }).catch((e) => { box.append(h('p', { class: 'err' }, '불러오지 못했어요. ' + e.message)); });
    return box;
  }
  // 서버 계정이 바로 읽는 캘린더(2026-12-19 — iCal 주소로는 새 예약이 넘어오지 않아서). 캘린더 ID 를 한 줄에 하나씩
  const ita = h('textarea', { placeholder: '예) 어머님지메일@gmail.com 또는 abc123@group.calendar.google.com', style: 'min-height:54px;font-size:14px' }, (icalCfg.calendarIds || []).join('\n'));
  const gta = h('textarea', { placeholder: 'https://calendar.google.com/calendar/ical/…/private-…/basic.ics', style: 'min-height:70px;font-size:14px' }, (icalCfg.calendarUrls || []).join('\n'));
  const ta = h('textarea', { placeholder: 'https://www.airbnb.co.kr/calendar/ical/….ics', style: 'min-height:70px;font-size:14px' }, (icalCfg.urls || []).join('\n'));
  const cb = h('input', { type: 'checkbox', checked: icalCfg.blockCheckout !== false, style: 'width:18px;height:18px;accent-color:var(--ink)' });
  const rep = busyInfo.report || [];
  const msg = h('p', { class: icalMsg.startsWith('저장했어요') ? 'hint' : 'err' }, icalMsg);
  box.append(
    h('p', { class: 'hint', style: 'margin:0 0 14px' }, '넣은 링크를 서버가 30분마다 읽어, 숙소에 손님이 있는 날을 예약 화면에서 회색으로 막아요. 링크가 없는 곳의 예약은 위 쉬는 날에 적어 주세요.'),
    h('p', { style: 'font-weight:600;margin:0 0 4px;font-size:15px' }, '어머님 구글 캘린더'),
    h('p', { class: 'hint', style: 'margin:0 0 8px' }, '일정이 적힌 때만 막아요. 서버가 캘린더를 바로 읽어요.'),
    h('p', { class: 'hint', style: 'margin:0 0 4px' }, '① 그 캘린더의 설정 → \'특정 사용자와 공유\'에 아래 서버 계정을 \'모든 일정 세부정보 보기\'로 추가해요.'),
    gcalSt.account ? h('p', { style: 'margin:0 0 8px;font-size:14px' }, '서버 계정 ', h('code', {}, gcalSt.account)) : null,
    h('p', { class: 'hint', style: 'margin:0 0 8px' }, '② 같은 설정 화면 \'캘린더 통합\'의 캘린더 ID 를 아래에 넣어요.'),
    ita,
    h('p', { class: 'hint', style: 'margin:14px 0 8px' }, '또는 iCal 주소로 — \'iCal 형식의 비공개 주소\'를 넣어요. 새 일정이 늦게 넘어올 수 있어요.'),
    gta,
    h('p', { style: 'font-weight:600;margin:16px 0 4px;font-size:15px' }, '숙박 사이트 달력 (에어비앤비 등)'),
    h('p', { class: 'hint', style: 'margin:0 0 8px' }, '체크인 날부터 막아요. 한 줄에 하나씩 넣어요.'),
    ta,
    h('label', { style: 'display:flex;gap:8px;align-items:center;margin:10px 0;font-size:15px' }, cb, '에어비앤비 등은 체크아웃 날도 막기'),
    h('button', { class: 'btn small', on: { click: async () => {
      const lines = (el) => el.value.split('\n').map((x) => x.trim()).filter(Boolean);
      const urls = lines(ta), calendarUrls = lines(gta), calendarIds = lines(ita);
      const badId = calendarIds.find((u) => !/^[^\s@]+@[^\s@]+$/.test(u));
      if (badId) { icalMsg = `'${badId.slice(0, 40)}' 는 캘린더 ID 가 아니에요 (메일 주소 모양이에요)`; render(); return; }
      const bad = [...urls, ...calendarUrls].find((u) => !/^https?:\/\//.test(u));
      if (bad) { icalMsg = `'${bad.slice(0, 40)}' 는 링크가 아니에요`; render(); return; }
      try { await adm.saveIcal({ urls: urls.slice(0, 10), calendarUrls: calendarUrls.slice(0, 10), calendarIds: calendarIds.slice(0, 10), blockCheckout: cb.checked }); icalCfg = null; icalMsg = '저장했어요. 1~2분 안에 아래에 반영돼요.'; }
      catch (e) { icalMsg = '저장하지 못했어요. ' + e.message; }
      render();
    } } }, '달력 링크 저장'), msg,
    h('p', { class: 'hint' }, busyInfo.updatedAt ? `마지막으로 읽은 때 ${busyInfo.updatedAt.replace('T', ' ').slice(0, 16)} · 막힌 날 ${(busyInfo.days || []).length}일` : '아직 읽은 적이 없어요.'),
    ...rep.map((r) => h('p', { class: r.ok ? 'hint' : 'err', style: 'margin:2px 0' }, `${r.kind === 'api' ? '구글 캘린더(바로 읽기)' : r.kind === 'calendar' ? '구글 캘린더(iCal)' : '숙박 사이트'} ${rep.filter((x) => x.kind === r.kind && x.n <= r.n).length}번 — ${r.ok ? `읽었어요 (${r.days}일)` : r.error === 'PermissionError' ? '읽지 못했어요 · 그 캘린더를 서버 계정에 공유해 주세요' : `읽지 못했어요 (${r.error}) · 지난번 날짜를 그대로 막아 둬요`}`)));
  return box;
}

start().catch((e) => { console.error(e); app.replaceChildren(h('p', { class: 'empty' }, '불러오지 못했어요. ' + e.message)); });
