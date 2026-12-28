// Optional repeatable browser audit. Run from the repository root against a local copy.
const {chromium} = require(process.env.PLAYWRIGHT_CORE || 'playwright-core')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const assert = require('node:assert/strict')
const {execFileSync,spawnSync} = require('node:child_process')
const destination = process.argv[2] || 'audit-output'
const port = Number(process.env.PORT || 8000)
const url = 'http://127.0.0.1:'+port+'/reference/'
const py = process.env.PYTHON || 'python3'
const temp = fs.mkdtempSync(path.join(os.tmpdir(),'dashboard-test-'))
const check = ['rubric/check.py','--inputs','inputs']
const metrics = ['opening','sales','refunds','net_sales','received','paid','net_cash','change','closing']
const flags = ['duplicates','orphans','late_in','cross_refunds']
const expected = fs.readFileSync('rubric/expected.csv','utf8').trim().split(/\r?\n/).slice(1).map(x=>x.split(','))
const asFen = s => Number(s.replace(/[¥,\s+.]/g,'').replace('−','-'))
fs.mkdirSync(destination,{recursive:true})
async function run(){
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true})
  try {
    const page=await browser.newPage({viewport:{width:1440,height:940},locale:'zh-CN',acceptDownloads:true})
    const errors=[]
    page.setDefaultTimeout(7000)
    page.on('pageerror',e=>errors.push(e.message))
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
    const navigate=async()=>{await page.goto(url);await page.waitForSelector('#dashboard:visible')}
    const choose=async(m,s)=>{
      await page.selectOption('#month',m)
      await page.selectOption('#store',s)
    }
    const capture=async(name,fullPage=true)=>{
      await page.mouse.move(1,1)
      await page.screenshot({path:path.join(destination,name+'.png'),fullPage,animations:'disabled'})
    }
    const exportCSV=async(sel,file)=>{
      if(process.env.VERBOSE) console.log(sel,await page.inputValue('#month'),await page.inputValue('#store'),await page.textContent('#detail-title'))
      const [download]=await Promise.all([page.waitForEvent('download'),page.click(sel)])
      assert.equal(download.suggestedFilename(),file)
      const out=path.join(temp,file)
      await download.saveAs(out)
      await download.delete()
      // Space out repeated downloads for the browser's per-tab rate limit.
      await new Promise(resolve=>setTimeout(resolve,180))
      return out
    }
    const close=async()=>{await page.keyboard.press('Escape');await page.waitForSelector('dialog[open]',{state:'hidden'})}
    const assertWidth=async()=>{
      const ok=await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth &&
        [...document.querySelectorAll('.kpi, .formula, #plot')].every(e=>e.scrollWidth<=e.clientWidth+1))
      assert.ok(ok,'page or panel overflow')
    }
    await navigate()
    console.log(execFileSync(py,['--version'],{encoding:'utf8'}).trim()+' | Chrome '+browser.version()+' | Node '+process.version)
    await assertWidth()
    await capture('overview')
    await page.click('#nav-stores')
    await page.waitForFunction(()=>window.scrollY>20)
    await page.click('#nav-main')
    await page.waitForFunction(()=>window.scrollY===0)
    assert.ok(await page.evaluate(()=>document.querySelector('header').getBoundingClientRect().bottom <= document.querySelector('h1').getBoundingClientRect().top))
    for(const k of ['opening','sales','refunds','received','paid','closing']){
      await page.focus('#plot [data-key="'+k+'"]')
      await page.keyboard.press('Space')
      assert.ok(await page.isVisible('#drawer'))
      await close()
    }
    await page.click('#guide')
    assert.match(await page.innerText('#rules'),/期末应收/)
    await close()
    await page.click('[data-shop="S01"]')
    await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}))
    assert.equal(await page.inputValue('#store'),'S01')
    await capture('filtered')
    const refund='#plot [data-key="refunds"]'
    await page.focus(refund)
    await page.keyboard.press('Enter')
    const trace=await page.innerText('#detail-list')
    for(const key of ['O-1002','R-1001','N-0001','N-0002','F-0001','F-0003','已跳过','2026-02-19']) assert.ok(trace.includes(key),key)
    await capture('trace',false)
    await close()
    await page.click('#plot [data-key="received"]')
    await page.fill('#query','o-1003')
    assert.equal(await page.locator('#detail-list details').count(),2)
    await page.fill('#query','not-a-record')
    assert.match(await page.innerText('#detail-list'),/没有匹配/)
    const duringSearch=await exportCSV('#download-detail','details.csv')
    execFileSync(py,[...check,'--details',duringSearch,'--month','2026-03','--scope','S01','--segment','received'])
    await page.click('#drawer .close')
    await choose('2026-02','S04')
    assert.match(await page.innerText('.closing strong'),/−300.00/)
    await page.click('.cross_refunds')
    assert.match(await page.innerText('#detail-list'),/后续月份/)
    await close()
    await choose('2026-01','S01')
    await page.click('#show-all')
    assert.match(await page.innerText('#detail-list'),/没有相关记录/)
    await close()
    await page.click('#reset')
    assert.equal(await page.inputValue('#month'),'2026-03')
    assert.equal(await page.inputValue('#store'),'ALL')
    for(const width of [320,360,390,768,960,1024,1280,1440]){
      await page.setViewportSize({width,height:width>=1280?940:844})
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
      await assertWidth()
      if(width<=390){
        assert.ok(await page.evaluate(()=>{
          const panel=document.querySelector('.scroll')
          const cards=[...panel.querySelectorAll('tbody tr,tfoot tr')]
          return panel.scrollWidth<=panel.clientWidth && cards.length===5 &&
            cards.every(card=>{
              const fields=[...card.querySelectorAll('td')]
              return getComputedStyle(card).display==='grid' && fields.length===9 &&
                fields.every(cell=>{
                  const b=cell.querySelector('button')
                  return cell.dataset.label && getComputedStyle(cell,'::before').content.includes(cell.dataset.label)
                    && getComputedStyle(cell).textAlign==='right' && b.scrollWidth<=b.clientWidth+1
                    && Math.abs(b.getBoundingClientRect().right-cell.getBoundingClientRect().right)<1
                })
            })
        }),'missing or misaligned mobile amounts')
      }
      if(width===768){
        assert.ok(await page.evaluate(()=>{
          const box=document.querySelector('.scroll')
          const first=box.querySelector('tbody th')
          const pos=first.getBoundingClientRect().left
          box.scrollLeft=box.scrollWidth
          const fixed=box.scrollLeft>0 && Math.abs(first.getBoundingClientRect().left-pos)<1
          box.scrollLeft=0
          return fixed
        }),'missing fixed store column')
      }
      if(width===390) {
        await page.waitForSelector('#toast:empty',{state:'attached'})
        await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}))
        await capture('narrow')
        await page.click('#plot [data-key="refunds"]')
        assert.ok(await page.isVisible('#drawer'))
        assert.ok(await page.evaluate(()=>document.querySelector('#drawer').scrollWidth<=innerWidth))
        await close()
        await page.click('tbody [data-scope="S01"][data-key="closing"]')
        assert.match(await page.innerText('#detail-context'),/栖港店/)
        assert.match(await page.innerText('#detail-summary'),/160\.00/)
        await close()
        assert.equal(await page.inputValue('#store'),'ALL')
        await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}))
      }
    }
    console.log('PASS navigation | keyboard, chronology, search, blank month, negative, reset, 8 widths')
    console.log('PASS layout | mobile=320,360,390 | 5 cards x 9 labels | right-aligned | sticky column=768 | 6 keyboard drills')
    let sheets=0,details=0
    for(const m of ['2026-01','2026-02','2026-03']){
      for(const s of ['ALL','S01','S02','S03','S04']){
        await choose(m,s)
        const target=expected.find(r=>r[0]===m&&r[2]===s).slice(3).map(Number)
        for(const k of ['closing','net_cash','net_sales','change'])
          assert.equal(asFen(await page.innerText('.kpi.'+k+' strong')),target[metrics.indexOf(k)])
        for(const k of flags)
          assert.equal(Number(await page.innerText('.flag.'+k+' b')),target[9+flags.indexOf(k)])
        for(const k of ['opening','sales','refunds','received','paid','closing']){
          const amount=asFen(await page.textContent('#plot [data-key="'+k+'"] .value'))
          assert.equal(amount||0,(target[metrics.indexOf(k)]*(['refunds','received'].includes(k)?-1:1))||0)
        }
        const scope=['--month',m,'--scope',s]
        const file=await exportCSV('#export','report.csv')
        execFileSync(py,[...check,...scope,'--actual',file])
        sheets++
        if(m==='2026-03'&&s==='S01')fs.copyFileSync(file,path.join(destination,'report.csv'))
        for(const k of [...metrics,...flags]){
          const widget=flags.includes(k)?'.flag':(s==='ALL'?'tfoot button':'tbody button')
          await page.click(widget+'[data-key="'+k+'"]')
          const out=await exportCSV('#download-detail','details.csv')
          execFileSync(py,[...check,...scope,'--segment',k,'--details',out])
          details++
          if(m==='2026-03'&&s==='S01'&&k==='cross_refunds')fs.copyFileSync(out,path.join(destination,'details.csv'))
          await close()
        }
      }
      console.log('PASS '+m+' | scopes=5 | reports=5 | details=65 | differences=0')
    }
    const altered=path.join(temp,'one-cent.csv')
    fs.writeFileSync(altered,fs.readFileSync(path.join(destination,'report.csv'),'utf8').replace(',16000,',',16001,'))
    const negative=spawnSync(py,[...check,'--actual',altered],{encoding:'utf8'})
    assert.equal(negative.status,1)
    assert.match(negative.stderr,/closing_fen expected=16000 actual=16001/)
    console.log('Expected rejection (exit 1) | '+negative.stderr.trim())
    const orders=fs.readFileSync('inputs/orders.csv','utf8')
    await page.route('**/inputs/orders.csv',r=>r.fulfill({contentType:'text/csv',body:orders.replace('O-1003,S01,栖港店,2026-03-09,30000','O-1003,S01,栖港店,2026-03-09,30001')}))
    await navigate()
    assert.equal(asFen(await page.innerText('.closing strong')),1855420)
    await choose('2026-03','S01')
    assert.deepEqual((await page.locator('tbody td button').allTextContents()).map(asFen),[12000,30001,2000,28001,26000,2000,24000,4001,16001])
    console.log('PASS source +1 fen | ALL closing=1855420 | S01 closing=16001 received=26000')
    await page.unroute('**/inputs/orders.csv')
    const raw=fs.readFileSync('inputs/refunds.csv','utf8').trim()
    const extra=raw.split(/\r?\n/).find(s=>s.startsWith('N-0001,')).replace('N-0001','N-9999')
    const replacement=async row=>{
      await page.unroute('**/inputs/refunds.csv')
      await page.route('**/inputs/refunds.csv',r=>r.fulfill({contentType:'text/csv',body:raw+'\n'+row+'\n'}))
      await page.reload()
    }
    await replacement(extra)
    await choose('2026-03','S01')
    assert.equal(asFen(await page.innerText('.closing strong')),16000)
    assert.equal(await page.innerText('.duplicates b'),'2')
    await replacement(extra.replace(/2000$/,'2001'))
    await page.waitForSelector('#error:visible')
    assert.match(await page.innerText('#error'),/同号退款内容冲突/)
    assert.ok(await page.isDisabled('#export'))
    assert.deepEqual(errors,[])
    console.log('PASS retry injection | S01 closing_fen=16000 duplicates=2 | conflicting refund blocked')
    console.log('PASS browser | reports='+sheets+' | details='+details+' | page errors=0')
  } finally {
    await browser.close()
    fs.rmSync(temp,{recursive:true,force:true})
  }
}
run().catch(e=>{console.error(e);process.exitCode=1})

