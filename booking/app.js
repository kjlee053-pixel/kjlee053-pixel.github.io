// 손님 예약 화면. ?demo=1 이면 저장하지 않는 시험용, ?from=sms 처럼 붙이면 어디서 왔는지 예약에 남는다
import { openStore } from './store.js';
import { monthCal } from './cal.js';
import { dayList, slotList, dayLabel, makeBooking, normPhone, won, priceOf, payOn, dueLabel, kstParts, ymdOf, parseTime, timeLabel } from './slots.js';

const qs = new URLSearchParams(location.search);
const DEMO = qs.get('demo') === '1';
const SRC = qs.get('from') || '';
const app = document.getElementById('app');

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'on') for (const [ev, f] of Object.entries(v)) el.addEventListener(ev, f);
    else if (k === 'class') el.className = v;
    else if (v === true) el.setAttribute(k, '');
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c.nodeType ? c : String(c));
  return el;
}

let store, settings, days, taken = new Set(), stay = { days: new Set(), spans: [] };   // stay: 숙소 손님 때문에 막는 날·시간
const f = { type: '', method: '', day: '', slot: null, name: '', phone: '', birthDate: '', cal: '', birthTime: '', noTime: false, sex: '', memo: '', agree: false, payer: '', agreePay: false };
let errs = new Set(), busy = false, msg = '', calYm = '';   // calYm: 달력에 보이는 달

async function start() {
  if (DEMO) { const m = document.getElementById('mode'); m.textContent = '시험용 · 저장 안 됨'; m.classList.add('demo'); }
  try {
    store = await openStore(DEMO);
    if (!store) return notReady();
    settings = await store.settings();
    stay = await store.busy().catch(() => ({ days: new Set(), spans: [] }));
    days = dayList(settings, Date.now(), stay.days);
    f.method = settings.methods.length === 1 ? settings.methods[0] : '';
    const qType = qs.get('type');
    if (qType && settings.types.includes(qType)) f.type = qType;
    await loadTaken();
    const first = days.find((d) => d.open && slotList(settings, d.ymd, Date.now(), taken, stay.days, stay.spans).some((s) => s.state === 'free'));
    if (first) f.day = first.ymd;
    render();
  } catch (e) {
    console.error(e);
    app.replaceChildren(h('p', { class: 'empty' }, '예약 화면을 불러오지 못했어요. 잠시 뒤 다시 열어 주세요.'));
  }
}

async function loadTaken() {
  if (!days.length) return;
  taken = await store.taken(days[0].ymd, days[days.length - 1].ymd);
}

function notReady() {
  app.replaceChildren(
    h('p', { class: 'kicker' }, '상담 예약'),
    h('h1', { class: 'serif' }, '예약 준비 중이에요'),
    h('p', { class: 'lead' }, '곧 이 화면에서 예약하실 수 있어요. 그 전에는 문자로 원하시는 날과 시간을 알려 주세요.'));
}

// 고른 상담에 생년월일시가 꼭 있어야 하는지 — 상담 이름이 길어져(2026-12-18) 이름을 늘어놓지 않고 고른 것만 본다
function birthNote() {
  const req = (settings.birthRequired || []).filter((t) => settings.types.includes(t));
  if (!req.length) return '선택';
  return !f.type ? '상담에 따라 필수' : req.includes(f.type) ? '필수' : '선택';
}

// 상담 종류 — 한 줄에 하나, 오른쪽에 상담료
function typeRow() {
  return h('div', { class: 'types' }, settings.types.map((v) => {
    const p = priceOf(settings, v);
    return h('button', { type: 'button', class: 'chip type', 'aria-pressed': String(f.type === v),
      on: { click: () => { f.type = v; errs.delete('type'); render(); } } }, h('span', {}, v), p > 0 && h('b', {}, won(p)));
  }));
}

