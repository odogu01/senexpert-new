'use client';

import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownToLine, ArrowUpFromLine, ClipboardCheck, History, Loader2, PackagePlus, Printer, Search, ShieldCheck, Truck, X } from 'lucide-react';
import { useProfile } from '@/hooks/api';
import { getAuthHeaders } from '@/lib/query';
import PrintReceipt from '@/components/dashboard/PrintReceipt';

type Action = 'register' | 'receive' | 'issue' | 'return' | 'assess' | 'adjust';
type InventoryData = { tools: any[]; movements: any[]; staff: Array<{ id: string; full_name: string; email?: string }> };
const emptyForm = { owner: '', name: '', category: '', job_name: '', quantity: '1', size_thread: '', material: '', model: '', material_no: '', part_number: '', work_order_numbers: [''], serial_number: '', location: '', vehicle_number: '', condition: 'good', notes: '', description: '', issued_to: '', responsible_user_id: '', return_expected: '', expected_return_date: '', issue_movement_id: '', assessment: 'serviceable', reason: '' };
const conditions = [
  { value: 'new', label: 'New' }, { value: 'good', label: 'Good / serviceable' }, { value: 'fair', label: 'Fair / serviceable' },
  { value: 'needs_inspection', label: 'Needs inspection' }, { value: 'damaged', label: 'Damaged' }, { value: 'faulty', label: 'Faulty' },
];
const conditionName = (condition?: string) => conditions.find(option => option.value === condition)?.label || condition || 'Not recorded';
const issueId = (movement: any) => movement.id || movement._id?.toString();

