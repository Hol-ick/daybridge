"""Use real mouse input against fixture cards; never delete an operating task."""
import importlib.util,json,os,re
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
spec=importlib.util.spec_from_file_location('fixture',Path(__file__).with_name('widget-smoke.py'))
fixture=importlib.util.module_from_spec(spec);spec.loader.exec_module(fixture)
out=Path(os.environ.get('DAYBRIDGE_INPUT_ARTIFACTS','test-artifacts/completed-trash'));out.mkdir(parents=True,exist_ok=True)
base=os.environ.get('DAYBRIDGE_PREVIEW_URL','http://127.0.0.1:5188')
def same_box(actual,expected):
 assert all(abs(actual[k]-expected[k])<1 for k in ['x','y','width','height']),(actual,expected)

def settled(page):
 page.wait_for_function("() => document.getAnimations().filter(a=>a.effect?.getComputedTiming().iterations!==Infinity).every(a=>a.playState!=='running')")
with sync_playwright() as p:
 browser=p.chromium.launch(headless=True)
 results=[]
 for status in ['completed','deferred','skipped','in_progress','planned']:
  context=fixture.fixture_context(browser,viewport={'width':760,'height':720})
  cards=[{'id':'source','type':'focus','questId':'source','title':'정리할 테스트 일정','status':status,'order':0},{'id':'other','type':'focus','questId':'other','title':'보존할 테스트 일정','status':'planned','order':1}]
  def payload():return {'schedule':{'schemaVersion':1,'date':'2026-08-24','mode':'todo','timeConfigured':False,'timezone':'Asia/Seoul','blocks':cards,'unscheduled':[],'calendar':{'coverage':'attention'}},'nowFocus':{'state':'todo_list','block':None,'nextFocus':None}}
  requests=[];reports=[];moves=[]
  context.route(re.compile(r'http://127\.0\.0\.1:39393/api/schedule(?:\?|$)'),lambda r:r.fulfill(status=200,content_type='application/json',body=json.dumps(payload())))
  def discard(route):
   requests.append(json.loads(route.request.post_data));cards[:]=[c for c in cards if c['id']!='source']
   route.fulfill(status=200,content_type='application/json',body=json.dumps(payload()))
  context.route('http://127.0.0.1:39393/api/schedule/block-discard',discard)
  context.route('http://127.0.0.1:39393/api/schedule/block-report',lambda r:(reports.append(r.request.post_data),r.fulfill(status=400,body='{}')))
  context.route('http://127.0.0.1:39393/api/schedule/block-move',lambda r:(moves.append(r.request.post_data),r.fulfill(status=400,body='{}')))
  context.route('http://127.0.0.1:39393/api/calendar/status',lambda r:r.fulfill(status=200,content_type='application/json',body=fixture.CALENDAR_UNCONFIGURED))
  page=context.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
  try:
   page.goto(base+'/?surface=overlay',wait_until='domcontentloaded');page.get_by_test_id('now-focus-overlay-open').click();settled(page)
   card=page.get_by_test_id('now-focus-overlay-block-source')
   expect(card).to_have_attribute('data-drag-enabled','true',timeout=1200)
   surface=page.get_by_test_id('now-focus-overlay-surface');summary=page.get_by_test_id('now-focus-overlay-summary')
   before=surface.bounding_box();summary_before=summary.bounding_box();card_before=card.bounding_box()
   page.screenshot(path=str(out/(status+'-before.png')),animations='disabled')
   if status in ['completed','deferred','skipped']:
    box=card.bounding_box();x=box['x']+box['width']/2;y=box['y']+box['height']/2
    page.mouse.move(x,y);page.mouse.down();page.mouse.move(x+10,y+10,steps=3)
    expect(page.get_by_test_id('now-focus-overlay-trash')).to_be_visible();settled(page)
    same_box(surface.bounding_box(),before);same_box(card.bounding_box(),card_before)
    other=page.get_by_test_id('now-focus-overlay-block-other').bounding_box()
    page.mouse.move(other['x']+other['width']/2,other['y']+other['height']/2,steps=8);page.mouse.up()
    expect(card).to_have_attribute('data-status',status)
    assert not requests and not reports and not moves,'A completed card may only be discarded, not reordered'
    settled(page)
    expect(page.get_by_test_id('now-focus-overlay-leave-time')).to_be_visible()
    same_box(surface.bounding_box(),before);same_box(summary.bounding_box(),summary_before)
   box=card.bounding_box();x=box['x']+box['width']/2;y=box['y']+box['height']/2
   page.mouse.move(x,y);page.mouse.down();page.mouse.move(x+10,y+10,steps=3)
   trash=page.get_by_test_id('now-focus-overlay-trash');expect(trash).to_be_visible();settled(page)
   same_box(surface.bounding_box(),before);same_box(card.bounding_box(),card_before)
   same_box(trash.bounding_box(),{**summary_before,'x':summary_before['x']+10,'y':summary_before['y']+10,'width':summary_before['width']-20,'height':summary_before['height']-20})
   expect(page.get_by_test_id('now-focus-overlay-leave-time')).to_have_count(0)
   target=trash.bounding_box();page.mouse.move(target['x']+target['width']/2,target['y']+target['height']/2,steps=12)
   expect(trash).to_have_attribute('data-trash-active','true')
   preview=page.get_by_test_id('now-focus-overlay-drag-preview');expect(preview).to_be_visible()
   assert preview.evaluate("e=>e.parentElement.dataset.testid==='now-focus-overlay-surface'")
   expect(preview).to_contain_text('놓으면 폐기')
   same_box(surface.bounding_box(),before);same_box(card.bounding_box(),card_before)
   page.screenshot(path=str(out/(status+'-trash-active.png')),animations='disabled')
   page.mouse.up();expect(card).to_have_count(0)
   expect(page.get_by_test_id('now-focus-overlay-block-other')).to_be_visible()
   assert len(requests)==1 and requests[0]['blockId']=='source' and not reports and not moves
   assert not errors,errors
   page.screenshot(path=str(out/(status+'-discarded.png')),animations='disabled')
   results.append({'status':status,'realMouseDiscarded':True,'otherCardPreserved':True,'accidentalStatusOrMoveRequests':0,'terminalReorderPrevented':status in ['completed','deferred','skipped'],'dragGeometryStable':True,'trashReplacesSummary':True,'dragPreviewAboveTrash':True})
  finally:context.close()
 browser.close()
 (out/'result.json').write_text(json.dumps({'passed':True,'cases':results},indent=2),encoding='utf-8')
 print(json.dumps({'passed':True,'cases':results}))