// 입력 칸 → 오류 이름. 다시 적기 시작하면 그 칸의 오류 줄과 빨간 테두리를 바로 거둔다(화면을 다시 그리면 글자 넣던 칸이 풀린다)
const ERR_OF = { birthDate: 'birth' };
function clearErr(key, el) {
  errs.delete(key);
  el.classList.remove('bad');
  app.querySelector(`[data-err="${key}"]`)?.remove();
}

// 값과 보이는 이름이 다른 고르기 줄(양력·음력, 성별)
function pick(options, key) {
  return h('div', { class: 'chips' }, options.map(([v, label]) =>
    h('button', { type: 'button', class: 'chip', 'aria-pressed': String(f[key] === v), on: { click: () => { f[key] = v; errs.delete(key); render(); } } }, label)));
}

function chipRow(list, cur, set, errKey) {
  return h('div', { class: 'chips' }, list.map((v) =>
    h('button', { type: 'button', class: 'chip', 'aria-pressed': String(cur === v), on: { click: () => { set(v); errs.delete(errKey); render(); } } }, v)));
}

function render() { draw(); }

function draw() {
  const now = Date.now();
  const slots = f.day ? slotList(settings, f.day, now, taken, stay.days, stay.spans) : [];
  if (f.slot && !slots.some((s) => s.id === f.slot.id && s.state === 'free')) f.slot = null;

  const todayYmd = ymdOf(kstParts(now));
  const dayRow = monthCal(h, days, calYm || (f.day || days[0].ymd).slice(0, 6), { sel: f.day, today: todayYmd,
    ok: (d) => d.open && slotList(settings, d.ymd, now, taken, stay.days, stay.spans).some((s) => s.state === 'free'),
    onPick: (ymd) => { f.day = ymd; f.slot = null; render(); },
    onMonth: (ym) => { calYm = ym; render(); } });

  const timeBox = !f.day ? h('p', { class: 'hint' }, '예약할 수 있는 날이 없어요. 문자로 문의해 주세요.')
    : slots.length === 0 ? h('p', { class: 'hint' }, '이 날은 쉬어요.')
    : h('div', { class: 'times' }, slots.map((s) =>
        h('button', { type: 'button', class: 'chip', disabled: s.state !== 'free', 'aria-pressed': String(f.slot?.id === s.id),
          'aria-label': s.label + (s.state === 'taken' ? ' 예약 마감' : s.state === 'past' ? ' 지난 시간' : ''),
          on: { click: () => { f.slot = s; errs.delete('slot'); render(); } } }, s.label)));

  const input = (key, type, ph, extra = {}) => h('input', { type, value: f[key], placeholder: ph, class: errs.has(ERR_OF[key] || key) ? 'bad' : '', ...extra,
    on: { input: (e) => { f[key] = e.target.value; clearErr(ERR_OF[key] || key, e.target); } } });

  // 적은 시각을 어떻게 읽었는지 바로 보인다(오전·오후를 헷갈리지 않게)
  const timeRead = () => { const t = f.noTime ? null : parseTime(f.birthTime); return t ? `${timeLabel(t)} (${t})` : ''; };
  const readTime = h('p', { class: 'hint timeread' }, timeRead());
  const prepay = settings.types.some((t) => payOn(settings, t));
  const price = priceOf(settings, f.type);
  app.replaceChildren(
    h('p', { class: 'kicker' }, '사주 · 자미두수 · 궁합 · 타로 · 작명'),
    h('h1', { class: 'serif' }, '상담 예약'),
    h('p', { class: 'lead' }, prepay ? `원하시는 상담과 날, 시간을 골라 주세요. 예약한 뒤 ${settings.payHours}시간 안에 상담료를 입금하시면 예약이 확정돼요.`
                                     : '원하시는 상담과 날, 시간을 골라 주세요. 예약하시면 확인한 뒤 연락드려요.'),

    h('section', { class: 'step' }, h('h2', {}, h('span', { class: 'no serif' }, '一'), '어떤 상담인가요'),
      typeRow(),
      errs.has('type') && h('p', { class: 'err' }, '상담 종류를 골라 주세요.')),

    settings.methods.length > 1 && h('section', { class: 'step' }, h('h2', {}, h('span', { class: 'no serif' }, '二'), '어떻게 만날까요'),
      chipRow(settings.methods, f.method, (v) => (f.method = v), 'method'),
      errs.has('method') && h('p', { class: 'err' }, '상담 방식을 골라 주세요.')),

    h('section', { class: 'step' }, h('h2', {}, h('span', { class: 'no serif' }, '三'), '예약 시간'),
      dayRow,
      f.day && h('p', { class: 'hint', style: 'margin:12px 0 10px;color:var(--ink);font-weight:600' }, dayLabel(f.day)),
      timeBox,
      errs.has('slot') && h('p', { class: 'err' }, msg || '시간을 골라 주세요.')),

    h('section', { class: 'step' }, h('h2', {}, h('span', { class: 'no serif' }, '四'), '예약하시는 분'),
      h('label', { class: 'f' }, h('span', {}, '이름'), input('name', 'text', '이름', { maxlength: 20, autocomplete: 'name' })),
      errs.has('name') && h('p', { class: 'err', 'data-err': 'name', style: 'margin:-8px 0 12px' }, '이름을 적어 주세요.'),
      h('label', { class: 'f' }, h('span', {}, '휴대폰 번호'), input('phone', 'tel', '010-0000-0000', { maxlength: 13, autocomplete: 'tel', inputmode: 'tel' })),
      errs.has('phone') && h('p', { class: 'err', 'data-err': 'phone', style: 'margin:-8px 0 12px' }, '연락드릴 번호를 확인해 주세요.'),
      h('div', { class: 'birth' },
        h('p', { class: 'gt' }, `생년월일시 (${birthNote()})`),
        h('label', { class: 'f' }, h('span', {}, '생년월일'), input('birthDate', 'text', '예) 19900315', { maxlength: 12, inputmode: 'numeric' })),
        errs.has('birth') && h('p', { class: 'err', 'data-err': 'birth', style: 'margin:-8px 0 12px' }, f.birthDate.trim() ? '생년월일을 19900315 처럼 숫자 여덟 자리로 적어 주세요.' : `${f.type} 상담은 생년월일시가 있어야 준비할 수 있어요.`),
        h('div', { class: 'f' }, h('span', { class: 'lab' }, '양력 · 음력'),
          pick([['solar', '양력'], ['lunar', '음력'], ['leap', '음력 윤달']], 'cal')),
        errs.has('cal') && h('p', { class: 'err', style: 'margin:-8px 0 12px' }, '양력인지 음력인지 골라 주세요.'),
        h('div', { class: 'f' }, h('span', { class: 'lab' }, '태어난 시각'),
          h('div', { class: 'timerow' },
            h('input', { type: 'text', value: f.birthTime, disabled: f.noTime, class: errs.has('btime') ? 'bad' : '', 'aria-label': '태어난 시각',
              placeholder: '예) 1520 또는 오후 3시 20분', maxlength: 14,
              on: { input: (e) => { f.birthTime = e.target.value; clearErr('btime', e.target); readTime.textContent = timeRead(); } } }),
            h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: f.noTime,
              on: { change: (e) => { f.noTime = e.target.checked; errs.delete('btime'); render(); } } }), '시각을 몰라요'))),
        readTime,
        errs.has('btime') && h('p', { class: 'err', 'data-err': 'btime', style: 'margin:-8px 0 12px' }, f.birthTime.trim() ? '태어난 시각을 1520 이나 오후 3시 20분처럼 적어 주세요.' : '태어난 시각을 적거나 \'시각을 몰라요\'를 골라 주세요.'),
        h('div', { class: 'f' }, h('span', { class: 'lab' }, '성별'),
          pick([['m', '남성 (乾)'], ['f', '여성 (坤)']], 'sex')),
        errs.has('sex') && h('p', { class: 'err', style: 'margin:-8px 0 12px' }, '성별을 골라 주세요.')),
      h('label', { class: 'f' }, h('span', {}, '남기실 말 (선택)'),
        h('textarea', { maxlength: 300, placeholder: '궁금한 점을 미리 적어 주시면 준비해 둘게요.', on: { input: (e) => { f.memo = e.target.value; } } }, f.memo))),

    h('section', { class: 'step' }, h('h2', {}, h('span', { class: 'no serif' }, '五'), '개인정보 수집 · 이용 동의'),
      h('div', { class: 'agree' + (errs.has('agree') ? ' bad' : '') },
        h('dl', {},
          h('dt', {}, '수집 항목'), h('dd', {}, '이름, 휴대폰 번호, 예약 날짜·시간·상담 종류, (적으신 경우) 생년월일시·양력 음력·성별과 남기신 말'),
          h('dt', {}, '이용 목적'), h('dd', {}, '상담 예약 확인과 연락, 상담 준비, 상담 기록 관리'),
          h('dt', {}, '보관 기간'), h('dd', {}, '상담 기록 관리를 위해 기간을 정하지 않고 보관해요. 지우길 바라시면 언제든 지워 드려요.')),
        h('p', { style: 'margin:10px 0 0' }, '동의하지 않으실 수 있어요. 다만 동의하지 않으시면 이 화면으로는 예약할 수 없고, 문자로 예약해 주셔야 해요.'),
        h('label', {}, h('input', { type: 'checkbox', checked: f.agree, on: { change: (e) => { f.agree = e.target.checked; errs.delete('agree'); render(); } } }), '위 내용에 동의해요')),
      errs.has('agree') && h('p', { class: 'err' }, '동의해 주셔야 예약할 수 있어요.'),
      !prepay && settings.notice && h('p', { class: 'notice' }, '※ ' + settings.notice)),

    prepay && h('section', { class: 'step' }, h('h2', {}, h('span', { class: 'no serif' }, '六'), '상담료 입금 · 환불'),
      h('div', { class: 'agree' + (errs.has('pay') ? ' bad' : '') },
        h('dl', {},
          h('dt', {}, '상담료'), h('dd', {}, price ? won(price) : '상담을 고르시면 보여요'),
          h('dt', {}, '입금'), h('dd', {}, `예약한 뒤 ${settings.payHours}시간 안에 입금하시면 예약이 확정돼요. 그때까지 입금이 없으면 예약은 저절로 취소돼요.`),
          h('dt', {}, '환불'), h('dd', {}, h('ul', {}, (settings.refund || []).map((t) => h('li', {}, t))))),
        h('label', {}, h('input', { type: 'checkbox', checked: f.agreePay, on: { change: (e) => { f.agreePay = e.target.checked; errs.delete('pay'); render(); } } }), '위 내용을 확인했고 동의해요')),
      errs.has('pay') && h('p', { class: 'err' }, '입금과 환불 안내에 동의해 주셔야 예약할 수 있어요.'),
      h('label', { class: 'f', style: 'margin-top:16px' }, h('span', {}, '입금자 이름'), input('payer', 'text', '예약하시는 분과 다를 때만', { maxlength: 20 })),
      settings.notice && h('p', { class: 'notice' }, '※ ' + settings.notice)),

    h('div', { class: 'bar' }, h('div', { class: 'in' },
      h('div', { class: 'sum' }, f.slot ? [h('b', {}, `${dayLabel(f.day)} ${f.slot.label}`), [f.type, f.method, price && won(price)].filter(Boolean).join(' · ') || '상담 종류를 골라 주세요']
                                        : [h('b', {}, '시간을 골라 주세요'), '']),
      h('button', { type: 'button', class: 'btn', disabled: busy, on: { click: submit } }, busy ? '예약하는 중…' : '예약하기'))),
  );
}

