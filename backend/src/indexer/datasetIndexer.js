import fs from 'node:fs';

/**
 * Parses a CSV into a typed, profiled dataset: column types, null counts,
 * numeric stats, and distinct values for categorical columns.
 */
export function indexDatasetFile(file, id, name) {
  return indexDatasetText(fs.readFileSync(file, 'utf8'), id, name, file);
}

export function indexDatasetText(text, id, name, sourceFile = null) {
  const rows = parseCsv(text);
  if (rows.length < 2) throw new Error('CSV needs a header row and at least one data row');
  const header = rows[0];
  const records = rows.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));

  const columns = header.map((colName) => profileColumn(colName, records));
  // Coerce numeric columns in place so analysis works on numbers.
  for (const col of columns) {
    if (col.type === 'number') {
      for (const rec of records) rec[col.name] = rec[col.name] === '' ? null : Number(rec[col.name]);
    }
  }

  return {
    id,
    name,
    sourceFile,
    rowCount: records.length,
    columns,
    records,
  };
}

function profileColumn(name, records) {
  const values = records.map((r) => r[name]).filter((v) => v !== '' && v != null);
  const numeric = values.every((v) => v !== '' && !Number.isNaN(Number(v)));
  const dateLike = !numeric && values.every((v) => /^\d{4}-\d{2}(-\d{2})?/.test(String(v)));
  const distinct = [...new Set(values.map(String))];

  const col = {
    name,
    type: numeric ? 'number' : dateLike ? 'date' : 'string',
    nullCount: records.length - values.length,
    distinctCount: distinct.length,
  };

  if (numeric) {
    const nums = values.map(Number).sort((a, b) => a - b);
    const sum = nums.reduce((a, b) => a + b, 0);
    const mean = sum / nums.length;
    const variance = nums.reduce((a, b) => a + (b - mean) ** 2, 0) / nums.length;
    col.stats = {
      count: nums.length,
      min: nums[0],
      max: nums[nums.length - 1],
      mean: round(mean),
      median: round(nums[Math.floor(nums.length / 2)]),
      std: round(Math.sqrt(variance)),
      p25: round(nums[Math.floor(nums.length * 0.25)]),
      p75: round(nums[Math.floor(nums.length * 0.75)]),
    };
  } else if (dateLike && values.length) {
    const sorted = values.map(String).sort();
    col.range = [sorted[0], sorted[sorted.length - 1]];
    if (distinct.length <= 12) col.values = distinct;
  } else if (distinct.length <= 12) {
    col.values = distinct;
  }
  return col;
}

function round(x) {
  return Math.round(x * 100) / 100;
}

/** Minimal CSV parser with quoted-field support. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((f) => f !== '')) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length) {
    row.push(field);
    if (row.some((f) => f !== '')) rows.push(row);
  }
  return rows;
}
