'use client';

import { useState } from 'react';
import dayjs from 'dayjs';
import { useMutation } from '@tanstack/react-query';
import { Alert, Button, Group, Paper, Stack, Text } from '@mantine/core';
import { MonthPickerInput } from '@mantine/dates';
import { IconCalendar, IconDownload, IconFileSearch } from '@tabler/icons-react';
import { usePrivacy } from '@/components/privacy';
import { PdfPreview } from '@/components/reports/pdf-preview';
import { buildReportPdf, MAX_REPORT_MONTHS, type ReportData, type ReportUser } from '@/lib/report';

const FMT = 'YYYY-MM-DD';

/** Último mês permitido para um período que começa em `start`. */
const lastAllowed = (start: string) => dayjs(start).add(MAX_REPORT_MONTHS - 1, 'month').format(FMT);

interface Props {
  user: ReportUser;
  load: (from: string, to: string) => Promise<ReportData>;
}

/** Filtro de período, preview e download do relatório. */
export function ReportGenerator({ user, load }: Props) {
  const { hidden } = usePrivacy();
  // primeiro dia do mês inicial e do mês final
  const [start, setStart] = useState(() => dayjs().startOf('month').format(FMT));
  const [end, setEnd] = useState(start);

  const report = useMutation({
    mutationFn: async () => {
      const from = start;
      const to = dayjs(end).endOf('month').format(FMT);
      const file = await buildReportPdf(await load(from, to), user);
      const name = `relatorio-duro-${dayjs(from).format('YYYY-MM')}-a-${dayjs(to).format('YYYY-MM')}.pdf`;
      return { file, name };
    },
  });

  function changeStart(value: string) {
    setStart(value);
    // mantém o fim dentro do intervalo permitido
    if (end < value) setEnd(value);
    else if (end > lastAllowed(value)) setEnd(lastAllowed(value));
    report.reset();
  }

  function download() {
    if (!report.data) return;
    const url = URL.createObjectURL(report.data.file);
    const link = document.createElement('a');
    link.href = url;
    link.download = report.data.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  const picker = {
    leftSection: <IconCalendar size={16} />,
    valueFormat: 'MMM/YYYY',
    allowDeselect: false,
    w: { base: '100%', xs: 180 },
  } as const;

  return (
    <Stack gap="lg">
      <Paper withBorder p="lg">
        <Group align="flex-end" gap="md">
          <MonthPickerInput {...picker} label="De" value={start} onChange={(v) => v && changeStart(v)} />
          <MonthPickerInput
            {...picker}
            label="Até"
            value={end}
            minDate={start}
            maxDate={lastAllowed(start)}
            onChange={(v) => {
              if (!v) return;
              setEnd(v);
              report.reset();
            }}
          />
          <Button
            leftSection={<IconFileSearch size={16} />}
            loading={report.isPending}
            onClick={() => report.mutate()}
            w={{ base: '100%', xs: 'auto' }}
          >
            Gerar relatório
          </Button>
        </Group>
        <Text size="xs" c="dimmed" mt="sm">
          Período máximo de {MAX_REPORT_MONTHS} meses.
        </Text>
      </Paper>

      {report.error && (
        <Alert color="red" title="Não foi possível gerar o relatório">
          {report.error.message}
        </Alert>
      )}

      {report.data && (
        <Paper withBorder p={{ base: 'sm', sm: 'lg' }}>
          <Group justify="space-between" mb="md" gap="sm">
            <Text ff="heading" fw={700} fz="lg">
              Preview
            </Text>
            <Button variant="light" leftSection={<IconDownload size={16} />} onClick={download}>
              Baixar PDF
            </Button>
          </Group>
          {hidden && (
            <Text size="sm" c="dimmed" mb="sm">
              Preview borrado porque os valores estão ocultos. O arquivo baixado mostra os valores.
            </Text>
          )}
          <PdfPreview file={report.data.file} blurred={hidden} />
        </Paper>
      )}
    </Stack>
  );
}
