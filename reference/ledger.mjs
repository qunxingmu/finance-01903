/* 金额只用整数分。先在全历史内归并通知、建立主键关系，再截取报表月份。 */
export const periods = ['2026-01', '2026-02', '2026-03']
export const flags = ['duplicates', 'orphans', 'late_in', 'cross_refunds']
export const metrics = ['opening','sales','refunds','net_sales','received','paid','net_cash','change','closing']
export const storeIds = ['S01','S02','S03','S04']
const schemas = {
  orders: 'order_id,store_id,store_name,confirmed_on,amount_fen',
  refunds: 'notice_id,refund_id,order_id,store_id,confirmed_on,amount_fen',
  payments: 'flow_id,order_id,store_id,paid_on,kind,refund_id,amount_fen'
}
function need(ok, message) {
  if (!ok) throw new Error(message)
}

function parse(name, text) {
  // 样本契约限定字段内部无逗号、引号与换行。
  const [first, ...lines] = text.replace(/^\uFEFF/,'').trimEnd().split(/\r?\n/)
  need(first === schemas[name], name + ' 表头不匹配')
  const fields = first.split(',')
  return lines.map((line, i) => {
    const values = line.split(',')
    need(values.length === fields.length && !line.includes('"'), name+' 第 '+(i+2)+' 行格式错误')
    const r = Object.fromEntries(fields.map((field,j) => [field, values[j]]))
    const amount = Number(r.amount_fen), day = r.confirmed_on || r.paid_on
    need(/^\d+$/.test(r.amount_fen) && Number.isSafeInteger(amount) && amount > 0, '金额须为正整数分')
    need(storeIds.includes(r.store_id) && /^O-\d+$/.test(r.order_id), '门店或订单编号无效')
    need(/^2026-0[123]-\d{2}$/.test(day) && !isNaN(Date.parse(day)) &&
         new Date(day).toISOString().slice(0,10) === day, '日期无效')
    return { ...r, day, month:day.slice(0,7), amount }
  })
}

export async function loadData() {
  const names = Object.keys(schemas)
  const contents = await Promise.all(names.map(async name => {
    const resp = await fetch('../inputs/'+name+'.csv', {cache:'no-store'})
    need(resp.ok,'无法读取 '+name+'.csv')
    return resp.text()
  }))
  return journal(Object.fromEntries(names.map((n,i) => [n,contents[i]])))
}

export function journal(sources) {
  const orders = new Map(), refunds = new Map(), identifiers = new Map()
  const entries = [], names = new Map(), traces = new Map()
  const append = (raw,type,id,impact,flag='') => {
    const row = {...raw,type,id,impact,flag,refund_id:raw.refund_id || ''}
    entries.push(row)
    if (!traces.has(raw.order_id)) traces.set(raw.order_id,[])
    traces.get(raw.order_id).push(row)
    return row
  }
  for (const o of parse('orders',sources.orders)) {
    need(!orders.has(o.order_id),'订单主键重复 '+o.order_id)
    need(o.store_name && (!names.has(o.store_id) || names.get(o.store_id) === o.store_name), '店名冲突')
    names.set(o.store_id,o.store_name)
    orders.set(o.order_id,append(o,'sale',o.order_id,o.amount))
  }
  need(names.size === storeIds.length,'门店清单不完整')
  const notes = parse('refunds',sources.refunds).sort((a,b) => a.notice_id.localeCompare(b.notice_id))
  for (const r of notes) {
    const id = r.refund_id
    need(/^N-\d+$/.test(r.notice_id) && /^R-\d+$/.test(id),'退款键无效')
    const sig = [r.order_id,r.store_id,r.day,r.amount].join('|')
    if (identifiers.has(id)) {
      need(identifiers.get(id)===sig, '同号退款内容冲突 '+id)
      append(r,'refund',r.notice_id,0,'duplicates')
      continue
    }
    identifiers.set(id,sig)
    const o = orders.get(r.order_id)
    if (!o) { append(r,'refund',r.notice_id,0,'orphans'); continue }
    need(o.store_id===r.store_id && r.day>=o.day,'退款与原单不一致 '+id)
    refunds.set(id,append(r,'refund',r.notice_id,-r.amount,r.month>o.month ? 'cross_refunds' : ''))
  }
  const flows = new Set()
  for (const f of parse('payments',sources.payments)) {
    need(/^F-\d+$/.test(f.flow_id) && !flows.has(f.flow_id) && ['in','out'].includes(f.kind),'资金流水无效')
    flows.add(f.flow_id)
    const o = orders.get(f.order_id)
    if (!o) {append(f,f.kind,f.flow_id,0,'orphans'); continue}
    need(o.store_id===f.store_id && f.day>=o.day,'流水与原单不一致 '+f.flow_id)
    if (f.kind==='in') {
      need(!f.refund_id,'收款不应关联退款')
      append(f,'in',f.flow_id,-f.amount, f.month>o.month ? 'late_in' : '')
    } else {
      const r = refunds.get(f.refund_id)
      need(r && r.order_id===o.order_id && f.day>=r.day,'退款支付关联错误 '+f.flow_id)
      append(f,'out',f.flow_id,f.amount)
    }
  }
  const seq = {sale:0,refund:1,in:2,out:3}
  const orderBy = (a,b) => a.day.localeCompare(b.day) || seq[a.type]-seq[b.type] || a.id.localeCompare(b.id)
  for (const records of traces.values()) records.sort(orderBy)
  return {entries:entries.sort(orderBy),names,traces,orders,refunds}
}

