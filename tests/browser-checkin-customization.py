"""Question builder, answer snapshots and account boundaries with synthetic data only."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright
from checkin_browser_fixture import open_fixture,complete_required,save_answers

with sync_playwright() as p:
 server,browser,context,page,errors=open_fixture(p)
 page.evaluate('checkinTest.openCheckinCustomization()')
 editor=page.locator('#checkinQuestionEditor')
 assert editor.locator('[data-edit-question]').count()==11
 assert editor.locator('[data-question-action="up"]').first.is_disabled()
 page.locator('#checkinCustomTitle').fill('My private evening review')
 page.locator('#checkinCustomDescription').fill('A little time to reflect.')
 first=editor.locator('[data-edit-question="planned_meals"]')
 first.locator('[data-question-field="label"]').fill('Did my meals work for me?')
 first.locator('[data-question-field="required"]').uncheck()
 editor.locator('[data-edit-question="vegetables_fiber"] [data-question-field="enabled"]').uncheck()
 editor.locator('[data-edit-question="water"] [data-question-field="notes"]').check()
 editor.locator('[data-edit-question="water"] [data-question-action="up"]').click()
 assert editor.locator('[data-edit-question]').nth(2).get_attribute('data-edit-question')=='water'
 page.locator('.checkin-editor-settings summary').first.click()
 page.locator('#checkinReminderEnabled').uncheck();page.locator('#checkinReminderTime').fill('20:15');page.locator('#checkinWaterTarget').fill('64')
 ids={}
 for kind in ['text','number','yesno','choice','rating','duration']:
  page.locator('#checkinNewQuestionType').select_option(kind);page.locator('#addCheckinQuestion').click()
  row=editor.locator('[data-edit-question]').last;ids[kind]=row.get_attribute('data-edit-question')
  row.locator('[data-question-field="label"]').fill('My '+kind+' <script>unsafe</script>')
  row.locator('[data-question-field="help"]').fill('Private helper & details')
  if kind=='text':row.locator('[data-question-field="required"]').check()
  if kind=='number':
   row.locator('[data-question-field="step"]').fill('0.5');row.locator('[data-question-field="unit"]').fill('cups')
  if kind=='choice':row.locator('[data-question-field="options"]').fill('Quiet day\nBusy day\nMixed day')
  if kind=='rating':
   # Incomplete / reversed bounds must not crash preview rendering while typing.
   row.locator('[data-question-field="max"]').fill('');row.locator('[data-question-field="min"]').fill('1');row.locator('[data-question-field="max"]').fill('5')
 assert page.evaluate('writes.length')==0
 page.locator('#checkinPreview>summary').click()
 assert page.locator('#checkinQuestionPreview fieldset').count()==16
 assert page.locator('#checkinQuestionPreview script').count()==0
 assert page.locator('#checkinQuestionPreview input:enabled').count()==0
 for width,height in [(1280,900),(390,844),(320,568)]:
  page.set_viewport_size({'width':width,'height':height})
  assert page.locator('#checkinCustomizeDialog').evaluate('(e)=>e.scrollWidth<=e.clientWidth'),width
  page.locator('#checkinCustomTitle').scroll_into_view_if_needed()
  if os.environ.get('CHECKIN_SCREENSHOT_DIR'):
   out=Path(os.environ['CHECKIN_SCREENSHOT_DIR']);out.mkdir(parents=True,exist_ok=True);page.screenshot(path=str(out/f'customize-{width}.png'))
 page.set_viewport_size({'width':390,'height':844})
 page.locator('#saveCheckinCustomization').click();page.wait_for_function('!document.getElementById("checkinCustomizeDialog").open')
 assert page.evaluate('fixtureVersion')==1 and page.evaluate('writes.length')==1
 assert 'My private evening review' in page.locator('#healthCheckinCardTitle').inner_text()
 assert 'Reminder off' in page.locator('#healthCheckinMeta').inner_text()
 page.evaluate('checkinTest.openCheckinCustomization()')
 assert page.locator('#checkinReminderTime').input_value()=='20:15'
 editor.locator('[data-edit-question]').last.locator('[data-question-action="remove"]').click()
 page.locator('#resetCheckinQuestions').click()
 assert editor.locator('[data-edit-question]').count()==11
 assert page.locator('#checkinWaterTarget').input_value()=='64'
 page.locator('#cancelCheckinCustomization').click()
 assert page.evaluate('fixtureForm.questions.length')==17

 page.evaluate('checkinTest.openHealthCheckin()')
 assert page.locator('#checkinQuestions [data-checkin-answer="vegetables_fiber"]').count()==0
 complete_required(page)
 for kind,id in ids.items():
  row=page.locator(f'#checkinQuestions [data-checkin-answer="{id}"]')
  if kind=='text':row.locator('textarea').fill('My private answer <img src=x onerror="window.leaked=true">')
  elif kind=='number':row.locator('input[data-answer="value"]').fill('2.5')
  elif kind=='yesno':row.locator('input[value="false"]').check()
  elif kind=='choice':row.locator('input[value="Mixed day"]').check()
  elif kind=='rating':row.locator('input[value="5"]').check()
  else:row.locator('[data-answer="hours"]').fill('1');row.locator('[data-answer="minutes"]').fill('15')
 page.locator('#checkinWater').fill('0');page.locator('[data-checkin-answer="water"] [data-answer="notes"]').fill('Some private notes <safe>')
 save_answers(page)
 assert not page.locator('#healthCheckinDialog').is_visible()
 record=page.evaluate('fixtureRecord');assert record['answers'][ids['yesno']]['value'] is False
 assert record['answers'][ids['duration']]['value']==1.25
 assert record['answers']['water']['value']==0
 assert record['answers'][ids['number']]['value']==2.5
 # New snapshots display saved labels, answer types and notes in private history.
 page.evaluate('''()=>{const r=fixtureRecord;checkinTest.state.healthHistory={owner:'fixture-owner',loaded:true,rows:[{...r,form_snapshot:{version:r.form_version,form:r.form},entries:[]}]};checkinTest.renderHealthHistory();checkinTest.openHealthHistoryDetail(r.id)}''')
 answers=page.locator('#healthHistoryAnswers').inner_text()
 for value in ['My text <script>unsafe</script>','My private answer <img','2.5 cups','No','Mixed day','5 / 5','1 hour 15 minutes','0 oz','Some private notes <safe>']:assert value in answers,value
 assert page.locator('#healthHistoryAnswers img, #healthHistoryAnswers script').count()==0
 assert page.evaluate('window.leaked') is None
 assert 'My private answer' not in page.evaluate('JSON.stringify(checkinTest.aiPageContext())')
 page.locator('#closeHealthHistoryDetail').click()
 page.evaluate('fixtureForm.questions[0].label="Future wording";fixtureVersion++;checkinTest.openHealthCheckin()')
 assert 'Did my meals work for me?' in page.locator('#checkinQuestions').inner_text()
 assert 'keeps the questions' in page.locator('#checkinAnswerMessage').inner_text()
 page.locator('#cancelHealthCheckin').click()
 # Stale customization keeps its draft; it never overwrites the newer version.
 page.evaluate('checkinTest.openCheckinCustomization()');page.locator('#checkinCustomTitle').fill('My unsaved title');page.evaluate('fixtureVersion++')
 before=page.evaluate('writes.length');page.locator('#saveCheckinCustomization').click()
 page.wait_for_function('document.getElementById("checkinCustomizeMessage").textContent.includes("another device")')
 assert page.locator('#checkinCustomTitle').input_value()=='My unsaved title' and page.evaluate('writes.length')==before
 page.locator('#cancelCheckinCustomization').click()
 # Stale record edits retain answers; an uncertain response retries exactly once.
 page.evaluate('checkinTest.openHealthCheckin()');page.evaluate('fixtureRecord.updated_at="changed-elsewhere"');save_answers(page)
 assert 'another device' in page.locator('#checkinAnswerMessage').inner_text()
 page.locator('#cancelHealthCheckin').click();page.evaluate('checkinTest.openHealthCheckin()')
 page.evaluate('window.loseSaveResponse=true');save_answers(page)
 assert page.locator('#healthCheckinDialog').is_visible();after=page.evaluate('writes.length')
 page.locator('#checkinWin').fill('Changed after uncertain save');save_answers(page)
 assert page.evaluate('writes.length')==after and 'same answers' in page.locator('#checkinAnswerMessage').inner_text()
 page.locator('#checkinWin').fill('');save_answers(page)
 assert not page.locator('#healthCheckinDialog').is_visible() and page.evaluate('writes.length')==after
 saves=page.evaluate('requests.filter(r=>r.name==="save_private_checkin_with_photos")')
 assert saves[-1]['args']['p_request_id']==saves[-2]['args']['p_request_id']
 assert all(r['cache']=='no-store' and r['credentials']=='omit' and r['redirect']=='error' for r in page.evaluate('requests'))
 # A changed/unverifiable login cannot send a write with a new caller's token.
 page.evaluate('window.fixtureVerifiedOwner="another-owner";checkinTest.openCheckinCustomization()')
 assert 'could not be verified' in page.locator('#checkinCustomizeMessage').inner_text()
 page.locator('#closeCheckinCustomization').click();page.evaluate('window.fixtureVerifiedOwner=null;window.foreignResponse=true;checkinTest.openCheckinCustomization()')
 assert 'could not be verified' in page.locator('#checkinCustomizeMessage').inner_text()
 page.locator('#closeCheckinCustomization').click()
 page.evaluate('window.foreignResponse=false;window.holdRpc=true;void checkinTest.openCheckinCustomization()')
 page.wait_for_function('typeof window.releaseRpc==="function"')
 assert page.locator('#saveCheckinCustomization').is_disabled()
 page.evaluate('''()=>{fixtureAuthOwner='another-owner';fixtureAuthChanged('SIGNED_IN',{user:{id:'another-owner'}});checkinTest.state.user={id:'another-owner'};releaseRpc()}''')
 page.wait_for_function('!document.getElementById("checkinCustomizeDialog").open')
 assert page.locator('#checkinQuestionEditor').inner_html()=='' and page.locator('#checkinCustomTitle').input_value()==''
 assert 'My private answer' not in page.locator('#checkinQuestions').inner_text()
 assert not errors,errors
 browser.close();server.shutdown()
 print('PASS: customization, six answer types, snapshots, mobile layouts, escaping, optimistic saves, retry, AI isolation and account switch')
