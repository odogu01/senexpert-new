'use client';
import { useQuery } from '@tanstack/react-query';
import { getAuthHeaders } from '@/lib/query';

export default function ContactMessagesPage() {
  const { data = [], isLoading, isError } = useQuery({
    queryKey: ['contact-messages'],
    enabled: typeof window !== 'undefined' && !!localStorage.getItem('senexpert_token'),
    queryFn: async () => {
      const res = await fetch('/api/contact-messages', { headers: getAuthHeaders() });
      const json = await res.json();
      if (!json.success) throw new Error('Unable to load contact messages');
      return json.data as Array<{ id: string; name: string; email: string; phone?: string; service?: string; message: string; created_at: string }>;
    },
  });
  return <main className="space-y-4"><h1 className="text-2xl font-bold">Contact messages</h1>
    <p className="text-sm text-gray-600">Messages submitted through the public website.</p>
    {isLoading && <p>Loading messages…</p>}
    {isError && <p role="alert">Unable to load messages.</p>}
    {!isLoading && !isError && !data.length && <p>No messages received.</p>}
    {data.map(m => <article key={m.id} className="space-y-2 rounded-xl border bg-white p-4"><h2 className="font-semibold">{m.name}</h2><p className="text-sm"><a className="text-[#0B3C6D] underline" href={`mailto:${encodeURIComponent(m.email)}`}>{m.email}</a> · {m.phone || 'No phone'} · {m.service || 'General enquiry'}</p><p className="text-xs text-gray-500">{new Date(m.created_at).toLocaleString()}</p><p className="whitespace-pre-wrap text-sm">{m.message}</p></article>)}
  </main>;
}
