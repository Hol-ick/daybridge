"""UI input must not wait for a delayed native region acknowledgement."""
import json,os,re,time
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
import importlib.util
spec=importlib.util.spec_from_file_location('fixture',Path(__file__).with_name('widget-smoke.py'))
fixture=importlib.util.module_from_spec(spec);spec.loader.exec_module(fixture)
base=os.environ.get('DAYBRIDGE_PREVIEW_URL','http://127.0.0.1:5188')
out=Path(os.environ.get('DAYBRIDGE_INPUT_ARTIFACTS','test-artifacts/overlay-input'));out.mkdir(parents=True,exist_ok=True)
with sync_playwright() as p:
 browser=p.chromium.launch(headless=True)
 context=fixture.fixture_context(browser,viewport={'width':760,'height':720})
 context.route(re.compile(r'http://127\.0\.0\.1:39393/api/schedule(?:\?|$)'),lambda r:r.fulfill(status=200,content_type='application/json',body=fixture.TODO_SCHEDULE))
 context.route('http://127.0.0.1:39393/api/schedule-settings',lambda r:r.fulfill(status=200,content_type='application/json',body=fixture.DEFAULT_SETTINGS))
 page=context.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 try:
  page.goto(base+'/?surface=overlay');button=page.get_by_test_id('now-focus-overlay-open');button.wait_for()
  page.evaluate('''async()=>{
   const {mockIPC,mockWindows}=await import('/node_modules/@tauri-apps/api/mocks.js');
   mockWindows('overlay');window.isTauri=true;window.regionRequests=[];
   mockIPC((cmd,args)=>cmd==='set_overlay_interaction_region'?new Promise((resolve,reject)=>window.regionRequests.push({args,resolve,reject})):null,{shouldMockEvents:true});
  }''')
  start=time.perf_counter();button.click();expect(button).to_have_attribute('aria-expanded','true',timeout=400)
  expand_ms=round((time.perf_counter()-start)*1000)
  page.wait_for_timeout(300)
  page.screenshot(path=str(out/'expanded.png'))
  # Collapse before the previous native reply arrives; that old reply must
  # never reopen the widget or overwrite the newer user action.
  button.click();expect(button).to_have_attribute('aria-expanded','false',timeout=400)
  page.evaluate('()=>window.regionRequests[0].resolve()');page.wait_for_timeout(350)
  expect(button).to_have_attribute('aria-expanded','false')
  page.evaluate('()=>{for(const r of window.regionRequests)r.resolve()}')
  button.click();expect(button).to_have_attribute('aria-expanded','true',timeout=400)
  page.evaluate('()=>window.regionRequests[window.regionRequests.length-1].reject(new Error("fixture native failure"))')
  button.click();expect(button).to_have_attribute('aria-expanded','false',timeout=400)
  page.wait_for_timeout(350);page.evaluate('()=>{for(const r of window.regionRequests)r.resolve()}')
  page.screenshot(path=str(out/'collapsed.png'))
  assert not errors,errors
  result={'passed':True,'clickToExpandedMs':expand_ms,'heldNativeReplyDidNotBlock':True,'lateReplyDidNotReopen':True,'nativeFailureHandled':True,'pageErrors':errors}
  (out/'result.json').write_text(json.dumps(result),encoding='utf-8');print(json.dumps(result))
 finally:
  context.close();browser.close()
