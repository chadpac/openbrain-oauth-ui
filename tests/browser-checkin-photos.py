"""Multiple private photo answers, synthetic files and an isolated transport only."""
import io,os
from pathlib import Path
from PIL import Image
from playwright.sync_api import sync_playwright
from checkin_browser_fixture import open_fixture,complete_required,save_answers

def photo(name='fixture.jpg',kind='JPEG',color='green'):
 stream=io.BytesIO();Image.new('RGB',(1600,900),color).save(stream,format=kind)
 return {'name':name,'mimeType':'image/png' if kind=='PNG' else 'image/jpeg','buffer':stream.getvalue()}

with sync_playwright() as p:
 server,browser,context,page,errors=open_fixture(p)
 page.evaluate('''()=>{window.livePhotoUrls=new Set();const make=URL.createObjectURL.bind(URL),remove=URL.revokeObjectURL.bind(URL);URL.createObjectURL=blob=>{const url=make(blob);livePhotoUrls.add(url);return url};URL.revokeObjectURL=url=>{livePhotoUrls.delete(url);remove(url)}}''')
 page.evaluate('checkinTest.openHealthCheckin()')
 win=page.locator('[data-checkin-answer="biggest_win"]');picker=win.locator('input[type=file][multiple]')
 picker.set_input_files([photo('private-original-a.jpg'),photo('private-original-b.jpg',color='blue')])
 page.wait_for_function('document.querySelectorAll("[data-checkin-answer=biggest_win] .checkin-photo-tile").length===2')
 assert page.evaluate('photoRequests.length')==0 and win.locator('img').count()==2
 win.locator('input[capture=environment]').set_input_files(photo('camera.jpg'))
 page.wait_for_function('document.querySelectorAll("[data-checkin-answer=biggest_win] .checkin-photo-tile").length===3')
 win.locator('[data-photo-remove]').first.click();assert win.locator('img').count()==2
 picker.set_input_files([photo('c.jpg'),photo('d.jpg'),photo('e.jpg')])
 page.wait_for_function('document.querySelectorAll("[data-checkin-answer=biggest_win] .checkin-photo-tile").length===5')
 picker.set_input_files(photo('one-too-many.jpg'))
 assert 'at most 5 photos' in page.locator('#checkinAnswerMessage').inner_text() and win.locator('img').count()==5
 water=page.locator('[data-checkin-answer="water"]')
 water.locator('input[type=file][multiple]').set_input_files(photo('water.png','PNG'))
 page.wait_for_function('document.querySelectorAll("[data-checkin-answer=water] .checkin-photo-tile").length===1')
 water.locator('input[type=file][multiple]').set_input_files({'name':'bad.svg','mimeType':'image/svg+xml','buffer':b'<svg onload="window.leaked=true"/>'})
 assert 'JPEG or PNG' in page.locator('#checkinAnswerMessage').inner_text() and water.locator('img').count()==1
 for width,height in [(1280,900),(390,844),(320,568)]:
  page.set_viewport_size({'width':width,'height':height});win.scroll_into_view_if_needed()
  assert page.locator('#healthCheckinDialog').evaluate('(e)=>e.scrollWidth<=e.clientWidth'),width
  if os.environ.get('CHECKIN_PHOTO_SCREENSHOT_DIR'):
   out=Path(os.environ['CHECKIN_PHOTO_SCREENSHOT_DIR']);out.mkdir(parents=True,exist_ok=True);page.screenshot(path=str(out/f'photos-{width}.png'))
 page.set_viewport_size({'width':390,'height':844});complete_required(page)
 page.evaluate('window.loseUploadResponse=true');save_answers(page)
 assert page.locator('#healthCheckinDialog').is_visible() and page.evaluate('writes.length')==0
 assert 'interrupted' in page.locator('#checkinAnswerMessage').inner_text()
 save_answers(page)
 assert not page.locator('#healthCheckinDialog').is_visible()
 assert page.evaluate('livePhotoUrls.size')==0
 assert page.evaluate('fixtureUploadedPhotos.size')==6 and page.evaluate('fixtureRecord.photo_ids.length')==6
 assert page.evaluate('photoRequests.filter(r=>r.action==="upload").every(r=>r.type==="image/jpeg"&&r.bytes<=1048576&&r.cache==="no-store")')
 assert 'private-original' not in page.evaluate('JSON.stringify(requests)')
 assert 'photo_ids' not in page.evaluate('JSON.stringify(checkinTest.aiPageContext())')
 # Reopening preserves attachments on the exact saved question. Bytes load only on request.
 page.evaluate('checkinTest.openHealthCheckin()')
 assert page.locator('#checkinQuestions [data-photo-view]').count()==6
 assert page.locator('#checkinQuestions img').count()==0
 page.locator('#checkinQuestions [data-photo-view]').first.click();page.wait_for_selector('#checkinQuestions img')
 assert page.locator('#checkinQuestions img').get_attribute('src').startswith('blob:')
 page.locator('[data-checkin-answer="biggest_win"] [data-photo-remove]').first.click();save_answers(page)
 assert page.evaluate('fixtureRecord.photo_ids.length')==5
 # History shows all remaining photos with saved labels, including a photo-only answer.
 page.evaluate('''()=>{const r=fixtureRecord;checkinTest.state.healthHistory={owner:'fixture-owner',loaded:true,rows:[{...r,form_snapshot:{form:r.form,version:r.form_version},entries:[],photos:r.photo_ids.map((id,i)=>({id,question_id:fixtureUploadedPhotos.get(id).question_id,owner_user_id:'fixture-owner',sort_order:i,status:'attached'}))}]};checkinTest.renderHealthHistory();checkinTest.openHealthHistoryDetail(r.id)}''')
 assert page.locator('#healthHistoryAnswers [data-photo-view]').count()==5
 page.locator('#healthHistoryAnswers [data-photo-view]').first.click();page.wait_for_selector('#healthHistoryAnswers img')
 page.locator('#closeHealthHistoryDetail').click()
 page.wait_for_function('livePhotoUrls.size===0')
 # Cancel before saving uploads nothing; invalid/missing/oversized files stay local.
 page.evaluate('checkinTest.openHealthCheckin()');before=page.evaluate('photoRequests.filter(r=>r.action==="upload").length')
 water.locator('input[type=file][multiple]').set_input_files(photo('unsaved.jpg'))
 page.wait_for_function('document.querySelectorAll("[data-checkin-answer=water] .checkin-photo-tile").length===2')
 page.locator('#cancelHealthCheckin').click();assert page.evaluate('photoRequests.filter(r=>r.action==="upload").length')==before
 assert page.locator('#checkinQuestions').inner_html()==''
 assert page.evaluate('livePhotoUrls.size')==0
 # Cancel an in-flight upload before the answer transaction: no check-in write follows.
 page.evaluate('checkinTest.openHealthCheckin()');water.locator('input[type=file][multiple]').set_input_files(photo('cancel-upload.jpg'))
 page.wait_for_function('document.querySelectorAll("[data-checkin-answer=water] .checkin-photo-tile").length===2')
 before=page.evaluate('writes.length');page.evaluate('window.holdUpload=true;void checkinTest.saveHealthCheckinForm({preventDefault(){}})')
 page.wait_for_function('typeof releaseUpload==="function"');page.locator('#cancelHealthCheckin').click();page.evaluate('releaseUpload()')
 assert not page.locator('#healthCheckinDialog').is_visible() and page.evaluate('writes.length')==before
 assert page.evaluate('livePhotoUrls.size')==0
 # A late protected image response cannot render after account change/sign-out.
 page.evaluate('checkinTest.openHealthCheckin();window.holdPhoto=true')
 page.locator('#checkinQuestions [data-photo-view]').first.click();page.wait_for_function('typeof releasePhoto==="function"')
 page.evaluate('''()=>{fixtureAuthOwner='other';fixtureAuthChanged('SIGNED_IN',{user:{id:'other'}});checkinTest.state.user={id:'other'};releasePhoto()}''')
 page.wait_for_function('!document.getElementById("healthCheckinDialog").open')
 assert page.locator('#checkinQuestions img').count()==0 and page.locator('#healthHistoryAnswers img').count()==0
 assert page.evaluate('livePhotoUrls.size')==0
 assert page.evaluate('window.leaked') is None and not errors,errors
 browser.close();server.shutdown()
 print('PASS: multiple photos, limits, JPEG preparation, local previews/cancel, uploads/retry, history, removal, private reads and late-account responses')
