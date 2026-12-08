import type { Metadata } from 'next';
import { ReportsView } from '@/components/reports/reports-view';
import { requireProfile } from '@/lib/auth';

export const metadata: Metadata = { title: 'Relatórios' };

export default async function ReportsPage() {
  const profile = await requireProfile();
  return <ReportsView user={{ name: profile.name, email: profile.email }} />;
}
