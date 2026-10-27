"""Held and failed saves must give immediate feedback without duplicate reports."""
import importlib.util,json,os,re,time
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
spec=importlib.util.spec_from_file_location('fixture',Path(__file__).with_name('widget-smoke.py'))
fixture=importlib.util.module_from_spec(spec);spec.loader.exec_module(fixture)
out=Path(os.environ.get('DAYBRIDGE_INPUT_ARTIFACTS','test-artifacts/status-input'));out.mkdir(parents=True,exist_ok=True)
with sync_playwright() as p:
 browser=p.chromium.launch(headless=True)
 context=fixture.fixture_context(browser,viewport={'width':760,'height':720})
 context.route(re.compile(r'http://127\.0\.0\.1:39393/api/schedule(?:\?|$)'),lambda r:r.fulfill(status=200,content_type='application/json',body=fixture.TODO_SCHEDULE))
 context.route('http://127.0.0.1:39393/api/schedule-settings',lambda r:r.fulfill(status=200,content_type='application/json',body=fixture.DEFAULT_SETTINGS))
 context.route('http://127.0.0.1:39393/api/calendar/status',lambda r:r.fulfill(status=200,content_type='application/json',body=fixture.CALENDAR_UNCONFIGURED))
 held=[];board_reads=[]
 context.route('http://127.0.0.1:39393/api/schedule/block-report',lambda r:held.append(r))
 page=context.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 try:
  page.goto(os.environ.get('DAYBRIDGE_PREVIEW_URL','http://127.0.0.1:5188')+'/?surface=overlay')
  page.get_by_test_id('now-focus-overlay-open').click()
  card=page.get_by_test_id('now-focus-overlay-block-todo-docs')
  start=time.perf_counter();card.click();expect(card).to_have_attribute('aria-busy','true',timeout=400)
  feedback_ms=round((time.perf_counter()-start)*1000)
  expect(page.get_by_test_id('now-focus-overlay-status-todo-docs')).to_have_text('저장 중')
  for _ in range(3):card.dispatch_event('click')
  page.wait_for_timeout(100)
  assert len(held)==1,'Repeated clicks queued duplicate saves'
  other=page.get_by_test_id('now-focus-overlay-block-todo-linux')
  other.click();expect(other).to_have_attribute('aria-busy','true')
  page.wait_for_timeout(100);assert len(held)==1,'A second card started its network deadline while the first was saving'
  page.screenshot(path=str(out/'saving.png'))
  held[0].fulfill(status=400,content_type='application/json',body='{"error":"fixture rejected save"}')
  expect(card).not_to_have_attribute('aria-busy','true')
  expect(card).to_have_attribute('data-status','in_progress')
  expect(page.get_by_test_id('now-focus-overlay-status-todo-docs')).not_to_have_text('저장 중')
  page.wait_for_timeout(100);assert len(held)==2
  second=json.loads(fixture.TODO_SCHEDULE)
  for block in second['schedule']['blocks']:
   if block['id']=='todo-linux':block['status']='planned'
  second['board']={'schemaVersion':2,'activityDate':'2026-08-24','quests':[],'sourceWarnings':[]}
  held[1].fulfill(status=200,content_type='application/json',body=json.dumps(second))
  expect(other).not_to_have_attribute('aria-busy','true')
  expect(other).to_have_attribute('data-status','planned')
  card.click();page.wait_for_timeout(100);assert len(held)==3
  result=json.loads(fixture.TODO_AUTO_STARTED_SCHEDULE)
  result['board']={'schemaVersion':2,'activityDate':'2026-08-24','quests':[],'sourceWarnings':[]}
  page.on('request',lambda request:board_reads.append(request.url) if '/api/board?' in request.url else None)
  held[2].fulfill(status=200,content_type='application/json',body=json.dumps(result))
  expect(card).to_have_attribute('data-status','completed')
  expect(card).not_to_have_attribute('aria-busy','true')
  page.wait_for_timeout(150);assert not board_reads,'Status success triggered redundant board reads'
  page.screenshot(path=str(out/'saved.png'))
  assert not errors,errors
  receipt={'passed':True,'feedbackMs':feedback_ms,'duplicateBlocked':True,'differentCardsQueuedBeforeNetwork':True,'failurePreservedStatus':True,'retrySaved':True,'redundantBoardReads':len(board_reads),'pageErrors':errors}
  (out/'result.json').write_text(json.dumps(receipt));print(json.dumps(receipt))
 finally:context.close();browser.close()
