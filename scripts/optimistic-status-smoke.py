"""Clicks project immediately; acknowledgements confirm, failures roll back."""
import importlib.util,json,os,re,time
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
spec=importlib.util.spec_from_file_location('fixture',Path(__file__).with_name('widget-smoke.py'))
fixture=importlib.util.module_from_spec(spec);spec.loader.exec_module(fixture)
out=Path(os.environ.get('DAYBRIDGE_INPUT_ARTIFACTS','test-artifacts/optimistic-status'));out.mkdir(parents=True,exist_ok=True)
base=os.environ.get('DAYBRIDGE_PREVIEW_URL','http://127.0.0.1:5188')
def response(schedule):
 result=json.loads(schedule) if isinstance(schedule,str) else schedule
 result['board']={'schemaVersion':2,'activityDate':'2026-08-24','quests':[],'sourceWarnings':[]}
 result['saveState']='local_saved'
 return json.dumps(result)
def open_fixture(browser):
 context=fixture.fixture_context(browser,viewport={'width':760,'height':720})
 context.route(re.compile(r'http://127\.0\.0\.1:39393/api/schedule(?:\?|$)'),lambda r:r.fulfill(status=200,content_type='application/json',body=fixture.TODO_SCHEDULE))
 context.route('http://127.0.0.1:39393/api/schedule-settings',lambda r:r.fulfill(status=200,content_type='application/json',body=fixture.DEFAULT_SETTINGS))
 context.route('http://127.0.0.1:39393/api/calendar/status',lambda r:r.fulfill(status=200,content_type='application/json',body=fixture.CALENDAR_UNCONFIGURED))
 held=[];context.route('http://127.0.0.1:39393/api/schedule/block-report',lambda r:held.append(r))
 page=context.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 page.goto(base+'/?surface=overlay');page.get_by_test_id('now-focus-overlay-open').click();page.wait_for_timeout(600)
 return context,page,held,errors
def wait_count(page,held,n):
 deadline=time.monotonic()+3
 while len(held)<n:
  assert time.monotonic()<deadline,'Queued report did not start';page.wait_for_timeout(20)
def accept(route,body):route.fulfill(status=200,content_type='application/json',body=response(body))
with sync_playwright() as p:
 browser=p.chromium.launch(headless=True)
 context,page,held,errors=open_fixture(browser)
 try:
  card=page.get_by_test_id('now-focus-overlay-block-todo-docs')
  before_box=card.bounding_box()
  page.evaluate('''()=>{
   const card=document.querySelector('[data-block-id="todo-docs"]');window.statusPaint={};
   card.addEventListener('click',()=>window.statusPaint.click=performance.now(),{capture:true,once:true});
   new MutationObserver(()=>{if(card.dataset.status==='completed'&&!window.statusPaint.changed)window.statusPaint.changed=performance.now()}).observe(card,{attributes:true,attributeFilter:['data-status']});
  }''')
  card.click();expect(card).to_have_attribute('data-status','completed',timeout=400)
  page.evaluate('()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
  after_box=card.bounding_box()
  assert abs(after_box['y']-before_box['y'])<2,{'beforeY':before_box['y'],'afterY':after_box['y']}
  expect(page.get_by_test_id('now-focus-overlay-status-todo-docs')).to_have_text('완료')
  expect(card).to_have_attribute('aria-busy','true');wait_count(page,held,1)
  assert page.get_by_text('저장 중',exact=True).count()==0
  paint=page.evaluate('()=>window.statusPaint.changed-window.statusPaint.click');assert paint<100,paint
  page.wait_for_timeout(350)
  page.screenshot(path=str(out/'before-save-ack.png'))
  held[0].fulfill(status=400,content_type='application/json',body='{"error":"fixture rejected save"}')
  expect(card).to_have_attribute('data-status','in_progress');expect(card).not_to_have_attribute('aria-busy','true')
  card.click();expect(card).to_have_attribute('data-status','completed');wait_count(page,held,2)
  reads=[];page.on('request',lambda r:reads.append(r.url) if '/api/board?' in r.url else None)
  accept(held[1],fixture.TODO_AUTO_STARTED_SCHEDULE)
  expect(card).not_to_have_attribute('aria-busy','true')
  expect(page.get_by_test_id('now-focus-overlay-block-todo-linux')).to_have_attribute('data-status','in_progress')
  page.wait_for_timeout(100);assert not reads;assert not errors,errors
  page.screenshot(path=str(out/'confirmed.png'))
 finally:context.close()
 context,page,held,errors=open_fixture(browser)
 try:
  card=page.get_by_test_id('now-focus-overlay-block-todo-docs');other=page.get_by_test_id('now-focus-overlay-block-todo-linux')
  card.click();expect(card).to_have_attribute('data-status','completed');wait_count(page,held,1)
  card.click();expect(card).to_have_attribute('data-status','deferred')
  other.click();expect(other).to_have_attribute('data-status','in_progress')
  page.wait_for_timeout(100);assert len(held)==1,'Reports bypassed the mutation queue'
  accept(held[0],fixture.TODO_AUTO_STARTED_SCHEDULE);wait_count(page,held,2)
  expect(card).to_have_attribute('data-status','deferred');expect(card).to_have_attribute('aria-busy','true')
  second=json.loads(fixture.TODO_AUTO_STARTED_SCHEDULE)
  for block in second['schedule']['blocks']:
   if block['id']=='todo-docs':block['status']='deferred'
  accept(held[1],second);wait_count(page,held,3)
  expect(card).not_to_have_attribute('aria-busy','true');expect(other).to_have_attribute('data-status','in_progress')
  for block in second['schedule']['blocks']:
   if block['id']=='todo-linux':block['status']='in_progress'
  accept(held[2],second);expect(other).not_to_have_attribute('aria-busy','true')
  assert [json.loads(r.request.post_data)['status'] for r in held]==['completed','deferred','in_progress']
  assert not errors,errors
  receipt={'passed':True,'clickToProjectedStatusMs':round(paint,2),'heldReplyDidNotBlockDisplay':True,'savingTextAbsent':True,'failedSaveRolledBack':True,'retryConfirmed':True,'rapidSameCardClicksPreserved':True,'olderReplyDidNotEraseNewerClick':True,'differentCardsQueuedBeforeNetwork':True,'autoStartConfirmed':True,'redundantBoardReads':0,'pageErrors':errors}
  (out/'result.json').write_text(json.dumps(receipt));print(json.dumps(receipt))
 finally:context.close();browser.close()
