import type { DiagramData } from '@erdhub/domain';

/** 엔티티별 컬럼 정의서(한 시트) */
export async function exportExcel(data: DiagramData): Promise<Blob> {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('ERD');
  ws.columns = [
    { width: 10 },
    { width: 20 },
    { width: 20 },
    { width: 14 },
    { width: 18 },
    { width: 10 },
    { width: 14 },
    { width: 30 },
  ];
  const domains = new Map(data.domains.map((d) => [d.id, d]));
  const fk = new Set(data.relations.flatMap((r) => r.mappings.map((m) => m.childColumnId)));
  const border = { style: 'thin' as const, color: { argb: 'FFD0D5DD' } };
  const cellStyle = { top: border, left: border, bottom: border, right: border };

  for (const e of data.entities) {
    const title = ws.addRow([e.name && e.name !== e.pName ? `${e.name} (${e.pName})` : e.pName]);
    title.font = { bold: true, size: 12 };
    if (e.comment) ws.addRow([e.comment]).font = { italic: true, color: { argb: 'FF667085' } };
    const head = ws.addRow([
      '키',
      '논리명',
      '물리명',
      '도메인',
      '타입',
      'NULL 허용',
      '기본값',
      '코멘트',
    ]);
    head.font = { bold: true };
    head.eachCell((c) => {
      c.border = cellStyle;
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF2F4F7' } };
    });
    for (const c of e.columns) {
      const d = c.domainId ? domains.get(c.domainId) : undefined;
      const key = [c.pk && 'PK', fk.has(c.id) && 'FK'].filter(Boolean).join(', ');
      const row = ws.addRow([
        key,
        c.name,
        c.pName,
        d?.name ?? '',
        c.type,
        c.nullable ? 'Y' : 'N',
        c.default,
        c.comment,
      ]);
      row.eachCell({ includeEmpty: true }, (cell) => {
        cell.border = cellStyle;
        cell.alignment = { vertical: 'top', wrapText: true };
      });
    }
    ws.addRow([]);
  }
  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}
