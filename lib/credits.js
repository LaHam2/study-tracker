// Credits over the whole degree (not per semester): course categories of the ETH course catalogue and the
// minimum credits of the D-MATH programme regulations, checked against the courses the student logs.
//
// Source: ETH Zurich, Programme Regulations 2012 of the Master's degree programme in Mathematics
// (RSETHZ 324.1.0900.11), Art. 31 and 32 as amended by the D-MATH Department Conference on 23.05.2023
// (in force since 01.06.2023), confirmed by the D-MATH welcome slides of 14.09.2026.
import crypto from 'node:crypto';

export const SOURCES = [
  { label: 'Règlement du Master (2012, Art. 32 révisé le 23.05.2023)', url: 'https://ethz.ch/content/dam/ethz/special-interest/math/department/Studies/enrolled-students/math-msc-regulations-2012-en.pdf' },
  { label: 'D-MATH, séance d’accueil Master du 14.09.2026', url: 'https://ethz.ch/content/dam/ethz/special-interest/math/department/Studies/enrolled-students/welcome-events/2026-09-14_Master_Mathematics.pdf' },
];

/** Categories of a course unit in the ETH course catalogue (MSc Mathematics / Applied Mathematics). */
export const CATEGORIES = [
  { id: 'core_applied', label: 'Cours principaux — maths appliquées', official: 'Core Courses: Applied Mathematics and Further Application-Oriented Fields', group: 'ce', applied: true, core: true, graded: true },
  { id: 'core_pure', label: 'Cours principaux — maths pures', official: 'Core Courses: Pure Mathematics', group: 'ce', core: true, graded: true },
  { id: 'elective_applied', label: 'Cours à option — maths appliquées', official: 'Electives: Applied Mathematics and Further Application-Oriented Fields', group: 'ce', applied: true, graded: true },
  { id: 'elective_pure', label: 'Cours à option — maths pures', official: 'Electives: Pure Mathematics', group: 'ce', graded: true },
  { id: 'application_area', label: 'Application Area', official: 'Application Area', group: 'aa', graded: true },
  { id: 'seminar', label: 'Séminaire', official: 'Seminars', group: 'ss', passFail: true },
  { id: 'semester_paper', label: 'Semester paper', official: 'Semester Papers', group: 'ss', passFail: true },
  { id: 'gess', label: 'Science in Perspective (GESS)', official: 'Science in Perspective', group: 'gess', graded: true },
  { id: 'thesis', label: 'Mémoire de Master', official: 'Master’s Thesis', group: 'thesis', graded: true },
  { id: 'additional', label: 'Exigences supplémentaires (Auflagen)', official: 'Additional Admission Requirements', group: 'none', graded: true, note: 'Ne compte jamais dans les 90 crédits.' },
  { id: 'outside', label: 'Hors cursus', official: 'Course Units outside the Curriculum', group: 'none', graded: true, note: 'Listé à part dans le relevé de notes, hors des 90 crédits.' },
];
const CAT = new Map(CATEGORIES.map((c) => [c.id, c]));

export const APPLICATION_AREAS = [
  'Atmospherical Physics', 'Biology', 'Control and Automation', 'Economics', 'Finance', 'Image Processing and Computer Vision',
  'Information and Communication Technology', 'Machine Learning', 'Material Modelling and Simulation', 'Quantum Chemistry',
  'Systems Design', 'Theoretical Physics', 'Transportation Science',
];

export const PROGRAMMES = {
  'msc-applied-math': { id: 'msc-applied-math', name: 'MSc Applied Mathematics', article: 'Art. 32', total: 90, hasArea: true },
  'msc-math': { id: 'msc-math', name: 'MSc Mathematics', article: 'Art. 31', total: 90, hasArea: false },
};

export const STATUSES = ['passed', 'enrolled', 'planned', 'failed'];

// ---------- input validation ----------
const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export function normalizeSettings(raw = {}) {
  const programme = PROGRAMMES[raw.programme] ? raw.programme : 'msc-applied-math';
  const applicationArea = APPLICATION_AREAS.includes(raw.applicationArea) ? raw.applicationArea : str(raw.applicationArea, 80);
  return { programme, applicationArea };
}

export function normalizeEntry(raw = {}) {
  const category = CAT.has(raw.category) ? raw.category : null;
  if (!category) throw new Error('catégorie inconnue');
  const title = str(raw.title, 200);
  if (!title) throw new Error('titre manquant');
  const credits = Number(raw.credits);
  if (!Number.isFinite(credits) || credits <= 0 || credits > 60) throw new Error('crédits invalides (entre 0,5 et 60)');
  const status = STATUSES.includes(raw.status) ? raw.status : 'planned';
  let grade = raw.grade === '' || raw.grade == null ? null : Number(raw.grade);
  if (grade != null && (!Number.isFinite(grade) || grade < 1 || grade > 6)) throw new Error('note invalide (1 à 6)');
  if (status !== 'passed' || CAT.get(category).passFail) grade = null; // seminars and semester papers are pass/fail
  return {
    id: typeof raw.id === 'string' && /^cr-[\w-]{4,40}$/.test(raw.id) ? raw.id : `cr-${crypto.randomUUID().slice(0, 8)}`,
    title,
    code: str(raw.code, 40),
    credits: Math.round(credits * 2) / 2,
    category,
    status,
    grade: grade == null ? null : Math.round(grade * 100) / 100,
    semester: str(raw.semester, 40),
    area: category === 'application_area' ? str(raw.area, 80) : '',
    inArea: category === 'semester_paper' ? Boolean(raw.inArea) : false,
    courseId: typeof raw.courseId === 'string' ? raw.courseId.slice(0, 40) : null,
    note: str(raw.note, 500),
  };
}

