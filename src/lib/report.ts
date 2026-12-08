import dayjs from 'dayjs';
import { jsPDF } from 'jspdf';
import autoTable, { type UserOptions } from 'jspdf-autotable';
import { formatCents } from '@/lib/money';
import { createClient } from '@/lib/supabase/client';
import type { ByTagRow, SeriesRow, Transaction } from '@/lib/types';

export const MAX_REPORT_MONTHS = 12;

/** Linhas por chamada: o PostgREST devolve no máximo 1000 (`max_rows`). */
const PAGE = 1000;

/** Dono dos dados, identificado no cabeçalho do PDF. */
export interface ReportUser {
  name: string;
  email: string;
}

export interface ReportData {
  from: string; // YYYY-MM-DD
  to: string; // YYYY-MM-DD
  series: SeriesRow[];
  expenseByTag: ByTagRow[];
  incomeByTag: ByTagRow[];
  transactions: Transaction[];
}

export async function fetchReportData(from: string, to: string): Promise<ReportData> {
  const supabase = createClient();

  async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T[]> {
    const { data, error } = await supabase.rpc(name, args);
    if (error) throw new Error(error.message);
    return (data ?? []) as T[];
  }

  async function allTransactions() {
    const rows: (Transaction & { total: number })[] = [];
    for (;;) {
      const page = await rpc<Transaction & { total: number }>('list_transactions', {
        p_from: from,
        p_to: to,
        p_sort: 'occurred_on',
        p_dir: 'asc',
        p_limit: PAGE,
        p_offset: rows.length,
      });
      rows.push(...page);
      if (page.length === 0 || rows.length >= page[0].total) return rows;
    }
  }

  const [series, expenseByTag, incomeByTag, transactions] = await Promise.all([
    rpc<SeriesRow>('dashboard_series', { p_from: from, p_to: to, p_unit: 'month' }),
    rpc<ByTagRow>('dashboard_by_tag', { p_from: from, p_to: to, p_type: 'expense' }),
    rpc<ByTagRow>('dashboard_by_tag', { p_from: from, p_to: to, p_type: 'income' }),
    allTransactions(),
  ]);

  return { from, to, series, expenseByTag, incomeByTag, transactions };
}

/** Relatório de outro usuário (só admin): o banco devolve as transações e os totais são somados aqui. */
export async function fetchUserReportData(userId: string, from: string, to: string): Promise<ReportData> {
  const { data, error } = await createClient().rpc('admin_report', { p_user: userId, p_from: from, p_to: to });
  if (error) throw new Error(error.message);
  const transactions = (data ?? []) as Transaction[];

  const series: SeriesRow[] = [];
  for (let m = dayjs(from); !m.isAfter(to); m = m.add(1, 'month')) {
    series.push({ period: m.format('YYYY-MM-DD'), income_cents: 0, expense_cents: 0 });
  }
  const tags = { income: new Map<string, ByTagRow>(), expense: new Map<string, ByTagRow>() };

  for (const t of transactions) {
    const month = series.find((s) => s.period.slice(0, 7) === t.occurred_on.slice(0, 7))!;
    month[t.type === 'income' ? 'income_cents' : 'expense_cents'] += t.amount_cents;

    for (const tag of t.tags.length ? t.tags : [{ id: null, name: 'Sem tag', color: '#adb5bd' }]) {
      const key = tag.id ?? '';
      const row = tags[t.type].get(key) ?? { tag_id: tag.id, tag_name: tag.name, color: tag.color, total_cents: 0 };
      row.total_cents += t.amount_cents;
      tags[t.type].set(key, row);
    }
  }

  const sorted = (map: Map<string, ByTagRow>) => [...map.values()].sort((a, b) => b.total_cents - a.total_cents);
  return { from, to, series, expenseByTag: sorted(tags.expense), incomeByTag: sorted(tags.income), transactions };
}

const MARGIN = 14;

type Rgb = [number, number, number];

// Cores do tema claro do app (globals.css e theme.ts): o PDF é sempre claro, por causa da impressão.
const BRAND: Rgb = [109, 74, 255];
const BRAND_SOFT: Rgb = [241, 237, 255];
const MINT: Rgb = [155, 232, 223];
const INCOME: Rgb = [5, 168, 154];
const EXPENSE: Rgb = [242, 102, 59];
const TEXT: Rgb = [20, 20, 20];
const MUTED: Rgb = [115, 115, 120];
const BORDER: Rgb = [231, 233, 242];
const SURFACE: Rgb = [246, 247, 251];

