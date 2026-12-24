'use client';

import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { motion, AnimatePresence } from 'framer-motion';
import { Search, Download, Plus, X, Eye, Edit, Trash2, HelpCircle, ArrowUpDown } from 'lucide-react';
import { useToolsPaginated, useCategories, useLocations, useCreateTool, useUpdateTool, useDeleteTool, useProfile, useCreateToolRequest } from '@/hooks/api';
import { getAuthHeaders } from '@/lib/query';
import { downloadAnnualWorkbook } from '@/lib/annualInventoryExport';
import StatusBadge from '@/components/dashboard/StatusBadge';
import PaginationBar from '@/components/dashboard/PaginationBar';
import type { Tool, ToolStatus, ToolInsert } from '@/lib/database.types';
import { OPERATOR_VISIBILITY_WINDOW_HOURS } from '@/lib/constants';

function formatInventoryAddedDate(value?: string | Date) {
  if (!value) return 'Not recorded';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Not recorded' : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' });
}

const createEmptyToolForm = (): ToolInsert => ({
  name: '',
  work_order_number: '',
  work_order_numbers: [],
  category: 'Saleable',
  quantity: 1,
  status: 'available',
  material_no: '',
  received_from: '',
  received_by: '',
  vehicle_number: '',
});

export default function InventoryPage() {
  const [selectedYear, setSelectedYear] = useState<number | undefined>();
  const { data: annual } = useQuery({ queryKey: ['inventory-years'], queryFn: async () => {
    const response = await fetch('/api/annual-inventory', { headers: getAuthHeaders() });
    const json = await response.json();
    if (!json.success) throw new Error('Unable to load inventory years');
    return json.data as { active: number; years: Array<{ year: number; status: string }> };
  }, enabled: typeof window !== 'undefined' && !!localStorage.getItem('senexpert_token') });
  const searchParams = useSearchParams();
  const { data: profile, isLoading: profileLoading } = useProfile();
  const { mutateAsync: createTool } = useCreateTool();
  const { mutateAsync: updateTool } = useUpdateTool();
  const { mutateAsync: deleteTool } = useDeleteTool();
  const { mutateAsync: createToolRequest } = useCreateToolRequest();

  const userRole = profile?.role ?? null;
  const currentUserId = profile?.id ?? null;

  // Initialize filters — read initial status from URL search params (e.g. ?status=available)
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<ToolStatus | 'all'>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [locationFilter, setLocationFilter] = useState<string>('all');
  const [sizeThreadFilter, setSizeThreadFilter] = useState('');
  const [materialFilter, setMaterialFilter] = useState('');
  const [selectedTool, setSelectedTool] = useState<Tool | null>(null);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingTool, setEditingTool] = useState<Tool | null>(null);
  const [editForm, setEditForm] = useState<ToolInsert>(createEmptyToolForm);
  const [queuedTools, setQueuedTools] = useState<ToolInsert[]>([]);
  const [addToolError, setAddToolError] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [saving, setSaving] = useState(false);
  const [sortBy, setSortBy] = useState<string>('name');
  const [sortOrder, setSortOrder] = useState<string>('asc');
  const itemsPerPage = 10;

  // Read initial status filter from URL search params (e.g. ?status=available)
  useEffect(() => {
    const status = searchParams.get('status');
    setSearchQuery(searchParams.get('search') || '');
    if (status && ['available', 'in_use', 'maintenance', 'retired'].includes(status)) {
      setStatusFilter(status as ToolStatus);
    }
  }, [searchParams]);


  // Debounce search — only fire API request 300ms after user stops typing
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const debounceTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    clearTimeout(debounceTimer.current);
    debounceTimer.current = setTimeout(() => setDebouncedSearch(searchQuery), 300);
    return () => clearTimeout(debounceTimer.current);
  }, [searchQuery]);

  // Permission checks
  // Fix #2: operators no longer see ALL inventory — they see only their own 7h window (server-enforced).
  const canViewAllInventory = userRole === 'super_admin' || userRole === 'admin' || userRole === 'dev';
  // Show Add Tool button optimistically while profile loads (token exists)
  const hasToken = typeof window !== 'undefined' && !!localStorage.getItem('senexpert_token');
  const canAddTool = !profile
    ? hasToken
    : (userRole === 'super_admin' || userRole === 'admin' || userRole === 'operator' || userRole === 'dev');
  // Fix #1: operators can now edit/delete — but only tools they created (server enforces ownership).
  const canEditTool = userRole === 'super_admin' || userRole === 'admin' || userRole === 'operator' || userRole === 'dev';
  const canDeleteTool = userRole === 'super_admin' || userRole === 'admin' || userRole === 'operator' || userRole === 'dev';
  useEffect(() => {
    if (searchParams.get('action') === 'add' && canAddTool && !profileLoading) setIsAddModalOpen(true);
  }, [searchParams, canAddTool, profileLoading]);
  const historical = !!selectedYear && !!annual && selectedYear !== annual.active;
  const canChangeStock = !historical;
  const displayYear = selectedYear || annual?.active;
  const [exportError, setExportError] = useState('');
  const exportInventory = async () => {
    setExportError('');
    try {
      const params = new URLSearchParams({ limit: '100', page: '1' });
      if (displayYear) params.set('year', String(displayYear));
      for (const [key, value] of Object.entries({ search: debouncedSearch, status: statusFilter === 'all' ? '' : statusFilter, category: categoryFilter === 'all' ? '' : categoryFilter, location: locationFilter === 'all' ? '' : locationFilter, size_thread: sizeThreadFilter, material: materialFilter })) if (value) params.set(key, value);
      const records: Tool[] = [];
      for (let page = 1; ; page++) {
        params.set('page', String(page));
        const res = await fetch(`/api/tools?${params}`, { headers: getAuthHeaders() });
        const json = await res.json();
        if (!json.success) throw new Error('Unable to export inventory');
        records.push(...(json.data || []));
        if (!json.data?.length || records.length >= json.total) break;
      }
      downloadAnnualWorkbook([['Inventory year', displayYear], ['Tool','Asset ID','Serial number','Part number','Size/thread','Material','Quantity','Status','Location','Work orders'], ...records.map(t => [t.name,t.asset_id,t.serial_number,t.part_number,t.size_thread,t.material,t.quantity,t.status,t.location,(t.work_order_numbers || []).join(', ')])], `inventory-${displayYear}`);
    } catch (error) { setExportError(error instanceof Error ? error.message : 'Unable to export inventory'); }
  };
  const { data: annualStats } = useQuery({
    queryKey: ['annual-inventory-stats', displayYear],
    enabled: !!displayYear && canViewAllInventory,
    queryFn: async () => {
      const res = await fetch(`/api/annual-inventory?stats=${displayYear}`, { headers: getAuthHeaders() });
      const json = await res.json();
      if (!json.success) throw new Error('Unable to load inventory statistics');
      return json.data as Record<string, number>;
    },
  });

  // ───── Admin: categories/locations for filter dropdowns (lightweight distinct queries) ─────
  const { data: categories = [] } = useCategories(displayYear);
  const { data: locations = [] } = useLocations(displayYear);
  const { data: quantityTotals = [] } = useQuery({
    queryKey: ['tools', 'quantity-totals-by-name', displayYear],
    queryFn: async () => {
      const res = await fetch(`/api/tools?quantityTotals=true${displayYear ? `&year=${displayYear}` : ''}`, { headers: getAuthHeaders() });
      const json = await res.json();
      if (!json.success) throw new Error(json.error?.message || 'Failed to load tool quantity totals');
      return json.data as Array<{ name: string; quantity: number }>;
    },
    enabled: typeof window !== 'undefined' && !!localStorage.getItem('senexpert_token'),
    staleTime: 60_000,
  });
  const quantityTotalsByName = useMemo(
    () => new Map(quantityTotals.map(({ name, quantity }) => [name, quantity])),
    [quantityTotals],
  );
  const { data: attributeOptions } = useQuery({
    queryKey: ['tools', 'filter-options', debouncedSearch, displayYear],
    queryFn: async () => {
      const params = new URLSearchParams({ filterOptions: 'true', search: debouncedSearch });
      if (displayYear) params.set('year', String(displayYear));
      const res = await fetch(`/api/tools?${params}`, { headers: getAuthHeaders() });
      const json = await res.json();
      if (!json.success) throw new Error(json.error?.message || 'Failed to load filter options');
      return json.data as { size_threads: string[]; materials: string[] };
    },
    enabled: !!debouncedSearch && typeof window !== 'undefined' && !!localStorage.getItem('senexpert_token'),
    staleTime: 30_000,
  });

  // ───── Operator: fetch their tools (runs only for non-admin roles) ─────
  const { data: operatorAllTools = [], isLoading: operatorToolsLoading, isError: operatorToolsError, error: operatorToolsErrorDetail, refetch: refetchOperatorTools } = useQuery({
    queryKey: ['tools', 'operator', currentUserId],
    queryFn: async () => {
      const res = await fetch('/api/tools', { headers: getAuthHeaders() });
      const json = await res.json();
      if (!json.success) throw new Error(json.error?.message || 'Failed to fetch tools');
      return json.data as Tool[] ?? [];
    },
    enabled: !canViewAllInventory && !!currentUserId && typeof window !== 'undefined' && !!localStorage.getItem('senexpert_token'),
    staleTime: 5 * 60 * 1000,
  });

  const operatorTools = useMemo(() => {
    if (canViewAllInventory) return [];
    // Defense-in-depth: server already scopes operators to their own tools within OPERATOR_VISIBILITY_WINDOW_HOURS.
    const windowAgo = new Date(Date.now() - OPERATOR_VISIBILITY_WINDOW_HOURS * 60 * 60 * 1000);
    return operatorAllTools
      .filter(tool => {
        const createdAt = tool.created_at ? new Date(tool.created_at) : null;
        if (!createdAt || createdAt <= windowAgo || tool.created_by !== currentUserId) return false;
        if (debouncedSearch && ![tool.name, ...(tool.work_order_numbers || []), tool.part_number].some(value => value?.toLowerCase().includes(debouncedSearch.toLowerCase()))) return false;
        if (statusFilter !== 'all' && tool.status !== statusFilter) return false;
        if (categoryFilter !== 'all' && tool.category !== categoryFilter) return false;
        if (locationFilter !== 'all' && tool.location !== locationFilter) return false;
        if (sizeThreadFilter && tool.size_thread !== sizeThreadFilter) return false;
        if (materialFilter && tool.material !== materialFilter) return false;
        return true;
      })
      .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  }, [operatorAllTools, canViewAllInventory, currentUserId, debouncedSearch, statusFilter, categoryFilter, locationFilter, sizeThreadFilter, materialFilter]);

  // ───── Admin: server-paginated data for main table ─────
  const paginatedFilters = useMemo(() => {
    if (!canViewAllInventory) return undefined;
    const sortStr = sortOrder === 'desc' ? `-${sortBy}` : sortBy;
    return {
      year: selectedYear || annual?.active,
      search: debouncedSearch || undefined,
      status: statusFilter !== 'all' ? statusFilter : undefined,
      category: categoryFilter !== 'all' ? categoryFilter : undefined,
      location: locationFilter !== 'all' ? locationFilter : undefined,
      size_thread: sizeThreadFilter || undefined,
      material: materialFilter || undefined,
      sort: sortStr,
      page: currentPage,
      limit: itemsPerPage,
    };
  }, [canViewAllInventory, debouncedSearch, statusFilter, categoryFilter, locationFilter, sizeThreadFilter, materialFilter, currentPage, sortBy, sortOrder, selectedYear, annual?.active]);
  const { data: paginated, isLoading: paginatedLoading, isError: paginatedError, error: paginatedErrorDetail, refetch: refetchPaginated } = useToolsPaginated(paginatedFilters);

  // Admins: server-paginated tools. Operators: client-paginated from operatorTools.
  const paginatedTools = useMemo(() => {
    if (canViewAllInventory) return paginated?.data ?? [];
    return operatorTools.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);
  }, [canViewAllInventory, paginated, operatorTools, currentPage]);

  const totalResults = canViewAllInventory ? (paginated?.total ?? 0) : operatorTools.length;
  const totalPages = Math.max(1, Math.ceil(totalResults / itemsPerPage));

  const hasActiveFilters = searchQuery || statusFilter !== 'all' || categoryFilter !== 'all' || locationFilter !== 'all' || sizeThreadFilter || materialFilter;

  const clearFilters = useCallback(() => {
    setSearchQuery('');
    setDebouncedSearch('');
    setStatusFilter('all');
    setCategoryFilter('all');
    setLocationFilter('all');
    setSizeThreadFilter('');
    setMaterialFilter('');
    setSortBy('name');
    setSortOrder('asc');
    setCurrentPage(1);
  }, []);

  const handleDeleteTool = async (id: string) => {
    if (confirm('Are you sure you want to delete this tool?')) {
      await deleteTool(id);
    }
  };

  const openEditModal = (tool: Tool) => {
    setEditingTool(tool);
    setEditForm({
      name: tool.name,
      work_order_number: tool.work_order_number,
      work_order_numbers: tool.work_order_numbers || (tool.work_order_number ? [tool.work_order_number] : []),
      size_thread: tool.size_thread || '',
      material: tool.material || '',
      model: tool.model || '',
      material_no: tool.material_no || '',
      part_number: tool.part_number || '',
      category: tool.category,
      quantity: tool.quantity,
      min_quantity: tool.min_quantity || 1,
      status: tool.status,
      location: tool.location || '',
      description: tool.description || '',
    });
    setIsEditModalOpen(true);
  };

  const queueCurrentTool = () => {
    const name = editForm.name.trim();
    if (!name) {
      setAddToolError('Enter a tool name before adding it to the list.');
      return;
    }
    setQueuedTools(items => [...items, { ...editForm, name }]);
    setEditForm(createEmptyToolForm());
    setAddToolError(null);
  };

  const handleAddNewTool = async () => {
    const currentTool = editForm.name.trim() ? { ...editForm, name: editForm.name.trim() } : null;
    if ((!queuedTools.length && !currentTool) || !currentUserId) return;
    setSaving(true);
    setAddToolError(null);
    const addTool = async (tool: ToolInsert) => {
      if (userRole === 'super_admin' || userRole === 'admin' || userRole === 'dev') {
        await createTool({
          ...tool,
          category: tool.category || 'Saleable',
          quantity: tool.quantity || 1,
          status: tool.status || 'available',
        });
      } else {
        await createToolRequest({
          movement_type: 'incoming',
          quantity: tool.quantity || 1,
          location: tool.location || '',
          notes: `New tool receipt: ${tool.name}`,
          requested_by: currentUserId,
          new_tool_data: {
            ...tool,
            category: tool.category || 'General',
            created_by: currentUserId,
          },
        });
      }
    };

    try {
      for (const tool of queuedTools) {
        await addTool(tool);
        setQueuedTools(items => items.slice(1));
      }
      if (currentTool) await addTool(currentTool);
      setIsAddModalOpen(false);
      setQueuedTools([]);
      setEditForm(createEmptyToolForm());
    } catch (err) {
      console.error('Failed to add tool:', err);
      setAddToolError(err instanceof Error ? err.message : 'Unable to add the remaining tools. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEdit = async () => {
    if (!editingTool) return;
    setSaving(true);
    try {
      await updateTool({
        id: editingTool.id,
        data: {
          name: editForm.name,
          asset_id: editForm.asset_id, serial_number: editForm.serial_number, manufacturer: editForm.manufacturer,
          condition: editForm.condition, ownership_type: editForm.ownership_type, assigned_to: editForm.assigned_to,
      work_order_number: '',
      work_order_numbers: editForm.work_order_numbers || [],
          size_thread: editForm.size_thread,
          material: editForm.material,
          model: editForm.model,
          material_no: editForm.material_no,
          part_number: editForm.part_number,
          category: editForm.category,
          quantity: editForm.quantity,
          min_quantity: editForm.min_quantity,
          status: editForm.status,
          location: editForm.location,
          description: editForm.description,
        },
      });
      setIsEditModalOpen(false);
      setEditingTool(null);
    } catch (err) {
      console.error('Failed to update tool:', err);
    } finally {
      setSaving(false);
    }
  };

  const loading = profileLoading || (canViewAllInventory ? paginatedLoading : operatorToolsLoading);
  const inventoryError = canViewAllInventory ? paginatedError : operatorToolsError;
  const inventoryErrorDetail = canViewAllInventory ? paginatedErrorDetail : operatorToolsErrorDetail;
  const retryInventoryLoad = canViewAllInventory ? refetchPaginated : refetchOperatorTools;
  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-[#0B3C6D]" />
      </div>
    );
  }

  return (
    <div className="space-y-4 lg:space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl lg:text-2xl font-bold text-gray-900">Tool Inventory</h1>
          <p className="text-gray-500 mt-1 text-sm lg:text-base">Manage and track all your industrial tools</p>
        </div>
        <div className="flex items-center gap-2 lg:gap-3">
          <button onClick={() => void exportInventory()} className="flex items-center gap-2 px-3 lg:px-4 py-2 bg-white border border-gray-200 text-gray-700 rounded-lg hover:bg-gray-50 transition-colors text-sm lg:text-base">
            <Download className="w-4 h-4" />
            <span className="hidden sm:inline">Export</span>
          </button>
          {canAddTool && canChangeStock && (
            <button
              onClick={() => {
                setQueuedTools([]);
                setAddToolError(null);
                setEditForm(createEmptyToolForm());
                setIsAddModalOpen(true);
              }}
              className="flex items-center gap-2 px-3 lg:px-4 py-2 bg-[#0B3C6D] text-white rounded-lg hover:bg-[#0a325a] transition-colors text-sm lg:text-base"
            >
              <Plus className="w-4 h-4" />
              <span className="hidden sm:inline">Add Tool</span>
            </button>
          )}
        </div>
      </div>
      {exportError && <p role="alert" className="text-sm text-red-700">{exportError}</p>}

      {annual && <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
        <label className="text-sm font-semibold text-gray-700" htmlFor="inventory-year">Inventory Year</label>
        <select id="inventory-year" value={selectedYear || annual.active} onChange={e => { setSelectedYear(Number(e.target.value)); setCurrentPage(1); }} className="rounded-lg border border-gray-300 px-3 py-2 text-sm">
          {annual.years.map(item => <option key={item.year} value={item.year}>{item.year} — {item.status === 'active' ? 'Active Inventory' : 'Historical Inventory'}</option>)}
        </select>
        {historical && <span className="text-sm text-amber-700">Historical inventory · Read only</span>}
        {canViewAllInventory && <a href="/dashboard/annual-reconciliation" className="ml-auto text-sm font-medium text-[#0B3C6D] hover:underline">Annual Reconciliation</a>}
      </div>}
      {annual && selectedYear !== undefined && selectedYear === annual.active && <span className="sr-only">Active inventory selected</span>}
      {annualStats && <section aria-label="Annual inventory statistics" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {([['Registered records','registered'],['Available units','available'],['Issued units','issued'],['Under maintenance','maintenance'],['Damaged / quarantined','damaged'],['Company-owned units','company'],['Third-party units','thirdParty'],['Pending requests','pendingRequests']] as const).map(([label,key]) =>
          <div key={key} className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm"><p className="text-xs text-gray-500">{label}</p><p className="text-xl font-semibold text-[#0B3C6D]">{annualStats[key]}</p></div>
        )}
      </section>}

      {/* Filters */}
      <div className="bg-white rounded-xl p-3 lg:p-4 shadow-sm border border-gray-100">
        <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 lg:gap-4">
          <div className="relative min-w-0 sm:col-span-2">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input
              type="text"
              placeholder="Search tools..."
              value={searchQuery}
              onChange={(e) => { setSearchQuery(e.target.value); setSizeThreadFilter(''); setMaterialFilter(''); setCurrentPage(1); }}
              className="w-full min-w-0 pl-10 pr-4 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#0B3C6D]/20"
            />
          </div>
          <select aria-label="Filter by Size/Thread" value={sizeThreadFilter} disabled={!debouncedSearch} onChange={(e) => { setSizeThreadFilter(e.target.value); setCurrentPage(1); }} className="w-full min-w-0 px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#0B3C6D]/20 disabled:opacity-50">
            <option value="">{debouncedSearch ? 'All Sizes/Threads' : 'Search a tool first'}</option>
            {(attributeOptions?.size_threads ?? []).map(value => <option key={value} value={value}>{value}</option>)}
          </select>
          <select aria-label="Filter by Material" value={materialFilter} disabled={!debouncedSearch} onChange={(e) => { setMaterialFilter(e.target.value); setCurrentPage(1); }} className="w-full min-w-0 px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#0B3C6D]/20 disabled:opacity-50">
            <option value="">{debouncedSearch ? 'All Materials' : 'Search a tool first'}</option>
            {(attributeOptions?.materials ?? []).map(value => <option key={value} value={value}>{value}</option>)}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => { setStatusFilter(e.target.value as ToolStatus | 'all'); setCurrentPage(1); }}
            className="w-full min-w-0 px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#0B3C6D]/20"
          >
            <option value="all">All Status</option>
            <option value="available">Available</option>
            <option value="in_use">In Use</option>
            <option value="maintenance">Maintenance</option>
            <option value="retired">Retired</option>
          </select>
          <select
            value={categoryFilter}
            onChange={(e) => { setCategoryFilter(e.target.value); setCurrentPage(1); }}
            className="w-full min-w-0 px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#0B3C6D]/20"
          >
            <option value="all">All Categories</option>
            {categories.map(cat => (
              <option key={cat} value={cat}>{cat}</option>
            ))}
          </select>
          <select
            value={locationFilter}
            onChange={(e) => { setLocationFilter(e.target.value); setCurrentPage(1); }}
            className="w-full min-w-0 px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#0B3C6D]/20"
          >
            <option value="all">All Locations</option>
            {locations.map(loc => (
              <option key={loc} value={loc}>{loc}</option>
            ))}
          </select>
          {/* Sort controls */}
          <div className="flex min-w-0 items-center gap-1">
            <select
              value={sortBy}
              onChange={(e) => { setSortBy(e.target.value); setCurrentPage(1); }}
              className="w-full min-w-0 flex-1 px-3 py-2 bg-gray-50 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#0B3C6D]/20"
            >
              <option value="name">Name</option>
              <option value="created_at">Date Entered</option>
              <option value="category">Category</option>
              <option value="status">Status</option>
              <option value="quantity">Quantity</option>
              <option value="location">Location</option>
            </select>
            <button
              onClick={() => setSortOrder(prev => prev === 'asc' ? 'desc' : 'asc')}
              className="p-2 bg-gray-50 border border-gray-200 rounded-lg hover:bg-gray-100 transition-colors"
              title={sortOrder === 'asc' ? 'Ascending' : 'Descending'}
            >
              <ArrowUpDown className={`w-4 h-4 text-gray-600 transition-transform ${sortOrder === 'desc' ? 'rotate-180' : ''}`} />
            </button>
          </div>
          {hasActiveFilters && (
            <button
              onClick={clearFilters}
              className="flex items-center gap-1 px-3 py-2 text-sm text-red-600 hover:bg-red-50 rounded-lg transition-colors"
            >
              <X className="w-4 h-4" />
              Clear
            </button>
          )}
        </div>
      </div>

      {/* Results Count */}
      <div className="flex items-center justify-between text-xs lg:text-sm text-gray-500">
        {canViewAllInventory ? (
          <>
            <span className="hidden sm:block">Showing {paginatedTools.length} of {totalResults} tools</span>
            <span className="sm:hidden">{paginatedTools.length}/{totalResults}</span>
          </>
        ) : (
          <>
            <span className="hidden sm:block">Showing {operatorTools.length} tools</span>
            <span className="sm:hidden">{operatorTools.length}</span>
          </>
        )}
      </div>

      {inventoryError && (
        <div className="flex flex-col gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-medium">Inventory could not be loaded.</p>
            <p className="mt-1 text-red-700">{inventoryErrorDetail instanceof Error ? inventoryErrorDetail.message : 'Please check the database connection and try again.'}</p>
          </div>
          <button type="button" onClick={() => retryInventoryLoad()} className="rounded-lg border border-red-300 bg-white px-3 py-2 font-medium text-red-700 hover:bg-red-100">Retry</button>
        </div>
      )}

      {/* Tools Table */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-gray-50 border-b border-gray-200 hidden lg:table-header-group">
              <tr>
                <th className="px-4 lg:px-6 py-3 lg:py-4 text-left text-xs font-semibold text-gray-500 uppercase">Tool Name</th>
                <th className="px-4 lg:px-6 py-3 lg:py-4 text-left text-xs font-semibold text-gray-500 uppercase">Quantity</th>
                <th className="px-4 lg:px-6 py-3 lg:py-4 text-left text-xs font-semibold text-gray-500 uppercase">Size/Thread</th>
                <th className="px-4 lg:px-6 py-3 lg:py-4 text-left text-xs font-semibold text-gray-500 uppercase">Material</th>
                <th className="px-4 lg:px-6 py-3 lg:py-4 text-left text-xs font-semibold text-gray-500 uppercase">Model</th>
                <th className="px-4 lg:px-6 py-3 lg:py-4 text-left text-xs font-semibold text-gray-500 uppercase">Material No</th>
                <th className="px-4 lg:px-6 py-3 lg:py-4 text-left text-xs font-semibold text-gray-500 uppercase">Part Number</th>
                <th className="px-4 lg:px-6 py-3 lg:py-4 text-left text-xs font-semibold text-gray-500 uppercase">Category</th>
                <th className="px-4 lg:px-6 py-3 lg:py-4 text-left text-xs font-semibold text-gray-500 uppercase">
                  <span className="flex items-center gap-1">
                    IQ
                    <div className="group relative">
                      <HelpCircle className="w-4 h-4 text-gray-400 cursor-help" />
                      <span className="absolute top-full left-1/2 -translate-x-1/2 mt-2 px-3 py-2 bg-gray-900 text-white text-xs rounded-lg opacity-0 group-hover:opacity-100 whitespace-nowrap z-[100] pointer-events-none transition-opacity">
                        Initial Quantity
                      </span>
                    </div>
                  </span>
                </th>
                <th className="px-4 lg:px-6 py-3 lg:py-4 text-left text-xs font-semibold text-gray-500 uppercase">Status</th>
                <th className="px-4 lg:px-6 py-3 lg:py-4 text-left text-xs font-semibold text-gray-500 uppercase">Location</th>
                <th className="px-4 lg:px-6 py-3 lg:py-4 text-right text-xs font-semibold text-gray-500 uppercase">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {inventoryError ? (
                <tr><td colSpan={12} className="px-6 py-12 text-center text-gray-500">Inventory data is temporarily unavailable.</td></tr>
              ) : paginatedTools.length === 0 ? (
                <tr><td colSpan={12} className="px-6 py-12 text-center text-gray-500">{annualStats?.registered === 0 ? `Your ${displayYear} inventory is ready. Register a tool or review previous years in Annual Reconciliation.` : 'No tools match the current inventory filters.'}</td></tr>
              ) : paginatedTools.map((tool, index) => (
                <motion.tr
                  key={tool.id}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.3, delay: index * 0.05 }}
                  className="hover:bg-gray-50"
                >
                  <td colSpan={12} className="lg:hidden px-4 py-4">
                    <div className="space-y-2">
                      <div className="flex items-start justify-between">
                        <div>
                          <p className="font-medium text-gray-800">{tool.name}</p>
                          <p className="text-xs text-gray-500">Qty: {tool.quantity}</p>
                          <p className="text-xs font-medium text-[#0B3C6D]">Total for this name: {quantityTotalsByName.get(tool.name) ?? tool.quantity}</p>
                          {tool.min_quantity && tool.quantity <= tool.min_quantity && (
                            <p className="text-xs text-red-500">Min: {tool.min_quantity}</p>
                          )}
                        </div>
                        <div className="flex items-center gap-1">
                          <button onClick={() => setSelectedTool(tool)} className="p-2 text-gray-500 hover:text-[#0B3C6D] hover:bg-gray-100 rounded-lg">
                            <Eye className="w-4 h-4" />
                          </button>
                          {canEditTool && canChangeStock && (
                            <button onClick={() => openEditModal(tool)} className="p-2 text-gray-500 hover:text-[#0B3C6D] hover:bg-gray-100 rounded-lg">
                              <Edit className="w-4 h-4" />
                            </button>
                          )}
                          {canDeleteTool && canChangeStock && (
                            <button onClick={() => handleDeleteTool(tool.id)} className="p-2 text-gray-500 hover:text-red-600 hover:bg-gray-100 rounded-lg">
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2 text-xs">
                        {tool.size_thread && <span className="bg-gray-100 px-2 py-1 rounded">{tool.size_thread}</span>}
                        {tool.material && <span className="bg-gray-100 px-2 py-1 rounded">{tool.material}</span>}
                        <span className="bg-gray-100 px-2 py-1 rounded">{tool.category}</span>
                        {tool.model && <span className="bg-gray-100 px-2 py-1 rounded">{tool.model}</span>}
                      </div>
                      <div className="flex items-center justify-between">
                        <StatusBadge status={tool.status} />
                        <span className="text-xs text-gray-500">{tool.location}</span>
                      </div>
                    </div>
                  </td>
                  <td className="hidden lg:table-cell px-4 lg:px-6 py-3 lg:py-4">
                    <p className="font-medium text-gray-800">{tool.name}</p>
                  </td>
                  <td className="hidden lg:table-cell px-4 lg:px-6 py-3 lg:py-4">
                    <div className="text-sm font-medium text-gray-800">{tool.quantity}</div>
                    <div className="text-xs text-[#0B3C6D]">Total for this name: {quantityTotalsByName.get(tool.name) ?? tool.quantity}</div>
                    {tool.min_quantity && tool.quantity <= tool.min_quantity && (
                      <div className="text-xs text-red-500">Min: {tool.min_quantity}</div>
                    )}
                  </td>
                  <td className="hidden lg:table-cell px-4 lg:px-6 py-3 lg:py-4 text-sm text-gray-600">{tool.size_thread || '-'}</td>
                  <td className="hidden lg:table-cell px-4 lg:px-6 py-3 lg:py-4 text-sm text-gray-600">{tool.material || '-'}</td>
                  <td className="hidden lg:table-cell px-4 lg:px-6 py-3 lg:py-4 text-sm text-gray-600">{tool.model || '-'}</td>
                  <td className="hidden lg:table-cell px-4 lg:px-6 py-3 lg:py-4 text-sm text-gray-600">{tool.material_no || '-'}</td>
                  <td className="hidden lg:table-cell px-4 lg:px-6 py-3 lg:py-4 text-sm text-gray-600">{tool.part_number || '-'}</td>
                  <td className="hidden lg:table-cell px-4 lg:px-6 py-3 lg:py-4">
                    <span className={`inline-flex px-2 py-1 text-xs font-medium rounded-full capitalize ${tool.category === 'Saleable' ? 'bg-green-100 text-green-700' : tool.category === 'Rental' ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-700'}`}>
                      {tool.category}
                    </span>
                  </td>
                  <td className="hidden lg:table-cell px-4 lg:px-6 py-3 lg:py-4">
                    <div className="text-sm font-medium text-gray-800">{tool.initial_quantity ?? tool.quantity}</div>
                  </td>
                  <td className="hidden lg:table-cell px-4 lg:px-6 py-3 lg:py-4">
                    <StatusBadge status={tool.status} size="sm" />
                  </td>
                  <td className="hidden lg:table-cell px-4 lg:px-6 py-3 lg:py-4 text-sm text-gray-600">{tool.location || '-'}</td>
                  <td className="hidden lg:table-cell px-4 lg:px-6 py-3 lg:py-4 text-right">
                    <div className="flex items-center justify-end gap-2">
                      <button onClick={() => setSelectedTool(tool)} className="p-2 text-gray-400 hover:text-[#0B3C6D] hover:bg-gray-100 rounded-lg transition-colors">
                        <Eye className="w-4 h-4" />
                      </button>
                      {canEditTool && canChangeStock && (
                        <button onClick={() => openEditModal(tool)} className="p-2 text-gray-400 hover:text-[#0B3C6D] hover:bg-gray-100 rounded-lg transition-colors">
                          <Edit className="w-4 h-4" />
                        </button>
                      )}
                      {canDeleteTool && canChangeStock && (
                        <button onClick={() => handleDeleteTool(tool.id)} className="p-2 text-gray-400 hover:text-red-600 hover:bg-gray-100 rounded-lg transition-colors">
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </td>
                </motion.tr>
              ))}
            </tbody>
          </table>
        </div>

        {totalPages > 1 && (
          <div className="px-6 py-4 border-t border-gray-200">
            <PaginationBar
              currentPage={currentPage}
              totalPages={totalPages}
              onPageChange={setCurrentPage}
            />
          </div>
        )}
      </div>

      {/* Tool Detail Modal */}
      <AnimatePresence>
        {selectedTool && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4"
            onClick={() => setSelectedTool(null)}
          >
            <motion.div
              initial={{ scale: 0.95 }}
              animate={{ scale: 1 }}
              exit={{ scale: 0.95 }}
              className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto"
              onClick={e => e.stopPropagation()}
            >
              <div className="p-6 border-b border-gray-200">
                <div className="flex items-center justify-between">
                  <h2 className="text-xl font-semibold text-gray-900">{selectedTool.name}</h2>
                  <button onClick={() => setSelectedTool(null)} className="p-2 hover:bg-gray-100 rounded-lg">
                    <X className="w-5 h-5 text-gray-500" />
                  </button>
                </div>
              </div>
              <div className="p-6 space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <p className="text-xs text-gray-500 uppercase">Work Order Numbers</p>
                    <p className="text-sm font-medium text-gray-800">{(selectedTool.work_order_numbers || (selectedTool.work_order_number ? [selectedTool.work_order_number] : [])).join(', ') || 'None recorded'}</p>
                  </div>
                  <div>
                    <p className="text-xs text-gray-500 uppercase">Part Number</p>
                    <p className="text-sm font-medium text-gray-800">{selectedTool.part_number || '-'}</p>
                  </div>
                  <div>
                    <p className="text-xs text-gray-500 uppercase">Model</p>
                    <p className="text-sm font-medium text-gray-800">{selectedTool.model || '-'}</p>
                  </div>
                  <div>
                    <p className="text-xs text-gray-500 uppercase">Size/Thread</p>
                    <p className="text-sm font-medium text-gray-800">{selectedTool.size_thread || '-'}</p>
                  </div>
                  <div>
                    <p className="text-xs text-gray-500 uppercase">Material</p>
                    <p className="text-sm font-medium text-gray-800">{selectedTool.material || '-'}</p>
                  </div>
                  <div>
                    <p className="text-xs text-gray-500 uppercase">Category</p>
                    <p className="text-sm font-medium text-gray-800">{selectedTool.category}</p>
                  </div>
                  <div>
                    <p className="text-xs text-gray-500 uppercase">Quantity</p>
                    <p className="text-sm font-medium text-gray-800">{selectedTool.quantity}</p>
                  </div>
                  <div>
                    <p className="text-xs text-gray-500 uppercase">Location</p>
                    <p className="text-sm font-medium text-gray-800">{selectedTool.location || '-'}</p>
                  </div>
                  <div>
                    <p className="text-xs text-gray-500 uppercase">Date added</p>
                    <p className="text-sm font-medium text-gray-800">{formatInventoryAddedDate(selectedTool.created_at)}</p>
                  </div>
                  <div>
                    <p className="text-xs text-gray-500 uppercase">Status</p>
                    <StatusBadge status={selectedTool.status} />
                  </div>
                </div>
                {selectedTool.description && (
                  <div>
                    <p className="text-xs text-gray-500 uppercase">Description</p>
                    <p className="text-sm text-gray-700">{selectedTool.description}</p>
                  </div>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Edit Tool Modal */}
      <AnimatePresence>
        {isEditModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4"
            onClick={() => setIsEditModalOpen(false)}
          >
            <motion.div
              initial={{ scale: 0.95 }}
              animate={{ scale: 1 }}
              exit={{ scale: 0.95 }}
              className="bg-white rounded-xl shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto"
              onClick={e => e.stopPropagation()}
            >
              <div className="p-6 border-b border-gray-200">
                <div className="flex items-center justify-between">
                  <h2 className="text-xl font-semibold text-gray-900">Edit Tool</h2>
                  <button onClick={() => setIsEditModalOpen(false)} className="p-2 hover:bg-gray-100 rounded-lg">
                    <X className="w-5 h-5 text-gray-500" />
                  </button>
                </div>
              </div>
              <div className="p-6 space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Tool Name *</label>
                    <input type="text" value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#0B3C6D]/20" required />
                  </div>
                  {(['asset_id','serial_number','manufacturer','assigned_to'] as const).map(key => <div key={key}>
                    <label className="block text-sm font-medium text-gray-700 mb-1">{{ asset_id: 'Asset ID', serial_number: 'Serial number', manufacturer: 'Manufacturer', assigned_to: 'Assigned personnel' }[key]}</label>
                    <input value={editForm[key] || ''} onChange={e => setEditForm({ ...editForm, [key]: e.target.value })} className="w-full rounded-lg border border-gray-300 px-4 py-2" />
                  </div>)}
                  <div><label className="block text-sm font-medium text-gray-700 mb-1">Condition</label><select value={editForm.condition || 'unverified'} onChange={e => setEditForm({ ...editForm, condition: e.target.value })} className="w-full rounded-lg border px-4 py-2">{['unverified','good','damaged','under_maintenance','unserviceable','condemned'].map(v => <option key={v} value={v}>{v.replaceAll('_',' ')}</option>)}</select></div>
                  <div><label className="block text-sm font-medium text-gray-700 mb-1">Ownership</label><select value={editForm.ownership_type || 'company'} onChange={e => setEditForm({ ...editForm, ownership_type: e.target.value })} className="w-full rounded-lg border px-4 py-2">{['company','client','rented','borrowed','third_party'].map(v => <option key={v} value={v}>{v.replaceAll('_',' ')}</option>)}</select></div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Size/Thread</label>
                    <input type="text" value={editForm.size_thread} onChange={(e) => setEditForm({ ...editForm, size_thread: e.target.value })} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#0B3C6D]/20" />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Material</label>
                    <input type="text" value={editForm.material} onChange={(e) => setEditForm({ ...editForm, material: e.target.value })} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#0B3C6D]/20" />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Model</label>
                    <input type="text" value={editForm.model} onChange={(e) => setEditForm({ ...editForm, model: e.target.value })} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#0B3C6D]/20" />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Material No</label>
                    <input type="text" value={editForm.material_no ?? ''} onChange={(e) => setEditForm({ ...editForm, material_no: e.target.value })} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#0B3C6D]/20" />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Part Number</label>
                    <input type="text" value={editForm.part_number} onChange={(e) => setEditForm({ ...editForm, part_number: e.target.value })} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#0B3C6D]/20" />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Category</label>
                    <select value={editForm.category} onChange={(e) => setEditForm({ ...editForm, category: e.target.value })} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#0B3C6D]/20">
                      <option value="Saleable">Saleable</option>
                      <option value="Rental">Rental</option>
                      <option value="Both">Both</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Quantity</label>
                    <input type="number" min="0" value={editForm.quantity} onChange={(e) => { const quantity = parseInt(e.target.value) || 0; setEditForm({ ...editForm, quantity, work_order_numbers: (editForm.work_order_numbers || []).slice(0, quantity) }); }} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#0B3C6D]/20" />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-sm font-medium text-gray-700 mb-2">Work Order Numbers <span className="font-normal text-gray-500">(optional, one per unit)</span></label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {Array.from({ length: Number(editForm.quantity) || 0 }, (_, index) => <input key={index} type="text" value={editForm.work_order_numbers?.[index] || ''} onChange={e => {
                        const work_order_numbers = Array.from({ length: Number(editForm.quantity) || 0 }, (_, i) => editForm.work_order_numbers?.[i] || '');
                        work_order_numbers[index] = e.target.value;
                        setEditForm({ ...editForm, work_order_numbers, work_order_number: '' });
                      }} className="w-full px-4 py-2 border border-gray-300 rounded-lg" placeholder={`Unit ${index + 1} W/O (optional)`} />)}
                    </div>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Min Quantity</label>
                    <input type="number" min="0" value={editForm.min_quantity} onChange={(e) => setEditForm({ ...editForm, min_quantity: parseInt(e.target.value) || 0 })} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#0B3C6D]/20" />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Status</label>
                    <select value={editForm.status} onChange={(e) => setEditForm({ ...editForm, status: e.target.value as ToolStatus })} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#0B3C6D]/20">
                      <option value="available">Available</option>
                      <option value="in_use">In Use</option>
                      <option value="maintenance">Maintenance</option>
                      <option value="retired">Retired</option>
                    </select>
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-sm font-medium text-gray-700 mb-1">Location</label>
                    <input type="text" value={editForm.location} onChange={(e) => setEditForm({ ...editForm, location: e.target.value })} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#0B3C6D]/20" />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-sm font-medium text-gray-700 mb-1">Description</label>
                    <textarea value={editForm.description} onChange={(e) => setEditForm({ ...editForm, description: e.target.value })} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#0B3C6D]/20" rows={3} />
                  </div>
                </div>
                <div className="flex gap-3 pt-4">
                  <button type="button" onClick={() => setIsEditModalOpen(false)} className="flex-1 px-4 py-2 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50">Cancel</button>
                  <button onClick={handleSaveEdit} disabled={saving} className="flex-1 px-4 py-2 bg-[#0B3C6D] text-white rounded-lg hover:bg-[#0a325a] disabled:opacity-50 flex items-center justify-center gap-2">
                    {saving ? (
                      <><div className="animate-spin rounded-full h-4 w-4 border-2 border-white border-t-transparent"></div>Saving...</>
                    ) : 'Save Changes'}
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Add Tool Modal */}
      <AnimatePresence>
        {isAddModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4"
            onClick={() => setIsAddModalOpen(false)}
          >
            <motion.div
              initial={{ scale: 0.95 }}
              animate={{ scale: 1 }}
              exit={{ scale: 0.95 }}
              className="bg-white rounded-xl shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto"
              onClick={e => e.stopPropagation()}
            >
              <div className="p-6 border-b border-gray-200">
                <div className="flex items-center justify-between">
                  <h2 className="text-xl font-semibold text-gray-900">Add New Tool</h2>
                  <button onClick={() => setIsAddModalOpen(false)} className="p-2 hover:bg-gray-100 rounded-lg"><X className="w-5 h-5 text-gray-500" /></button>
                </div>
              </div>
              <div className="p-6 space-y-4">
                {queuedTools.length > 0 && (
                  <div className="rounded-lg border border-blue-100 bg-blue-50 p-3 space-y-2">
                    <p className="text-sm font-semibold text-blue-900">Preview tools to add ({queuedTools.length})</p>
                    {queuedTools.map((tool, index) => (
                      <div key={`${tool.name}-${index}`} className="flex items-start justify-between gap-3 rounded-md bg-white px-3 py-2 text-sm">
                        <div className="min-w-0">
                          <p className="font-medium text-gray-900">{tool.name}</p>
                          <p className="mt-1 text-xs leading-relaxed text-gray-600">
                            {[
                              tool.size_thread && `Size/Thread: ${tool.size_thread}`,
                              tool.material && `Material: ${tool.material}`,
                              tool.model && `Model: ${tool.model}`,
                              tool.work_order_numbers?.filter(Boolean).length ? `W/O: ${tool.work_order_numbers.filter(Boolean).join(', ')}` : (tool.work_order_number && `W/O: ${tool.work_order_number}`),
                              tool.material_no && `Material No: ${tool.material_no}`,
                              tool.part_number && `Part No: ${tool.part_number}`,
                              tool.category && `Category: ${tool.category}`,
                              tool.location && `Location: ${tool.location}`,
                              `Quantity: ${tool.quantity}`,
                            ].filter(Boolean).join(' · ')}
                          </p>
                        </div>
                        <button type="button" onClick={() => setQueuedTools(items => items.filter((_, itemIndex) => itemIndex !== index))} className="shrink-0 text-gray-400 hover:text-red-600" aria-label={`Remove ${tool.name} from the add list`}>
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Tool Name *</label>
                    <input type="text" value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#0B3C6D]/20" required />
                  </div>
                  {(['asset_id','serial_number','manufacturer','assigned_to'] as const).map(key => <div key={key}>
                    <label className="block text-sm font-medium text-gray-700 mb-1">{{ asset_id: 'Asset ID', serial_number: 'Serial number', manufacturer: 'Manufacturer', assigned_to: 'Assigned personnel' }[key]}</label>
                    <input value={editForm[key] || ''} onChange={e => setEditForm({ ...editForm, [key]: e.target.value })} className="w-full rounded-lg border border-gray-300 px-4 py-2" />
                  </div>)}
                  <div><label className="block text-sm font-medium text-gray-700 mb-1">Condition</label><select value={editForm.condition || 'unverified'} onChange={e => setEditForm({ ...editForm, condition: e.target.value })} className="w-full rounded-lg border px-4 py-2">{['unverified','good','damaged','under_maintenance','unserviceable','condemned'].map(v => <option key={v} value={v}>{v.replaceAll('_',' ')}</option>)}</select></div>
                  <div><label className="block text-sm font-medium text-gray-700 mb-1">Ownership</label><select value={editForm.ownership_type || 'company'} onChange={e => setEditForm({ ...editForm, ownership_type: e.target.value })} className="w-full rounded-lg border px-4 py-2">{['company','client','rented','borrowed','third_party'].map(v => <option key={v} value={v}>{v.replaceAll('_',' ')}</option>)}</select></div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Size/Thread</label>
                    <input type="text" value={editForm.size_thread || ''} onChange={(e) => setEditForm({ ...editForm, size_thread: e.target.value })} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#0B3C6D]/20" />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Material</label>
                    <select value={editForm.material || ''} onChange={(e) => setEditForm({ ...editForm, material: e.target.value })} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#0B3C6D]/20">
                      <option value="">Select material...</option>
                      {['CHROME', 'HCHC', 'L80', 'NBR 90 DURO', 'NITRILE', 'STEEL', 'TEFLON'].map(material => <option key={material} value={material}>{material}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Model</label>
                    <input type="text" value={editForm.model || ''} onChange={(e) => setEditForm({ ...editForm, model: e.target.value })} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#0B3C6D]/20" />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Material No</label>
                    <input type="text" value={editForm.material_no || ''} onChange={(e) => setEditForm({ ...editForm, material_no: e.target.value })} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#0B3C6D]/20" />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Part Number</label>
                    <input type="text" value={editForm.part_number || ''} onChange={(e) => setEditForm({ ...editForm, part_number: e.target.value })} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#0B3C6D]/20" />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Category *</label>
                    <select value={editForm.category} onChange={(e) => setEditForm({ ...editForm, category: e.target.value })} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#0B3C6D]/20">
                      <option value="Saleable">Saleable</option>
                      <option value="Rental">Rental</option>
                      <option value="Both">Both</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Quantity *</label>
                    <input type="number" min="1" value={editForm.quantity} onChange={(e) => { const quantity = parseInt(e.target.value) || 0; setEditForm({ ...editForm, quantity, work_order_numbers: (editForm.work_order_numbers || []).slice(0, quantity) }); }} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#0B3C6D]/20" required />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-sm font-medium text-gray-700 mb-2">Work Order Numbers <span className="font-normal text-gray-500">(optional, one per unit)</span></label>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {Array.from({ length: Number(editForm.quantity) || 0 }, (_, index) => (
                        <input key={index} type="text" value={editForm.work_order_numbers?.[index] || ''} onChange={e => {
                          const work_order_numbers = Array.from({ length: Number(editForm.quantity) || 0 }, (_, i) => editForm.work_order_numbers?.[i] || '');
                          work_order_numbers[index] = e.target.value;
                          setEditForm({ ...editForm, work_order_numbers, work_order_number: '' });
                        }} className="w-full px-4 py-2 border border-gray-300 rounded-lg" placeholder={`Unit ${index + 1} W/O (optional)`} />
                      ))}
                    </div>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Min Quantity</label>
                    <input type="number" min="0" value={editForm.min_quantity || 1} onChange={(e) => setEditForm({ ...editForm, min_quantity: parseInt(e.target.value) || 0 })} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#0B3C6D]/20" />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Status</label>
                    <select value={editForm.status} onChange={(e) => setEditForm({ ...editForm, status: e.target.value as ToolStatus })} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#0B3C6D]/20">
                      <option value="available">Available</option>
                      <option value="in_use">In Use</option>
                      <option value="maintenance">Maintenance</option>
                      <option value="rentals">Rentals</option>
                      <option value="sold">Sold</option>
                      <option value="retired">Retired</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Location</label>
                    <input type="text" value={editForm.location || ''} onChange={(e) => setEditForm({ ...editForm, location: e.target.value })} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#0B3C6D]/20" placeholder="e.g., Warehouse A, PFT" />
                  </div>
                  <div className="md:col-span-2 border-t border-gray-200 pt-4 mt-2">
                    <h3 className="text-sm font-semibold text-gray-700 mb-3">Receiving Details</h3>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Received From</label>
                    <input type="text" value={editForm.received_from || ''} onChange={(e) => setEditForm({ ...editForm, received_from: e.target.value })} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#0B3C6D]/20" placeholder="e.g., Supplier name" />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Received By</label>
                    <input type="text" value={editForm.received_by || ''} onChange={(e) => setEditForm({ ...editForm, received_by: e.target.value })} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#0B3C6D]/20" placeholder="e.g., Staff name" />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">Vehicle Number</label>
                    <input type="text" value={editForm.vehicle_number || ''} onChange={(e) => setEditForm({ ...editForm, vehicle_number: e.target.value })} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#0B3C6D]/20" placeholder="e.g., ABC-1234" />
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Description</label>
                  <textarea value={editForm.description || ''} onChange={(e) => setEditForm({ ...editForm, description: e.target.value })} rows={3} className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#0B3C6D]/20" />
                </div>
                {addToolError && <p role="alert" className="text-sm text-red-600">{addToolError}</p>}
                <div className="flex flex-col-reverse sm:flex-row gap-3 pt-4">
                  <button type="button" onClick={() => setIsAddModalOpen(false)} className="flex-1 px-4 py-2 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50">Cancel</button>
                  <button type="button" onClick={queueCurrentTool} disabled={saving} className="flex-1 px-4 py-2 border border-[#0B3C6D] text-[#0B3C6D] rounded-lg hover:bg-blue-50 disabled:opacity-50">
                    Add Another Tool
                  </button>
                  <button type="button" onClick={handleAddNewTool} disabled={saving || (!editForm.name.trim() && queuedTools.length === 0)} className="flex-1 px-4 py-2 bg-[#0B3C6D] text-white rounded-lg hover:bg-[#0a325a] disabled:opacity-50 flex items-center justify-center gap-2">
                    {saving ? (
                      <><div className="animate-spin rounded-full h-4 w-4 border-2 border-white border-t-transparent"></div>Adding...</>
                    ) : queuedTools.length > 0 ? `Add ${queuedTools.length + (editForm.name.trim() ? 1 : 0)} Tool${queuedTools.length + (editForm.name.trim() ? 1 : 0) === 1 ? '' : 's'}` : 'Add Tool'}
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <style>{`
        @media print {
          body * { visibility: hidden; }
          #print-content, #print-content * { visibility: visible; }
          #print-content {
            position: fixed; left: 0; top: 0; width: 100%; height: 100%;
            background: white; z-index: 99999; overflow: auto;
          }
          #print-area { padding: 40px !important; }
          .no-print { display: none !important; }
          @page { margin: 15mm; size: A4 portrait; }
        }
      `}</style>
    </div>
  );
}


