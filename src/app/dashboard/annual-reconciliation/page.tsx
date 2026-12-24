'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getAuthHeaders } from '@/lib/query';
import { useProfile } from '@/hooks/api';
import { downloadAnnualWorkbook } from '@/lib/annualInventoryExport';

const types = ['Unregistered','New','Quantity','Condition','Status','Location','Ownership','Assignment','Category','Manufacturer','Model','Specification','Outstanding','Potential duplicate'];
const statuses = ['Pending Review','Under Investigation','Verified','Resolved','Dismissed'];
const input = 'rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm';
async function api(path: string, body?: unknown) {
  const response = await fetch(`/api/annual-inventory${path}`, { headers: { ...getAuthHeaders(), ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) });
  const json = await response.json();
  if (!json.success) throw new Error(json.error?.message || json.error || 'Request failed');
  return json.data;
}

export default function AnnualReconciliation() {
  const { data: profile } = useProfile();
  const qc = useQueryClient();
  const years = useQuery({ queryKey: ['inventory-years'], queryFn: () => api(''), enabled: typeof window !== 'undefined' && !!localStorage.getItem('senexpert_token') });
  const [sourceChoice, setSource] = useState<number>();
  const [targetChoice, setTarget] = useState<number>();
  const source = sourceChoice || years.data?.years.find((y: any) => y.year < years.data.active)?.year;
  const target = targetChoice || years.data?.active;
  const comparison = useQuery({ queryKey: ['annual-comparison', source, target], queryFn: () => api(`?compare=true&source=${source}&target=${target}`), enabled: !!source && !!target && source < target });
  const outstanding = useQuery({ queryKey: ['annual-outstanding', source], queryFn: () => api(`?outstanding=${source}`), enabled: !!source });
  const [type, setType] = useState('All');
  const [status, setStatus] = useState('All');
  const [search, setSearch] = useState('');
  const [location, setLocation] = useState('All');
  const [category, setCategory] = useState('All');
  const [ownership, setOwnership] = useState('All');
  const [sort, setSort] = useState('type');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Record<string, any>>({});
  const [review, setReview] = useState<any>(null);
  const [reason, setReason] = useState('');
  const [resolution, setResolution] = useState('Verified');
  const [disposition, setDisposition] = useState('Physical verification');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [closing, setClosing] = useState<any>(null);
  const [correction, setCorrection] = useState<any>(null);
  const [correctionQty, setCorrectionQty] = useState('');
  const [returnSource, setReturnSource] = useState<any>(null);
  const [returnLines, setReturnLines] = useState<Array<{ quantity: number; orders: string[] }>>([]);
  const [receivedBy, setReceivedBy] = useState('');
  const [returnLocation, setReturnLocation] = useState('');
  const submitReturn = async () => {
    setBusy(true); setMessage('');
    try {
      const items = returnSource.remaining_items.flatMap((item: any, i: number) => returnLines[i].quantity > 0 ? [{ ...item, quantity: returnLines[i].quantity, work_order_numbers: returnLines[i].orders }] : []);
      if (!items.length) throw new Error('Select at least one unit to return.');
      for (const item of items) if (item.work_order_numbers.length !== Math.min(item.quantity, returnSource.remaining_items.find((r: any) => r.tool_id === item.tool_id).work_order_numbers.length)) throw new Error('Select the work orders for each returned quantity.');
      const response = await fetch('/api/tool-requests', { method: 'POST', headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify({
        movement_type: 'incoming', transaction_type: 'rented', return_of_request_id: returnSource.id,
        tool_id: items[0].tool_id, quantity: items.reduce((n: number, item: any) => n + item.quantity, 0), items, received_by: receivedBy, location: returnLocation,
      }) });
      const json = await response.json();
      if (!json.success) throw new Error(json.error?.message || json.error || 'Unable to record return');
      setReturnSource(null); setMessage('Return submitted for approval. Linked carry-forward is required before approval.');
      await qc.invalidateQueries({ queryKey: ['annual-outstanding'] });
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Unable to record return'); } finally { setBusy(false); }
  };
  const rows: any[] = comparison.data?.rows || [];
  const field = (r: any, key: string) => r.current?.[key] || r.previous?.[key] || '';
  const filtered = rows.filter(r => (type === 'All' || r.type === type) && (status === 'All' || r.status === status) && (location === 'All' || field(r,'location') === location) && (category === 'All' || field(r,'category') === category) && (ownership === 'All' || field(r,'ownership_type') === ownership) && `${field(r,'name')} ${field(r,'asset_id')} ${field(r,'serial_number')} ${r.detail}`.toLowerCase().includes(search.toLowerCase())).sort((a,b) => String(sort === 'name' ? field(a,'name') : a.type).localeCompare(String(sort === 'name' ? field(b,'name') : b.type)));
  const choices = (key: string) => [...new Set(rows.map(r => field(r,key)).filter(Boolean))].sort() as string[];
  const exportRows = () => [
    ['Annual Inventory Reconciliation', source, target],
    ['Source records', comparison.data?.sourceCount, 'Target records', comparison.data?.targetCount],
    ['Source units', comparison.data?.sourceQuantity, 'Target units', comparison.data?.targetQuantity],
    ['Reviewed', comparison.data?.progress.resolved, 'Total discrepancies', comparison.data?.progress.total],
    ['Source year','Target year','Type','Tool','Asset ID','Serial number','Status','Recommendation'],
    ...filtered.map(r => [source,target,r.type,field(r,'name'),field(r,'asset_id'),field(r,'serial_number'),r.status,r.detail]),
  ];
  const reset = () => { setPage(1); setSelected({}); setMessage(''); };
  const save = async (body: unknown) => {
    setBusy(true); setMessage('');
    try { await api('', body); setReview(null); setReason(''); setSelected({}); setMessage('Changes saved.'); await qc.invalidateQueries({ queryKey: ['annual-comparison'] }); await qc.invalidateQueries({ queryKey: ['annual-outstanding'] }); await qc.invalidateQueries({ queryKey: ['tools'] }); return true; }
    catch (e) { setMessage(e instanceof Error ? e.message : 'Unable to save'); return false; } finally { setBusy(false); }
  };
  const selectedRows = Object.values(selected);
  const canCarry = ['super_admin','admin'].includes(profile?.role || '') && target === years.data?.active;
  const generateClosing = async (approve = false) => {
    setBusy(true); setMessage('');
    try { setClosing(await api('', { action: 'closing', year: target, approve })); }
    catch (e) { setMessage(e instanceof Error ? e.message : 'Unable to generate closing report'); }
    finally { setBusy(false); }
  };
  return <main className="space-y-5">
    <header><h1 className="text-2xl font-bold text-gray-900">Annual Inventory Reconciliation</h1><p className="text-sm text-gray-600">Compare yearly registrations and review discrepancies using recorded asset identities.</p></header>
    {years.isError && <p role="alert">Unable to load inventory years.</p>}
    {years.data && <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-white p-4">
      <label className="text-sm">Source year <select className={input} value={source || ''} onChange={e => { setSource(Number(e.target.value)); reset(); }}><option value="">Select year</option>{years.data.years.filter((y: any) => y.year < target).map((y: any) => <option key={y.year}>{y.year}</option>)}</select></label>
      <label className="text-sm">Target year <select className={input} value={target || ''} onChange={e => { setTarget(Number(e.target.value)); setSource(undefined); reset(); }}>{years.data.years.map((y: any) => <option key={y.year}>{y.year}</option>)}</select></label>
      <button className={input} disabled={busy} onClick={() => void generateClosing()}>Generate closing report</button>
    </div>}
    {closing && <section className="space-y-3 rounded-xl border bg-white p-4"><h2 className="font-semibold">{closing.year} year-end closing report</h2>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{Object.entries(closing.summary || {}).map(([key, value]) => <div key={key} className="rounded bg-gray-50 p-3"><p className="text-xs text-gray-600">{key.replace(/([A-Z])/g,' $1')}</p><p className="text-xl font-semibold">{String(value)}</p></div>)}</div>
      <p className="text-sm">{closing.approved_at ? 'Approved' : 'Awaiting approval'}</p>
      <button className={input} onClick={() => downloadAnnualWorkbook([['Year-end closing report', closing.year], ...Object.entries(closing.summary || {})], `closing-${closing.year}`)}>Export closing report</button>
      {profile?.role === 'super_admin' && !closing.approved_at && <button disabled={busy} className={input} onClick={() => void generateClosing(true)}>Approve closing report</button>}
    </section>}
    {profile?.role === 'super_admin' && comparison.data && <section className="rounded-xl border bg-white p-4">
      <h2 className="font-semibold">Historical corrections</h2><p className="mb-2 text-sm text-gray-600">Select a previous record from the comparison to record a correction with a reason.</p>
      <select className={input} value={correction?.id || ''} onChange={e => { const record = rows.find(r => r.previous?.id === e.target.value)?.previous; setCorrection(record || null); setCorrectionQty(String(record?.quantity ?? '')); }}><option value="">Select historical record</option>{[...new Map(rows.filter(r => r.previous).map(r => [r.previous.id, r.previous])).values()].map((r: any) => <option key={r.id} value={r.id}>{r.name} · {r.asset_id || r.serial_number || r.id}</option>)}</select>
      {correction && <div className="mt-3 space-y-2"><label className="block text-sm">Correct quantity <input type="number" min="0" className={input} value={correctionQty} onChange={e => setCorrectionQty(e.target.value)}/></label>
        <textarea className={input} placeholder="Correction reason" value={reason} onChange={e => setReason(e.target.value)}/>
        <button className={input} disabled={busy || !reason.trim() || correctionQty === '' || !Number.isInteger(Number(correctionQty)) || Number(correctionQty) < 0} onClick={() => void save({ action:'correct', year:source, id:correction.id, changes:{ quantity:Number(correctionQty) }, reason }).then(ok => { if (ok) setCorrection(null); })}>Save historical correction</button>
      </div>}
    </section>}
    {!source && years.data && <p className="rounded-xl bg-blue-50 p-4 text-sm">No earlier inventory year is available for comparison.</p>}
    {comparison.isLoading && source && <p>Loading comparison…</p>}
    {comparison.isError && <p role="alert">Unable to load comparison.</p>}
    {source && <section className="rounded-xl border bg-white p-4"><h2 className="font-semibold">Outstanding transactions from {source}</h2>
      <p className="text-sm text-gray-600">Review original transactions before carrying equipment forward. Returns require a linked annual record.</p>
      {(outstanding.data || []).map((r: any) => <div key={r.id} className="mt-2 flex flex-wrap items-center gap-3 text-sm"><span>{r.ref_number || r.id} · {r.tool_name || 'Tool request'} · {r.status} · {r.outstanding} outstanding</span>
        {r.status === 'pending' && r.movement_type === 'outgoing' && source < years.data?.active && ['super_admin','admin'].includes(profile?.role || '') && <button className={input} onClick={() => { setReview({ reissue: r }); setReason(''); }}>Review reissue</button>}
        {r.status !== 'pending' && r.movement_type === 'outgoing' && source < years.data?.active && ['super_admin','admin','dev'].includes(profile?.role || '') && <button className={input} onClick={() => { setReturnSource(r); setReturnLines(r.remaining_items.map(() => ({ quantity: 0, orders: [] }))); setReceivedBy(''); setReturnLocation(''); }}>Record cross-year return</button>}
      </div>)}
      {outstanding.data?.length === 0 && <p className="mt-2 text-sm text-gray-500">No outstanding transactions.</p>}
    </section>}
    {returnSource && <section className="space-y-3 rounded-xl border bg-white p-4">
      <h2 className="font-semibold">Return against {returnSource.ref_number || returnSource.id}</h2>
      <p className="text-sm text-gray-600">Carry forward the verified tool record first. The original dispatch remains linked.</p>
      {returnSource.remaining_items.map((item: any, i: number) => <div key={item.tool_id} className="space-y-2 rounded border p-3 text-sm">
        <p>{item.tool_name || item.tool_id} · {item.quantity} outstanding</p>
        <label>Return quantity <input className={input} type="number" min={0} max={item.quantity} value={returnLines[i].quantity} onChange={e => setReturnLines(prev => prev.map((v,j) => j === i ? { quantity: Math.max(0, Math.min(item.quantity, Math.floor(Number(e.target.value)))), orders: [] } : v))}/></label>
        {item.work_order_numbers.length > 0 && returnLines[i].quantity > 0 && <label className="block">Select work orders <select multiple className={input} value={returnLines[i].orders} onChange={e => setReturnLines(prev => prev.map((v,j) => j === i ? { ...v, orders: Array.from(e.target.selectedOptions, o => o.value) } : v))}>{item.work_order_numbers.map((wo: string) => <option key={wo}>{wo}</option>)}</select></label>}
      </div>)}
      <input className={input} placeholder="Received by" value={receivedBy} onChange={e => setReceivedBy(e.target.value)}/>
      <input className={input} placeholder="Location" value={returnLocation} onChange={e => setReturnLocation(e.target.value)}/>
      <div className="flex gap-2"><button className={input} onClick={() => setReturnSource(null)}>Cancel</button><button className={input} disabled={busy || !receivedBy.trim()} onClick={() => void submitReturn()}>Submit return</button></div>
    </section>}
    {comparison.data && <>
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[[`${source} records`,comparison.data.sourceCount],[`${target} records`,comparison.data.targetCount],['Discrepancies',comparison.data.progress.total],['Reviewed',comparison.data.progress.resolved]].map(([label,value]) => <div key={label} className="rounded-xl border bg-white p-4"><p className="text-xs text-gray-500">{label}</p><p className="text-2xl font-bold text-[#0B3C6D]">{value}</p></div>)}</section>
      <section className="rounded-xl border bg-white p-4"><p className="text-sm font-semibold">Reconciliation progress</p><progress className="mt-2 w-full accent-[#0B3C6D]" max={comparison.data.progress.total || 1} value={comparison.data.progress.resolved}/><p className="text-xs text-gray-500">{comparison.data.progress.resolved} of {comparison.data.progress.total} reviewed</p></section>
      <section className="space-y-3 rounded-xl border bg-white p-4"><h2 className="font-semibold">Registered units by year</h2>
        {[[source,comparison.data.sourceQuantity],[target,comparison.data.targetQuantity]].map(([year,quantity]) => <div key={year} className="text-sm"><div className="flex justify-between"><span>{year}</span><span>{quantity}</span></div><div className="mt-1 h-3 rounded bg-gray-100"><div className="h-3 rounded bg-[#0B3C6D]" style={{ width: `${100 * Number(quantity) / Math.max(1,comparison.data.sourceQuantity,comparison.data.targetQuantity)}%` }}/></div></div>)}
      </section>
      <section className="space-y-3 rounded-xl border bg-white p-4">
        <div className="flex flex-wrap gap-2"><input className={input} placeholder="Search tools or identifiers" value={search} onChange={e => { setSearch(e.target.value); setPage(1); }}/>
          {([['Discrepancy',type,types,setType],['Status',status,statuses,setStatus],['Location',location,choices('location'),setLocation],['Category',category,choices('category'),setCategory],['Ownership',ownership,choices('ownership_type'),setOwnership]] as Array<[string,string,string[],(v:string)=>void]>).map(([label,value,options,set]) => <select aria-label={label} key={label} className={input} value={value} onChange={e => { set(e.target.value); setPage(1); }}><option value="All">All {label}</option>{options.map(v => <option key={v}>{v}</option>)}</select>)}
          <select className={input} value={sort} onChange={e => setSort(e.target.value)} aria-label="Sort"><option value="type">Sort by type</option><option value="name">Sort by name</option></select>
          <button className={input} onClick={() => window.print()}>Print / PDF</button>
          <button className={input} onClick={() => downloadAnnualWorkbook(exportRows(), `inventory-${source}-${target}`)}>Export Excel</button>
          <button className={input} onClick={() => { const csv = [['Source year','Target year','Type','Tool','Status','Reason'], ...filtered.map(r => [source,target,r.type,field(r,'name'),r.status,r.detail])].map(row => row.map(v => `"${String(v ?? '').replaceAll('"','""')}"`).join(',')).join('\r\n'); const url = URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'})); const a = document.createElement('a'); a.href=url; a.download=`inventory-${source}-${target}.csv`; a.click(); URL.revokeObjectURL(url); }}>Export CSV</button>
        </div>
        {canCarry && selectedRows.length > 0 && <button className="rounded-lg bg-[#0B3C6D] px-3 py-2 text-sm text-white" onClick={() => { setReview({ carry: selectedRows.map(r => ({ id: r.previous.id, edits: { quantity: r.previous.quantity } })) }); setReason(''); }}>Review {selectedRows.length} selected for carry-forward</button>}
        <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="bg-gray-50"><tr>{['Select','Tool','Discrepancy','Recommendation','Status','Action'].map(h => <th key={h} className="p-3">{h}</th>)}</tr></thead><tbody className="divide-y">{filtered.slice((page-1)*20,page*20).map(r => <tr key={r.key}><td className="p-3">{canCarry && r.type === 'Unregistered' && <input type="checkbox" aria-label="Select for carry forward" checked={!!selected[r.key]} onChange={e => setSelected(prev => { const next={...prev}; if(e.target.checked) next[r.key]=r; else delete next[r.key]; return next; })}/>}</td><td className="p-3 font-medium">{field(r,'name')}<p className="text-xs text-gray-500">{field(r,'asset_id') || field(r,'serial_number') || 'No unique identifier'}</p></td><td className="p-3">{r.type}</td><td className="p-3">{r.detail}</td><td className="p-3">{r.status}</td><td className="p-3"><button className="text-[#0B3C6D] underline" onClick={() => { setReview(r); setReason(''); setResolution('Verified'); }}>Review</button></td></tr>)}</tbody></table></div>
        {!filtered.length && <p className="text-sm text-gray-500">No matching discrepancies.</p>}
        <div className="flex items-center gap-3"><button className={input} disabled={page <= 1} onClick={() => setPage(page-1)}>Previous</button><span className="text-sm">Page {page}</span><button className={input} disabled={page*20 >= filtered.length} onClick={() => setPage(page+1)}>Next</button></div>
      </section>
    </>}
    {review && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"><div className="max-h-[90vh] w-full max-w-lg space-y-3 overflow-auto rounded-xl bg-white p-5">
      <h2 className="text-lg font-semibold">{review.reissue ? 'Reissue historical request' : review.carry ? 'Review carry-forward' : 'Review discrepancy'}</h2>
      {review.reissue ? <p className="text-sm">A new pending request will be created against linked, verified active-year stock. The original remains on record as superseded. Carry forward sufficient stock and work orders first.</p> : review.carry ? review.carry.map((entry: any, i: number) => <div key={entry.id} className="space-y-2 text-sm"><p>{rows.find(r => r.previous?.id === entry.id)?.previous?.name || entry.id}</p>{(['quantity','location','condition','status','category','model','material','size_thread','ownership_type','assigned_to'] as const).map(key => <label key={key} className="block">{key}<input className={input} type={key === 'quantity' ? 'number' : 'text'} min={0} value={entry.edits[key] ?? rows.find(r => r.previous?.id === entry.id)?.previous?.[key] ?? ''} onChange={e => setReview({ carry: review.carry.map((v: any,j: number) => i === j ? { ...v, edits: { ...v.edits, [key]: key === 'quantity' ? Number(e.target.value) : e.target.value } } : v) })}/></label>)}</div>) : <><p className="text-sm">{review.detail}</p><pre className="max-h-48 overflow-auto whitespace-pre-wrap text-xs">{JSON.stringify({ previous: review.previous, current: review.current }, null, 2)}</pre><select className={input} value={resolution} onChange={e => setResolution(e.target.value)}>{statuses.map(s => <option key={s}>{s}</option>)}</select></>}
      <textarea className={input} placeholder="Reason for action (required)" value={reason} onChange={e => setReason(e.target.value)}/>
      {!review.carry && !review.reissue && <label className="block text-sm">Disposition <select className={input} value={disposition} onChange={e => setDisposition(e.target.value)}>{['Physical verification','Disposed','Sold','Transferred','No longer owned','Quantity reviewed','Review only'].map(d => <option key={d}>{d}</option>)}</select></label>}
      <div className="flex gap-2"><button className={input} onClick={() => setReview(null)}>Cancel</button><button className="rounded-lg bg-[#0B3C6D] px-4 py-2 text-white disabled:opacity-50" disabled={!reason.trim() || busy} onClick={() => void save(review.reissue ? { action:'reissue', id:review.reissue.id, reason } : review.carry ? { action:'carry', target, entries:review.carry, reason } : { action:'resolve', source, target, key:review.key, status:resolution, disposition, reason })}>Save</button></div>
    </div></div>}
    {message && <p role="status" className="rounded-lg bg-blue-50 p-3 text-sm">{message}</p>}
    <section className="annual-print-report hidden"><h1>Annual Inventory Reconciliation</h1><p>{source} compared with {target}</p>
      {exportRows().slice(1,4).map((row,i) => <p key={i}>{row.join(' · ')}</p>)}
      <table><thead><tr><th>Tool</th><th>Type</th><th>Status</th><th>Recommendation</th></tr></thead><tbody>{filtered.map(r => <tr key={r.key}><td>{field(r,'name')}</td><td>{r.type}</td><td>{r.status}</td><td>{r.detail}</td></tr>)}</tbody></table>
    </section>
    <style jsx global>{`@media print {
      body * { visibility: hidden !important; }
      .annual-print-report, .annual-print-report * { visibility: visible !important; }
      .annual-print-report { display: block !important; position: absolute; top: 0; left: 0; width: 100%; color: black; background: white; }
      .annual-print-report table { width: 100%; border-collapse: collapse; }
      .annual-print-report td, .annual-print-report th { border: 1px solid #999; padding: 6px; text-align: left; }
    }`}</style>
  </main>;
}
