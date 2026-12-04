// Pure file classifier: decides what a course file is (script, sheet, solution, …) and its number.

export const KINDS = {
  script: 'Script / lecture notes',
  slides: 'Slides',
  sheet: 'Exercise sheet',
  sheets_all: 'All sheets (one PDF)',
  solution: 'Solution',
  exam: 'Exam',
  exam_solution: 'Exam solution',
  book: 'Book',
  paper: 'Paper',
  notes: 'My own notes',
  code: 'Code / project',
  other: 'Other',
  ignored: 'Ignored (not course material)',
};

export const KIND_LABELS_FR = {
  script: 'Lecture notes',
  slides: 'Slides',
  sheet: 'Série',
  sheets_all: 'Toutes les séries (1 PDF)',
  solution: 'Solution',
  exam: 'Examen',
  exam_solution: 'Solution d’examen',
  book: 'Livre',
  paper: 'Article',
  notes: 'Mes notes',
  code: 'Code / projet',
  other: 'Autre',
  ignored: 'Ignoré',
};

const CODE_EXT = new Set(['.py', '.ipynb', '.java', '.c', '.h', '.cpp', '.hpp', '.js', '.ts', '.rs', '.go',
  '.hs', '.ml', '.scala', '.kt', '.jl', '.r', '.m', '.sql', '.zip', '.tar', '.gz', '.sh']);
const NOTES_EXT = new Set(['.tex', '.md', '.txt', '.lyx', '.org']);

/** Lower-case, strip accents (ü → u, é → e, ö → o) and also map German digraphs (ue → u etc.). */
export function normalizeName(s) {
  return s
    .toLowerCase()
    .replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/ß/g, 'ss')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/loesung/g, 'losung').replace(/uebung/g, 'ubung').replace(/pruefung/g, 'prufung');
}

export function extOf(name) {
  const lower = name.toLowerCase();
  for (const multi of ['.synctex.gz', '.run.xml', '.tar.gz']) if (lower.endsWith(multi)) return multi;
  const i = lower.lastIndexOf('.');
  return i > 0 ? lower.slice(i) : '';
}

// Word boundary that treats digits, _, -, ., space as separators: "sheet08", "Blatt_3", "ex04".
const B = '(?:^|[^a-z])';
const SOLUTION_RE = new RegExp(`${B}(sol|sols|solution|solutions|lsg|losung|losungen|musterlosung|musterlosungen|corrige|corriges|correction|corrections|answers?|loesungsvorschlag|losungsvorschlag|korrektur)(?=[^a-z]|$)`);
const EXAM_RE = new RegExp(`${B}(exam|exams|examen|klausur|klausuren|prufung|midterm|final|finals|partiel|probeklausur|mock)(?=[^a-z]|$)`);
const SLIDES_RE = new RegExp(`${B}(slides?|folien|beamer|handout|presentation|transparents)(?=[^a-z]|$)`);
const BOOK_RE = new RegExp(`${B}(book|buch|livre|textbook|lehrbuch|isbn)(?=[^a-z]|$)`);
const PAPER_RE = /(^|[^a-z0-9])(arxiv|paper|article)([^a-z]|$)|(^|[^0-9])\d{4}\.\d{4,5}(v\d+)?([^0-9]|$)/;
const NOTES_RE = new RegExp(`${B}(my ?notes|mes ?notes|notes ?perso|mitschrift|zusammenfassung|summary|resume|cheat ?sheet|spickzettel|fiche|meine)(?=[^a-z]|$)`);
const SCRIPT_RE = new RegExp(`${B}(script|skript|skriptum|lecture ?notes|notes ?de ?cours|polycopie|poly|vorlesungsskript|cours)(?=[^a-z]|$)`);
const ALL_RE = new RegExp(`${B}(all|alle|tous|toutes|complete|compilation|gesammelt|sammlung)(?=[^a-z]|$)`);

// Sheet keyword followed (possibly after separators / "no.", "nr.") by a number.
const SHEET_WORDS = [
  'problem ?sets?', 'problemset', 'problem_set', 'exercise ?sheets?', 'exercises?', 'exercices?', 'ex', 'exo', 'exos',
  'sheets?', 'serie', 'series', 'assignments?', 'ass', 'blatt', 'ubungsblatt', 'ubungsblatter', 'ubung', 'ubungen', 'hw',
  'homework', 'homeworks', 'ps', 'td', 'tp', 'tutorial', 'tut', 'aufgabenblatt', 'aufgaben', 'devoir', 'dm', 'feuille',
];
const SOLUTION_WORDS = ['sol', 'sols', 'solutions?', 'lsg', 'losung', 'losungen', 'musterlosung', 'corriges?', 'correction'];
const NUMBER_TAIL = '[\\s_\\-.#:]*(?:no\\.?|nr\\.?|n°|num(?:ber|ero)?)?[\\s_\\-.#:]*0*(\\d{1,3})(?![0-9])';
const SHEET_NUM_RE = new RegExp(`${B}(?:${SHEET_WORDS.join('|').replace(/ /g, '[\\s_\\-]*')})${NUMBER_TAIL}`);
const SOLUTION_NUM_RE = new RegExp(`${B}(?:${SOLUTION_WORDS.join('|')})${NUMBER_TAIL}`);
const SHEET_WORD_RE = new RegExp(`${B}(?:${SHEET_WORDS.join('|').replace(/ /g, '[\\s_\\-]*')})(?=[^a-z]|$)`);
const LECTURE_NUM_RE = new RegExp(`${B}(?:lecture|lect|lec|vl|vorlesung|cours|lesson|week|woche|semaine|chapter|chap|ch|kapitel|kap|lektion)${NUMBER_TAIL}`);

