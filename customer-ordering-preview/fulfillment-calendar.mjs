import {isClosedFulfillmentDate} from '../supabase/functions/public-ordering/fulfillment-closure.mjs';

const utc = {timeZone:'UTC'};
const fullDate = new Intl.DateTimeFormat('en-PH', {...utc, dateStyle:'full'});
const compactDate = new Intl.DateTimeFormat('en-PH', {...utc, dateStyle:'medium'});
const monthLabel = new Intl.DateTimeFormat('en-PH', {...utc, year:'numeric', month:'long'});
const parse = date => new Date(date + 'T00:00:00Z');
const monthAt = (month, offset=0) => new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth()+offset, 1));

export function calendarMarkup({id, label, min, value='', draftField=false}) {
  const shown = value ? compactDate.format(parse(value)) : 'Choose a date';
  return '<details class="fulfillment-calendar" data-calendar id="' + id + '-calendar" data-min="' + min
    + '"><summary aria-label="' + label + ': ' + (value ? fullDate.format(parse(value)) : shown)
    + '"><span>' + shown + '</span></summary><input type="hidden" id="' + id + '" name="date"'
    + (draftField ? ' data-field="date"' : '') + ' value="' + value + '"><div class="fulfillment-calendar-panel"></div></details>';
}

export function mountFulfillmentCalendar(root, {isUnavailable=()=>false} = {}) {
  if (!root) return;
  const input = root.querySelector('input');
  const summary = root.querySelector('summary');
  const panel = root.querySelector('.fulfillment-calendar-panel');
  const min = root.dataset.min;
  const first = monthAt(parse(min));
  let month = monthAt(parse(input.value || min));

  function draw() {
    const start = month.getUTCDay();
    const numberOfDays = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth()+1, 0)).getUTCDate();
    const cells = Array.from({length:start},()=>'<span aria-hidden="true"></span>');
    for (let day=1; day<=numberOfDays; day++) {
      const stamp = month.toISOString().slice(0,8) + String(day).padStart(2,'0');
      const closed = isClosedFulfillmentDate(stamp);
      const disabled = closed || stamp < min || isUnavailable(stamp);
      const selected = input.value === stamp;
      cells.push('<button type="button" data-day="' + stamp + '" aria-label="' + fullDate.format(parse(stamp))
        + (closed?' (Closed)':disabled?' (Unavailable)':'') + '" aria-pressed="' + selected + '"'
        + (closed?' class="fulfillment-calendar-closed"':'') + (disabled?' disabled':'') + '>'
        + day + (closed?'<small aria-hidden="true">Closed</small>':'') + '</button>');
    }
    panel.innerHTML = '<div class="fulfillment-calendar-month"><button type="button" data-month="-1" aria-label="Previous month"'
      + (month<=first?' disabled':'') + '>‹</button><strong aria-live="polite">' + monthLabel.format(month)
      + '</strong><button type="button" data-month="1" aria-label="Next month">›</button></div>'
      + '<div class="fulfillment-calendar-grid">' + ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(day=>'<span>'+day+'</span>').join('')
      + cells.join('') + '</div>';
  }

  panel.addEventListener('click', event=>{
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    if (button.dataset.month) {
      month = monthAt(month,Number(button.dataset.month));
      draw();
      const next = panel.querySelector('[data-month="' + button.dataset.month + '"]');
      if (next.disabled) panel.querySelector('[data-month="1"]').focus();
      else next.focus();
      return;
    }
    const date = button.dataset.day;
    if (!date || date<min || isClosedFulfillmentDate(date) || isUnavailable(date)) return;
    input.value = date;
    root.open = false;
    const label = summary.getAttribute('aria-label').split(':')[0];
    summary.setAttribute('aria-label', label + ': ' + fullDate.format(parse(date)));
    summary.querySelector('span').textContent = compactDate.format(parse(date));
    input.dispatchEvent(new root.ownerDocument.defaultView.Event('change',{bubbles:true}));
    root.ownerDocument.getElementById(root.id)?.querySelector('summary')?.focus();
  });
  root.addEventListener('keydown', event=>{
    if (event.key==='Escape' && root.open) {
      event.stopPropagation();
      root.open=false;
      summary.focus();
    }
  });
  draw();
}
