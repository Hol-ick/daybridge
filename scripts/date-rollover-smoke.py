"""Exercise the running widget across KST midnight without changing Windows time."""
import importlib.util,json,os,re
from datetime import datetime
from pathlib import Path
from playwright.sync_api import sync_playwright,expect

spec=importlib.util.spec_from_file_location('widget_fixture',Path(__file__).with_name('widget-smoke.py'))
fixture=importlib.util.module_from_spec(spec);spec.loader.exec_module(fixture)
fixture.freeze_page_date=lambda *args:None
out=Path(os.environ.get('DAYBRIDGE_INPUT_ARTIFACTS','test-artifacts/date-rollover'));out.mkdir(parents=True,exist_ok=True)
base=os.environ.get('DAYBRIDGE_PREVIEW_URL','http://127.0.0.1:5188')
day='2026-11-13';next_day='2026-11-14'
blocks=[{'id':'done','type':'focus','questId':'done','title':'오늘 마친 작업','order':0,'status':'completed'}, {'id':'open','type':'focus','questId':'open','title':'계속할 작업','order':1,'status':'planned'}]
def payload(date):
 return {'schedule':{'schemaVersion':1,'date':date,'mode':'todo','timeConfigured':False,'timezone':'Asia/Seoul','blocks':blocks if date==day else [blocks[1]],'unscheduled':[],'calendar':{'coverage':'attention'}},'nowFocus':{'state':'todo_list','block':None,'nextFocus':None}}

with sync_playwright() as p:
 browser=p.chromium.launch(headless=True)
 context=fixture.fixture_context(browser,viewport={'width':760,'height':720},timezone_id='Asia/Seoul',locale='ko-KR',reduced_motion='reduce')
 held=[];requests=[]
 def schedule(route):
  date=route.request.url.split('date=')[-1];requests.append(date)
  if date==day:route.fulfill(status=200,content_type='application/json',body=json.dumps(payload(date)))
  else:held.append(route)
 context.route(re.compile(r'http://127\.0\.0\.1:39393/api/schedule(?:\?|$)'),schedule)
 context.route('http://127.0.0.1:39393/api/calendar/status',lambda r:r.fulfill(status=200,content_type='application/json',body=fixture.CALENDAR_UNCONFIGURED))
 page=context.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 page.clock.install(time=datetime.fromisoformat(day+'T23:59:57+09:00'))
 try:
  page.goto(base+'/?surface=overlay',wait_until='domcontentloaded',timeout=90000)
  page.get_by_test_id('now-focus-overlay-open').click()
  done=page.get_by_test_id('now-focus-overlay-block-done');opened=page.get_by_test_id('now-focus-overlay-block-open')
  expect(done).to_be_visible();expect(opened).to_be_visible()
  page.screenshot(path=str(out/'before-midnight.png'),animations='disabled')
  page.clock.fast_forward(5000)
  expect(done).to_have_count(0,timeout=1500)
  expect(opened).to_be_visible()
  assert next_day in requests,requests
  page.screenshot(path=str(out/'midnight-awaiting-bridge.png'),animations='disabled')
  for route in held[:]:route.fulfill(status=200,content_type='application/json',body=json.dumps(payload(next_day)))
  held.clear()
  expect(opened).to_be_visible();expect(done).to_have_count(0)
  page.screenshot(path=str(out/'next-day.png'),animations='disabled')
  # Resume after a suspended day: visibility must re-evaluate the current date.
  page.clock.set_system_time(datetime.fromisoformat('2026-11-15T09:00:00+09:00'))
  page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
  page.wait_for_timeout(100)
  assert '2026-11-15' in requests,requests
  for route in held[:]:route.fulfill(status=200,content_type='application/json',body=json.dumps(payload('2026-11-15')))
  assert not errors,errors
  (out/'result.json').write_text(json.dumps({'passed':True,'sameDayCompletedVisible':True,'midnightCompletedHiddenBeforeResponse':True,'openWorkRetained':True,'nextDateRequested':True,'resumeDateRefreshed':True,'pageErrors':errors},indent=2),encoding='utf-8')
 finally:context.close();browser.close()