/** As mesmas fontes da tela; o jsPDF precisa dos arquivos .ttf (em public/fonts). */
const FONTS = [
  { file: 'Figtree-Regular.ttf', family: 'Figtree', style: 'normal' },
  { file: 'Figtree-SemiBold.ttf', family: 'Figtree', style: 'bold' },
  { file: 'BricolageGrotesque-Bold.ttf', family: 'Bricolage', style: 'bold' },
];

let fontFiles: Promise<string[]> | null = null;

function loadFonts() {
  fontFiles ??= Promise.all(
    FONTS.map(async ({ file }) => {
      const response = await fetch(`/fonts/${file}`);
      if (!response.ok) throw new Error('Não foi possível carregar as fontes do relatório.');
      const bytes = new Uint8Array(await response.arrayBuffer());
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(binary);
    }),
  ).catch((error) => {
    fontFiles = null; // permite tentar de novo
    throw error;
  });
  return fontFiles;
}

/** O mesmo desenho de components/logo.tsx (viewBox 32x32), em vetor. */
function drawLogo(doc: jsPDF, x: number, y: number, size: number) {
  const u = size / 32;
  doc.setFillColor(...BRAND);
  doc.roundedRect(x, y, size, size, 10 * u, 10 * u, 'F');

  // o "D": reta, duas curvas (meio círculo de raio 7) e reta de volta
  const k = 7 * 0.5523;
  doc.setDrawColor(255, 255, 255).setLineWidth(3 * u).setLineJoin('round');
  doc.lines(
    [
      [6.5 * u, 0],
      [k * u, 0, 7 * u, (7 - k) * u, 7 * u, 7 * u],
      [0, k * u, (k - 7) * u, 7 * u, -7 * u, 7 * u],
      [-6.5 * u, 0],
    ],
    x + 10 * u,
    y + 9 * u,
    [1, 1],
    'S',
    true,
  );

  doc.setFillColor(...MINT);
  doc.circle(x + 23.5 * u, y + 9.5 * u, 2.2 * u, 'F');
}

