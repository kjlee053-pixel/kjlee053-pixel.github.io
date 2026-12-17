// 손님 예약 화면. ?demo=1 이면 저장하지 않는 시험용, ?from=sms 처럼 붙이면 어디서 왔는지 예약에 남는다
import { openStore } from './store.js';
import { dayList, slotList, dayLabel, makeBooking, normPhone } from './slots.js';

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

let store, settings, days, taken = new Set(), stayDays = new Set();
const f = { type: '', method: '', day: '', slot: null, name: '', phone: '', birthDate: '', cal: '', birthTime: '', noTime: false, sex: '', memo: '', agree: false };
let errs = new Set(), busy = false, msg = '';

async function start() {
  if (DEMO) { const m = document.getElementById('mode'); m.textContent = '시험용 · 저장 안 됨'; m.classList.add('demo'); }
  try {
    store = await openStore(DEMO);
    if (!store) return notReady();
    settings = await store.settings();
    stayDays = await store.busy().catch(() => new Set());
    days = dayList(settings, Date.now(), stayDays);
    f.method = settings.methods.length === 1 ? settings.methods[0] : '';
    const qType = qs.get('type');
    if (qType && settings.types.includes(qType)) f.type = qType;
    await loadTaken();
    const first = days.find((d) => d.open && slotList(settings, d.ymd, Date.now(), taken, stayDays).some((s) => s.state === 'free'));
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

// '사주, 자미두수, 작명시 필수' — 관리 화면에서 상담 종류를 바꾸면 따라 바뀐다
function birthNote() {
  const req = (settings.birthRequired || []).filter((t) => settings.types.includes(t));
  return req.length ? `${req.join(', ')}시 필수` : '선택';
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

function render() {
  const keepX = app.querySelector('.days')?.scrollLeft || 0;
  draw();
  const row = app.querySelector('.days');
  if (row) row.scrollLeft = keepX;
}

function draw() {
  const now = Date.now();
  const slots = f.day ? slotList(settings, f.day, now, taken, stayDays) : [];
  if (f.slot && !slots.some((s) => s.id === f.slot.id && s.state === 'free')) f.slot = null;

  const dayRow = h('div', { class: 'days', role: 'group', 'aria-label': '날짜' }, days.map((d) => {
    const free = d.open && slotList(settings, d.ymd, now, taken, stayDays).some((s) => s.state === 'free');
    return h('button', { type: 'button', class: 'day' + (d.wd === 0 ? ' sun' : ''), disabled: !free, 'aria-pressed': String(f.day === d.ymd),
      'aria-label': `${dayLabel(d.ymd)}${free ? '' : ' 예약 불가'}`,
      on: { click: () => { f.day = d.ymd; f.slot = null; render(); } } },
      h('span', { class: 'w' }, d.wdName), h('span', { class: 'n' }, d.d), h('span', { class: 'mo' }, `${d.m}월`));
  }));

  const timeBox = !f.day ? h('p', { class: 'hint' }, '예약할 수 있는 날이 없어요. 문자로 문의해 주세요.')
    : slots.length === 0 ? h('p', { class: 'hint' }, '이 날은 쉬어요.')
    : h('div', { class: 'times' }, slots.map((s) =>
        h('button', { type: 'button', class: 'chip', disabled: s.state !== 'free', 'aria-pressed': String(f.slot?.id === s.id),
          'aria-label': s.label + (s.state === 'taken' ? ' 예약 마감' : s.state === 'past' ? ' 지난 시간' : ''),
          on: { click: () => { f.slot = s; errs.delete('slot'); render(); } } }, s.label)));

  const input = (key, type, ph, extra = {}) => h('input', { type, value: f[key], placeholder: ph, class: errs.has(ERR_OF[key] || key) ? 'bad' : '', ...extra,
    on: { input: (e) => { f[key] = e.target.value; clearErr(ERR_OF[key] || key, e.target); } } });

  const keepYear = Math.max(1, Math.round(settings.keepDays / 365));
  app.replaceChildren(
    h('p', { class: 'kicker' }, '사주 · 자미두수 · 궁합 · 타로 · 작명'),
    h('h1', { class: 'serif' }, '상담 예약'),
    h('p', { class: 'lead' }, '원하시는 상담과 날, 시간을 골라 주세요. 예약하시면 확인한 뒤 연락드려요.'),

    h('section', { class: 'step' }, h('h2', {}, h('span', { class: 'no serif' }, '一'), '어떤 상담인가요'),
      chipRow(settings.types, f.type, (v) => (f.type = v), 'type'),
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
        h('label', { class: 'f' }, h('span', {}, '생년월일'), input('birthDate', 'text', '예) 1990.03.15', { maxlength: 12, inputmode: 'numeric' })),
        errs.has('birth') && h('p', { class: 'err', 'data-err': 'birth', style: 'margin:-8px 0 12px' }, f.birthDate.trim() ? '생년월일을 1990.03.15 처럼 적어 주세요.' : `${f.type} 상담은 생년월일시가 있어야 준비할 수 있어요.`),
        h('div', { class: 'f' }, h('span', { class: 'lab' }, '양력 · 음력'),
          pick([['solar', '양력'], ['lunar', '음력'], ['leap', '음력 윤달']], 'cal')),
        errs.has('cal') && h('p', { class: 'err', style: 'margin:-8px 0 12px' }, '양력인지 음력인지 골라 주세요.'),
        h('div', { class: 'f' }, h('span', { class: 'lab' }, '태어난 시각'),
          h('div', { class: 'timerow' },
            h('input', { type: 'time', value: f.birthTime, disabled: f.noTime, class: errs.has('btime') ? 'bad' : '', 'aria-label': '태어난 시각',
              on: { input: (e) => { f.birthTime = e.target.value; clearErr('btime', e.target); } } }),
            h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: f.noTime,
              on: { change: (e) => { f.noTime = e.target.checked; errs.delete('btime'); render(); } } }), '시각을 몰라요'))),
        errs.has('btime') && h('p', { class: 'err', 'data-err': 'btime', style: 'margin:-8px 0 12px' }, '태어난 시각을 넣거나 \'시각을 몰라요\'를 골라 주세요.'),
        h('div', { class: 'f' }, h('span', { class: 'lab' }, '성별'),
          pick([['m', '남성 (乾)'], ['f', '여성 (坤)']], 'sex')),
        errs.has('sex') && h('p', { class: 'err', style: 'margin:-8px 0 12px' }, '성별을 골라 주세요.')),
      h('label', { class: 'f' }, h('span', {}, '남기실 말 (선택)'),
        h('textarea', { maxlength: 300, placeholder: '궁금한 점을 미리 적어 주시면 준비해 둘게요.', on: { input: (e) => { f.memo = e.target.value; } } }, f.memo))),

    h('section', { class: 'step' }, h('h2', {}, h('span', { class: 'no serif' }, '五'), '개인정보 수집 · 이용 동의'),
      h('div', { class: 'agree' + (errs.has('agree') ? ' bad' : '') },
        h('dl', {},
          h('dt', {}, '수집 항목'), h('dd', {}, '이름, 휴대폰 번호, 예약 날짜·시간·상담 종류, (적으신 경우) 생년월일시·양력 음력·성별과 남기신 말'),
          h('dt', {}, '이용 목적'), h('dd', {}, '상담 예약 확인과 연락, 상담 준비'),
          h('dt', {}, '보관 기간'), h('dd', {}, `상담일로부터 ${keepYear}년 뒤 지워요. 더 일찍 지우길 바라시면 언제든 알려 주세요.`)),
        h('p', { style: 'margin:10px 0 0' }, '동의하지 않으실 수 있어요. 다만 동의하지 않으시면 이 화면으로는 예약할 수 없고, 문자로 예약해 주셔야 해요.'),
        h('label', {}, h('input', { type: 'checkbox', checked: f.agree, on: { change: (e) => { f.agree = e.target.checked; errs.delete('agree'); render(); } } }), '위 내용에 동의해요')),
      errs.has('agree') && h('p', { class: 'err' }, '동의해 주셔야 예약할 수 있어요.'),
      settings.notice && h('p', { class: 'notice' }, '※ ' + settings.notice)),

    h('div', { class: 'bar' }, h('div', { class: 'in' },
      h('div', { class: 'sum' }, f.slot ? [h('b', {}, `${dayLabel(f.day)} ${f.slot.label}`), [f.type, f.method].filter(Boolean).join(' · ') || '상담 종류를 골라 주세요']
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
    await store.book(r.data);
    done(r.data);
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

function done(d) {
  app.replaceChildren(h('div', { class: 'done' },
    h('div', { class: 'seal serif', 'aria-hidden': 'true' }, '約'),
    h('h1', { class: 'serif' }, '예약을 받았어요'),
    h('p', { class: 'lead' }, '확인한 뒤 적어 주신 번호로 연락드릴게요.'),
    h('div', { class: 'receipt' },
      h('div', {}, h('span', {}, '날짜'), dayLabel(d.day)),
      h('div', {}, h('span', {}, '시간'), f.slot.label),
      h('div', {}, h('span', {}, '상담'), `${d.type} · ${d.method}`),
      h('div', {}, h('span', {}, '이름'), d.name),
      h('div', {}, h('span', {}, '연락처'), normPhone(d.phone))),
    settings.notice && h('p', { class: 'notice' }, '※ ' + settings.notice)));
  window.scrollTo(0, 0);
}

start();
