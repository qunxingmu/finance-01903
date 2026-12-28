import {loadData, report, reportRows, detailRows, periods, storeIds, metrics, flags, total} from './ledger.mjs'

const $ = selector => document.querySelector(selector)
const paths = {
  calendar:'M4 5h16v16H4z M8 3v4m8-4v4M4 10h16m-12 5h2m4 0h2',
  shop:'M4 12v9h16v-9M3 9l2-6h14l2 6q-1.5 6-6 2-3 4-6 0-4.5 4-6-2zM9 21v-6h6v6',
  refresh:'M4 10a8 8 0 1 1 2 8M4 4v6h6',
  download:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  right:'m9 6 6 6-6 6',down:'m6 9 6 6 6-6',close:'m6 6 12 12m0-12L6 18',
  check:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0zM7 12l3 3 7-7',
  refund:'m7 4-5 5 5 5M3 9h11a5 5 0 0 1 0 10h-4',
  time:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0zM12 6v6l4 2',
  copy:'M9 9h12v12H9zM5 15H3V3h12v2',
  warn:'M12 3 2 21h20L12 3zM12 10v4m0 3v.2',
  search:'M18 10a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0zm-2 6 5 5',
  book:'M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14',
  arrow:'M6 18 18 6M7 6h11v11'
}
const icon = n => `<svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[n]}"/></svg>`
for(const el of document.querySelectorAll('[data-icon]')) el.innerHTML=icon(el.dataset.icon)
const labels = {
  opening:'期初应收', sales:'确认销售', refunds:'确认退款', received:'实际到账', paid:'退款实付',
  net_sales:'净销售额', net_cash:'净收款额', change:'应收净变动', closing:'期末应收',
  cross_refunds:'跨月退款', late_in:'跨月到账', duplicates:'重复通知', orphans:'缺失原单'
}
const tips = {
  cross_refunds:['refund','原单在前期，本月冲减销售'],
  late_in:['time','前期订单，本月实际到账'],
  duplicates:['copy','同号退款已记账，本条跳过'],
  orphans:['warn','未匹配到订单，不计入总额']
}
const explanations = {
  opening:'本月之前所有有效单据对应收的累计影响。',
  closing:'从期初基准至本月末所有有效单据对应收的累计影响。',
  sales:'按订单确认日期入账，分次收款不重复确认销售。',
  refunds:'按退款确认日期冲减销售。金额以减少应收的方向展示。',
  received:'每笔实际到账分别冲减应收，含前期单据本月到账。',
  paid:'已退给顾客的金额减少净收款，增加应收余额。',
  change:'只计本月有效记录。净销售减净收款等于应收净变动。',
  net_cash:'此项以资金流入为正，流出为负。时间线仍标注应收影响。',
  net_sales:'本月确认销售减去本月确认退款。'
}
const money = (n, sign=false) => (n<0?'−':n>0&&sign?'+':'')+
  Math.floor(Math.abs(n)/100).toLocaleString('en-US')+'.'+String(Math.abs(n)%100).padStart(2,'0')
const paren = n => n<0 ? '（'+money(n)+'）':money(n)
const esc = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const monthText = m => m.slice(0,4)+' 年 '+Number(m.slice(5))+' 月'
const name = s => s==='ALL'?'全部门店':esc(book.names.get(s))
const btnAttrs = (key,item) => `data-key="${key}" data-scope="${item.scope}"`
let book, view, active, timer
const month=$('#month'), store=$('#store'), drawer=$('#drawer')

