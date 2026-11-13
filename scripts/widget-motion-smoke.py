"""Render widget spacing and interrupted motion using isolated fixture data."""
import importlib.util,json,os,re
from pathlib import Path
from playwright.sync_api import sync_playwright,expect

spec=importlib.util.spec_from_file_location('fixture',Path(__file__).with_name('widget-smoke.py'))
fixture=importlib.util.module_from_spec(spec);spec.loader.exec_module(fixture)
out=Path(os.environ.get('DAYBRIDGE_INPUT_ARTIFACTS','test-artifacts/widget-motion'));out.mkdir(parents=True,exist_ok=True)
base=os.environ.get('DAYBRIDGE_PREVIEW_URL','http://127.0.0.1:5188')

def settled(page):
 page.wait_for_function("() => document.getAnimations().filter(a=>a.effect?.getComputedTiming().iterations!==Infinity).every(a=>a.playState!=='running')")

with sync_playwright() as p:
 browser=p.chromium.launch(headless=True);results=[]
 for name,width,count,motion in [('desktop',760,2,'no-preference'),('scrolling',320,8,'no-preference'),('empty-reduced',320,0,'reduce')]:
  context=fixture.fixture_context(browser,viewport={'width':width,'height':720})
  cards=[{'id':f'task-{i}','type':'focus','questId':f'task-{i}','title':'긴 한국어 제목과 API 응답 상태를 함께 확인하는 테스트 일정' if i==0 else f'테스트 일정 {i+1}','status':'planned','order':i} for i in range(count)]
  payload={'schedule':{'schemaVersion':1,'date':'2026-08-24','mode':'todo','timeConfigured':False,'timezone':'Asia/Seoul','blocks':cards,'unscheduled':[],'calendar':{'coverage':'attention'}},'nowFocus':{'state':'todo_list','block':None,'nextFocus':None}}
  context.route(re.compile(r'http://127\.0\.0\.1:39393/api/schedule(?:\?|$)'),lambda r:r.fulfill(status=200,content_type='application/json',body=json.dumps(payload)))
  context.route('http://127.0.0.1:39393/api/calendar/status',lambda r:r.fulfill(status=200,content_type='application/json',body=fixture.CALENDAR_UNCONFIGURED))
  moves=[]
  def move(route):
   request=json.loads(route.request.post_data);moves.append(request)
   source=next(c for c in cards if c['id']==request['blockId']);cards.remove(source)
   target=next(i for i,c in enumerate(cards) if c['id']==request['targetBlockId'])
   cards.insert(target+(request['position']=='after'),source)
   for i,c in enumerate(cards):c['order']=i
   route.fulfill(status=200,content_type='application/json',body=json.dumps(payload))
  context.route('http://127.0.0.1:39393/api/schedule/block-move',move)
  page=context.new_page();page.emulate_media(reduced_motion=motion);errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
  try:
   page.goto(base+'/?surface=overlay',wait_until='domcontentloaded');page.evaluate('document.fonts.ready');settled(page)
   surface=page.get_by_test_id('now-focus-overlay-surface');toggle=page.get_by_test_id('now-focus-overlay-open')
   assert surface.bounding_box()['height']==64
   toggle.click();expect(toggle).to_have_attribute('aria-expanded','true')
   # Read a live transition frame: text must retain its vertical scale.
   panel=page.locator('section').filter(has=page.get_by_test_id('now-focus-overlay-memo-archive'))
   scale=panel.evaluate("e=>{const t=getComputedStyle(e).transform;return t==='none'?1:new DOMMatrix(t).d}")
   assert abs(scale-1)<.001,scale
   page.screenshot(path=str(out/(name+'-opening.png')))
   settled(page);before=surface.bounding_box()
   assert before['height']<=520 and before['x']>=0
   if count:
    card=page.get_by_test_id('now-focus-overlay-block-task-0');box=card.bounding_box()
    assert abs(box['x']-before['x']-11)<1
    assert abs(before['x']+before['width']-box['x']-box['width']-11)<8
    page.screenshot(path=str(out/(name+'-expanded.png')),animations='disabled')
    page.mouse.move(box['x']+box['width']/2,box['y']+box['height']/2);page.mouse.down();page.mouse.move(box['x']+box['width']/2+10,box['y']+box['height']/2+10,steps=3)
    trash=page.get_by_test_id('now-focus-overlay-trash');expect(trash).to_be_visible();settled(page)
    target=trash.bounding_box();assert target['height']>=44
    assert surface.bounding_box()==before
    page.mouse.move(target['x']+target['width']/2,target['y']+target['height']/2,steps=8)
    expect(trash).to_have_attribute('data-trash-active','true')
    page.screenshot(path=str(out/(name+'-trash.png')),animations='disabled')
    # Cancel outside the target; never mutate even the fixture task.
    page.mouse.move(1,1);page.mouse.up();expect(trash).to_have_count(0);expect(toggle).to_be_visible()
    if name=='desktop':
     box=card.bounding_box();other=page.get_by_test_id('now-focus-overlay-block-task-1')
     target=other.bounding_box();page.mouse.move(box['x']+40,box['y']+30);page.mouse.down()
     page.mouse.move(box['x']+50,box['y']+40,steps=3)
     page.mouse.move(target['x']+40,target['y']+target['height']-8,steps=8);page.mouse.up()
     page.wait_for_function("() => document.querySelector('[data-block-id=\"task-0\"]')?.dataset.swapRole==='source'")
     settled(page)
     assert len(moves)==1 and card.bounding_box()['y']>other.bounding_box()['y']
     page.screenshot(path=str(out/'desktop-reordered.png'),animations='disabled')
   else:
    assert before['height']<150,'An empty list must not reserve an invisible card row'
    page.screenshot(path=str(out/(name+'-expanded.png')),animations='disabled')
   for _ in range(3):
    toggle.evaluate('e=>e.click()');page.wait_for_timeout(35);toggle.evaluate('e=>e.click()')
   settled(page);expect(toggle).to_have_attribute('aria-expanded','true')
   toggle.click();settled(page);assert surface.bounding_box()['height']==64
   assert not errors,errors
   results.append({'case':name,'textScalePreserved':True,'rapidToggleSettled':True,'realMouseReorderConfirmed':name=='desktop','collapsedHeight':64,'pageErrors':errors})
  finally:context.close()
 browser.close()
 (out/'result.json').write_text(json.dumps({'passed':True,'cases':results},indent=2),encoding='utf-8')
 print(json.dumps({'passed':True,'cases':results}))