function firstNumber(s) {
  const m = s.match(/(?:^|[^0-9])0*(\d{1,3})(?![0-9])/);
  return m ? Number(m[1]) : null;
}

/**
 * Classify one file.
 * @param {object} f
 * @param {string} f.name   file name ("Blatt 3.pdf")
 * @param {string} [f.rel]  path relative to the configured folder ("Lösungen/Blatt 3.pdf")
 * @param {string} [f.role] where it was found: 'script' (the chosen lecture-notes PDF), 'sheets', 'extra'
 * @returns {{kind: string, number: number|null}}
 */
export function classify({ name, rel = name, role = 'extra' }) {
  const ext = extOf(name);
  if (role === 'script') return { kind: 'script', number: null };

  const base = normalizeName(name.slice(0, name.length - ext.length));
  const dirs = normalizeName(rel.split('/').slice(0, -1).join('/'));
  const full = `${dirs} ${base}`;

  if (ext === '.ipynb') {
    // Exercise sessions published as notebooks ("Tutorial 03 - PINN Training (Solution).ipynb") count as sheets.
    const n = sheetNumber(base) ?? (role === 'sheets' ? sheetNumber(normalizeName(rel)) : null);
    if (n !== null) return { kind: SOLUTION_RE.test(base) ? 'solution' : 'sheet', number: n };
  }
  if (CODE_EXT.has(ext)) return { kind: 'code', number: null };
  if (NOTES_EXT.has(ext)) {
    // My own LaTeX / Markdown write-ups (of sheets or anything else) are my notes, not course material.
    return { kind: 'notes', number: sheetNumber(base) };
  }
  if (ext !== '.pdf' && ext !== '.djvu' && ext !== '.ps') {
    return { kind: 'other', number: null };
  }

  const isSolution = SOLUTION_RE.test(base) || (SOLUTION_RE.test(dirs) && !SOLUTION_RE.test(base) && !EXAM_RE.test(base));
  const isExam = EXAM_RE.test(base) || (EXAM_RE.test(dirs) && !SHEET_NUM_RE.test(base));

  if (isExam) return { kind: SOLUTION_RE.test(full) ? 'exam_solution' : 'exam', number: null };
  if (NOTES_RE.test(full)) return { kind: 'notes', number: sheetNumber(base) };

  const sheetNo = sheetNumber(base);
  if (isSolution) return { kind: 'solution', number: sheetNo ?? (role === 'sheets' ? firstNumber(base) : null) };

  if (sheetNo !== null) return { kind: 'sheet', number: sheetNo };
  if (SHEET_WORD_RE.test(base)) {
    if (ALL_RE.test(base) || /s$|en$/.test(base.trim())) return { kind: 'sheets_all', number: null };
    return { kind: role === 'sheets' ? 'sheets_all' : 'sheet', number: null };
  }

  if (SLIDES_RE.test(full)) return { kind: 'slides', number: lectureNumber(base) };
  if (BOOK_RE.test(full)) return { kind: 'book', number: null };
  if (PAPER_RE.test(full)) return { kind: 'paper', number: null };

  const lec = lectureNumber(base);
  if (lec !== null) return { kind: 'slides', number: lec };
  if (SCRIPT_RE.test(full)) return { kind: 'script', number: null };

  // Inside the sheets folder, a bare number ("03.pdf", "Serie/3.pdf") is a sheet.
  if (role === 'sheets') {
    const n = firstNumber(base);
    if (n !== null) return { kind: SHEET_WORD_RE.test(dirs) || dirs === '' ? 'sheet' : 'sheet', number: n };
  }
  return { kind: 'other', number: null };
}

export function sheetNumber(base) {
  const m = base.match(SHEET_NUM_RE) || base.match(SOLUTION_NUM_RE);
  return m ? Number(m[1]) : null;
}

export function lectureNumber(base) {
  const m = base.match(LECTURE_NUM_RE);
  return m ? Number(m[1]) : null;
}

/**
 * Pair sheets with their solutions and flag duplicates.
 * @param {Array<{path:string, kind:string, number:number|null}>} files  files of ONE course (effective kind/number)
 * @returns {Array<{number:number, sheets:string[], solutions:string[], duplicate:boolean}>} sorted by number
 */
export function pairSheets(files) {
  const by = new Map();
  for (const f of files) {
    if ((f.kind !== 'sheet' && f.kind !== 'solution') || f.number == null) continue;
    if (!by.has(f.number)) by.set(f.number, { number: f.number, sheets: [], solutions: [], duplicate: false });
    by.get(f.number)[f.kind === 'sheet' ? 'sheets' : 'solutions'].push(f.path);
  }
  const out = [...by.values()].sort((a, b) => a.number - b.number);
  for (const p of out) p.duplicate = p.sheets.length > 1 || p.solutions.length > 1;
  return out;
}

/** Should this path segment / file be skipped by the scanner? */
export function isIgnored(segment, isDir, ignore) {
  if (ignore.prefixes.some((p) => segment.startsWith(p))) return true;
  if (isDir) return ignore.dirs.includes(segment);
  if (ignore.names.includes(segment)) return true;
  const lower = segment.toLowerCase();
  return ignore.extensions.some((e) => lower.endsWith(e));
}
