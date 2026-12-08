'use client';

import { Stack } from '@mantine/core';
import { PageHeader } from '@/components/page-header';
import { ReportGenerator } from '@/components/reports/report-generator';
import { fetchReportData, type ReportUser } from '@/lib/report';

export function ReportsView({ user }: { user: ReportUser }) {
  return (
    <Stack gap="lg">
      <PageHeader title="Relatórios" description="Exporte em PDF os dados de um período." />
      <ReportGenerator user={user} load={fetchReportData} />
    </Stack>
  );
}