export default function ThirdPartyInventoryPage() {
  const [inventoryYear, setInventoryYear] = useState<number>();
  const { data: years } = useQuery({ queryKey: ['inventory-years'], queryFn: async () => {
    const res = await fetch('/api/annual-inventory', { headers: getAuthHeaders() });
    const json = await res.json();
    if (!json.success) throw new Error('Unable to load years');
    return json.data as { active: number; years: Array<{ year: number; status: string }> };
  }, enabled: typeof window !== 'undefined' && !!localStorage.getItem('senexpert_token') });
  const historical = !!inventoryYear && !!years && inventoryYear !== years.active;
  const queryClient = useQueryClient();
  const { data: profile } = useProfile();
  const canManage = ['super_admin', 'admin', 'operator', 'dev'].includes(profile?.role || '');
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<'stock' | 'custody' | 'history'>('stock');
  const [action, setAction] = useState<Action | null>(null);
  const [selectedTool, setSelectedTool] = useState<any>(null);
  const [detailTool, setDetailTool] = useState<any>(null);
  const [editingTool, setEditingTool] = useState<any>(null);
  const [editError, setEditError] = useState('');
  const [selectedIssue, setSelectedIssue] = useState<any>(null);
  const [form, setForm] = useState(emptyForm);
  const [receiveQueue, setReceiveQueue] = useState<Array<typeof emptyForm>>([]);
  const [savingQueue, setSavingQueue] = useState(false);
  const [formError, setFormError] = useState('');
  const [receipt, setReceipt] = useState<any>(null);

  const { data, isLoading, isError, error } = useQuery<InventoryData>({
    queryKey: ['third-party-inventory', inventoryYear],
    queryFn: async () => {
      const response = await fetch(`/api/third-party-inventory${inventoryYear ? `?year=${inventoryYear}` : ''}`, { headers: getAuthHeaders() });
      const json = await response.json();
      if (!json.success) throw new Error(json.error?.message || json.error || 'Could not load third-party inventory');
      return json.data;
    },
    enabled: !!profile,
    staleTime: 20_000,
  });
  const tools = data?.tools || [];
  const movements = data?.movements || [];
  const staff = data?.staff || [];
  const movementsByIssue = useMemo(() => {
    const totals = new Map<string, number>();
    for (const movement of movements) if (movement.action === 'return') totals.set(movement.issue_movement_id, (totals.get(movement.issue_movement_id) || 0) + Number(movement.quantity || 0));
    return totals;
  }, [movements]);
  const openIssues = useMemo(() => movements.filter(movement => movement.action === 'issue').map(movement => ({ ...movement, outstanding: Number(movement.quantity || 0) - (movementsByIssue.get(issueId(movement)) || 0) })).filter(movement => movement.outstanding > 0), [movements, movementsByIssue]);
  const filteredTools = tools.filter(tool => [tool.name, tool.owner, tool.part_number, tool.serial_number, tool.location].some(value => String(value || '').toLowerCase().includes(search.toLowerCase())));
  const totals = tools.reduce((result, tool) => ({ available: result.available + Number(tool.quantity_available || 0), issued: result.issued + Number(tool.quantity_issued || 0), quarantine: result.quarantine + Number(tool.quantity_quarantined || 0) }), { available: 0, issued: 0, quarantine: 0 });

  const mutation = useMutation({
    mutationFn: async (payload: Record<string, unknown>) => {
      const response = await fetch('/api/third-party-inventory', { method: 'POST', headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const json = await response.json();
      if (!json.success) throw new Error(json.error?.message || json.error || 'Unable to save inventory movement');
      return json.data;
    },
    onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ['third-party-inventory'] }); },
  });

  const openForm = (nextAction: Action, tool?: any, issue?: any) => {
    setReceiveQueue([]);
    setAction(nextAction);
    setSelectedTool(tool || null);
    setSelectedIssue(issue || null);
    setForm({ ...emptyForm, responsible_user_id: profile?.id || '', issue_movement_id: issue ? issueId(issue) : '', quantity: issue ? String(issue.outstanding) : '1', location: tool?.location || issue?.location || '' });
    setFormError('');
  };
  const closeForm = () => { if (!mutation.isPending && !savingQueue) { setAction(null); setSelectedTool(null); setSelectedIssue(null); setFormError(''); } };
  const setValue = (key: string, value: string) => setForm(current => ({ ...current, [key]: value }));

  const resetReceiveForm = () => setForm(current => ({ ...emptyForm, owner: current.owner, category: current.category, job_name: current.job_name, location: current.location }));
  const registrationPayload = (entry: typeof emptyForm) => ({
    action: 'register', owner: entry.owner, name: entry.name, category: entry.category,
    job_name: entry.category === 'Job' ? entry.job_name : '', quantity: Number(entry.quantity),
    size_thread: entry.size_thread, material: entry.material, model: entry.model, material_no: entry.material_no,
    part_number: entry.part_number, work_order_numbers: entry.work_order_numbers.slice(0, Number(entry.quantity)),
    serial_number: entry.serial_number, location: entry.location, vehicle_number: entry.vehicle_number,
    condition: entry.condition, notes: entry.notes, description: entry.description,
  });
  const signInQueue = async (entries: Array<typeof emptyForm>) => {
    if (!entries.length || savingQueue) return;
    setSavingQueue(true);
    setFormError('');
    setReceiveQueue(entries);
    let saved = 0;
    const receipts: any[] = [];
    try {
      for (const entry of entries) {
        const result = await mutation.mutateAsync(registrationPayload(entry));
        saved++;
        setReceiveQueue(entries.slice(saved));
        receipts.push({
          id: result.first_movement_id || result.id, action: 'receive', quantity: Number(entry.quantity), condition: entry.condition,
          performed_by_name: profile?.full_name || 'Staff', tool_name: entry.name, tool_owner: entry.owner,
          size_thread: entry.size_thread, material: entry.material, material_no: entry.material_no,
          part_number: entry.part_number, work_order_numbers: entry.work_order_numbers.filter(Boolean),
        });
      }
      setAction(null);
      if (receipts.length) {
        const receipt = toReceiptRequest(receipts[0]);
        setReceipt({ ...receipt, items: receipts.map(move => toReceiptRequest(move).items[0]), quantity: receipts.reduce((sum, move) => sum + move.quantity, 0) });
      }
    } catch (error) {
      setFormError(`${saved} of ${entries.length} tools signed in. ${error instanceof Error ? error.message : 'Unable to sign in remaining tools.'} Remaining tools are still listed below.`);
    } finally {
      setSavingQueue(false);
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setFormError('');
    const quantity = Number(form.quantity);
    let payload: Record<string, unknown>;
    if (action === 'register') {
      if ((event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'queue') {
        setReceiveQueue(current => [...current, { ...form }]);
        resetReceiveForm();
        return;
      }
      const entries = [...receiveQueue, { ...form }];
      resetReceiveForm();
      await signInQueue(entries);
      return;
    } else if (action === 'receive') {
      payload = { action, tool_id: selectedTool?.id, quantity, condition: form.condition, location: form.location, notes: form.notes };
    } else if (action === 'issue') {
      payload = { action, tool_id: selectedTool?.id, quantity, issued_to: form.issued_to, responsible_user_id: form.responsible_user_id, location: form.location, return_expected: form.return_expected === 'yes', expected_return_date: form.return_expected === 'yes' ? form.expected_return_date : undefined, condition: form.condition, notes: form.notes };
    } else if (action === 'return') {
      payload = { action, tool_id: selectedIssue?.tool_id, issue_movement_id: form.issue_movement_id, quantity, condition: form.condition, location: form.location, notes: form.notes };
    } else if (action === 'assess') {
      payload = { action, tool_id: selectedTool?.id, quantity, assessment: form.assessment, notes: form.notes };
    } else if (action === 'adjust') {
      payload = { action, tool_id: selectedTool?.id, quantity, reason: form.reason };
    } else return;

    try {
      const result = await mutation.mutateAsync(payload);
      const tool = selectedTool || result;
      const move = result?.first_movement_id ? (data?.movements || []).find(item => issueId(item) === result.first_movement_id) : result;
      if (['receive', 'issue', 'return'].includes(action || '')) {
        const knownTool = tools.find(item => item.id === (move?.tool_id || tool?.id)) || tool;
        const createdMove = { ...result, action, performed_by_name: profile?.full_name || 'Staff', tool_name: result.tool_name || knownTool?.name || 'Equipment', tool_owner: result.tool_owner || knownTool?.owner || '', size_thread: result.size_thread ?? knownTool?.size_thread ?? '', material: result.material ?? knownTool?.material ?? '', material_no: result.material_no ?? knownTool?.material_no ?? '', part_number: result.part_number ?? knownTool?.part_number ?? '' };
        setReceipt(toReceiptRequest(createdMove));
      }
      setAction(null);
      setSelectedTool(null);
      setSelectedIssue(null);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Unable to save the movement.');
    }
  };

  const custodyRows = openIssues;

  return (
    <div className="space-y-5 lg:space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div><h1 className="text-xl font-bold text-gray-900 lg:text-2xl">Third-Party Inventory</h1><p className="mt-1 text-sm text-gray-500">Receive, issue, return, and track equipment owned by other organizations.</p></div>
        {canManage && !historical && <button type="button" onClick={() => openForm('register')} className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#0B3C6D] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#0a325a]"><PackagePlus className="h-4 w-4" /> Receive Equipment</button>}
      </div>
      {years && <label className="block rounded-xl border bg-white p-4 text-sm font-medium">Inventory Year <select className="ml-2 rounded-lg border px-3 py-2" value={inventoryYear || years.active} onChange={e => setInventoryYear(Number(e.target.value))}>{years.years.map(y => <option key={y.year} value={y.year}>{y.year} · {y.status}</option>)}</select></label>}

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Stat title="Equipment records" value={tools.length} />
        <Stat title="Available stock" value={totals.available} tone="green" />
        <Stat title="Currently issued" value={totals.issued} tone="blue" />
        <Stat title="Awaiting assessment" value={totals.quarantine} tone="orange" />
      </div>

      <div className="overflow-hidden rounded-xl border border-gray-100 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-gray-100 p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap gap-2">
            {([['stock', 'Equipment'], ['custody', `Current custody (${custodyRows.length})`], ['history', 'Movement history']] as const).map(([value, label]) => <button key={value} type="button" onClick={() => setTab(value)} className={`rounded-lg px-3 py-2 text-sm font-medium ${tab === value ? 'bg-blue-50 text-[#0B3C6D]' : 'text-gray-500 hover:bg-gray-50'}`}>{label}</button>)}
          </div>
          {tab === 'stock' && <div className="relative w-full lg:max-w-sm"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400"/><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search owner, tool, part no..." className="w-full rounded-lg border border-gray-200 py-2 pl-9 pr-3 text-sm"/></div>}
        </div>

        {isLoading ? <div className="flex justify-center p-12"><Loader2 className="h-6 w-6 animate-spin text-[#0B3C6D]"/></div>
        : isError ? <div className="p-8 text-center text-sm text-red-600">{error instanceof Error ? error.message : 'Could not load inventory.'}</div>
        : tab === 'stock' ? <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left text-sm"><thead className="bg-gray-50 text-xs uppercase text-gray-500"><tr><th className="px-4 py-3">Equipment / details</th><th className="px-4 py-3">Owner</th><th className="px-4 py-3">Total received</th><th className="px-4 py-3">Available</th><th className="px-4 py-3">Issued</th><th className="px-4 py-3">Quarantined</th><th className="px-4 py-3">Location / condition</th><th className="px-4 py-3">Actions</th></tr></thead><tbody className="divide-y divide-gray-100">
          {filteredTools.map(tool => <tr key={tool.id} className="align-top"><td className="px-4 py-3"><button type="button" onClick={() => setDetailTool(tool)} className="font-semibold text-[#0B3C6D] hover:underline">{tool.name}</button><p className="mt-1 text-xs text-gray-500">{[tool.size_thread, tool.material, tool.model, tool.part_number && `Part ${tool.part_number}`, tool.serial_number && `S/N ${tool.serial_number}`].filter(Boolean).join(' · ') || 'No additional specifications'}</p><p className="mt-1 text-xs text-gray-400">{tool.category}{tool.job_name ? ' · ' + tool.job_name : ''}</p></td><td className="px-4 py-3 text-gray-700">{tool.owner}</td><td className="px-4 py-3 font-medium">{tool.total_received}</td><td className="px-4 py-3 font-semibold text-green-700">{tool.quantity_available}</td><td className="px-4 py-3 font-medium text-blue-700">{tool.quantity_issued}</td><td className="px-4 py-3 font-medium text-orange-700">{tool.quantity_quarantined}</td><td className="px-4 py-3"><p>{tool.location || '—'}</p><p className="mt-1 text-xs text-gray-500">{conditionName(tool.condition)}</p></td><td className="px-4 py-3"><div className="flex flex-wrap gap-1.5">
            {canManage && !historical && <><button type="button" title="Sign in received units" onClick={() => openForm('receive', tool)} className="rounded-md border border-gray-200 p-2 text-green-700 hover:bg-green-50"><ArrowDownToLine className="h-4 w-4"/></button><button type="button" title="Sign out units" disabled={!tool.quantity_available} onClick={() => openForm('issue', tool)} className="rounded-md border border-gray-200 p-2 text-blue-700 hover:bg-blue-50 disabled:opacity-40"><ArrowUpFromLine className="h-4 w-4"/></button>{Number(tool.quantity_quarantined) > 0 && <button type="button" title="Assess returned condition" onClick={() => openForm('assess', tool)} className="rounded-md border border-gray-200 p-2 text-orange-700 hover:bg-orange-50"><ShieldCheck className="h-4 w-4"/></button>}<button type="button" title="Adjust available balance" onClick={() => openForm('adjust', tool)} className="rounded-md border border-gray-200 px-2 py-1 text-xs text-gray-600 hover:bg-gray-50">Adjust</button></>}
          </div></td></tr>)}
          {!filteredTools.length && <tr><td colSpan={8} className="px-4 py-12 text-center text-gray-500">{search ? 'No equipment matches this search.' : 'No third-party equipment has been received yet.'}</td></tr>}
        </tbody></table></div>
        : tab === 'custody' ? <div className="overflow-x-auto"><table className="w-full min-w-[800px] text-left text-sm"><thead className="bg-gray-50 text-xs uppercase text-gray-500"><tr><th className="px-4 py-3">Equipment / owner</th><th className="px-4 py-3">Current holder</th><th className="px-4 py-3">Outstanding</th><th className="px-4 py-3">Location</th><th className="px-4 py-3">Expected back</th><th className="px-4 py-3">Issued by</th><th className="px-4 py-3">Action</th></tr></thead><tbody className="divide-y divide-gray-100">
          {custodyRows.map(issue => { const overdue = issue.expected_return_date && new Date(issue.expected_return_date) < new Date(); return <tr key={issue.id}><td className="px-4 py-3"><p className="font-semibold">{issue.tool_name}</p><p className="text-xs text-gray-500">{issue.tool_owner}</p></td><td className="px-4 py-3">{issue.issued_to}<p className="text-xs text-gray-500">Responsible: {issue.responsible_user_name}</p></td><td className="px-4 py-3 font-semibold">{issue.outstanding} / {issue.quantity}</td><td className="px-4 py-3">{issue.location || '—'}</td><td className={`px-4 py-3 ${overdue ? 'font-semibold text-red-600' : 'text-gray-600'}`}>{issue.expected_return_date ? new Date(issue.expected_return_date).toLocaleDateString() : 'Not set'}{overdue && <span className="ml-1">· Overdue</span>}</td><td className="px-4 py-3">{issue.performed_by_name || 'Staff'}</td><td className="px-4 py-3">{canManage && !historical && <button type="button" onClick={() => openForm('return', undefined, issue)} className="inline-flex items-center gap-1 rounded-md border border-gray-200 px-2.5 py-1.5 text-xs font-medium text-[#0B3C6D] hover:bg-blue-50"><ArrowDownToLine className="h-3.5 w-3.5"/> Sign in return</button>}</td></tr>; })}
          {!custodyRows.length && <tr><td colSpan={7} className="px-4 py-12 text-center text-gray-500">No equipment is currently issued.</td></tr>}
        </tbody></table></div>
        : <div className="divide-y divide-gray-100">{movements.map(movement => <div key={movement.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"><div className="flex min-w-0 items-start gap-3"><div className="rounded-lg bg-blue-50 p-2 text-[#0B3C6D]"><History className="h-4 w-4"/></div><div><p className="font-semibold capitalize text-gray-900">{movement.action.replace('_', ' ')} · {movement.tool_name}</p><p className="mt-1 text-xs text-gray-500">{movement.quantity} unit(s) · {conditionName(movement.condition || movement.assessment)} · {movement.performed_by_name} · {new Date(movement.created_at).toLocaleString()}</p><p className="mt-1 text-xs text-gray-500">{movement.issued_to ? `With ${movement.issued_to} · ` : ''}{movement.notes || ''}</p></div></div>{['receive', 'issue', 'return'].includes(movement.action) && <button type="button" onClick={() => setReceipt(toReceiptRequest(movement))} className="inline-flex items-center gap-1.5 self-start rounded-lg border border-gray-200 px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50"><Printer className="h-4 w-4"/> Print receipt</button>}</div>)}{!movements.length && <p className="p-10 text-center text-sm text-gray-500">Equipment sign-in, sign-out, return, and adjustment activity will appear here.</p>}</div>}
      </div>

      {detailTool && <Modal title={detailTool.name} onClose={() => setDetailTool(null)}>
        <div className="grid gap-4 sm:grid-cols-2">
          {[
            ['Owner', detailTool.owner], ['Category', detailTool.category],
            ...(detailTool.job_name ? [['Job name', detailTool.job_name]] : []),
            ['Date added', formatAddedDate(detailTool.created_at)], ['Size / thread', detailTool.size_thread],
            ['Material', detailTool.material], ['Model', detailTool.model], ['Part number', detailTool.part_number],
            ['Serial number', detailTool.serial_number], ['Location', detailTool.location],
            ['Material number', detailTool.material_no], ['Work orders', (detailTool.work_order_numbers || []).filter(Boolean).join(', ')],
            ['Vehicle number', detailTool.vehicle_number], ['Condition', conditionName(detailTool.condition)],
            ['Description', detailTool.description], ['Notes', detailTool.notes],
            ['Available', detailTool.quantity_available], ['Issued', detailTool.quantity_issued],
            ['Quarantined', detailTool.quantity_quarantined],
          ].map(([label, value]) => <div key={String(label)}><p className="text-xs text-gray-500">{label}</p><p className="text-sm font-medium text-gray-900">{value ?? '—'}</p></div>)}
        </div>
        {canManage && !historical && <button type="button" onClick={() => { setEditingTool({ ...detailTool, category: detailTool.category === 'Job' ? 'Job' : 'No Job', work_order_numbers: [...(detailTool.work_order_numbers || [])] }); setEditError(''); setDetailTool(null); }} className="mt-5 rounded-lg bg-[#0B3C6D] px-4 py-2 text-sm font-medium text-white">Edit details</button>}
      </Modal>}

      {editingTool && <Modal title={`Edit details · ${editingTool.name}`} onClose={() => { if (!mutation.isPending) setEditingTool(null); }}>
        <form className="space-y-4" onSubmit={async event => {
          event.preventDefault();
          setEditError('');
          const { id, category, job_name, condition, size_thread, material, model, material_no, part_number, serial_number, work_order_numbers, location, vehicle_number, notes, description } = editingTool;
          try {
            await mutation.mutateAsync({ action: 'edit', tool_id: id, category, job_name, condition: condition || 'needs_inspection', size_thread, material, model, material_no, part_number, serial_number, work_order_numbers, location, vehicle_number, notes, description });
            setEditingTool(null);
          } catch (error) { setEditError(error instanceof Error ? error.message : 'Unable to save changes'); }
        }}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Category *"><select required value={editingTool.category} onChange={e => setEditingTool({ ...editingTool, category: e.target.value, job_name: e.target.value === 'No Job' ? '' : editingTool.job_name })} className={inputClass}><option>No Job</option><option>Job</option></select></Field>
            {editingTool.category === 'Job' && <Field label="Job name *"><input required value={editingTool.job_name || ''} onChange={e => setEditingTool({ ...editingTool, job_name: e.target.value })} className={inputClass}/></Field>}
            {([['size_thread', 'Size / thread'], ['material', 'Material'], ['model', 'Model'], ['material_no', 'Material number'], ['part_number', 'Part number'], ['serial_number', 'Serial number'], ['location', 'Storage location'], ['vehicle_number', 'Vehicle number']] as const).map(([key, label]) => <Field key={key} label={label}><input value={editingTool[key] || ''} onChange={e => setEditingTool({ ...editingTool, [key]: e.target.value })} className={inputClass}/></Field>)}
            <ConditionSelect label="Condition" value={editingTool.condition || 'needs_inspection'} onChange={condition => setEditingTool({ ...editingTool, condition })}/>
          </div>
          <Field label="Work order numbers (one per line)"><textarea value={(editingTool.work_order_numbers || []).join('\n')} onChange={e => setEditingTool({ ...editingTool, work_order_numbers: e.target.value.split('\n') })} rows={3} className={inputClass}/></Field>
          {(['description', 'notes'] as const).map(key => <Field key={key} label={key === 'description' ? 'Description' : 'Notes'}><textarea value={editingTool[key] || ''} onChange={e => setEditingTool({ ...editingTool, [key]: e.target.value })} rows={2} className={inputClass}/></Field>)}
          <p className="text-xs text-gray-500">Use sign-in, sign-out, return, or Adjust to change stock balances.</p>
          {editError && <p role="alert" className="text-sm text-red-700">{editError}</p>}
          <div className="flex justify-end gap-2"><button type="button" onClick={() => setEditingTool(null)} disabled={mutation.isPending} className="rounded-lg border px-4 py-2 text-sm">Cancel</button><button type="submit" disabled={mutation.isPending} className="rounded-lg bg-[#0B3C6D] px-4 py-2 text-sm text-white">Save changes</button></div>
        </form>
      </Modal>}

      {action && <Modal title={modalTitle(action, selectedTool, selectedIssue)} onClose={closeForm}>
        <form onSubmit={submit} className="space-y-4">
          {action === 'register' && <>
            {!!receiveQueue.length && <div className="space-y-2 rounded-lg border border-blue-100 bg-blue-50 p-3">
              <p className="text-sm font-semibold text-[#0B3C6D]">Tools ready to sign in ({receiveQueue.length})</p>
              {receiveQueue.map((entry, index) => <div key={index} className="flex items-center justify-between gap-3 rounded bg-white p-2 text-sm">
                <span>{entry.name} · Qty {entry.quantity} · {entry.owner}</span>
                <button type="button" disabled={savingQueue} onClick={() => setReceiveQueue(current => current.filter((_, i) => i !== index))} className="text-red-700">Remove</button>
              </div>)}
              <button type="button" disabled={savingQueue} onClick={() => { resetReceiveForm(); void signInQueue(receiveQueue); }} className="rounded-lg bg-[#0B3C6D] px-3 py-2 text-sm text-white disabled:opacity-60">Sign in queued tools</button>
            </div>}
            <div className="grid gap-3 sm:grid-cols-2"><Field label="Owner / company *"><input required value={form.owner} onChange={e => setValue('owner', e.target.value)} className={inputClass}/></Field><Field label="Equipment name *"><input required value={form.name} onChange={e => setValue('name', e.target.value)} className={inputClass}/></Field><Field label="Category *"><select required value={form.category} onChange={e => setValue('category', e.target.value)} className={inputClass}><option value="">Select category</option><option value="No Job">No Job</option><option value="Job">Job</option></select></Field><Field label="Quantity received *"><input required type="number" min="1" value={form.quantity} onChange={e => { const quantity = Math.max(1, Number(e.target.value) || 1); setForm(current => ({ ...current, quantity: e.target.value, work_order_numbers: Array.from({ length: quantity }, (_, index) => current.work_order_numbers[index] || '') })); }} className={inputClass}/></Field><Field label="Size / thread"><input value={form.size_thread} onChange={e => setValue('size_thread', e.target.value)} className={inputClass}/></Field><Field label="Material"><select value={form.material} onChange={e => setValue('material', e.target.value)} className={inputClass}><option value="">Select material...</option>{['CHROME', 'HCHC', 'L80', 'NBR 90 DURO', 'NITRILE', 'STEEL', 'TEFLON'].map(material => <option key={material} value={material}>{material}</option>)}</select></Field><Field label="Model"><input value={form.model} onChange={e => setValue('model', e.target.value)} className={inputClass}/></Field><Field label="Material number"><input value={form.material_no} onChange={e => setValue('material_no', e.target.value)} className={inputClass}/></Field><Field label="Part number"><input value={form.part_number} onChange={e => setValue('part_number', e.target.value)} className={inputClass}/></Field><Field label="Serial number"><input value={form.serial_number} onChange={e => setValue('serial_number', e.target.value)} className={inputClass}/></Field><Field label="Storage location"><input value={form.location} onChange={e => setValue('location', e.target.value)} className={inputClass}/></Field><Field label="Vehicle number"><input value={form.vehicle_number} onChange={e => setValue('vehicle_number', e.target.value)} className={inputClass}/></Field><ConditionSelect value={form.condition} onChange={value => setValue('condition', value)} label="Condition on receipt *"/></div>
            {form.category === 'Job' && <Field label="Job name *"><input required value={form.job_name} onChange={e => setValue('job_name', e.target.value)} className={inputClass}/></Field>}
            <div className="space-y-2"><p className="text-sm font-medium text-gray-700">Work order numbers <span className="font-normal text-gray-500">(optional, one per unit)</span></p><div className="grid gap-2 sm:grid-cols-2">{form.work_order_numbers.map((workOrder, index) => <input key={index} value={workOrder} onChange={event => setForm(current => ({ ...current, work_order_numbers: current.work_order_numbers.map((value, itemIndex) => itemIndex === index ? event.target.value : value) }))} placeholder={`Unit ${index + 1} W/O (optional)`} className={inputClass}/>)}</div></div>
            <Field label="Description"><textarea value={form.description} onChange={e => setValue('description', e.target.value)} rows={2} className={inputClass}/></Field>
          </>}
          {action !== 'register' && selectedTool && <div className="rounded-lg bg-gray-50 p-3 text-sm"><p className="font-semibold text-gray-900">{selectedTool.name} <span className="font-normal text-gray-500">· {selectedTool.owner}</span></p><p className="mt-1 text-xs text-gray-500">Available {selectedTool.quantity_available} · Issued {selectedTool.quantity_issued} · Awaiting assessment {selectedTool.quantity_quarantined}</p></div>}
          {action === 'receive' && <><Field label="Quantity received *"><input required type="number" min="1" value={form.quantity} onChange={e => setValue('quantity', e.target.value)} className={inputClass}/></Field><ConditionSelect value={form.condition} onChange={value => setValue('condition', value)} label="Condition at sign-in *"/><Field label="Storage location"><input value={form.location} onChange={e => setValue('location', e.target.value)} className={inputClass}/></Field></>}
          {action === 'issue' && <><div className="grid gap-3 sm:grid-cols-2"><Field label="Quantity to issue *"><input required type="number" min="1" max={selectedTool?.quantity_available} value={form.quantity} onChange={e => setValue('quantity', e.target.value)} className={inputClass}/></Field><Field label="Issued to (holder) *"><input required value={form.issued_to} onChange={e => setValue('issued_to', e.target.value)} className={inputClass}/></Field><Field label="Responsible staff *"><select required value={form.responsible_user_id} onChange={e => setValue('responsible_user_id', e.target.value)} className={inputClass}><option value="">Select staff member</option>{staff.map(person => <option key={person.id} value={person.id}>{person.full_name}{person.email ? ` · ${person.email}` : ''}</option>)}</select></Field><Field label="Is the tool expected to return? *"><select required value={form.return_expected} onChange={e => setForm(current => ({ ...current, return_expected: e.target.value, expected_return_date: e.target.value === 'no' ? '' : current.expected_return_date }))} className={inputClass}><option value="">Select an option</option><option value="yes">Yes</option><option value="no">No</option></select></Field>{form.return_expected === 'yes' && <Field label="Expected return date *"><input required type="date" value={form.expected_return_date} onChange={e => setValue('expected_return_date', e.target.value)} className={inputClass}/></Field>}<Field label="Current location / job"><input value={form.location} onChange={e => setValue('location', e.target.value)} className={inputClass}/></Field><ConditionSelect value={form.condition} onChange={value => setValue('condition', value)} label="Condition when issued *"/></div><Field label="Notes"><textarea value={form.notes} onChange={e => setValue('notes', e.target.value)} rows={2} className={inputClass}/></Field></>}
          {action === 'return' && <><div className="rounded-lg bg-blue-50 p-3 text-sm text-blue-900">{selectedIssue?.outstanding} of {selectedIssue?.quantity} unit(s) remain outstanding with {selectedIssue?.issued_to}.</div><Field label="Quantity returned *"><input required type="number" min="1" max={selectedIssue?.outstanding} value={form.quantity} onChange={e => setValue('quantity', e.target.value)} className={inputClass}/></Field><ConditionSelect value={form.condition} onChange={value => setValue('condition', value)} label="Returned condition *"/><p className="-mt-2 text-xs text-gray-500">Good or fair equipment is assessed as serviceable and returns to stock. Damaged, faulty, or uninspected units stay quarantined until assessed.</p><Field label="Return location"><input value={form.location} onChange={e => setValue('location', e.target.value)} className={inputClass}/></Field><Field label="Notes"><textarea value={form.notes} onChange={e => setValue('notes', e.target.value)} rows={2} className={inputClass}/></Field></>}
          {action === 'assess' && <><Field label="Quantity assessed *"><input required type="number" min="1" max={selectedTool?.quantity_quarantined} value={form.quantity} onChange={e => setValue('quantity', e.target.value)} className={inputClass}/></Field><Field label="Assessment *"><select value={form.assessment} onChange={e => setValue('assessment', e.target.value)} className={inputClass}><option value="serviceable">Serviceable — make available</option><option value="damaged">Damaged — keep quarantined</option><option value="faulty">Faulty — keep quarantined</option></select></Field><Field label="Assessment notes"><textarea value={form.notes} onChange={e => setValue('notes', e.target.value)} rows={2} className={inputClass}/></Field></>}
          {action === 'adjust' && <><Field label="Available balance adjustment *"><input required type="number" step="1" value={form.quantity} onChange={e => setValue('quantity', e.target.value)} className={inputClass}/><span className="mt-1 block text-xs text-gray-500">Use a positive number to add available units or a negative number to remove them.</span></Field><Field label="Reason *"><textarea required value={form.reason} onChange={e => setValue('reason', e.target.value)} rows={3} className={inputClass}/></Field></>}
          {formError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{formError}</p>}
          {mutation.isError && !formError && <p role="alert" className="text-sm text-red-700">{mutation.error instanceof Error ? mutation.error.message : 'Unable to save movement.'}</p>}
          <div className="flex flex-wrap justify-end gap-2 border-t border-gray-100 pt-3"><button type="button" disabled={mutation.isPending || savingQueue} onClick={closeForm} className="rounded-lg border border-gray-200 px-4 py-2 text-sm text-gray-700">Cancel</button>{action === 'register' && <button type="submit" value="queue" disabled={savingQueue} className="rounded-lg border border-[#0B3C6D] px-4 py-2 text-sm text-[#0B3C6D]">Add Another Tool</button>}<button type="submit" disabled={mutation.isPending || savingQueue} className="inline-flex items-center gap-2 rounded-lg bg-[#0B3C6D] px-4 py-2 text-sm font-medium text-white disabled:opacity-60">{(mutation.isPending || savingQueue) && <Loader2 className="h-4 w-4 animate-spin"/>}{action === 'issue' ? 'Sign Out' : action === 'return' ? 'Sign In Return' : action === 'register' ? 'Sign In All Tools' : action === 'receive' ? 'Sign In Equipment' : action === 'assess' ? 'Save Assessment' : 'Record Adjustment'}</button></div>
        </form>
      </Modal>}

      {receipt && <ReceiptOverlay receipt={receipt} onClose={() => setReceipt(null)}/>}
    </div>
  );
}

const inputClass = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-800 focus:border-[#0B3C6D] focus:outline-none focus:ring-2 focus:ring-[#0B3C6D]/15';
function Field({ label, children }: { label: string; children: React.ReactNode }) { return <label className="block text-sm font-medium text-gray-700">{label}<span className="mt-1 block">{children}</span></label>; }
function ConditionSelect({ value, onChange, label }: { value: string; onChange: (value: string) => void; label: string }) { return <Field label={label}><select value={value} onChange={e => onChange(e.target.value)} className={inputClass}>{conditions.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></Field>; }
function Stat({ title, value, tone = 'gray' }: { title: string; value: number; tone?: string }) { const color = tone === 'green' ? 'text-green-700' : tone === 'blue' ? 'text-blue-700' : tone === 'orange' ? 'text-orange-700' : 'text-gray-900'; return <div className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm"><p className="text-xs font-medium text-gray-500">{title}</p><p className={`mt-1 text-2xl font-bold ${color}`}>{value}</p></div>; }

function modalTitle(action: Action, tool?: any, issue?: any) {
  if (action === 'register') return 'Receive third-party equipment';
  if (action === 'receive') return `Sign in equipment · ${tool?.name || ''}`;
  if (action === 'issue') return `Sign out equipment · ${tool?.name || ''}`;
  if (action === 'return') return `Sign in returned equipment · ${issue?.tool_name || ''}`;
  if (action === 'assess') return `Assess condition · ${tool?.name || ''}`;
  return `Adjust available stock · ${tool?.name || ''}`;
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-5" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}><div className="max-h-[94vh] w-full max-w-2xl overflow-y-auto rounded-xl bg-white shadow-xl"><div className="sticky top-0 z-10 flex items-center justify-between border-b border-gray-100 bg-white px-5 py-4"><h2 className="text-lg font-semibold text-gray-900">{title}</h2><button type="button" onClick={onClose} className="rounded-lg p-2 text-gray-500 hover:bg-gray-100" aria-label="Close"><X className="h-5 w-5"/></button></div><div className="p-5">{children}</div></div></div>;
}

function toReceiptRequest(movement: any) {
  const incoming = ['receive', 'return'].includes(movement.action);
  return {
    id: movement.id || movement._id?.toString() || `third-party-${Date.now()}`,
    movement_type: incoming ? 'incoming' : 'outgoing',
    quantity: Number(movement.quantity || 0),
    created_at: movement.created_at || new Date().toISOString(),
    status: 'completed',
    requester_name: movement.performed_by_name || 'Staff',
    requested_by: movement.performed_by_name || 'Staff',
    delivered_to: movement.issued_to || '',
    delivered_by: movement.performed_by_name || 'Staff',
    received_from: incoming ? (movement.action === 'return' ? movement.issued_to : movement.tool_owner) : '',
    received_by: movement.performed_by_name || 'Staff',
    location: movement.location || '',
    vehicle_no: '',
    notes: movement.notes || `${movement.action} · condition: ${conditionName(movement.condition)}`,
    items: [{ tool_id: movement.tool_id, tool_name: movement.tool_name || 'Third-party equipment', quantity: Number(movement.quantity || 0), size_thread: movement.size_thread || '', material: movement.material || '', material_no: movement.material_no || '', part_number: movement.part_number || '', work_order_numbers: movement.work_order_numbers || [] }],
  } as any;
}

function ReceiptOverlay({ receipt, onClose }: { receipt: any; onClose: () => void }) {
  return typeof document !== 'undefined' ? createPortal(<>
    <style>{`@page { margin: 10mm; size: A4 portrait; } @media print { body.third-party-receipt-printing > * { display:none !important; } body.third-party-receipt-printing .third-party-receipt-overlay { display:block !important; position:fixed !important; inset:0 !important; width:100% !important; height:100% !important; overflow:hidden !important; background:white !important; } body.third-party-receipt-printing .third-party-receipt-overlay .no-print { display:none !important; } body.third-party-receipt-printing .third-party-receipt-overlay .print-receipt { width:100% !important; max-width:none !important; margin:0 !important; } body.third-party-receipt-printing .third-party-receipt-overlay input { border:0 !important; background:transparent !important; box-shadow:none !important; } }`}</style>
    <div className="third-party-receipt-overlay fixed inset-0 z-[100] overflow-y-auto bg-black/60 p-3 sm:p-8"><div className="mx-auto max-w-3xl rounded-xl bg-white p-4 shadow-2xl sm:p-6"><div className="no-print mb-4 flex justify-end gap-2"><button type="button" onClick={onClose} className="rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-700">Close</button><button type="button" onClick={() => { document.body.classList.add('third-party-receipt-printing'); window.print(); document.body.classList.remove('third-party-receipt-printing'); }} className="inline-flex items-center gap-2 rounded-lg bg-[#0B3C6D] px-4 py-2 text-sm font-medium text-white"><Printer className="h-4 w-4"/>Print</button></div><PrintReceipt key={receipt.id} request={receipt}/></div></div>
  </>, document.body) : null;
}

function formatAddedDate(value?: string | Date) {
  if (!value) return 'Not recorded';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Not recorded' : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' });
}