function spark(series,key) {
  const hi=Math.max(...series), lo=Math.min(...series)
  const line=series.map((n,i)=>`${i*109/(series.length-1)+2},${hi===lo?18:31-26*(n-lo)/(hi-lo)}`)
  const [cx,cy]=line.at(-1).split(',')
  return `<svg class="spark" aria-hidden="true" viewBox="0 0 116 40">
    <defs><linearGradient id="${key}" x2="0" y2="1">
      <stop stop-color="currentColor" stop-opacity=".22"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/>
    </linearGradient></defs>
    <polygon points="2,40 ${line.join(' ')} 111,40" fill="url(#${key})"/>
    <polyline points="${line.join(' ')}" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-width="2"/>
    <circle cx="${cx}" cy="${cy}" r="3" fill="currentColor"/></svg>`
}
function cards(item) {
  const v=item.values
  const notes={closing:'期初 '+money(v.opening),net_sales:'退款 '+money(v.refunds),
    net_cash:'实付退款 '+money(v.paid),change:v.change===0?'本月无变化':v.change>0?'本月应收增加':'本月应收减少'}
  $('#cards').innerHTML=['closing','net_sales','net_cash','change'].map(k=>`
    <button class="kpi panel ${k}" ${btnAttrs(k,item)}>
      <span class="card-title">${labels[k]}${icon('arrow')}</span>
      <strong><small>¥</small>${money(v[k],k==='change')}</strong>
      <span class="card-foot">${notes[k]}${spark(item.trends[k],k)}</span>
    </button>`).join('')
}
function waterfall() {
  const {combined:item}=view, v=item.values
  const keys=['opening','sales','refunds','received','paid','closing']
  let balance=0
  const bars=keys.map((k,i)=>{
    const amount=['refunds','received'].includes(k)?-v[k]:v[k]
    const isEnd=i===0||i===5, start=isEnd?0:balance
    balance=start+amount
    return {k,amount,start,end:balance,text:money(amount,!isEnd),
      color:isEnd?'balance':amount<0?'minus':'plus'}
  })
  const w=$('#plot').clientWidth
  if(!w) return
  const narrow=w<590, h=narrow?266:240
  const data=bars.flatMap(b=>[b.start,b.end])
  const max=Math.max(...data), min=Math.min(...data)
  const extent=(max-min)||1
  const step0=extent/4, pow=10**Math.floor(Math.log10(step0))
  const step=Math.max(1,[1,2,2.5,5,10].find(x=>x*pow>=step0)*pow)
  const top=Math.max(Math.ceil(max/step), max===min?1:0)*step, bottom=Math.floor(min/step)*step
  const left=narrow?69:57, right=narrow?w-95:w-1, base=h-38, stride=(right-left)/6
  const scale = val => narrow ? left+(right-left)*(val-bottom)/(top-bottom) : base-(base-30)*(val-bottom)/(top-bottom)
  const rect=(x,y,width,height,cls) => `<rect class="${cls}" x="${x}" y="${y}" width="${width}" height="${height}" rx="5"/>`
  const line=(x,y,u,v,cls) => `<line x1="${x}" y1="${y}" x2="${u}" y2="${v}" class="${cls}"/>`
  let svg=`<defs>
    <linearGradient id="wf-balance" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#3c607b"/><stop offset="100%" stop-color="#2b465b"/></linearGradient>
    <linearGradient id="wf-plus" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#14ab8d"/><stop offset="100%" stop-color="#0d856d"/></linearGradient>
    <linearGradient id="wf-minus" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#e08456"/><stop offset="100%" stop-color="#c66639"/></linearGradient>
  </defs>`
  if(narrow) svg+=line(scale(0),6,scale(0),h-6,'zero')
  else for(let i=0;i<=Math.round((top-bottom)/step);i++) {
    const n=bottom+i*step, y=scale(n)
    svg+=line(left,y,right,y,n===0?'zero':'grid')+
      `<text class="tick" x="${left-10}" y="${y+4}" text-anchor="end">${(n/100).toLocaleString('en-US')}</text>`
  }
  bars.forEach(({k,start,end,text,color,amount},i)=>{
    const a=scale(start), b=scale(end), pos=Math.min(a,b), size=Math.max(2,Math.abs(a-b))
    const title=labels[k]+' '+text+' 元，查看单据'
    svg+=`<g role="button" tabindex="0" aria-label="${title}" ${btnAttrs(k,item)}><title>${title}</title>`
    if(narrow){
      const y=23+i*44
      svg+=rect(0,y-20,w,40,'hit')+rect(pos,y-8,size,16,color)
      if(i<5)svg+=line(b,y+8,b,y+36,'link')
      svg+=`<text x="0" y="${y+4}">${labels[k]}</text><text class="value" text-anchor="end" x="${w-1}" y="${y+4}">${text}</text>`
    } else {
      const x=left+(i+.5)*stride, bw=Math.min(stride*.57,74)
      svg+=rect(x-stride/2,0,stride,h,'hit')+rect(x-bw/2,pos,bw,size,color)
      if(i<5)svg+=line(x+bw/2,b,x+stride-bw/2,b,'link')
      svg+=`<text class="value" text-anchor="middle" x="${x}" y="${pos-9}">${text}</text>
        <text text-anchor="middle" x="${x}" y="${h-9}">${labels[k]}</text>`
    }
    svg+='</g>'
  })
  $('#plot').innerHTML=`<svg viewBox="0 0 ${w} ${h}" aria-label="应收变动瀑布图，单位为元">${svg}</svg>`
}
function row(item,footer=false){
  const s=item.scope
  const title = footer?'全部门店':`<button data-shop="${s}"><span class="pin ${s}"></span>${name(s)}${icon('right')}</button>`
  return `<tr><th scope="row">${title}</th>${metrics.map(k=>{
    const n=item.values[k]
    return `<td data-label="${labels[k]}"><button ${btnAttrs(k,item)} class="${n<0?'negative':''}" aria-label="${name(s)} ${labels[k]} ${money(n)}">${money(n,k==='change')}</button></td>`
  }).join('')}</tr>`
}
function render() {
  try {
    view=report(book,month.value,store.value)
    const {combined:item,items}=view, v=item.values
    $('#context').textContent=monthText(month.value)+'  ·  '+(store.value==='ALL'?'全部 4 家门店':book.names.get(store.value))+'  ·  人民币（元）'
    $('#error').hidden=true
    $('#dashboard').hidden=false
    cards(item)
    $('#flagcount').textContent=flags.reduce((s,k)=>s+v[k],0)
    $('#flags').innerHTML=Object.entries(tips).map(([k,[symbol,note]])=>`
      <button class="flag ${k}" ${btnAttrs(k,item)}>
        <span class="tile">${icon(symbol)}</span><span>${labels[k]}<small>${note}</small></span>
        <b>${v[k]}</b>${icon('right')}</button>`).join('')
    $('#equation').innerHTML=icon('check')+`<span>期末应收</span><strong>${money(v.closing)}</strong><span>=</span> ${paren(v.opening)} <span>+</span> ${paren(v.net_sales)} <span>−</span> ${paren(v.net_cash)}`
    $('#table-head').innerHTML=`<tr><th scope="col">门店</th>${metrics.map(k=>`<th scope="col">${labels[k]}</th>`).join('')}</tr>`
    $('#table-body').innerHTML=items.map(i=>row(i)).join('')
    $('#table-foot').innerHTML=item.scope==='ALL'?row(item,true):''
    $('.scroll').scrollLeft=0
    waterfall()
  } catch(e) {fail(e)}
}