export async function buildReportPdf(data: ReportData, user: ReportUser): Promise<Blob> {
  const fonts = await loadFonts();
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  FONTS.forEach(({ file, family, style }, i) => {
    doc.addFileToVFS(file, fonts[i]);
    doc.addFont(file, family, style);
  });
  const width = doc.internal.pageSize.getWidth();
  const height = doc.internal.pageSize.getHeight();

  const income = data.series.reduce((acc, r) => acc + r.income_cents, 0);
  const expense = data.series.reduce((acc, r) => acc + r.expense_cents, 0);
  const balance = income - expense;

  // cabeçalho: logo + nome à esquerda, período à direita
  drawLogo(doc, MARGIN, 12, 11);
  doc.setFont('Bricolage', 'bold').setFontSize(17).setTextColor(...TEXT);
  doc.text('Duro.app', MARGIN + 14, 19.8);
  doc.setFont('Figtree', 'bold').setFontSize(10);
  doc.text(`${dayjs(data.from).format('DD/MM/YYYY')} a ${dayjs(data.to).format('DD/MM/YYYY')}`, width - MARGIN, 16.5, {
    align: 'right',
  });
  doc.setFont('Figtree', 'normal').setFontSize(8.5).setTextColor(...MUTED);
  doc.text(`Gerado em ${dayjs().format('DD/MM/YYYY HH:mm')}`, width - MARGIN, 21.5, { align: 'right' });
  doc.setDrawColor(...BORDER).setLineWidth(0.3);
  doc.line(MARGIN, 27, width - MARGIN, 27);

  doc.setFont('Bricolage', 'bold').setFontSize(20).setTextColor(...TEXT);
  doc.text('Relatório financeiro', MARGIN, 38);
  doc.setFont('Figtree', 'normal').setFontSize(10).setTextColor(...MUTED);
  // conta sem nome cadastrado: mostra só o e-mail
  doc.text([user.name, user.email].filter(Boolean).join(' · '), MARGIN, 44);

  // resumo em três cartões, como no dashboard (saldo em destaque na cor da marca)
  const gap = 4;
  const card = (width - MARGIN * 2 - gap * 2) / 3;
  [
    { label: 'Saldo do período', value: balance, color: [255, 255, 255] as Rgb, hero: true },
    { label: 'Receitas', value: income, color: INCOME, hero: false },
    { label: 'Despesas', value: expense, color: EXPENSE, hero: false },
  ].forEach(({ label, value, color, hero }, i) => {
    const x = MARGIN + i * (card + gap);
    doc.setFillColor(...(hero ? BRAND : SURFACE)).setDrawColor(...(hero ? BRAND : BORDER));
    doc.roundedRect(x, 50, card, 22, 4, 4, 'FD');
    doc.setFont('Figtree', 'normal').setFontSize(9).setTextColor(...(hero ? BRAND_SOFT : MUTED));
    doc.text(label, x + 5, 57.5);
    doc.setFont('Bricolage', 'bold').setFontSize(15).setTextColor(...color);
    doc.text(formatCents(value), x + 5, 66);
  });

  let y = 84;

  /**
   * Título de seção + tabela. As colunas em `right` (valores) ficam alinhadas à direita;
   * `color` pinta o texto de uma célula do corpo.
   */
  function section(
    title: string,
    right: number[],
    options: UserOptions,
    color?: (row: number, column: number) => Rgb | undefined,
  ) {
    // não deixa o título sozinho no pé da página
    if (y > height - 40) {
      doc.addPage();
      y = 18;
    }
    doc.setFont('Bricolage', 'bold').setFontSize(12).setTextColor(...TEXT);
    doc.text(title, MARGIN, y);
    autoTable(doc, {
      startY: y + 3,
      margin: { left: MARGIN, right: MARGIN, bottom: 16 },
      theme: 'plain',
      styles: {
        font: 'Figtree',
        fontSize: 9,
        cellPadding: 2.2,
        textColor: TEXT,
        lineColor: BORDER,
        lineWidth: { bottom: 0.2 },
      },
      headStyles: { fontStyle: 'bold', fontSize: 8.5, textColor: MUTED, fillColor: SURFACE },
      didParseCell: (hook) => {
        if (right.includes(hook.column.index)) hook.cell.styles.halign = 'right';
        if (hook.section !== 'body') return;
        const paint = color?.(hook.row.index, hook.column.index);
        if (paint) hook.cell.styles.textColor = paint;
      },
      ...options,
    });
    y = (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 11;
  }

  section(
    'Mês a mês',
    [1, 2, 3],
    {
      head: [['Mês', 'Receitas', 'Despesas', 'Saldo']],
      body: data.series.map((r) => [
        dayjs(r.period).format('MM/YYYY'),
        formatCents(r.income_cents),
        formatCents(r.expense_cents),
        formatCents(r.income_cents - r.expense_cents),
      ]),
    },
    (_, column) => (column === 1 ? INCOME : column === 2 ? EXPENSE : undefined),
  );

  for (const [title, rows, total, tint] of [
    ['Despesas por tag', data.expenseByTag, expense, EXPENSE],
    ['Receitas por tag', data.incomeByTag, income, INCOME],
  ] as const) {
    if (rows.length === 0) continue;
    section(
      title,
      [1, 2],
      {
        head: [['Tag', 'Valor', '% do total']],
        body: rows.map((r) => [
          r.tag_name,
          formatCents(r.total_cents),
          `${((r.total_cents / total) * 100).toFixed(1).replace('.', ',')}%`,
        ]),
      },
      (_, column) => (column === 1 ? tint : undefined),
    );
  }

  section(
    'Transações',
    [3],
    {
      head: [['Data', 'Descrição', 'Tags', 'Valor']],
      body: data.transactions.length
        ? data.transactions.map((t) => [
            dayjs(t.occurred_on).format('DD/MM/YYYY'),
            t.installments ? `${t.description} (${t.installment}/${t.installments})` : t.description,
            t.tags.map((g) => g.name).join(', '),
            `${t.type === 'expense' ? '- ' : '+ '}${formatCents(t.amount_cents)}`,
          ])
        : [[{ content: 'Sem transações no período.', colSpan: 4 }]],
      columnStyles: { 0: { cellWidth: 23 }, 2: { cellWidth: 40 }, 3: { cellWidth: 32 } },
    },
    (row, column) => {
      if (column !== 3 || !data.transactions[row]) return undefined;
      return data.transactions[row].type === 'income' ? INCOME : EXPENSE;
    },
  );

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFont('Figtree', 'normal').setFontSize(8).setTextColor(...MUTED);
    doc.text('Duro.app', MARGIN, height - 8);
    doc.text(`Página ${i} de ${pages}`, width - MARGIN, height - 8, { align: 'right' });
  }

  return doc.output('blob');
}