export function total(items, field='impact') {
  return items.reduce((sum,x) => {
    const result=sum+x[field]
    need(Number.isSafeInteger(result),'金额合计超界')
    return result
  },0)
}

export function statement(book, month, scope) {
  const history=book.entries.filter(e => e.month<=month && (scope==='ALL' || e.store_id===scope))
  const current=history.filter(e=>e.month===month)
  const closing=history.filter(e=>e.impact!==0)
  const opening=closing.filter(e=>e.month<month)
  const change=current.filter(e=>e.impact!==0)
  const groups={opening,closing,change}
  for (const flag of flags) groups[flag]=current.filter(e=>e.flag===flag)
  for (const [key,kind] of Object.entries({sales:'sale',refunds:'refund',received:'in',paid:'out'}))
    groups[key]=change.filter(e=>e.type===kind)
  groups.net_sales=change.filter(e=>['sale','refund'].includes(e.type))
  groups.net_cash=change.filter(e=>['in','out'].includes(e.type))
  const values=Object.fromEntries(metrics.map(k=>[k,total(groups[k])]))
  for(const metric of ['refunds','received','net_cash']) values[metric]*=-1
  for(const flag of flags) values[flag]=groups[flag].length
  need(values.net_sales===values.sales-values.refunds && values.net_cash===values.received-values.paid &&
       values.change===values.net_sales-values.net_cash && values.opening+values.change===values.closing,
       '分项与余额未核平')
  const days=new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(-2)),0)).getUTCDate()
  const trends={}
  for(const key of ['closing','net_sales','net_cash','change']) {
    let current=key==='closing' ? values.opening : 0
    const series=[current]
    const daily=Array(days).fill(0)
    for (const r of groups[key==='closing'?'change':key]) daily[Number(r.day.slice(-2))-1]+=r.impact
    for(const value of daily) series.push(current+=(key==='net_cash'?-1:1)*value)
    trends[key]=series
  }
  return {month,scope,groups,values,trends}
}

export function report(book,month,scope) {
  const items=(scope==='ALL'?storeIds:[scope]).map(s=>statement(book,month,s))
  const combined=scope==='ALL'?statement(book,month,scope):items[0]
  for (const k of [...metrics,...flags]) need(total(items.map(i=>i.values),k)===combined.values[k], '跨店核对不平')
  return {items,combined}
}

export function reportRows({items,combined}) {
  const keys=[...metrics,...flags]
  return [['month','scope','store_id',...metrics.map(k=>k+'_fen'),...flags],
    ...(combined.scope==='ALL'?[...items,combined]:items).map(r=>
      [r.month,combined.scope,r.scope,...keys.map(k=>r.values[k])])]
}

export function detailRows(item, key) {
  return [['month','scope','segment','source_id','store_id','order_id','refund_id','date','type','amount_fen','contribution_fen'],
    ...item.groups[key].map(r=>[item.month,item.scope,key,r.id,r.store_id,r.order_id,r.refund_id,r.day,r.type,r.amount,
      key==='net_cash'?-r.impact:r.impact])]
}