const kind={sale:'订单确认',refund:'退款确认',in:'实际到账',out:'退款实付'}
function trace(r,item){
  return book.traces.get(r.order_id).map(e=>{
    const note=e.flag?' · '+labels[e.flag]:''
    return `<li class="${r===e?'current':''}">
      <div><time>${e.day}</time> ${kind[e.type]}${note}${e.month>item.month?' · 后续月份':''}</div>
      <span>${e.id} ${e.refund_id} · ¥${money(e.amount)}</span>
      <b>${e.impact?money(e.impact,true):'已跳过'}</b></li>`
  }).join('')
}
function entries() {
  const {item,key}=active, query=$('#query').value.trim().toUpperCase()
  const found=item.groups[key].filter(r=>[r.id,r.order_id,r.refund_id].some(i=>i.includes(query)))
  $('#detail-count').textContent=`显示 ${found.length} / ${item.groups[key].length} 条　·　展开查看原单时间线`
  const list=$('#detail-list')
  list.innerHTML=found.map((r,i)=>{
    const note=r.flag?tips[r.flag][1]:''
    const amount=key==='net_cash'?-r.impact:r.impact
    return `<details ${i===0?'open':''}><summary>
      <span><b>${r.id}</b>　${r.refund_id || kind[r.type]}
        <small>${name(r.store_id)} · ${r.day}${r.type==='sale'?'':' · '+r.order_id}</small></span>
      <strong class="${amount<0?'negative':''}">${money(amount,true)}</strong>${icon('down')}</summary>
      ${note?`<p class="reason">${note}</p>`:''}
      <p class="source">${r.order_id} · 原单全期记录 <span>应收影响（元）</span></p>
      <ol>${trace(r,item)}</ol></details>`
  }).join('')||`<p class="empty">${query?'没有匹配的单据，试试订单号或退款号。':'该范围内没有相关记录。'}</p>`
  list.scrollTop=0
}
function drill(item,key){
  active={item,key}
  $('#detail-title').textContent=labels[key]
  $('#detail-context').innerHTML=monthText(item.month)+' · '+name(item.scope)
  const sum=total(item.groups[key])*(key==='net_cash'?-1:1)
  const label=key==='net_cash'?'净收款':key==='net_sales'?'净销售':'应收影响'
  $('#detail-summary').innerHTML=`<div>${label}合计（元）<strong>${money(sum,true)}</strong></div>
    <p>${explanations[key]||tips[key][1]}</p>`
  $('#query').value=''
  entries()
  drawer.showModal()
}
function download(rows,filename){
  const csv='\uFEFF'+rows.map(row=>row.join(',')).join('\r\n')+'\r\n'
  const a=document.createElement('a')
  a.download=filename
  a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}))
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(()=>URL.revokeObjectURL(a.href),30000)
  clearTimeout(timer)
  $('#toast').textContent=`已生成 ${filename} · ${rows.length-1} 条记录`
  timer=setTimeout(()=>$('#toast').textContent='',2800)
}
function reset(){
  month.value=periods.at(-1)
  store.value='ALL'
  render()
}
function fail(e){
  $('#error').textContent='无法生成报表。'+e.message+'。请检查输入文件，并从项目根目录启动本地服务。'
  $('#error').hidden=false
  $('#dashboard').hidden=true
  $('#context').textContent='数据未通过校验'
  for(const el of document.querySelectorAll('.filters select, .filters button')) el.disabled=true
}
$('#guide').onclick=()=>$('#rules').showModal()
for (const close of document.querySelectorAll('[data-close]')) close.onclick=()=>close.closest('dialog').close()
for (const dialog of document.querySelectorAll('dialog')) dialog.onclick=e=>{
  if(e.target!==dialog)return
  const r=dialog.getBoundingClientRect()
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close()
}
function nav(){
  for(const a of document.querySelectorAll('nav a')) {
    if(a.hash===(location.hash==='#stores'?'#stores':'#main')) a.setAttribute('aria-current','page')
    else a.removeAttribute('aria-current')
  }
}
window.addEventListener('hashchange',nav)
nav()
try {
  book=await loadData()
  for(const m of periods)month.add(new Option(monthText(m),m))
  store.add(new Option('全部门店','ALL'))
  for(const s of storeIds)store.add(new Option(book.names.get(s),s))
  month.onchange=store.onchange=render
  $('#reset').onclick=reset
  $('#export').onclick=()=>download(reportRows(view),'report.csv')
  $('#download-detail').onclick=()=>download(detailRows(active.item,active.key),'details.csv')
  $('#show-all').onclick=()=>drill(view.combined,'change')
  $('#query').oninput=entries
  $('#dashboard').onclick=e=>{
    const shop=e.target.closest('[data-shop]')
    if(shop){store.value=shop.dataset.shop;render();return}
    const target=e.target.closest('[data-key]')
    if(!target)return
    const {scope,key}=target.dataset
    drill(scope==='ALL'?view.combined:view.items.find(t=>t.scope===scope),key)
  }
  $('#plot').onkeydown=e=>{
    if(![' ','Enter'].includes(e.key)||!e.target.dataset.key)return
    e.preventDefault()
    drill(view.combined,e.target.dataset.key)
  }
  reset()
  let width=$('#plot').clientWidth
  new ResizeObserver(()=>{
    if(width!==$('#plot').clientWidth){width=$('#plot').clientWidth;waterfall()}
  }).observe($('#plot'))
} catch(e){fail(e)}
