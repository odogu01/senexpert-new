'use client';
import Link from 'next/link';
import { useProfile } from '@/hooks/api';

export default function SettingsPage() {
  const { data: profile } = useProfile();
  return <main className="space-y-4"><h1 className="text-2xl font-bold text-gray-900">Settings</h1>
    <section className="space-y-3 rounded-xl border bg-white p-5"><h2 className="font-semibold">Account</h2>
      <p className="text-sm text-gray-600">{profile?.full_name || 'Account'} · {profile?.email || ''}</p>
      <Link href="/dashboard/profile" className="text-sm text-[#0B3C6D] underline">Manage profile</Link>
    </section>
    <section className="space-y-3 rounded-xl border bg-white p-5"><h2 className="font-semibold">Notifications</h2>
      <p className="text-sm text-gray-600">View your received notifications and mark them as read.</p>
      <Link href="/dashboard/notifications" className="text-sm text-[#0B3C6D] underline">Open notifications</Link>
    </section>
    <section className="space-y-2 rounded-xl border bg-white p-5"><h2 className="font-semibold">Company configuration</h2>
      <p className="text-sm text-gray-600">The company timezone is configured in the deployment environment using COMPANY_TIMEZONE.</p>
    </section>
  </main>;
}
