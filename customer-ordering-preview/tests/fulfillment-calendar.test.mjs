import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {calendarMarkup,mountFulfillmentCalendar} from '../fulfillment-calendar.mjs';

for (const label of ['Pickup date','Requested delivery date','Event date']) {
  test(label + ': closed dates cannot be selected, neighboring dates can', () => {
    const dom = new JSDOM('<form>' + calendarMarkup({id:'test-date', label, min:'2026-12-16'}) + '</form>');
    const document = dom.window.document;
    const form = document.querySelector('form');
    const root = document.querySelector('[data-calendar]');
    mountFulfillmentCalendar(root);
    let changes=0;
    form.addEventListener('change',()=>changes++);
    root.open=true;
    for (const date of ['2026-12-23','2026-12-25','2026-12-26','2026-12-27']) {
      const closed = root.querySelector('[data-day="'+date+'"]');
      assert.equal(closed.disabled,true);
      assert.equal(closed.classList.contains('fulfillment-calendar-closed'),true);
      assert.match(closed.textContent,/Closed/);
      closed.click();
      closed.dispatchEvent(new dom.window.MouseEvent('click',{bubbles:true}));
      assert.equal(form.elements.date.value,'');
      assert.equal(changes,0);
    }
    for (const date of ['2026-12-22','2026-12-24']) {
      root.open=true;
      root.querySelector('[data-day="'+date+'"]').click();
      assert.equal(form.elements.date.value,date);
      assert.equal(root.open,false);
      assert.equal(document.activeElement,root.querySelector('summary'));
    }
    root.open=true;
    root.querySelector('[data-month="1"]').click();
    for (const date of ['2027-01-01','2027-01-02','2027-01-03']) {
      const closed=root.querySelector('[data-day="'+date+'"]');
      assert.equal(closed.disabled,true);
      assert.equal(closed.classList.contains('fulfillment-calendar-closed'),true);
      closed.dispatchEvent(new dom.window.MouseEvent('click',{bubbles:true}));
      assert.equal(form.elements.date.value,'2026-12-24');
    }
    assert.equal(root.querySelector('[data-day="2027-01-04"]').disabled,false);
    root.querySelector('[data-month="-1"]').click();
    assert.equal(root.querySelector('[data-day="2026-12-23"]').disabled,true);
    assert.equal(changes,2);
  });
}
