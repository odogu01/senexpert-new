'use client';

import { useState, useEffect } from 'react';
import type { ToolRequest, Tool } from '@/lib/database.types';

interface PrintReceiptProps {
  request?: ToolRequest;
  tool?: Tool; // For direct tool additions (no request)
}

const COMPANY_DETAILS = [
  'KM 17, Aba/Port Harcourt Expressway beside Ferotex Const. Co Ltd',
  'Portharcourt, Rivers State',
  'Email: senexpertglobal@gmail.com',
  'website: www.senexpertglobal.com',
];

export default function PrintReceipt({ request, tool }: PrintReceiptProps) {
  // Determine if this is from a request or a direct tool
  const isTool = !!tool;
  const req = request as unknown as Record<string, string> | undefined;

  // ── Build table rows ──
  const toolRows: { sn: number; description: string; quantity: number; remark: string }[] = [];

  // Helper to check if a value is meaningful (not null, undefined, empty string, or "N/A")
  const isValidValue = (v: string | undefined | null): boolean => {
    if (!v) return false;
    const trimmed = String(v).trim();
    return trimmed !== '' && trimmed !== 'N/A' && trimmed !== 'n/a';
  };

  const formatItemDescription = (item: {
    name?: string;
    size_thread?: string;
    material?: string;
    material_no?: string;
    part_number?: string;
    work_order_number?: string;
    work_order_numbers?: string[];
  }) => {
    const name = isValidValue(item.name) ? item.name!.trim() : '';
    const details = [item.size_thread, item.material].filter(isValidValue).map(value => value!.trim()).join(', ');
    const description = [name, details].filter(Boolean).join('; ') || 'N/A';
    const workOrders = (item.work_order_numbers || (item.work_order_number ? [item.work_order_number] : []))
      .filter(isValidValue);
    const identifiers = [
      isValidValue(item.part_number) ? `Part No:${item.part_number!.trim()}` : null,
      isValidValue(item.material_no) ? `Mat No:${item.material_no!.trim()}` : null,
      workOrders.length ? `WO:${workOrders.join(', ')}` : null,
    ].filter(Boolean);

    return identifiers.length ? `${description},\n(${identifiers.join(', ')})` : description;
  };

  if (isTool && tool) {
    // Direct tool addition — single row
    toolRows.push({ sn: 1, description: formatItemDescription({
      name: tool.name,
      size_thread: tool.size_thread,
      material: tool.material,
      material_no: tool.material_no,
      part_number: tool.part_number,
      work_order_number: tool.work_order_number,
      work_order_numbers: tool.work_order_numbers,
    }), quantity: tool.quantity, remark: tool.description || '-' });
  } else if (request) {
    const items = (request as any).items as Array<{
      tool_name?: string; size_thread?: string; material?: string; model?: string;
      quantity: number; work_order_number?: string; work_order_numbers?: string[]; material_no?: string; part_number?: string;
    }> | undefined;

    const notes = request.notes || '-';
    if (items && items.length > 0) {
      items.forEach((item, i) => {
        toolRows.push({ sn: i + 1, description: formatItemDescription({
          name: item.tool_name,
          size_thread: item.size_thread,
          material: item.material,
          material_no: item.material_no,
          part_number: item.part_number,
          work_order_number: item.work_order_number,
          work_order_numbers: item.work_order_numbers,
        }), quantity: item.quantity, remark: notes });
      });
    } else if (request.tool_name) {
      const desc = formatItemDescription({
        name: request.tool_name,
        size_thread: req?.size_thread || request.tool?.size_thread,
        material: req?.material || request.tool?.material,
        material_no: req?.material_no || request.tool?.material_no,
        part_number: req?.part_number || request.tool?.part_number,
        work_order_number: req?.work_order_number || request.tool?.work_order_number,
        work_order_numbers: request.tool?.work_order_numbers,
      });
      toolRows.push({ sn: 1, description: desc || 'N/A', quantity: request.quantity, remark: notes });
    }
  }

  const today = new Date().toLocaleDateString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric',
  });

  // Transaction date (from created_at of the tool/request)
  const txDate = (() => {
    const raw = isTool ? tool?.created_at : request?.created_at;
    if (!raw) return today;
    const d = new Date(raw);
    if (isNaN(d.getTime())) return today;
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  })();
  const txDateInput = (() => {
    const raw = isTool ? tool?.created_at : request?.created_at;
    const date = raw ? new Date(raw) : new Date();
    if (isNaN(date.getTime())) return new Date().toLocaleDateString('en-CA');
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  })();

  // ── Party info ──
  const isOutgoing = isTool ? false : request?.movement_type === 'outgoing';
  const partyLabel = isOutgoing ? 'To' : 'From';
  const partyName = isOutgoing
    ? (req?.delivered_to || '-')
    : isTool
      ? (tool?.received_from || '-')
      : (req?.received_from || '-');

  // ── Persist editable fields per transaction ──
  const txId = (isTool ? tool?.id : request?.id) || 'new';
  const storageKey = (field: string) => `print_receipt_${field}_${txId}`;
  const ls = (key: string, def: string) => typeof window !== 'undefined' ? (localStorage.getItem(key) ?? def) : def;
  const defaultDeliveredBy = isTool ? (tool?.received_from || '') : (req?.delivered_by || '');
  const defaultDeliveredTo = isOutgoing ? (req?.delivered_to || '') : '';

  const [deliveredBy, setDeliveredBy] = useState(ls(storageKey('delivered_by'), defaultDeliveredBy));
  const [deliveredTo, setDeliveredTo] = useState(ls(storageKey('delivered_to'), defaultDeliveredTo));
  const [receiptDate, setReceiptDate] = useState(ls(storageKey('date'), txDateInput));
  const [receivedBy, setReceivedBy] = useState(ls(storageKey('received_by'), req?.received_by || ''));
  const [poNo, setPoNo] = useState(ls(storageKey('po_no'), ''));
  const [contractNo, setContractNo] = useState(ls(storageKey('contract_no'), ''));
  const initialRemark = isTool ? (tool?.description || '-') : (request?.notes || '-');
  const [remark, setRemark] = useState(ls(storageKey('remark'), initialRemark));

  // Persist to localStorage whenever values change
  useEffect(() => { localStorage.setItem(storageKey('delivered_by'), deliveredBy); }, [deliveredBy, txId]);
  useEffect(() => { localStorage.setItem(storageKey('delivered_to'), deliveredTo); }, [deliveredTo, txId]);
  useEffect(() => { localStorage.setItem(storageKey('date'), receiptDate); }, [receiptDate, txId]);
  useEffect(() => { localStorage.setItem(storageKey('received_by'), receivedBy); }, [receivedBy, txId]);
  useEffect(() => { localStorage.setItem(storageKey('po_no'), poNo); }, [poNo, txId]);
  useEffect(() => { localStorage.setItem(storageKey('contract_no'), contractNo); }, [contractNo, txId]);
  useEffect(() => { localStorage.setItem(storageKey('remark'), remark); }, [remark, txId]);

  return (
    <>
    <div className="print-receipt max-w-2xl mx-auto text-xs leading-tight">
      <div className="receipt-content">
      {/* Company Header */}
      <div className="text-center border-b border-gray-300 pb-0.5 mb-0.5">
        <img src="/title-logo.png" alt="SenExpert Global" className="w-24 h-auto mx-auto mb-2" />
        <h1 className="text-2xl font-bold text-gray-900 mb-4">SenExpert Global Energies</h1>
      </div>

      {/* Ref + Po No + Contract No + Company Details */}
      <div className="flex justify-between items-start mb-0.5">
        <div className="space-y-px">
          <div>
            <span className="font-semibold text-gray-700">Ref: </span>
            <span className="text-gray-900 font-medium">#{(isTool ? (tool?.id || '') : (request?.id || '')).toString().slice(0, 8) || 'N/A'}</span>
          </div>
          <div className="flex items-center gap-1">
            <span className="font-semibold text-gray-700 text-[10px]">Po No:</span>
            <input
              type="text"
              value={poNo}
              onChange={e => setPoNo(e.target.value)}
              placeholder="_________________"
              aria-label="PO number"
              className="flex-1 border-0 text-xs text-gray-900 bg-transparent print:hidden"
            />
            <span className="hidden print:inline text-xs text-gray-900 font-medium">{poNo || '_________________'}</span>
          </div>
          <div className="flex items-center gap-1">
            <span className="font-semibold text-gray-700 text-[10px]">Contract No:</span>
            {contractNo.trim() ? (
              <span className="text-xs text-gray-900 font-medium">{contractNo}</span>
            ) : (
              <input
                type="text"
                value={contractNo}
                onChange={e => setContractNo(e.target.value)}
                placeholder="_________________"
                className="flex-1 border-0 text-xs text-gray-900 bg-transparent"
              />
            )}
          </div>
        </div>
        <div className="text-right text-xs text-gray-600 leading-tight max-w-[260px]">
          {COMPANY_DETAILS.map((line, i) => (
            <p key={i} className="break-words">{line}</p>
          ))}
        </div>
      </div>

      {/* To/From */}
      <div className="mb-0.5 flex flex-wrap items-start gap-x-1">
        <span className="shrink-0 font-semibold text-gray-700">{partyLabel}: </span>
        {isOutgoing ? <>
          <input type="text" value={deliveredTo} onChange={event => setDeliveredTo(event.target.value)} placeholder="Enter recipient" aria-label="Delivered to" className="w-full min-w-0 max-w-[70%] border-0 bg-transparent p-0 text-xs font-medium text-gray-900 focus:outline-none focus:ring-1 focus:ring-[#0B3C6D] print:hidden" />
          <span className="hidden print:inline-block max-w-[70%] whitespace-normal break-words [overflow-wrap:anywhere] text-gray-900 font-medium">{deliveredTo || '-'}</span>
        </> : <span className="text-gray-900 font-medium">{partyName}</span>}
      </div>

      {/* DELIVERY MEMO */}
      <div className="text-center font-bold text-xs text-gray-800 mb-0.5 uppercase tracking-wide">Delivery Memo / Waybill</div>

      {/* Tools Table */}
      <table className="w-full border-collapse border border-gray-300">
        <thead>
          <tr className="bg-[#0B3C6D] text-white">
            <th className="px-1.5 py-1 text-left text-[10px] font-semibold uppercase w-10 border border-gray-300">S/N</th>
            <th className="px-1.5 py-1 text-left text-[10px] font-semibold uppercase border border-gray-300">Description of Item</th>
            <th className="px-1.5 py-1 text-center text-[10px] font-semibold uppercase w-14 border border-gray-300">Qty</th>
            <th className="px-1.5 py-1 text-left text-[10px] font-semibold uppercase border border-gray-300">Remark</th>
          </tr>
        </thead>
        <tbody>
          {toolRows.map(row => (
            <tr key={row.sn} className="even:bg-gray-50">
              <td className="px-1.5 py-0.5 text-gray-900 font-medium border border-gray-300">{row.sn}</td>
              <td className="px-1.5 py-0.5 text-gray-800 border border-gray-300 whitespace-pre-line">{row.description}</td>
              <td className="px-1.5 py-0.5 text-center text-gray-900 font-medium border border-gray-300">{row.quantity}</td>
              <td className="px-1.5 py-0.5 text-gray-600 text-[10px] border border-gray-300">
                <input
                  type="text"
                  value={remark}
                  onChange={event => setRemark(event.target.value)}
                  aria-label={`Remark for item ${row.sn}`}
                  className="w-full border-0 bg-transparent p-0 text-[10px] text-gray-600 focus:outline-none focus:ring-1 focus:ring-[#0B3C6D] print:focus:ring-0"
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>

      {/* Signature Section */}
      <div className="signature-section border-t border-gray-300 pt-2">
        {isOutgoing ? (
          <div className="grid grid-cols-2 gap-x-6">
            <div className="space-y-2">
              <div className="flex items-center gap-1"><span className="text-[10px] font-semibold text-gray-600 uppercase whitespace-nowrap">Delivered By:</span><input type="text" value={deliveredBy} onChange={event => setDeliveredBy(event.target.value)} placeholder="Enter name" aria-label="Delivered by" className="min-w-0 flex-1 border-0 bg-transparent p-0 text-xs text-gray-900 focus:outline-none focus:ring-1 focus:ring-[#0B3C6D] print:hidden" /><span className="hidden print:inline text-gray-900 text-xs">{deliveredBy || '-'}</span></div>
              <div className="flex items-center gap-1"><span className="text-[10px] font-semibold text-gray-600 uppercase whitespace-nowrap">Vehicle No:</span><span className="text-gray-900 text-xs">{isTool ? (tool?.vehicle_number || '-') : (req?.vehicle_no || '-')}</span></div>
              <div className="flex items-center gap-1"><span className="text-[10px] font-semibold text-gray-600 uppercase whitespace-nowrap">Date / Signature:</span><input type="date" value={receiptDate} onChange={event => setReceiptDate(event.target.value)} aria-label="Receipt date" className="min-w-0 border-0 bg-transparent p-0 text-xs text-gray-900 focus:outline-none focus:ring-1 focus:ring-[#0B3C6D] print:hidden" /><span className="hidden print:inline text-gray-900 text-xs whitespace-nowrap">{receiptDate ? new Date(`${receiptDate}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : txDate}</span><span className="ml-1 h-4 flex-1 border-b border-gray-500" aria-hidden="true" /></div>
            </div>
            <div className="space-y-2">
              <div className="flex items-center gap-1"><span className="text-[10px] font-semibold text-gray-600 uppercase whitespace-nowrap">Received By:</span>{receivedBy.trim() ? <span className="text-xs text-gray-900 font-medium">{receivedBy}</span> : <input type="text" value={receivedBy} onChange={e => setReceivedBy(e.target.value)} placeholder="_________________________" className="flex-1 border-0 text-xs text-gray-900 bg-transparent" />}</div>
              <div className="flex items-center gap-1"><span className="text-[10px] font-semibold text-gray-600 uppercase whitespace-nowrap">Signature:</span><span className="text-gray-900 text-[10px]">_________________________</span></div>
              <div className="flex items-center gap-1"><span className="text-[10px] font-semibold text-gray-600 uppercase whitespace-nowrap">Date:</span><span className="text-gray-900 text-[10px]">_________________________</span></div>
            </div>
            <div className="col-span-2 mt-1 text-center text-[10px] text-gray-400">Requested By: {isTool ? (tool?.received_by || '-') : (req?.requester_name || req?.requested_by || '-')}</div>
          </div>
        ) : (
          <div className="space-y-px">
            <div className="grid grid-cols-2 gap-x-6">
              <div className="flex items-center gap-1"><span className="text-[10px] font-semibold text-gray-600 uppercase whitespace-nowrap">Requested By:</span><span className="text-gray-900 text-xs">{isTool ? (tool?.received_by || '-') : (req?.requester_name || req?.requested_by || '-')}</span></div>
              <div className="flex items-center gap-1"><span className="text-[10px] font-semibold text-gray-600 uppercase whitespace-nowrap">Received By:</span>{receivedBy.trim() ? <span className="text-xs text-gray-900 font-medium">{receivedBy}</span> : <input type="text" value={receivedBy} onChange={e => setReceivedBy(e.target.value)} placeholder="_________________________" className="flex-1 border-0 text-xs text-gray-900 bg-transparent" />}</div>
            </div>
            <div className="grid grid-cols-2 gap-x-6">
              <div className="flex items-center gap-1"><span className="text-[10px] font-semibold text-gray-600 uppercase whitespace-nowrap">Received from:</span><span className="text-gray-900 text-xs">{isTool ? (tool?.received_from || '-') : (req?.received_from || req?.delivered_by || '-')}</span></div>
              <div className="flex flex-col gap-0.5"><div className="flex items-center gap-1"><span className="text-[10px] font-semibold text-gray-600 uppercase whitespace-nowrap">Vehicle No:</span><span className="text-gray-900 text-xs">{isTool ? (tool?.vehicle_number || '-') : (req?.vehicle_no || '-')}</span></div><div className="flex items-center gap-1"><span className="text-[10px] font-semibold text-gray-600 uppercase whitespace-nowrap">Date:</span><input type="date" value={receiptDate} onChange={event => setReceiptDate(event.target.value)} aria-label="Receipt date" className="min-w-0 border-0 bg-transparent p-0 text-xs text-gray-900 focus:outline-none focus:ring-1 focus:ring-[#0B3C6D] print:hidden" /><span className="hidden print:inline text-gray-900 text-xs">{receiptDate ? new Date(`${receiptDate}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : txDate}</span></div></div>
            </div>
            <div className="grid grid-cols-2 gap-x-6 mt-0.5 pt-0.5 border-t border-gray-200"><div><span className="text-[10px] font-semibold text-gray-600 uppercase">Date / Signature: </span><span className="text-gray-900 text-[10px]">_________________________________</span></div><div><span className="text-[10px] font-semibold text-gray-600 uppercase">Date / Signature: </span><span className="text-gray-900 text-[10px]">_________________________________</span></div></div>
          </div>
        )}
      </div>
    </div>

    {/* REJECTED watermark */}
    {request?.status === 'rejected' && (
      <div className="fixed inset-0 pointer-events-none z-50 flex items-center justify-center" style={{ transform: 'rotate(-30deg)' }}>
        <span className="text-[120px] font-bold text-red-600/20 select-none">REJECTED</span>
      </div>
    )}
    </>);
}