async function submit() {
  const r = makeBooking({ ...f, src: SRC }, f.slot, settings);
  msg = '';
  if (r.err) {
    errs = new Set(r.err);
    render();
    const first = app.querySelector('.err, .bad');
    first && first.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }
  busy = true; render();
  try {
    const id = await store.book(r.data);
    done(r.data, id);
  } catch (e) {
    busy = false;
    if (e.message === 'taken') {
      msg = '방금 다른 분이 그 시간을 예약했어요. 다른 시간을 골라 주세요.';
      errs = new Set(['slot']);
      f.slot = null;
      await loadTaken().catch(() => {});
      render();
      app.querySelector('.err')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else {
      console.error(e);
      alert('예약을 보내지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요.');
      render();
    }
  }
}

// 입금 안내 — 금액·기한·계좌와 [이체하기](계좌번호를 복사하고, 휴대폰이면 토스 앱의 보내기 화면을 연다)·[입금했어요]
function payBox(d, id) {
  const acc = settings.account || {};
  const digits = String(acc.number || '').replace(/\D/g, '');
  const hint = h('p', { class: 'hint', style: 'margin:10px 0 0' });
  const copy = async () => { try { await navigator.clipboard.writeText(digits); return true; } catch (e) { return false; } };
  const send = async () => {
    const ok = await copy();
    hint.textContent = ok ? '계좌번호를 복사했어요. 은행 앱에서 붙여 넣어 이체해 주세요.' : '계좌번호를 길게 눌러 복사해 주세요.';
    if (/Android|iPhone|iPad/i.test(navigator.userAgent))
      location.href = `supertoss://send?amount=${d.price}&bank=${encodeURIComponent(acc.bank)}&accountNo=${digits}&origin=qr`;
  };
  return h('div', { class: 'paybox' },
    h('p', { class: 'amt serif' }, won(d.price)),
    h('p', { class: 'due' }, `${dueLabel(Date.now(), settings.payHours)}까지 입금해 주세요`),
    digits ? [
      h('p', { class: 'acc' }, `${acc.bank} ${acc.number}`, acc.holder && h('small', {}, `예금주 ${acc.holder}`)),
      h('div', { class: 'payact' },
        h('button', { type: 'button', class: 'btn', on: { click: send } }, '이체하기'),
        h('button', { type: 'button', class: 'btn line', on: { click: async (e) => { e.target.textContent = (await copy()) ? '복사했어요' : '복사하지 못했어요'; } } }, '계좌번호 복사')),
      hint,
    ] : h('p', { class: 'acc' }, '입금 계좌는 문자로 알려 드릴게요.'),
    h('button', { type: 'button', class: 'btn line wide', on: { click: async (e) => {
      e.target.disabled = true;
      try { await store.claim(id); e.target.textContent = '알려 주셔서 고마워요. 확인한 뒤 문자 드릴게요'; }
      catch (x) { console.error(x); e.target.disabled = false; e.target.textContent = '다시 눌러 주세요'; }
    } } }, '입금했어요'));
}

function done(d, id) {
  const pay = d.price > 0 && settings.payHours > 0;
  app.replaceChildren(h('div', { class: 'done' },
    h('div', { class: 'seal serif', 'aria-hidden': 'true' }, '約'),
    h('h1', { class: 'serif' }, pay ? '입금하시면 예약이 확정돼요' : '예약을 받았어요'),
    h('p', { class: 'lead' }, pay ? '입금을 확인하면 적어 주신 번호로 문자를 드릴게요.' : '확인한 뒤 적어 주신 번호로 연락드릴게요.'),
    pay && payBox(d, id),
    h('div', { class: 'receipt' },
      h('div', {}, h('span', {}, '날짜'), dayLabel(d.day)),
      h('div', {}, h('span', {}, '시간'), f.slot.label),
      h('div', {}, h('span', {}, '상담'), `${d.type} · ${d.method}`),
      h('div', {}, h('span', {}, '이름'), d.name),
      h('div', {}, h('span', {}, '연락처'), normPhone(d.phone))),
    pay && h('ul', { class: 'refund' }, (settings.refund || []).map((t) => h('li', {}, t))),
    settings.notice && h('p', { class: 'notice' }, '※ ' + settings.notice)));
  window.scrollTo(0, 0);
}

start();
