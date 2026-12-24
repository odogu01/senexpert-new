'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useTools, useMaintenance, useProfile } from '@/hooks/api';
import { downloadAnnualWorkbook } from '@/lib/annualInventoryExport';

export default function ReportsPage() {
  const { data: profile } = useProfile();
  const allowed = ['super_admin','admin','dev'].includes(profile?.role || '');
  const { data: tools = [], isError: toolsError, isLoading: toolsLoading } = useTools();
  const { data: maintenance = [], isError: maintenanceError } = useMaintenance();
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0,7));
  const [message, setMessage] = useState('');
  const exportTools = () => {
    downloadAnnualWorkbook([['Active inventory'], ['Tool','Part number','Quantity','Status','Location'], ...tools.map(t => [t.name,t.part_number,t.quantity,t.status,t.location])], 'active-inventory');
    setMessage('Inventory workbook prepared.');
  };
  const exportMaintenance = () => {
    downloadAnnualWorkbook([['Maintenance status'], ['Tool','Type','Scheduled date','Status'], ...maintenance.map(m => [m.tool_name,m.maintenance_type,m.scheduled_date,m.status])], 'maintenance-status');
    setMessage('Maintenance workbook prepared.');
  };
  const exportMonthly = () => {
    const records = maintenance.filter(m => String(m.created_at || '').startsWith(month));
    downloadAnnualWorkbook([['Monthly maintenance summary',month], ['Records',records.length], ['Tool','Type','Status'], ...records.map(m => [m.tool_name,m.maintenance_type,m.status])], `maintenance-${month}`);
    setMessage('Monthly workbook prepared.');
  };
  const button = 'rounded-lg bg-[#0B3C6D] px-4 py-2 text-sm font-medium text-white disabled:opacity-50';
  return <main className="space-y-5">
    <header><h1 className="text-2xl font-bold text-gray-900">Reports</h1><p className="text-sm text-gray-600">Download inventory and maintenance reports.</p></header>
    {!allowed && <p>Report exports are available to administrators.</p>}
    {allowed && <>
      {(toolsError || maintenanceError) && <p role="alert" className="text-red-700">Some report data could not be loaded.</p>}
      <section className="grid gap-4 md:grid-cols-2">
        <article className="space-y-3 rounded-xl border bg-white p-5"><h2 className="font-semibold">Active inventory</h2><p className="text-sm text-gray-600">Export {tools.length} tool records.</p><button className={button} disabled={toolsLoading || toolsError} onClick={exportTools}>Export inventory</button></article>
        <article className="space-y-3 rounded-xl border bg-white p-5"><h2 className="font-semibold">Maintenance status</h2><p className="text-sm text-gray-600">Export {maintenance.length} maintenance records.</p><button className={button} disabled={maintenanceError} onClick={exportMaintenance}>Export maintenance</button></article>
        <article className="space-y-3 rounded-xl border bg-white p-5"><h2 className="font-semibold">Monthly maintenance summary</h2><input type="month" aria-label="Report month" value={month} onChange={e => setMonth(e.target.value)} className="rounded border px-3 py-2"/><button className={button} disabled={!month || maintenanceError} onClick={exportMonthly}>Export month</button></article>
        <article className="space-y-3 rounded-xl border bg-white p-5"><h2 className="font-semibold">Annual reconciliation</h2><Link className="text-[#0B3C6D] underline" href="/dashboard/annual-reconciliation">Compare years and export reports</Link></article>
        {['super_admin','dev'].includes(profile?.role || '') && <article className="space-y-3 rounded-xl border bg-white p-5"><h2 className="font-semibold">Audit trail</h2><Link className="text-[#0B3C6D] underline" href="/dashboard/audit-logs">View audit logs</Link></article>}
      </section>
    </>}
    {message && <p role="status" className="text-sm text-green-700">{message}</p>}
  </main>;
}