// ---------- evaluation ----------
const sum = (list) => list.reduce((s, e) => s + e.credits, 0);

/** Totals and requirement checks for one set of entries (e.g. only passed ones, or passed + planned). */
function evaluateSet(entries, settings) {
  const prog = PROGRAMMES[settings.programme];
  const by = (pred) => entries.filter(pred);
  const cat = (id) => sum(by((e) => e.category === id));
  const areaOk = (e) => !prog.hasArea || !settings.applicationArea || !e.area || e.area === settings.applicationArea;
  const aaIn = prog.hasArea ? sum(by((e) => e.category === 'application_area' && areaOk(e))) : 0;
  const aaOut = sum(by((e) => e.category === 'application_area')) - aaIn;

  const core = cat('core_applied') + cat('core_pure');
  const ce = core + cat('elective_applied') + cat('elective_pure');
  const applied = cat('core_applied') + cat('elective_applied');
  const seminars = cat('seminar');
  const papers = cat('semester_paper');
  const ss = seminars + papers;
  const gess = cat('gess');
  const thesis = cat('thesis');
  const nSeminars = by((e) => e.category === 'seminar').length;
  const nPapers = by((e) => e.category === 'semester_paper').length;
  const paperInArea = by((e) => e.category === 'semester_paper' && e.inArea).length;

  // Only these categories fill the gap between the minimums (78) and 90 (Art. 31/32 Para. 2).
  const counted = ce + (prog.hasArea ? aaIn : 0) + ss + Math.min(gess, 2) + Math.min(thesis, 30);
  const req = (id, label, have, need, extra = {}) => ({ id, label, have, need, ok: have >= need, ...extra });

  let requirements;
  if (prog.id === 'msc-applied-math') {
    requirements = [
      req('ce', 'Cours principaux et cours à option', ce, 26, {
        children: [
          req('core', 'dont cours principaux (purs ou appliqués)', core, 14),
          req('applied', 'dont maths appliquées (principaux ou option)', applied, 14),
        ],
      }),
      req('aa', `Application Area${settings.applicationArea ? ` — ${settings.applicationArea}` : ''}`, aaIn, 8, settings.applicationArea ? {} : { warn: 'Choisis ton Application Area.' }),
      req('ss', 'Séminaires et semester papers', ss, 12, {
        children: [
          req('papers', 'dont semester papers', papers, 8),
          req('paperArea', 'semester paper dans ton Application Area', paperInArea, 1, { unit: 'count' }),
          req('count', 'nombre de séminaires + semester papers', nSeminars + nPapers, 2, { unit: 'count' }),
        ],
      }),
      req('gess', 'Science in Perspective (GESS)', gess, 2),
      req('thesis', 'Mémoire de Master', thesis, 30),
    ];
  } else {
    requirements = [
      req('ce', 'Cours principaux et cours à option', ce, 38, { children: [req('core', 'dont cours principaux', core, 14)] }),
      req('ss', 'Séminaires et semester papers', ss, 8, {
        children: [
          req('seminars', 'dont séminaires', seminars, 4),
          req('count', 'nombre de séminaires + semester papers', nSeminars + nPapers, 2, { unit: 'count' }),
        ],
      }),
      req('gess', 'Science in Perspective (GESS)', gess, 2),
      req('thesis', 'Mémoire de Master', thesis, 30),
    ];
  }
  requirements.unshift(req('total', 'Total pour le diplôme', counted, prog.total));
  const allOk = (list) => list.every((r) => r.ok && (!r.children || allOk(r.children)));

  // Additional requirements and courses outside the curriculum are not part of the degree average.
  const graded = entries.filter((e) => e.grade != null && e.status === 'passed' && CAT.get(e.category).group !== 'none');
  const gw = sum(graded);
  return {
    counted,
    byCategory: Object.fromEntries(CATEGORIES.map((c) => [c.id, cat(c.id)])),
    notCounted: {
      gessExtra: Math.max(0, gess - 2),
      otherArea: aaOut, // other application areas, or any application area in the MSc Mathematics
      additional: cat('additional'),
      outside: cat('outside'),
    },
    requirements,
    complete: allOk(requirements),
    average: gw ? Math.round((graded.reduce((s, e) => s + e.grade * e.credits, 0) / gw) * 100) / 100 : null,
    gradedCredits: gw,
  };
}

/** obtained: passed courses only; projected: passed + enrolled + planned (failed never count). */
export function evaluate(entries, settings) {
  const s = normalizeSettings(settings);
  return {
    obtained: evaluateSet(entries.filter((e) => e.status === 'passed'), s),
    projected: evaluateSet(entries.filter((e) => e.status !== 'failed'), s),
  };
}
