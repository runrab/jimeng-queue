"""Local integration test with a disposable extension and Chromium profile (verifies MV3 Isolated <-> Main world window.jingdui Agent bridge)."""
from pathlib import Path
import tempfile, threading, shutil, json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import sync_playwright

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass
    def do_GET(self):
        self.send_response(200)
        if self.path.endswith('.mp4'):
            self.send_header('Content-Type','video/mp4')
            body=b'test-only'*100
        else:
            self.send_header('Content-Type','text/html')
            body="""<!doctype html><meta charset="utf-8">
            <input type="file" multiple><textarea></textarea><button id="send" aria-label="生成">生成</button>
            <div><video preload="none" src="/old.mp4"></video><span>初始</span></div>
            <div id="results"></div>
            <script>
            window.logs=[]
            send.onclick=()=>{
              const prompt=document.querySelector('textarea').value
              const count=document.querySelector('input').files.length
              logs.push([prompt,count])
              const idx=logs.length
              setTimeout(()=>{
                const card=document.createElement('div')
                card.dataset.generatedRecordKey='rec-'+idx
                card.innerHTML='<span>'+prompt+'</span><video preload="none" src="/'+idx+'.mp4"></video>'
                document.getElementById('results').append(card)
              },300)
            }</script>""".encode('utf-8')
        self.send_header('Content-Length',str(len(body)))
        self.end_headers()
        self.wfile.write(body)

with tempfile.TemporaryDirectory() as tmp, sync_playwright() as p:
    root=Path(tmp)
    ext=shutil.copytree(Path(__file__).parent.parent/'extension',root/'ext')
    mf=ext/'manifest.json'
    manifest=json.loads(mf.read_text())
    for cs in manifest['content_scripts']:
        cs['matches']=['http://127.0.0.1/*']
    mf.write_text(json.dumps(manifest))
    server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
    threading.Thread(target=server.serve_forever,daemon=True).start()
    ctx=p.chromium.launch_persistent_context(
        root/'profile',
        headless=True,
        args=[f'--disable-extensions-except={ext}',f'--load-extension={ext}']
    )
    web=ctx.pages[0]
    web.goto(f'http://127.0.0.1:{server.server_port}/')
    web.on('pageerror',lambda e:print('PAGEERROR:',e))
    web.set_default_timeout(20000)
    try:
        web.wait_for_selector('#jingdui-video-panel')
        # Verify open Shadow DOM + window.jingdui Main World Agent bridge!
        web.wait_for_function("()=>!!window.jingdui && !!document.querySelector('#jingdui-video-panel')?.shadowRoot")
        st0=web.evaluate("()=>window.jingdui.status()")
        assert st0['version']==manifest['version'], st0
        assert st0['autoDownload'] is True, st0
        diag=web.evaluate("()=>window.jingdui.diagnose()")
        assert diag['routeOk'] is True, diag

        for n in (1,2):
            d=root/'batch'/f'S{n:02}'
            d.mkdir(parents=True)
            (d/'prompt.txt').write_text(f'镜头测试提示词_{n:02}_唯一前缀内容')
            for i in range(n): (d/f'{i}.png').write_bytes(b'fixture')
        web.set_input_files('#folder',root/'batch')
        web.wait_for_selector('#run:enabled')
        assert web.evaluate('logs.length')==0

        # Start auto queue via Agent bridge (no confirm dialog!)
        res=web.evaluate("()=>window.jingdui.startAuto()")
        assert res['ok'] is True, res
        web.wait_for_function(
            "()=>document.querySelector('#jingdui-video-panel').shadowRoot.querySelector('#status').innerText.includes('全部生成完成')",
            timeout=25000
        )
        assert web.evaluate('logs')==[['镜头测试提示词_01_唯一前缀内容',1],['镜头测试提示词_02_唯一前缀内容',2]]
        st_done=web.evaluate("()=>window.jingdui.status()")
        assert st_done['counts']['done']==2
        audit_res=web.evaluate("()=>window.jingdui.audit()")
        assert audit_res['summary']['totalSubmissions']==2, audit_res
        assert audit_res['summary']['downloadedCount']==2, audit_res
        assert all(g['submittedAtLocal'] for g in audit_res['generations']), audit_res
        print('PASS: real Chromium MV3 extension + consecutive auto-download + open Shadow DOM + audit submission timestamps + window.jingdui Agent RPC end-to-end!')
    finally:
        print('Final status:', web.inner_text('#status'))
        ctx.close()
        server.shutdown()
