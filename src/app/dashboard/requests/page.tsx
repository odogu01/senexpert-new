'use client';

import { useState, useMemo, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { motion, AnimatePresence } from 'framer-motion';
import { Plus, X, Clock, AlertTriangle, Package, Printer } from 'lucide-react';
import { useToolRequests, useCreateToolRequest, useTools, useProfile } from '@/hooks/api';
import { getAuthHeaders } from '@/lib/query';
import StatusBadge from '@/components/dashboard/StatusBadge';
import PaginationBar from '@/components/dashboard/PaginationBar';
import PrintModal from '@/components/dashboard/PrintModal';
import PrintReceipt from '@/components/dashboard/PrintReceipt';
import type { ToolRequest, Tool } from '@/lib/database.types';

export default function RequestsPage() {
  const [requestYear, setRequestYear] = useState<number>();
  const { data: requests = [] } = useToolRequests(requestYear ? { year: String(requestYear) } : undefined);
  const { data: annualYears } = useQuery({ queryKey: ['inventory-years'], queryFn: async () => {
    const response = await fetch('/api/annual-inventory', { headers: getAuthHeaders() });
    const json = await response.json();
    if (!json.success) throw new Error('Unable to load years');
    return json.data as { active: number; years: Array<{ year: number; status: string }> };
  }, enabled: typeof window !== 'undefined' && !!localStorage.getItem('senexpert_token') });
  const { data: tools = [] } = useTools();
  const { data: profile } = useProfile();

  const [printRequestId, setPrintRequestId] = useState<string | null>(null);

  const { mutateAsync: createRequest } = useCreateToolRequest();

  const userRole = profile?.role ?? null;
  // Show New Request button immediately if a token exists (optimistic), then
  // respect role once profile loads. Most roles can create requests anyway.
  const hasToken = typeof window !== 'undefined' && !!localStorage.getItem('senexpert_token');
  const canCreateRequest = !profile
    ? hasToken
    : (userRole === 'super_admin' || userRole === 'admin' || userRole === 'operator' || userRole === 'dev');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [showModal, setShowModal] = useState(false);
  const [printTool, setPrintTool] = useState<Tool | null>(null);
  const itemsPerPage = 10;
  const [incomingPage, setIncomingPage] = useState(1);
  const [outgoingPage, setOutgoingPage] = useState(1);

  // ── Receiving history: recently added tools ──
  const { data: receivedTools = [] } = useQuery({
    queryKey: ['tools', 'receiving-history', 'recent-50'],
    queryFn: async () => {
      const params = new URLSearchParams({ limit: '50', sort: '-created_at' });
      const res = await fetch(`/api/tools?${params}`, { headers: getAuthHeaders() });
      const json = await res.json();
      if (!json.success) throw new Error(json.error?.message || 'Failed to fetch receiving history');
      return (json.data ?? []) as Tool[];
    },
    enabled: typeof window !== 'undefined' && !!localStorage.getItem('senexpert_token'),
    staleTime: 5 * 60 * 1000,
  });

  // ── Merge incoming requests + receiving history ──
  type IncomingItem = {
    id: string;
    type: 'request' | 'receipt';
    status: string;
    tool_name?: string;
    location?: string;
    quantity: number;
    notes?: string;
    created_at: Date;
    request?: ToolRequest;
    tool?: Tool;
  };

  const incomingItems: IncomingItem[] = useMemo(() => {
    const items: IncomingItem[] = [];

    // Incoming tool requests (including receipt requests with new_tool_data)
    for (const req of requests.filter(r => r.movement_type === 'incoming')) {
      items.push({
        id: req.id,
        type: req.new_tool_data || req.return_of_request_id ? 'receipt' : 'request',
        status: req.status,
        tool_name: req.new_tool_data
          ? (req.new_tool_data as Record<string, unknown>).name as string || 'New Tool'
          : req.tool_name || 'N/A',
        location: req.location || (req.new_tool_data
          ? (req.new_tool_data as Record<string, unknown>).location as string || ''
          : ''),
        quantity: req.quantity || 1,
        notes: req.new_tool_data ? 'New tool receipt' : req.notes,
        created_at: req.created_at,
        request: req,
      });
    }

    // Receiving history (already-added tools shown as added)
    for (const tool of receivedTools) {
      items.push({
        id: `tool-${tool.id}`,
        type: 'receipt',
        status: 'added',
        tool_name: tool.name,
        location: tool.location,
        quantity: tool.quantity,
        notes: `Received from: ${tool.received_from || 'N/A'}`,
        created_at: tool.created_at,
        tool,
      });
    }

    // Sort: pending first, then by created_at descending
    items.sort((a, b) => {
      const aPending = a.status === 'pending' ? 0 : 1;
      const bPending = b.status === 'pending' ? 0 : 1;
      if (aPending !== bPending) return aPending - bPending;
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });
    return items;
  }, [requests, receivedTools]);

  const filteredIncoming = incomingItems.filter(item =>
    statusFilter === 'all' || item.status === statusFilter
  );

  const [formData, setFormData] = useState({
    toolId: '',
    toolName: '',
    sizeThread: '',
    material: '',
    model: '',
    quantity: '1',
    movementType: 'outgoing' as 'incoming' | 'outgoing',
    transactionType: 'rented' as 'sold' | 'rented' | 'showcase',
    location: '',
    notes: '',
    vehicleNo: '',
    deliveredTo: '',
    deliveredBy: '',
    receivedBy: '',
    receivedFrom: '',
    jobName: '',
  });
  const [maxQuantity, setMaxQuantity] = useState<number | null>(null);
  const [quantityError, setQuantityError] = useState<string | null>(null);

  // ── Multi-tool cart (outgoing only) ──
  interface CartEntry {
    key: string;
    toolId: string;
    toolName: string;
    sizeThread: string;
    material: string;
    model: string;
    materialNo: string;
    partNumber: string;
    category: string;
    location: string;
    selectedWorkOrderNumbers: string[];
    availableWorkOrderNumbers?: string[];
    quantity: string;
    maxQuantity: number | null;
  }
  const noToolAttribute = '__none__';
  const cartToolAttributes = [
    { key: 'sizeThread', toolKey: 'size_thread' },
    { key: 'material', toolKey: 'material' },
    { key: 'model', toolKey: 'model' },
    { key: 'materialNo', toolKey: 'material_no' },
    { key: 'partNumber', toolKey: 'part_number' },
    { key: 'category', toolKey: 'category' },
    { key: 'location', toolKey: 'location' },
  ] as const;
  const getCartToolCandidates = (item: CartEntry, throughAttribute?: typeof cartToolAttributes[number]['key']) => {
    const stopAt = throughAttribute
      ? cartToolAttributes.findIndex(attribute => attribute.key === throughAttribute)
      : cartToolAttributes.length;
    return tools.filter(tool => {
      if (tool.name !== item.toolName) return false;
      return cartToolAttributes.slice(0, stopAt).every(attribute => {
        const selected = item[attribute.key];
        if (!selected) return true;
        const toolValue = String(tool[attribute.toolKey] ?? '');
        return selected === noToolAttribute ? toolValue === '' : toolValue === selected;
      });
    });
  };
  const hasCompleteCartToolSelection = (item: CartEntry) =>
    !!item.toolName && cartToolAttributes.every(attribute => !!item[attribute.key]);
  const getCartTool = (item: CartEntry) => {
    if (!hasCompleteCartToolSelection(item)) return undefined;
    return getCartToolCandidates(item).find(tool =>
      (tool.size_thread || '') === (item.sizeThread === noToolAttribute ? '' : item.sizeThread) &&
      (tool.material || '') === (item.material === noToolAttribute ? '' : item.material) &&
      (tool.model || '') === (item.model === noToolAttribute ? '' : item.model) &&
      (tool.material_no || '') === (item.materialNo === noToolAttribute ? '' : item.materialNo) &&
      (tool.part_number || '') === (item.partNumber === noToolAttribute ? '' : item.partNumber)
    );
  };
  const [cartItems, setCartItems] = useState<CartEntry[]>([]);
  const [returnSourceId, setReturnSourceId] = useState('');
  const [returnItems, setReturnItems] = useState<CartEntry[]>([]);
  let cartKeyCounter = useRef(0);
  const draftStorageKey = profile?.id ? `senexpert_tool_request_draft_${profile.id}` : null;
  const [draftReadyFor, setDraftReadyFor] = useState<string | null>(null);

  // Keep an account-specific draft so leaving this page (or closing the modal)
  // does not lose a long request. Restore only after the signed-in profile is known.
  useEffect(() => {
    if (!draftStorageKey || draftReadyFor === draftStorageKey) return;
    try {
      const rawDraft = localStorage.getItem(draftStorageKey);
      if (!rawDraft) {
        setDraftReadyFor(draftStorageKey);
        return;
      }
      const draft = JSON.parse(rawDraft) as {
        formData?: typeof formData;
        cartItems?: CartEntry[];
        returnSourceId?: string;
        returnItems?: CartEntry[];
      };
      if (draft.formData) setFormData(current => ({ ...current, ...draft.formData }));
      if (Array.isArray(draft.cartItems)) {
        setCartItems(draft.cartItems);
        cartKeyCounter.current = draft.cartItems.reduce((max, item) => {
          const numericSuffix = Number(item.key.replace(/^cart-/, ''));
          return Number.isFinite(numericSuffix) ? Math.max(max, numericSuffix) : max;
        }, 0);
      }
      if (typeof draft.returnSourceId === 'string') setReturnSourceId(draft.returnSourceId);
      if (Array.isArray(draft.returnItems)) setReturnItems(draft.returnItems);
      setShowModal(true);
      setDraftReadyFor(draftStorageKey);
    } catch (error) {
      console.warn('Unable to restore tool request draft:', error);
      localStorage.removeItem(draftStorageKey);
      setDraftReadyFor(draftStorageKey);
    }
  }, [draftStorageKey, draftReadyFor]);

  useEffect(() => {
    if (!draftStorageKey || draftReadyFor !== draftStorageKey) return;
    const hasFormDetails = Object.entries(formData).some(([key, value]) => {
      const defaults: Record<string, string> = { movementType: 'outgoing', transactionType: 'rented', quantity: '1' };
      return value !== (defaults[key] ?? '');
    });
    if (!hasFormDetails && !cartItems.length && !returnSourceId && !returnItems.length) {
      localStorage.removeItem(draftStorageKey);
      return;
    }
    try {
      localStorage.setItem(draftStorageKey, JSON.stringify({ formData, cartItems, returnSourceId, returnItems }));
    } catch (error) {
      console.warn('Unable to save tool request draft:', error);
    }
  }, [draftStorageKey, draftReadyFor, formData, cartItems, returnSourceId, returnItems]);

  const addCartItem = () => {
    cartKeyCounter.current++;
    setCartItems(prev => [...prev, {
      key: `cart-${cartKeyCounter.current}`,
      toolId: '',
      toolName: '',
      sizeThread: '',
      material: '',
      model: '',
      materialNo: '',
      partNumber: '',
      category: '',
      location: '',
      selectedWorkOrderNumbers: [],
      quantity: '1',
      maxQuantity: null,
    }]);
  };

  const updateCartItem = (key: string, updates: Partial<CartEntry>) => {
    setCartItems(prev => prev.map(item => item.key === key ? { ...item, ...updates } : item));
  };

  const updateCartAttribute = (item: CartEntry, key: typeof cartToolAttributes[number]['key'], value: string) => {
    const index = cartToolAttributes.findIndex(attribute => attribute.key === key);
    const resetAttributes = Object.fromEntries(
      cartToolAttributes.slice(index + 1).map(attribute => [attribute.key, ''])
    ) as Partial<CartEntry>;
    const nextItem = { ...item, [key]: value, ...resetAttributes, toolId: '', quantity: '1', maxQuantity: null };
    const matchedTool = index === cartToolAttributes.length - 1 ? getCartTool(nextItem) : undefined;
    updateCartItem(item.key, {
      ...nextItem,
      toolId: matchedTool?.id || '',
      maxQuantity: matchedTool?.quantity ?? null,
    });
    setQuantityError(null);
  };

  const removeCartItem = (key: string) => {
    setCartItems(prev => prev.filter(item => item.key !== key));
  };

  // Resolve available quantity for a specific tool selection in a cart row
  const getCartToolQty = (item: CartEntry): number => {
    return getCartTool(item)?.quantity ?? 0;
  };

  // Filtered tools for cart rows (exclude rentals for outgoing)
  const outgoingTools = useMemo(() => tools, [tools]);

  const filteredOutgoing = (requests as ToolRequest[])
    .filter(req =>
      req.movement_type === 'outgoing' && (statusFilter === 'all' || req.status === statusFilter)
    )
    .sort((a, b) => {
      const aPending = a.status === 'pending' ? 0 : 1;
      const bPending = b.status === 'pending' ? 0 : 1;
      if (aPending !== bPending) return aPending - bPending;
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });

  const rentalReturnSources = useMemo(() => {
    const returnedBySource = new Map<string, Map<string, number>>();
    for (const request of requests) {
      if (request.movement_type !== 'incoming' || request.status === 'rejected' || !request.return_of_request_id) continue;
      const returned = returnedBySource.get(request.return_of_request_id) || new Map<string, number>();
      const returnedItems = request.items?.length
        ? request.items
        : request.tool_id ? [{ tool_id: request.tool_id, quantity: request.quantity }] : [];
      for (const item of returnedItems) returned.set(item.tool_id, (returned.get(item.tool_id) || 0) + item.quantity);
      returnedBySource.set(request.return_of_request_id, returned);
    }
    return requests.filter(request => {
      if (request.movement_type !== 'outgoing' || !['approved', 'completed'].includes(request.status)) return false;
      const dispatched = request.items?.length ? request.items : request.tool_id ? [{ tool_id: request.tool_id, tool_name: request.tool_name, quantity: request.quantity }] : [];
      const returned = returnedBySource.get(request.id);
      return dispatched.some(item => item.quantity > (returned?.get(item.tool_id) || 0));
    });
  }, [requests]);

  const selectReturnSource = (sourceId: string) => {
    setReturnSourceId(sourceId);
    const source = rentalReturnSources.find(request => request.id === sourceId);
    if (!source) { setReturnItems([]); return; }
    const previouslyReturned = new Map<string, number>();
    const returnedWorkOrders = new Map<string, Set<string>>();
    for (const request of requests) {
      if (request.return_of_request_id !== sourceId || request.status === 'rejected') continue;
      const items = request.items?.length ? request.items : request.tool_id ? [{ tool_id: request.tool_id, quantity: request.quantity }] : [];
      for (const item of items) {
        previouslyReturned.set(item.tool_id, (previouslyReturned.get(item.tool_id) || 0) + item.quantity);
        const returnedSet = returnedWorkOrders.get(item.tool_id) || new Set<string>();
        (item.work_order_numbers || (item.work_order_number ? [item.work_order_number] : [])).forEach(value => returnedSet.add(value));
        returnedWorkOrders.set(item.tool_id, returnedSet);
      }
    }
    const sourceItems = source.items?.length ? source.items : source.tool_id ? [{ tool_id: source.tool_id, tool_name: source.tool_name, quantity: source.quantity }] : [];
    setReturnItems(sourceItems.map((item, index) => ({
      key: `return-${index}-${item.tool_id}`, toolId: item.tool_id, toolName: item.tool_name || 'Tool',
      sizeThread: item.size_thread || '', material: item.material || '', model: item.model || '',
      materialNo: item.material_no || '', partNumber: item.part_number || '', selectedWorkOrderNumbers: [], availableWorkOrderNumbers: (item.work_order_numbers || (item.work_order_number ? [item.work_order_number] : [])).filter(value => !returnedWorkOrders.get(item.tool_id)?.has(value)),
      category: '', location: '',
      quantity: '0', maxQuantity: item.quantity - (previouslyReturned.get(item.tool_id) || 0),
    })).filter(item => (item.maxQuantity || 0) > 0));
  };

  const recordReturn = (request: ToolRequest) => {
    setFormData(current => ({ ...current, movementType: 'incoming', transactionType: 'rented', location: request.location || '', notes: '', vehicleNo: '', receivedBy: '', receivedFrom: request.delivered_to || '' }));
    setQuantityError(null);
    selectReturnSource(request.id);
    setShowModal(true);
  };

  // ── Pagination ──
  const totalIncomingPages = Math.max(1, Math.ceil(filteredIncoming.length / itemsPerPage));
  const totalOutgoingPages = Math.max(1, Math.ceil(filteredOutgoing.length / itemsPerPage));
  const displayIncoming = filteredIncoming.slice((incomingPage - 1) * itemsPerPage, incomingPage * itemsPerPage);
  const displayOutgoing = filteredOutgoing.slice((outgoingPage - 1) * itemsPerPage, outgoingPage * itemsPerPage);

  // Stats: items from tool_requests only (exclude receiving history dump)
  // Count requests in both directions, excluding the separate receiving history.
  const pendingCount = requests.filter(r => r.status === 'pending').length;
  const rejectedCount = requests.filter(r => r.status === 'rejected').length;
  // Approved Tools = count all approved requests across both incoming and outgoing
  const approvedToolsCount = requests.filter(r => r.status === 'approved').length;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    try {
      const requestData: Record<string, unknown> = {
        movement_type: formData.movementType,
        location: formData.location,
        notes: formData.notes || undefined,
      };

      if (formData.movementType === 'outgoing') {
        requestData.transaction_type = formData.transactionType;
        requestData.vehicle_no = formData.vehicleNo;

        requestData.delivered_to = formData.deliveredTo;
        requestData.delivered_by = formData.deliveredBy;

        // Multi-tool cart
        if (cartItems.length > 0) {
          // Validate all cart entries have a tool selected and valid quantity
          for (const item of cartItems) {
            if (!item.toolId) {
              setQuantityError(`Please complete the tool selection for "${item.toolName || 'a row'}"`);
              return;
            }
            const qty = parseInt(item.quantity);
            const avail = getCartToolQty(item);
            if (qty > avail) {
              setQuantityError(`"${item.toolName}" max available quantity is ${avail}. You requested ${qty}.`);
              return;
            }
            const selectedTool = getCartTool(item)!;
            const availableWorkOrders = selectedTool.work_order_numbers || (selectedTool.work_order_number ? [selectedTool.work_order_number] : []);
            const requiredWorkOrders = Math.min(qty, availableWorkOrders.length);
            if (item.selectedWorkOrderNumbers.length !== requiredWorkOrders || new Set(item.selectedWorkOrderNumbers).size !== item.selectedWorkOrderNumbers.length) {
              setQuantityError(`Select ${requiredWorkOrders} distinct work order number${requiredWorkOrders === 1 ? '' : 's'} for "${item.toolName}".`);
              return;
            }
          }

          requestData.items = cartItems.map(item => ({
            tool_id: item.toolId,
            tool_name: item.toolName,
            quantity: parseInt(item.quantity),
            size_thread: item.sizeThread && item.sizeThread !== noToolAttribute ? item.sizeThread : undefined,
            material: item.material && item.material !== noToolAttribute ? item.material : undefined,
            model: item.model && item.model !== noToolAttribute ? item.model : undefined,
            work_order_numbers: item.selectedWorkOrderNumbers,
            material_no: item.materialNo && item.materialNo !== noToolAttribute ? item.materialNo : undefined,
            part_number: item.partNumber && item.partNumber !== noToolAttribute ? item.partNumber : undefined,
            category: item.category && item.category !== noToolAttribute ? item.category : undefined,
            location: item.location && item.location !== noToolAttribute ? item.location : undefined,
          }));
          requestData.tool_id = cartItems[0].toolId;
          requestData.quantity = cartItems.reduce((sum, item) => sum + parseInt(item.quantity), 1);
        } else {
          // Single tool (backward compat)
          const parsedQuantity = parseInt(formData.quantity);
          if (maxQuantity !== null && parsedQuantity > maxQuantity) {
            setQuantityError(`Maximum available quantity is ${maxQuantity}. You requested ${parsedQuantity}.`);
            return;
          }
          requestData.tool_id = formData.toolId;
          requestData.quantity = parsedQuantity;
        }
      } else {
        // Incoming returns are selected from one approved rented dispatch.
        const itemsToReturn = returnItems.filter(item => parseInt(item.quantity) > 0);
        if (!returnSourceId || !itemsToReturn.length) {
          setQuantityError('Select an approved outgoing transaction and at least one tool to return.');
          return;
        }
        for (const item of itemsToReturn) {
          if (!item.maxQuantity || parseInt(item.quantity) > item.maxQuantity) {
            setQuantityError(`"${item.toolName}" has only ${item.maxQuantity || 0} outstanding for return.`);
            return;
          }
          const requiredWorkOrders = Math.min(parseInt(item.quantity), item.availableWorkOrderNumbers?.length || 0);
          if (item.selectedWorkOrderNumbers.length !== requiredWorkOrders) {
            setQuantityError(`Select ${requiredWorkOrders} work order number${requiredWorkOrders === 1 ? '' : 's'} to return for "${item.toolName}".`);
            return;
          }
        }
        requestData.return_of_request_id = returnSourceId;
        requestData.items = itemsToReturn.map(item => ({ tool_id: item.toolId, tool_name: item.toolName, quantity: parseInt(item.quantity), size_thread: item.sizeThread || undefined, material: item.material || undefined, model: item.model || undefined, work_order_numbers: item.selectedWorkOrderNumbers }));
        requestData.tool_id = itemsToReturn[0].toolId;
        requestData.quantity = itemsToReturn.reduce((sum, item) => sum + parseInt(item.quantity), 0);
        requestData.vehicle_no = formData.vehicleNo;
        requestData.received_by = formData.receivedBy;
        requestData.received_from = formData.receivedFrom;
        requestData.transaction_type = 'rented';
      }

      await createRequest(requestData);
      if (draftStorageKey) localStorage.removeItem(draftStorageKey);
      setMaxQuantity(null);
      setQuantityError(null);
      setCartItems([]);
      setReturnSourceId('');
      setReturnItems([]);
      setFormData({
        toolId: '', toolName: '', sizeThread: '', material: '', model: '', quantity: '1',
        movementType: 'outgoing', transactionType: 'rented', location: '', notes: '', vehicleNo: '',
        deliveredTo: '', deliveredBy: '', receivedBy: '', receivedFrom: '', jobName: '',
      });
      handleCloseModal();
    } catch (err) {
      console.error('Failed to submit request:', err);
    }
  };

  const handleCloseModal = () => {
    setShowModal(false);
  };

  return (
    <div className="space-y-4 lg:space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl lg:text-2xl font-bold text-gray-900">Tool Requests</h1>
          <p className="text-gray-500 mt-1 text-sm lg:text-base">Manage tool movement requests</p>
        </div>
        {canCreateRequest && (
          <button
            onClick={() => setShowModal(true)}
            className="flex items-center gap-2 px-3 lg:px-4 py-2 bg-[#0B3C6D] text-white rounded-lg hover:bg-[#0a325a] transition-colors text-sm lg:text-base"
          >
            <Plus className="w-4 h-4" />
            New Request
          </button>
        )}
      </div>

      {/* Stats Cards */}
      {annualYears && ['super_admin','admin','dev'].includes(profile?.role || '') && <div className="rounded-xl border bg-white p-4">
        <label className="text-sm font-medium">Transaction year <select className="ml-2 rounded-lg border px-3 py-2" value={requestYear || annualYears.active} onChange={e => { setRequestYear(Number(e.target.value)); setIncomingPage(1); setOutgoingPage(1); }}>{annualYears.years.map(y => <option key={y.year} value={y.year}>{y.year} · {y.status}</option>)}</select></label>
        {requestYear && requestYear !== annualYears.active && <span className="ml-3 text-xs text-amber-700">Historical transactions</span>}
      </div>}
      <div className="grid grid-cols-3 gap-4">
        <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-yellow-50 rounded-lg flex items-center justify-center">
              <Clock className="w-5 h-5 text-yellow-600" />
            </div>
            <div>
              <p className="text-2xl font-bold text-gray-800">{pendingCount}</p>
              <p className="text-xs text-gray-500">Pending</p>
            </div>
          </div>
        </div>
        <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-red-50 rounded-lg flex items-center justify-center">
              <AlertTriangle className="w-5 h-5 text-red-600" />
            </div>
            <div>
              <p className="text-2xl font-bold text-gray-800">{rejectedCount}</p>
              <p className="text-xs text-gray-500">Rejected</p>
            </div>
          </div>
        </div>
        <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-blue-50 rounded-lg flex items-center justify-center">
              <Package className="w-5 h-5 text-blue-600" />
            </div>
            <div>
              <p className="text-2xl font-bold text-gray-800">{approvedToolsCount}</p>
              <p className="text-xs text-gray-500">Approved Tools</p>
            </div>
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
        <div className="flex flex-wrap gap-3">
          <select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setIncomingPage(1); setOutgoingPage(1); }} className="px-4 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm">
            <option value="all">All Status</option>
            <option value="pending">Pending</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
            <option value="completed">Completed</option>
          </select>
        </div>
      </div>

      {/* Outgoing Requests Table */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="px-4 lg:px-6 py-4 border-b border-gray-200 bg-gray-50">
          <h2 className="text-lg font-semibold text-gray-900">Outgoing Requests</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-50 border-b border-gray-200 hidden lg:table-header-group">
              <tr>
                <th className="px-6 py-4 text-left text-xs font-semibold text-gray-500 uppercase">ID</th>
                <th className="px-6 py-4 text-left text-xs font-semibold text-gray-500 uppercase">Status</th>
                <th className="px-6 py-4 text-left text-xs font-semibold text-gray-500 uppercase">Tool</th>
                <th className="px-6 py-4 text-left text-xs font-semibold text-gray-500 uppercase">Location</th>
                <th className="px-6 py-4 text-left text-xs font-semibold text-gray-500 uppercase">Quantity</th>
                <th className="px-6 py-4 text-left text-xs font-semibold text-gray-500 uppercase">Vehicle No</th>
                <th className="px-6 py-4 text-left text-xs font-semibold text-gray-500 uppercase">Delivered By</th>
                <th className="px-6 py-4 text-left text-xs font-semibold text-gray-500 uppercase">Notes</th>
                <th className="px-6 py-4 text-left text-xs font-semibold text-gray-500 uppercase">Date</th>
                <th className="px-6 py-4 text-right text-xs font-semibold text-gray-500 uppercase">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filteredOutgoing.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-6 py-12 text-center text-gray-500">
                    <Package className="w-12 h-12 mx-auto mb-3 text-gray-300" />
                    <p>No outgoing requests found</p>
                  </td>
                </tr>
              ) : (
                displayOutgoing.map((request: ToolRequest) => (
                  <motion.tr key={request.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="hover:bg-gray-50">
                    <td className="px-4 lg:px-6 py-4 text-sm text-gray-600">#{request.id.slice(0, 8)}</td>
                    <td className="px-4 lg:px-6 py-4"><StatusBadge status={request.status} size="sm" /></td>
                    <td className="px-4 lg:px-6 py-4 text-sm text-gray-600">
                      {request.items && request.items.length > 1
                        ? <div className="flex flex-col gap-0.5">{request.items.map((item, i) => (
                            <span key={i}>{item.tool_name || 'N/A'}</span>
                          ))}</div>
                        : (request.tool_name || 'N/A')
                      }
                    </td>
                    <td className="px-4 lg:px-6 py-4 text-sm text-gray-600">{(request as unknown as Record<string, unknown>).location as string || '-'}</td>
                    <td className="px-4 lg:px-6 py-4 text-sm text-gray-600">
                      {request.items && request.items.length > 1
                        ? <div className="flex flex-col gap-0.5">{request.items.map((item, i) => (
                            <span key={i}>{item.quantity}</span>
                          ))}</div>
                        : request.quantity
                      }
                    </td>
                    <td className="px-4 lg:px-6 py-4 text-sm text-gray-600">{request.vehicle_no || '-'}</td>
                    <td className="px-4 lg:px-6 py-4 text-sm text-gray-600">{request.delivered_by || '-'}</td>
                    <td className="px-4 lg:px-6 py-4 text-sm text-gray-600 max-w-xs truncate">{request.notes || '-'}</td>
                    <td className="px-4 lg:px-6 py-4 text-sm text-gray-600">{new Date(request.created_at).toLocaleDateString()}</td>
                    <td className="px-4 lg:px-6 py-4 text-right">
                      <div className="flex items-center justify-end gap-2">
                        {canCreateRequest && rentalReturnSources.some(source => source.id === request.id) && (
                          <button type="button" onClick={() => recordReturn(request)} className="rounded-lg border border-[#0B3C6D] px-3 py-1.5 text-xs font-medium text-[#0B3C6D] hover:bg-blue-50">Record return</button>
                        )}
                        {request.status !== 'pending' && (
                          <button onClick={() => setPrintRequestId(request.id)} className="p-1 hover:bg-gray-100 rounded text-[#0B3C6D]">
                            <Printer className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </motion.tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {/* Outgoing Pagination */}
        {totalOutgoingPages > 1 && (
          <div className="px-6 py-3 border-t border-gray-200">
            <PaginationBar
              currentPage={outgoingPage}
              totalPages={totalOutgoingPages}
              onPageChange={setOutgoingPage}
            />
          </div>
        )}
      </div>

      {/* Incoming Requests & Receiving History */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="px-4 lg:px-6 py-4 border-b border-gray-200 bg-gray-50">
          <h2 className="text-lg font-semibold text-gray-900">Incoming & Receiving History</h2>
          <p className="text-sm text-gray-500">Incoming requests, receipt requests, and received tools</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-50 border-b border-gray-200 hidden lg:table-header-group">
              <tr>
                <th className="px-6 py-4 text-left text-xs font-semibold text-gray-500 uppercase">Type</th>
                <th className="px-6 py-4 text-left text-xs font-semibold text-gray-500 uppercase">Status</th>
                <th className="px-6 py-4 text-left text-xs font-semibold text-gray-500 uppercase">Tool</th>
                <th className="px-6 py-4 text-left text-xs font-semibold text-gray-500 uppercase">Location</th>
                <th className="px-6 py-4 text-left text-xs font-semibold text-gray-500 uppercase">Quantity</th>
                <th className="px-6 py-4 text-left text-xs font-semibold text-gray-500 uppercase">Notes</th>
                <th className="px-6 py-4 text-left text-xs font-semibold text-gray-500 uppercase">Date</th>
                <th className="px-6 py-4 text-right text-xs font-semibold text-gray-500 uppercase">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filteredIncoming.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-6 py-12 text-center text-gray-500">
                    <Package className="w-12 h-12 mx-auto mb-3 text-gray-300" />
                    <p>No incoming records found</p>
                  </td>
                </tr>
              ) : (
                displayIncoming.map((item: IncomingItem) => (
                  <motion.tr key={item.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="hover:bg-gray-50">
                    <td className="px-4 lg:px-6 py-4">
                      <span className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-full ${
                        item.type === 'receipt'
                          ? 'bg-purple-100 text-purple-700'
                          : 'bg-blue-100 text-blue-700'
                      }`}>
                        {item.type === 'receipt' ? 'Receipt' : 'Return'}
                      </span>
                    </td>
                    <td className="px-4 lg:px-6 py-4"><StatusBadge status={item.status as any} size="sm" /></td>
                    <td className="px-4 lg:px-6 py-4 text-sm text-gray-600">{item.tool_name || 'N/A'}</td>
                    <td className="px-4 lg:px-6 py-4 text-sm text-gray-600">{item.location || '-'}</td>
                    <td className="px-4 lg:px-6 py-4 text-sm text-gray-600">{item.quantity}</td>
                    <td className="px-4 lg:px-6 py-4 text-sm text-gray-600 max-w-xs truncate">{item.notes || '-'}</td>
                    <td className="px-4 lg:px-6 py-4 text-sm text-gray-600">{new Date(item.created_at).toLocaleDateString()}</td>
                    <td className="px-4 lg:px-6 py-4 text-right">
                      <div className="flex items-center justify-end gap-2">
                        {(item.request && item.request.status !== 'pending') && (
                          <button onClick={() => setPrintRequestId(item.request!.id)} className="p-1 hover:bg-gray-100 rounded text-[#0B3C6D]">
                            <Printer className="w-4 h-4" />
                          </button>
                        )}
                        {item.tool && (
                          <button
                            onClick={() => setPrintTool(item.tool!)}
                            className="p-1 hover:bg-gray-100 rounded text-[#0B3C6D]"
                            title="Print tool receipt"
                          >
                            <Printer className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </motion.tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {/* Incoming Pagination */}
        {totalIncomingPages > 1 && (
          <div className="px-6 py-3 border-t border-gray-200">
            <PaginationBar
              currentPage={incomingPage}
              totalPages={totalIncomingPages}
              onPageChange={setIncomingPage}
            />
          </div>
        )}
      </div>

      {/* New Request Modal */}
      <AnimatePresence>
        {showModal && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={handleCloseModal}>
            <motion.div initial={{ scale: 0.95 }} animate={{ scale: 1 }} className="bg-white rounded-xl shadow-xl w-full max-w-md flex flex-col max-h-[90vh]" onClick={e => e.stopPropagation()}>
              <div className="p-5 border-b border-gray-200 flex-shrink-0">
                <div className="flex items-center justify-between">
                  <h2 className="text-xl font-semibold text-gray-900">New Tool Request</h2>
                  <button onClick={handleCloseModal} className="p-2 hover:bg-gray-100 rounded-lg"><X className="w-5 h-5 text-gray-500" /></button>
                </div>
              </div>
              <form id="request-form" onSubmit={handleSubmit} className="p-5 space-y-3 overflow-y-auto flex-grow">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Movement Type</label>
                  <select value={formData.movementType} onChange={(e) => {
                    const newMovementType = e.target.value as 'incoming' | 'outgoing';
                    setMaxQuantity(null);
                    setQuantityError(null);
                    setFormData({ 
                      ...formData, 
                      movementType: newMovementType,
                      toolId: '',
                      toolName: '',
                      sizeThread: '',
                      material: '',
                      model: '',
                      quantity: '1',
                      transactionType: 'rented'
                    });
                  }} className="w-full px-4 py-2 border border-gray-300 rounded-lg" required>
                    <option value="outgoing">Outgoing</option>
                    <option value="incoming">Incoming</option>
                  </select>
                </div>
                {formData.movementType === 'outgoing' && (
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Transaction Type</label>
                    <select value={formData.transactionType} onChange={(e) => setFormData({ ...formData, transactionType: e.target.value as 'sold' | 'rented' | 'showcase' })} className="w-full px-4 py-2 border border-gray-300 rounded-lg" required>
                      <option value="sold">Sold</option>
                      <option value="rented">Rented</option>
                      <option value="showcase">Showcase</option>
                    </select>
                  </div>
                )}

                {formData.movementType === 'outgoing' ? (
                  <>
                    {/* Multi-tool cart */}
                    <div className="border border-gray-200 rounded-lg overflow-hidden">
                      <div className="bg-gray-50 px-4 py-3 border-b border-gray-200 flex items-center justify-between">
                        <span className="text-sm font-medium text-gray-700">Tools ({cartItems.length})</span>
                        <button type="button" onClick={addCartItem} className="text-xs flex items-center gap-1 px-3 py-1.5 bg-[#0B3C6D] text-white rounded-lg hover:bg-[#0a325a]">
                          <Plus className="w-3.5 h-3.5" /> Add Tool
                        </button>
                      </div>
                      {cartItems.length === 0 ? (
                        <div className="p-6 text-center text-gray-400 text-sm">
                          Click "Add Tool" to select tools for this request
                        </div>
                      ) : (
                        <div className="divide-y divide-gray-100 max-h-80 overflow-y-auto">
                          {cartItems.map((item, idx) => (
                            <div key={item.key} className="p-4 space-y-2">
                              <div className="flex items-center justify-between">
                                <span className="text-xs font-medium text-gray-500">Tool #{idx + 1}</span>
                                <button type="button" onClick={() => removeCartItem(item.key)} className="p-1 text-gray-400 hover:text-red-500 rounded">
                                  <X className="w-4 h-4" />
                                </button>
                              </div>
                              <div className="grid grid-cols-2 gap-2">
                                <div className="col-span-2">
                                  <label className="block text-xs text-gray-500 mb-1">Tool Name</label>
                                  <select
                                    value={item.toolName}
                                    onChange={(e) => {
                                      updateCartItem(item.key, {
                                        toolName: e.target.value,
                                        toolId: '',
                                        sizeThread: '',
                                        material: '',
                                        model: '',
                                        materialNo: '',
                                        partNumber: '',
                                        category: '',
                                        location: '',
                                        selectedWorkOrderNumbers: [],
                                        quantity: '1',
                                        maxQuantity: null,
                                      });
                                      setQuantityError(null);
                                    }}
                                    className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg"
                                    required
                                  >
                                    <option value="">Select tool...</option>
                                    {Array.from(new Set(tools.map(t => t.name))).map(name => (
                                      <option key={name} value={name}>{name}</option>
                                    ))}
                                  </select>
                                </div>
                                {cartToolAttributes.map((attribute, attributeIndex) => {
                                  const labels: Record<typeof attribute.key, string> = {
                                    sizeThread: 'Size/Thread',
                                    material: 'Material',
                                    model: 'Model',
                                    materialNo: 'Material No',
                                    partNumber: 'Part Number',
                                    category: 'Category',
                                    location: 'Location',
                                  };
                                  const candidates = getCartToolCandidates(item, attribute.key);
                                  const optionValues = Array.from(new Set(candidates.map(tool => String(tool[attribute.toolKey] ?? ''))));
                                  const previousAttribute = cartToolAttributes[attributeIndex - 1];
                                  const enabled = !!item.toolName && (!previousAttribute || !!item[previousAttribute.key]);
                                  return (
                                    <div key={attribute.key}>
                                      <label className="block text-xs text-gray-500 mb-1">{labels[attribute.key]}</label>
                                      <select
                                        value={item[attribute.key]}
                                        onChange={(e) => updateCartAttribute(item, attribute.key, e.target.value)}
                                        disabled={!enabled}
                                        required
                                        className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg disabled:bg-gray-50 disabled:text-gray-400"
                                      >
                                        <option value="">Select {labels[attribute.key]}...</option>
                                        {optionValues.map(value => (
                                          <option key={value || noToolAttribute} value={value || noToolAttribute}>
                                            {value || 'Not specified'}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                  );
                                })}
                                <div className="col-span-2">
                                  <label className="block text-xs text-gray-500 mb-1">
                                    Quantity{getCartTool(item) ? ` (Available: ${getCartToolQty(item)})` : ' (complete tool details first)'}
                                  </label>
                                  <input
                                    type="number"
                                    min="1"
                                    max={getCartTool(item)?.quantity ?? undefined}
                                    value={item.quantity}
                                    disabled={!getCartTool(item)}
                                    onChange={(e) => {
                                      const quantity = e.target.value;
                                      updateCartItem(item.key, { quantity, selectedWorkOrderNumbers: [] });
                                      const available = getCartToolQty(item);
                                      setQuantityError(Number(quantity) > available ? `Only ${available} available for this tool.` : null);
                                    }}
                                    className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg disabled:bg-gray-50 disabled:text-gray-400"
                                    required
                                  />
                                </div>
                                {getCartTool(item) && (() => {
                                  const selectedTool = getCartTool(item)!;
                                  const workOrders = Array.from(new Set(selectedTool.work_order_numbers || (selectedTool.work_order_number ? [selectedTool.work_order_number] : []))).filter(Boolean);
                                  const requiredCount = Math.min(Number(item.quantity) || 0, workOrders.length);
                                  return workOrders.length > 0 ? <div className="col-span-2">
                                    <label className="block text-xs text-gray-500 mb-1">Work orders ({requiredCount} required for this quantity; available: {workOrders.length})</label>
                                    <select multiple value={item.selectedWorkOrderNumbers} onChange={e => updateCartItem(item.key, { selectedWorkOrderNumbers: Array.from(e.target.selectedOptions, option => option.value) })} className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg min-h-24">
                                      {workOrders.map(workOrder => <option key={workOrder} value={workOrder}>{workOrder}</option>)}
                                    </select>
                                    <p className="mt-1 text-xs text-gray-500">Hold Ctrl (Windows) or Command (Mac) to select multiple work orders.</p>
                                  </div> : null;
                                })()}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                    {quantityError && <p className="text-sm text-red-600">{quantityError}</p>}
                    <div><label className="block text-sm font-medium text-gray-700 mb-1">Vehicle No</label><input type="text" value={formData.vehicleNo} onChange={(e) => setFormData({ ...formData, vehicleNo: e.target.value })} className="w-full px-4 py-2 border border-gray-300 rounded-lg" placeholder="Enter vehicle number" /></div>
                    <div><label className="block text-sm font-medium text-gray-700 mb-1">Delivered To</label><input type="text" value={formData.deliveredTo} onChange={(e) => setFormData({ ...formData, deliveredTo: e.target.value })} className="w-full px-4 py-2 border border-gray-300 rounded-lg" placeholder="Enter recipient location/company" /></div>
                    <div><label className="block text-sm font-medium text-gray-700 mb-1">Delivered By</label><input type="text" value={formData.deliveredBy} onChange={(e) => setFormData({ ...formData, deliveredBy: e.target.value })} className="w-full px-4 py-2 border border-gray-300 rounded-lg" placeholder="Enter deliverer's name" /></div>
                  </>
                ) : (
                  <>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">Outgoing Transaction</label>
                      <select value={returnSourceId} onChange={(e) => { setQuantityError(null); selectReturnSource(e.target.value); }} className="w-full px-4 py-2 border border-gray-300 rounded-lg" required>
                        <option value="">Select an approved outgoing transaction...</option>
                        {rentalReturnSources.map(request => (
                          <option key={request.id} value={request.id}>
                            {request.ref_number || `#${request.id.slice(0, 8)}`} — {request.items?.map(item => item.tool_name || 'Tool').join(', ') || request.tool_name || 'Tool'}
                          </option>
                        ))}
                      </select>
                      {rentalReturnSources.length === 0 && <p className="mt-1 text-xs text-gray-500">There are no approved outgoing tools awaiting return.</p>}
                    </div>
                    {returnItems.length > 0 && (
                      <div className="border border-gray-200 rounded-lg overflow-hidden">
                        <div className="bg-gray-50 px-4 py-3 border-b border-gray-200 text-sm font-medium text-gray-700">Tools to return</div>
                        <div className="divide-y divide-gray-100">
                          {returnItems.map(item => (
                            <div key={item.key} className="p-3 grid grid-cols-[minmax(0,1fr)_5rem] gap-3 items-start">
                              <div className="min-w-0 flex-1">
                                <p className="text-sm font-medium text-gray-800 truncate">{item.toolName}</p>
                                <p className="text-xs text-gray-500">Outstanding: {item.maxQuantity}</p>
                              </div>
                              <input type="number" min="0" max={item.maxQuantity || 0} value={item.quantity}
                                onChange={(e) => { const quantity = e.target.value; setReturnItems(items => items.map(entry => entry.key === item.key ? { ...entry, quantity, selectedWorkOrderNumbers: [] } : entry)); setQuantityError(null); }}
                                className="w-20 px-2 py-1.5 text-sm border border-gray-300 rounded-lg" aria-label={`Quantity to return for ${item.toolName}`} />
                              {!!item.availableWorkOrderNumbers?.length && Number(item.quantity) > 0 && <div className="col-span-2">
                                <label className="block text-xs text-gray-500 mb-1">Select {Math.min(Number(item.quantity), item.availableWorkOrderNumbers.length)} work order(s) to return</label>
                                <select multiple value={item.selectedWorkOrderNumbers} onChange={e => setReturnItems(items => items.map(entry => entry.key === item.key ? { ...entry, selectedWorkOrderNumbers: Array.from(e.target.selectedOptions, option => option.value) } : entry))} className="w-full px-3 py-2 text-sm border border-gray-300 rounded-lg min-h-20">
                                  {item.availableWorkOrderNumbers.map(workOrder => <option key={workOrder} value={workOrder}>{workOrder}</option>)}
                                </select>
                              </div>}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    <div><label className="block text-sm font-medium text-gray-700 mb-1">Vehicle No</label><input type="text" value={formData.vehicleNo} onChange={(e) => setFormData({ ...formData, vehicleNo: e.target.value })} className="w-full px-4 py-2 border border-gray-300 rounded-lg" placeholder="Enter vehicle number" /></div>
                    <div><label className="block text-sm font-medium text-gray-700 mb-1">Received By</label><input type="text" value={formData.receivedBy} onChange={(e) => setFormData({ ...formData, receivedBy: e.target.value })} className="w-full px-4 py-2 border border-gray-300 rounded-lg" placeholder="Enter receiver's name" /></div>
                    <div><label className="block text-sm font-medium text-gray-700 mb-1">Received From</label><input type="text" value={formData.receivedFrom} onChange={(e) => setFormData({ ...formData, receivedFrom: e.target.value })} className="w-full px-4 py-2 border border-gray-300 rounded-lg" placeholder="Enter sender location/company" /></div>
                    {quantityError && <p className="text-sm text-red-600">{quantityError}</p>}
                    {false && <>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">Tool Name</label>
                      <select value={formData.toolName} onChange={(e) => {
                        const toolName = e.target.value;
                        const filteredTools = tools.filter(t => t.status === 'rentals');
                        const matchingTools = filteredTools.filter(t => t.name === toolName);
                        const firstTool = matchingTools[0];
                        const toolQuantity = firstTool?.quantity || 0;
                        setMaxQuantity(toolQuantity);
                        setFormData({ 
                          ...formData, 
                          toolName,
                          toolId: firstTool?.id || '',
                          sizeThread: firstTool?.size_thread || '',
                          material: firstTool?.material || '',
                          model: firstTool?.model || '',
                          quantity: '1',
                        });
                      }} className="w-full px-4 py-2 border border-gray-300 rounded-lg" required>
                        <option value="">Select tool name...</option>
                        {Array.from(new Set(
                          tools.filter(t => t.status === 'rentals').map(t => t.name)
                        )).map(name => (
                          <option key={name} value={name}>{name}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">Size/Thread</label>
                      <select value={formData.sizeThread} onChange={(e) => {
                        const sizeThread = e.target.value;
                        const match = tools.filter(t =>
                          t.status === 'rentals' &&
                          t.name === formData.toolName &&
                          t.size_thread === sizeThread
                        );
                        const first = match[0];
                        setMaxQuantity(first?.quantity || 0);
                        setFormData({ ...formData, sizeThread, toolId: first?.id || '', material: first?.material || '', model: first?.model || '' });
                      }} className="w-full px-4 py-2 border border-gray-300 rounded-lg">
                        <option value="">Select size/thread...</option>
                        {Array.from(new Set(
                          tools.filter(t => t.status === 'rentals' && t.name === formData.toolName)
                            .map(t => t.size_thread || '')
                            .filter(v => v !== '')
                        )).map(v => (
                          <option key={v} value={v}>{v}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">Material</label>
                      <select value={formData.material} onChange={(e) => {
                        const material = e.target.value;
                        const match = tools.filter(t =>
                          t.status === 'rentals' &&
                          t.name === formData.toolName &&
                          t.size_thread === formData.sizeThread &&
                          t.material === material
                        );
                        const first = match[0];
                        setMaxQuantity(first?.quantity || 0);
                        setFormData({ ...formData, material, toolId: first?.id || '', model: first?.model || '' });
                      }} className="w-full px-4 py-2 border border-gray-300 rounded-lg">
                        <option value="">Select material...</option>
                        {Array.from(new Set(
                          tools.filter(t =>
                            t.status === 'rentals' &&
                            t.name === formData.toolName &&
                            t.size_thread === formData.sizeThread
                          )
                            .map(t => t.material || '')
                            .filter(v => v !== '')
                        )).map(v => (
                          <option key={v} value={v}>{v}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">Model</label>
                      <select value={formData.model} onChange={(e) => {
                        const model = e.target.value;
                        const match = tools.filter(t =>
                          t.status === 'rentals' &&
                          t.name === formData.toolName &&
                          t.size_thread === formData.sizeThread &&
                          t.material === formData.material &&
                          t.model === model
                        );
                        const first = match[0];
                        setMaxQuantity(first?.quantity || 0);
                        setFormData({ ...formData, model, toolId: first?.id || '' });
                      }} className="w-full px-4 py-2 border border-gray-300 rounded-lg">
                        <option value="">Select model...</option>
                        {Array.from(new Set(
                          tools.filter(t =>
                            t.status === 'rentals' &&
                            t.name === formData.toolName &&
                            t.size_thread === formData.sizeThread &&
                            t.material === formData.material
                          )
                            .map(t => t.model || '')
                            .filter(v => v !== '')
                        )).map(v => (
                          <option key={v} value={v}>{v}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">Quantity</label>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min="1"
                          max={maxQuantity ?? undefined}
                          value={formData.quantity}
                          onChange={(e) => {
                            const val = e.target.value;
                            setFormData({ ...formData, quantity: val });
                            if (maxQuantity !== null && parseInt(val) > maxQuantity) {
                              setQuantityError(`Maximum quantity is ${maxQuantity}`);
                            } else {
                              setQuantityError(null);
                            }
                          }}
                          className={`w-full px-4 py-2 border rounded-lg ${quantityError ? 'border-red-500' : 'border-gray-300'}`}
                          required
                        />
                        {maxQuantity !== null && (
                          <span className="text-xs text-gray-500 whitespace-nowrap shrink-0">
                            Rented: <strong>{maxQuantity}</strong>
                          </span>
                        )}
                      </div>
                      {quantityError && (
                        <p className="mt-1 text-sm text-red-600">{quantityError}</p>
                      )}
                    </div>
                    <div><label className="block text-sm font-medium text-gray-700 mb-1">Vehicle No</label><input type="text" value={formData.vehicleNo} onChange={(e) => setFormData({ ...formData, vehicleNo: e.target.value })} className="w-full px-4 py-2 border border-gray-300 rounded-lg" placeholder="Enter vehicle number" /></div>
                    <div><label className="block text-sm font-medium text-gray-700 mb-1">Received By</label><input type="text" value={formData.receivedBy} onChange={(e) => setFormData({ ...formData, receivedBy: e.target.value })} className="w-full px-4 py-2 border border-gray-300 rounded-lg" placeholder="Enter receiver's name" /></div>
                    <div><label className="block text-sm font-medium text-gray-700 mb-1">Received From</label><input type="text" value={formData.receivedFrom} onChange={(e) => setFormData({ ...formData, receivedFrom: e.target.value })} className="w-full px-4 py-2 border border-gray-300 rounded-lg" placeholder="Enter sender location/company" /></div>
                    </>}</>
                )}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Location</label>
                  <input type="text" value={formData.location} onChange={(e) => setFormData({ ...formData, location: e.target.value })} className="w-full px-4 py-2 border border-gray-300 rounded-lg" placeholder="e.g., Warehouse A, Site address" required />
                </div>
                <div><label className="block text-sm font-medium text-gray-700 mb-1">Notes</label><textarea value={formData.notes} onChange={(e) => setFormData({ ...formData, notes: e.target.value })} className="w-full px-4 py-2 border border-gray-300 rounded-lg" rows={3} /></div>
              </form>
              <div className="p-5 border-t border-gray-200 flex-shrink-0">
                <div className="flex gap-3">
                  <button type="button" onClick={handleCloseModal} className="flex-1 px-4 py-2 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50">Cancel</button>
                  <button type="submit" form="request-form" className="flex-1 px-4 py-2 bg-[#0B3C6D] text-white rounded-lg hover:bg-[#0a325a]">Submit Request</button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Print Preview Modal — Incoming / Tool Receipt */}
      {printTool && createPortal(
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="incoming-print-overlay fixed inset-0 bg-black/60 z-50 flex items-start justify-center overflow-y-auto"
            onClick={() => setPrintTool(null)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="incoming-print-sheet relative w-full max-w-3xl mx-auto my-8 bg-white rounded-xl shadow-2xl"
              onClick={e => e.stopPropagation()}
            >
              {/* Toolbar */}
              <div className="no-print flex items-center justify-between sticky top-0 z-10 bg-white border-b border-gray-200 px-6 py-3 rounded-t-xl">
                <button onClick={() => setPrintTool(null)} className="flex items-center gap-2 text-gray-500 hover:text-gray-700">
                  <X className="w-4 h-4" /> Close
                </button>
                <button
                  onClick={() => {
                    document.body.classList.add('printing');
                    setTimeout(() => {
                      window.print();
                      document.body.classList.remove('printing');
                    }, 100);
                  }}
                  className="flex items-center gap-2 px-4 py-2 bg-[#0B3C6D] text-white rounded-lg hover:bg-[#0a325a]"
                >
                  <Printer className="w-4 h-4" /> Print
                </button>
              </div>

              {/* Content */}
              <div className="incoming-print-content px-6 pb-4">
                <PrintReceipt key={printTool.id} tool={printTool} />
              </div>
            </motion.div>
          </motion.div>,
          document.body,
        )}

      <PrintModal requestId={printRequestId} onClose={() => setPrintRequestId(null)} />

      <style>{`
        @page { margin: 10mm; size: A4 portrait; }
        @media print {
          html, body {
            height: auto !important;
            min-height: 0 !important;
            margin: 0 !important;
            padding: 0 !important;
            background: white !important;
            overflow: hidden !important;
          }
          body.printing > * { display: none !important; }
          body.printing .incoming-print-overlay {
            display: block !important;
            position: fixed !important;
            inset: 0 !important;
            width: 100% !important;
            height: 277mm !important;
            margin: 0 !important;
            padding: 0 !important;
            background: white !important;
            overflow: hidden !important;
            z-index: 999999 !important;
          }
          body.printing .incoming-print-sheet,
          body.printing .incoming-print-content {
            display: block !important;
            max-width: none !important;
            height: 100% !important;
            margin: 0 !important;
            padding: 0 !important;
            border-radius: 0 !important;
            box-shadow: none !important;
          }
          body.printing .incoming-print-overlay .print-receipt {
            width: 100% !important;
            height: 277mm !important;
            overflow: hidden !important;
            display: flex !important;
            flex-direction: column !important;
            position: relative !important;
          }
          body.printing .no-print { display: none !important; }
          body.printing .incoming-print-overlay .signature-section {
            position: absolute !important;
            bottom: 6mm !important;
            left: 0 !important;
            right: 0 !important;
            margin-top: 0 !important;
            page-break-inside: avoid;
            break-inside: avoid;
          }
        }
      `}</style>
    </div>
  );
}
