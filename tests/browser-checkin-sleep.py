"""Hours/minutes entry and edit regression, using synthetic private RPCs only."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright
from checkin_browser_fixture import open_fixture,complete_required,save_answers
with sync_playwright() as p:
 server,browser,context,page,errors=open_fixture(p)
 page.evaluate('checkinTest.openHealthCheckin()')
 assert page.locator('#checkinSleep').input_value()=='' and page.locator('#checkinSleepMinutes').input_value()==''
 assert page.get_by_role('group',name='9. Sleep last night',exact=True).count()==1
 for width,height in [(1280,900),(390,844),(320,568)]:
  page.set_viewport_size({'width':width,'height':height});page.locator('#checkinSleepMinutes').scroll_into_view_if_needed()
  assert page.locator('#healthCheckinDialog').evaluate('(e)=>e.scrollWidth<=e.clientWidth'),width
  assert page.locator('#checkinSleep').is_visible() and page.locator('#checkinSleepMinutes').is_visible()
  if os.environ.get('SLEEP_SCREENSHOT_DIR'):
   out=Path(os.environ['SLEEP_SCREENSHOT_DIR']);out.mkdir(parents=True,exist_ok=True);page.screenshot(path=str(out/f'sleep-{width}.png'))
 page.set_viewport_size({'width':390,'height':844})
 complete_required(page);page.locator('#checkinSleep').fill('7');page.locator('#checkinSleepMinutes').fill('30');save_answers(page)
 assert page.evaluate('fixtureRecord.answers.sleep.value')==7.5
 page.evaluate('checkinTest.openHealthCheckin()')
 assert page.locator('#checkinSleep').input_value()=='7' and page.locator('#checkinSleepMinutes').input_value()=='30'
 before=page.evaluate('writes.length');page.locator('#checkinSleep').fill('24');page.locator('#checkinSleepMinutes').fill('1');save_answers(page)
 assert page.locator('#healthCheckinDialog').is_visible() and page.evaluate('writes.length')==before
 assert 'no more than 24 hours' in page.locator('#checkinAnswerMessage').inner_text()
 for hours,minutes in [('7.5','0'),('7','60'),('-1','0')]:
  page.locator('#checkinSleep').fill(hours);page.locator('#checkinSleepMinutes').fill(minutes)
  page.evaluate('checkinTest.saveHealthCheckinForm({preventDefault(){}})');assert page.evaluate('writes.length')==before
 page.locator('#checkinSleep').fill('');page.locator('#checkinSleepMinutes').fill('1');save_answers(page)
 assert abs(page.evaluate('fixtureRecord.answers.sleep.value')-1/60)<1e-12
 page.evaluate('checkinTest.openHealthCheckin()');assert page.locator('#checkinSleepMinutes').input_value()=='1'
 page.locator('#cancelHealthCheckin').click()
 page.evaluate('fixtureRecord.answers.sleep.value=7.333333333;checkinTest.openHealthCheckin()')
 assert page.locator('#checkinSleep').input_value()=='7' and page.locator('#checkinSleepMinutes').input_value()=='20'
 save_answers(page);assert page.evaluate('fixtureRecord.answers.sleep.value')==7.333333333
 for hours,minutes,expected in [('','',None),('0','',0),('24','0',24)]:
  page.evaluate('checkinTest.openHealthCheckin()');page.locator('#checkinSleep').fill(hours);page.locator('#checkinSleepMinutes').fill(minutes);save_answers(page)
  assert page.evaluate('fixtureRecord.answers.sleep.value')==expected
 assert all(r['cache']=='no-store' and r['credentials']=='omit' and r['redirect']=='error' for r in page.evaluate('requests'))
 assert not errors,errors
 browser.close();server.shutdown()
 print('PASS: sleep duration entry, exact edits, limits and three viewport widths')
