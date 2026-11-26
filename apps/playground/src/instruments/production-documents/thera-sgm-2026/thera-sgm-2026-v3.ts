/* eslint-disable perfectionist/sort-objects */

import { defineInstrument } from '/runtime/v1/@opendatacapture/runtime-core';
import type { FormInstrument } from '/runtime/v1/@opendatacapture/runtime-core';
import { z } from '/runtime/v1/zod@3.x';

export const THERA_NAMES = {
  V0: 'THERA_SGM_2026_V0',
  V1: 'THERA_SGM_2026_V1',
  V2: 'THERA_SGM_2026_V2',
  V3: 'THERA_SGM_2026_V3',
  V4: 'THERA_SGM_2026_V4'
} as const;

export type TheraVisit = keyof typeof THERA_NAMES;
export const THERA_VISIT_ORDER: readonly TheraVisit[] = ['V0', 'V1', 'V2', 'V3', 'V4'];
export const THERA_RETIRED_INSTRUMENT_NAME = 'THERA_SGM_2026_END';

export const THERA_INCLUSIONS = ['inclusion_1', 'inclusion_2', 'inclusion_3', 'inclusion_4'] as const;
export const THERA_EXCLUSIONS = [
  'exclusion_1',
  'exclusion_2',
  'exclusion_3',
  'exclusion_4',
  'exclusion_5',
  'exclusion_6'
] as const;
export const THERA_VAGINAL_ITEMS = ['vhi_elasticity', 'vhi_secretions', 'vhi_ph', 'vhi_epithelium', 'vhi_moisture'];
export const THERA_VULVAR_ITEMS = [
  'vulvar_labia',
  'vulvar_clitoris',
  'vulvar_vestibule',
  'vulvar_color',
  'vulvar_pain'
];

export function getTheraVisit(name: string): TheraVisit | undefined {
  return (Object.keys(THERA_NAMES) as TheraVisit[]).find((visit) => THERA_NAMES[visit] === name);
}

export function isTheraPatientCode(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function parseTheraDate(value: unknown): Date | undefined {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(`${value}T12:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : undefined;
}

export function theraDateToISO(value: unknown): string | undefined {
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value.toISOString().slice(0, 10) : undefined;
  }
  if (typeof value !== 'string') return undefined;
  const display = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  const canonical = display ? `${display[3]}-${display[2]}-${display[1]}` : value;
  return parseTheraDate(canonical) ? canonical : undefined;
}

export function formatTheraDate(value: unknown): string | undefined {
  const canonical = theraDateToISO(value);
  return canonical ? `${canonical.slice(8, 10)}/${canonical.slice(5, 7)}/${canonical.slice(0, 4)}` : undefined;
}

export function theraToday(): string {
  return new Date().toISOString().slice(0, 10);
}

export function theraSum(data: { [key: string]: unknown }, keys: readonly string[]): number | undefined {
  if (!keys.every((key) => typeof data[key] === 'number' && Number.isFinite(data[key]))) return undefined;
  return keys.reduce((total, key) => total + (data[key] as number), 0);
}

export function isTheraEligible(data: { [key: string]: unknown }): boolean {
  const vhi = theraSum(data, THERA_VAGINAL_ITEMS);
  return (
    data.informed_consent === 'si' &&
    THERA_INCLUSIONS.every((key) => data[key] === 'si') &&
    THERA_EXCLUSIONS.every((key) => data[key] === 'no') &&
    typeof data.age === 'number' &&
    data.age >= 18 &&
    ((vhi !== undefined && vhi < 15) ||
      (typeof data.eva_dryness === 'number' && data.eva_dryness >= 5) ||
      (typeof data.eva_dyspareunia === 'number' && data.eva_dyspareunia >= 5))
  );
}

export function theraVisitWindow(visit: TheraVisit, reference: string): undefined | { max: string; min: string } {
  const settings = { V1: [1, 7], V2: [3, 14], V3: [6, 28], V4: [12, 45] } as const;
  if (visit === 'V0') return undefined;
  const date = parseTheraDate(reference);
  if (!date) return undefined;
  const [months, days] = settings[visit];
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  const min = new Date(date);
  const max = new Date(date);
  min.setUTCDate(min.getUTCDate() - days);
  max.setUTCDate(max.getUTCDate() + days);
  return { max: max.toISOString().slice(0, 10), min: min.toISOString().slice(0, 10) };
}

export type TheraStoredVisit = {
  data: { [key: string]: unknown };
  edition?: number;
  id: string;
  visit: TheraVisit;
};

export function usesFlexibleTheraVisits(internal?: null | { edition: number; name: string }): boolean {
  return Boolean(internal && getTheraVisit(internal.name) && internal.edition >= 10);
}

export function theraPatientContext(records: TheraStoredVisit[], patientCode: string) {
  const patient = records.filter((record) => record.data.patient_code === patientCode);
  const baseline = patient.find((record) => record.visit === 'V0');
  const first = patient.find((record) => record.visit === 'V1');
  return { baseline, first, patient };
}

export function missingTheraPrerequisite(visit: TheraVisit, records: TheraStoredVisit[], patientCode: string) {
  const patient = records.filter((record) => record.data.patient_code === patientCode);
  return THERA_VISIT_ORDER.slice(0, THERA_VISIT_ORDER.indexOf(visit)).find(
    (previous) => !patient.some((record) => record.visit === previous)
  );
}

export function canStartTheraVisit(
  visit: TheraVisit,
  records: TheraStoredVisit[],
  patientCode: string,
  flexibleVisits = false
): boolean {
  if (flexibleVisits) {
    return (
      isTheraPatientCode(patientCode) &&
      !records.some((record) => record.visit === visit && record.data.patient_code === patientCode)
    );
  }
  if (visit === 'V0') return true;
  const { baseline, patient } = theraPatientContext(records, patientCode);
  return (
    isTheraPatientCode(patientCode) &&
    Boolean(baseline && isTheraEligible(baseline.data)) &&
    !missingTheraPrerequisite(visit, records, patientCode) &&
    !patient.some((record) => record.visit === visit || record.visit === 'V4')
  );
}

export function theraPatientVisitWindow(visit: TheraVisit, records: TheraStoredVisit[], patientCode: string) {
  const { baseline, first } = theraPatientContext(records, patientCode);
  const reference = theraDateToISO(visit === 'V1' ? baseline?.data.visit_date : first?.data.visit_date);
  return reference ? theraVisitWindow(visit, reference) : undefined;
}

export function canOpenTheraVisit(
  visit: TheraVisit,
  records: TheraStoredVisit[],
  patientCode: string,
  today = theraToday()
): boolean {
  if (!canStartTheraVisit(visit, records, patientCode)) return false;
  if (visit === 'V0') return true;
  const window = theraPatientVisitWindow(visit, records, patientCode);
  return Boolean(parseTheraDate(today) && window && today >= window.min && today <= window.max);
}

export function theraVisitDateWarning(visit: TheraVisit, data: { [key: string]: unknown }): string | undefined {
  if (visit === 'V0') return undefined;
  const reference = theraDateToISO(visit === 'V1' ? data.baseline_date : data.first_visit_date);
  const window = reference ? theraVisitWindow(visit, reference) : undefined;
  if (!window) return undefined;
  return `El periodo de esta visita debe estar entre ${formatTheraDate(window.min)} y ${formatTheraDate(window.max)}.`;
}

export function theraVisitDateError(
  visit: TheraVisit,
  data: { [key: string]: unknown },
  flexibleVisits = false
): string | undefined {
  const date = theraDateToISO(data.visit_date);
  if (!date) {
    return data.visit_date === undefined || data.visit_date === ''
      ? 'Este campo es obligatorio'
      : 'Introduzca una fecha válida (DD/MM/AAAA)';
  }
  const messages: string[] = [];
  const testDates = data._thera_test_dates === true;
  if (!flexibleVisits && !testDates && date > theraToday()) messages.push('La fecha no puede ser futura.');
  if (visit !== 'V0') {
    const reference = theraDateToISO(visit === 'V1' ? data.baseline_date : data.first_visit_date);
    const window = reference ? theraVisitWindow(visit, reference) : undefined;
    if (!window && !flexibleVisits) messages.push('Se requiere una fecha de referencia guardada válida.');
    else if (window && !flexibleVisits && !testDates && (date < window.min || date > window.max)) {
      messages.push(
        `La visita debe realizarse entre ${formatTheraDate(window.min)} y ${formatTheraDate(window.max)}, ambos incluidos.`
      );
    }
    const baseline = theraDateToISO(data.baseline_date);
    if (baseline && date < baseline) messages.push('La visita no puede preceder a la visita basal.');
    if (visit !== 'V1' && reference && date < reference) {
      messages.push('La visita no puede preceder a la primera visita.');
    }
  }
  return messages.length ? messages.join(' ') : undefined;
}

export function validateTheraVisit(
  visit: TheraVisit,
  data: { [key: string]: unknown },
  records: TheraStoredVisit[],
  editingId?: string,
  allowTestDates = false,
  flexibleVisits = false
): string | undefined {
  if (!isTheraPatientCode(data.patient_code)) return 'Código de paciente THERA no válido.';
  if (
    records.some(
      (record) => record.id !== editingId && record.visit === visit && record.data.patient_code === data.patient_code
    )
  ) {
    return 'Ya existe esta visita para el código de paciente.';
  }
  const { baseline, first, patient } = theraPatientContext(records, data.patient_code);
  const visitDate = data.visit_date;
  if (
    !parseTheraDate(visitDate) ||
    typeof visitDate !== 'string' ||
    (!flexibleVisits && !allowTestDates && visitDate > theraToday())
  ) {
    return flexibleVisits
      ? 'La fecha de visita debe ser válida (DD/MM/AAAA).'
      : 'La fecha de visita debe ser válida y no puede ser futura.';
  }
  if (flexibleVisits) {
    for (const [key, reference] of [
      ['baseline_date', baseline],
      ['first_visit_date', first]
    ] as const) {
      if (key === 'first_visit_date' && (visit === 'V0' || visit === 'V1')) continue;
      const submittedReference = data[key];
      if (submittedReference !== undefined && submittedReference !== reference?.data.visit_date) {
        return 'Las fechas de referencia deben coincidir con las visitas guardadas del mismo paciente.';
      }
    }
    if (visit !== 'V0' && baseline && !isTheraEligible(baseline.data)) {
      return 'La visita basal guardada no cumple los criterios de aptitud.';
    }
    const position = THERA_VISIT_ORDER.indexOf(visit);
    for (const saved of patient) {
      if (saved.id === editingId) continue;
      const savedDate = theraDateToISO(saved.data.visit_date);
      if (!savedDate) continue;
      const savedPosition = THERA_VISIT_ORDER.indexOf(saved.visit);
      if ((savedPosition < position && savedDate > visitDate) || (savedPosition > position && savedDate < visitDate)) {
        return 'La fecha no respeta el orden cronológico de las visitas guardadas del mismo paciente.';
      }
    }
    return undefined;
  }
  if (visit === 'V0') return undefined;
  if (!baseline || !isTheraEligible(baseline.data)) return 'Se requiere una visita basal apta para este paciente.';
  if (data.baseline_date !== baseline.data.visit_date || data.site_hospital !== baseline.data.site_hospital) {
    return 'La fecha basal y el hospital deben coincidir con la visita basal guardada.';
  }
  if (!editingId && patient.some((record) => record.visit === 'V4')) {
    return 'El estudio ya está completado con la cuarta visita.';
  }
  if (visitDate < String(baseline.data.visit_date)) return 'La fecha no puede ser anterior a la visita basal.';
  if (visit !== 'V1' && !first) return 'Se requiere la visita V1 (pauta completa) guardada.';
  if (visit !== 'V1' && data.first_visit_date !== first?.data.visit_date) {
    return 'La fecha de pauta completa debe coincidir con la visita V1 guardada.';
  }
  const missing = missingTheraPrerequisite(visit, records, data.patient_code);
  if (missing) return `Se requiere la visita ${missing} guardada antes de registrar la visita ${visit}.`;
  const previous = patient.find((record) => record.visit === THERA_VISIT_ORDER[THERA_VISIT_ORDER.indexOf(visit) - 1]);
  const previousDate = theraDateToISO(previous?.data.visit_date);
  if (previousDate && visitDate < previousDate)
    return 'La fecha no puede ser anterior a la visita precedente guardada.';
  const window = theraVisitWindow(visit, String(visit === 'V1' ? baseline.data.visit_date : first?.data.visit_date));
  if (!window) return 'No se puede calcular la ventana de visita.';
  return theraVisitDateError(visit, { ...data, _thera_test_dates: allowTestDates });
}

type Values = { [key: string]: unknown };
type Field = FormInstrument.StaticField<'en'>;
type Fields = FormInstrument.Fields<FormInstrument.Data, 'en'>;
type Group = FormInstrument.FieldsGroup<FormInstrument.Data, 'en'>;

const yesNo = { si: 'Sí', no: 'No' };
const requiredText = z.string().trim().min(1, 'Este campo es obligatorio');
const spanishValidationError: z.ZodErrorMap = (issue, context) => {
  switch (issue.code) {
    case z.ZodIssueCode.invalid_type:
      return {
        message:
          context.data === undefined
            ? 'Este campo es obligatorio'
            : issue.expected === 'integer'
              ? 'Introduzca un número entero'
              : issue.expected === 'number'
                ? 'Introduzca un número válido'
                : 'Introduzca una respuesta válida'
      };
    case z.ZodIssueCode.too_small:
      return {
        message:
          issue.type === 'number'
            ? `El valor debe ser ${issue.inclusive ? 'mayor o igual que' : 'mayor que'} ${issue.minimum}`
            : issue.type === 'set' || issue.type === 'array'
              ? 'Seleccione al menos una respuesta o añada un registro'
              : 'Este campo es obligatorio'
      };
    case z.ZodIssueCode.too_big:
      return {
        message:
          issue.type === 'number'
            ? `El valor debe ser ${issue.inclusive ? 'menor o igual que' : 'menor que'} ${issue.maximum}`
            : 'La respuesta supera el tamaño permitido'
      };
    case z.ZodIssueCode.invalid_enum_value:
    case z.ZodIssueCode.invalid_literal:
      return { message: 'Seleccione una de las opciones disponibles' };
    case z.ZodIssueCode.invalid_date:
      return { message: 'Introduzca una fecha válida (DD/MM/AAAA)' };
    case z.ZodIssueCode.custom:
      return { message: issue.message ?? 'Revise la respuesta introducida' };
    default:
      return { message: 'Introduzca una respuesta válida' };
  }
};
const dateSchema = z
  .union([z.string(), z.date(), z.undefined()], {
    errorMap: (_issue, context) => ({
      message: context.data === undefined ? 'Este campo es obligatorio' : 'Introduzca una fecha válida (DD/MM/AAAA)'
    })
  })
  .transform((value, context) => {
    const canonical = theraDateToISO(value);
    if (!canonical) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          value === undefined || value === '' ? 'Este campo es obligatorio' : 'Introduzca una fecha válida (DD/MM/AAAA)'
      });
      return undefined;
    }
    return canonical;
  });
const optionalDate = dateSchema.optional();
const clinicalVisibilityDeps = ['informed_consent', 'consent_date', ...THERA_INCLUSIONS];

const requiredLabel = (label: string) => (label.endsWith(' *') ? label : `${label} *`);
const radio = (label: string, options: { [key: string]: string } = yesNo): FormInstrument.StringField<'en'> => ({
  kind: 'string',
  variant: 'radio',
  label: requiredLabel(label),
  options
});
const text = (label: string, required = true): FormInstrument.StringField<'en'> => ({
  kind: 'string',
  variant: 'input',
  label: required ? requiredLabel(label) : label
});
const dateField = (
  label: string,
  disabled = false
): FormInstrument.DateField<'en'> & { displayFormat: 'dd/MM/yyyy' } => ({
  kind: 'date',
  displayFormat: 'dd/MM/yyyy',
  label: disabled ? label : requiredLabel(label),
  disabled
});
const numeric = (label: string, min: number, max?: number): Field => ({
  kind: 'number',
  variant: 'input',
  label: requiredLabel(label),
  min,
  ...(max === undefined ? {} : { max })
});
const score = (label: string, options: { [key: number]: string }): Field => ({
  kind: 'number',
  variant: 'radio',
  label: requiredLabel(label),
  options
});
const optionsFrom = (labels: string[], start = 1): { [key: number]: string } =>
  Object.fromEntries(labels.map((label, index) => [index + start, label]));

function conditional(field: Field, deps: string[], predicate: (data: Values) => boolean) {
  return {
    kind: 'dynamic' as const,
    deps,
    render: (data: FormInstrument.PartialData) => (predicate(data) ? field : null)
  };
}

const vaginalLabels: [string, string[]][] = [
  ['Elasticidad vaginal', ['Ausente', 'Escasa', 'Aceptable', 'Buena', 'Excelente']],
  ['Volumen de flujo', ['Ausente', 'Escaso', 'Capa fina en la superficie', 'Capa moderada', 'Normal']],
  ['pH vaginal', ['> 6.1', '5.6 a 6', '5.5', '4.7 a 6', '< 4.6']],
  [
    'Integridad del epitelio',
    ['Petequias espontáneas', 'Sangra al menor contacto', 'Sangra al rascado', 'Epitelio no friable', 'Normal']
  ],
  ['Humedad', ['Ausente, superficie inflamada', 'Ausente, superficie normal', 'Mínima', 'Moderada', 'Normal']]
];
const vulvarLabels: [string, string[]][] = [
  ['Labios mayores y menores', ['Normal', 'Pérdida leve', 'Pérdida moderada', 'Pérdida leve o desaparición']],
  [
    'Clítoris',
    [
      'Tamaño normal',
      'Disminución leve tamaño',
      'Disminución moderada tamaño',
      'Disminución severa tamaño o indetectable'
    ]
  ],
  [
    'Vestíbulo y elasticidad',
    ['Normal', 'Disminución o estenosis leve', 'Disminución o estenosis moderada', 'Disminución o estenosis severa']
  ],
  ['Color', ['Normal', 'Palidez leve', 'Palidez moderada', 'Palidez severa']],
  ['Molestias y dolor', ['No', 'Leve durante coito', 'Moderado durante coito', 'Severo durante coito']]
];
const fsfiQuestions = [
  '¿Con qué frecuencia experimentó deseo o interés sexual?',
  '¿Con qué frecuencia sintió excitación sexual durante la actividad sexual o coito vaginal?',
  '¿Con qué frecuencia consiguió lubricación vaginal (humedad vaginal) durante la actividad sexual o coito vaginal?',
  'Cuando tuvo una estimulación sexual o coito vaginal, ¿con qué frecuencia consiguió el orgasmo (clímax)?',
  '¿Cuánta satisfacción sintió con su vida sexual en general?',
  '¿Con cuánta frecuencia sintió molestias o dolor después del coito vaginal?'
];
const frequency = {
  siempre: 'Casi siempre o siempre',
  mayoria: 'La mayoría de las veces (más de la mitad de las veces)',
  mitad: 'A veces (aproximadamente la mitad de las veces)',
  pocas: 'Pocas veces (menos de la mitad de las veces)',
  nunca: 'Casi nunca o nunca'
};
const cervantesQuestions = [
  'Tengo sensación de sequedad en mis genitales (vulva o vagina)',
  'Tengo molestias en mis genitales, como escozor, ardor, picor',
  'Se me escapa la orina al hacer esfuerzos',
  'Tengo que ir rápido al baño porque si no se me escapa la orina',
  'Mis molestias genitales me limitan mis actividades cotidianas (trabajas, actividades domésticas, aseo, etc)',
  'Noto molestias genitales al caminar o hacer ejercicio',
  'Noto molestias genitales por la noche y me limitan el descanso',
  'Mis molestias genitales condicionan la elección de mi ropa interior',
  'Estoy preocupada por mis molestias genitales',
  'El actual aspecto de mis genitales no me agrada',
  'Los síntomas que noto me hacen sentirme mayor',
  'Mis molestias genitales hacen que disminuya mi deseo sexual',
  'Tengo dolor durante la actividad sexual',
  'Mi vida sexual no es satisfactoria debido a mis síntomas genitales',
  'Siento poca lubricación/sequedad durante la actividad sexual'
];

const visit = 'V3' as TheraVisit;
const baseline = visit === 'V0';
const fullAssessment = ['V0', 'V1', 'V2', 'V4'].includes(visit);
const cervantes = ['V0', 'V2', 'V4'].includes(visit);
const hasDeviceQuestion = visit === 'V0' || visit === 'V1';
const visitTitle = {
  V0: 'Visita basal',
  V1: 'Primera visita',
  V2: 'Segunda visita',
  V3: 'Tercera visita',
  V4: 'Cuarta visita'
}[visit];
const studyDescription =
  'Eficacia de las infiltraciones vaginales de complejos híbridos cooperativos de ácido hialurónico para el tratamiento del síndrome genitourinario de la menopausia en mujeres con antecedentes de cáncer de mama.';
const shape: { [key: string]: z.ZodType<FormInstrument.Data[string]> } = {
  study_visit: z.string().optional(),
  patient_code: requiredText,
  site_hospital: requiredText,
  visit_date: dateSchema
};
const groups: Group[] = [
  {
    title: 'Datos de la visita',
    description:
      'Fechas en formato DD/MM/AAAA. La identificación del investigador queda vinculada a la sesión autenticada.',
    fields: {
      patient_code: {
        ...text('Código de paciente'),
        description: 'Introduzca el mismo código en todas las visitas de la paciente, aunque no conste la visita basal.'
      },
      ...(!baseline
        ? { site_hospital: { kind: 'string' as const, variant: 'select' as const, label: 'Hospital *', options: {} } }
        : {}),
      visit_date: baseline
        ? dateField('Fecha de visita')
        : {
            kind: 'dynamic',
            deps: ['patient_code', 'baseline_date', ...(visit !== 'V1' ? ['first_visit_date'] : [])],
            render: (data) => ({
              ...dateField('Fecha de visita'),
              description: theraVisitDateWarning(visit, data)
            })
          }
    }
  }
];
const active = (data: Values) =>
  !baseline ||
  (data.informed_consent === 'si' &&
    Boolean(theraDateToISO(data.consent_date)) &&
    THERA_INCLUSIONS.every((key) => data[key] === 'si'));
const addGroup = (title: string, fields: Fields, description?: string) =>
  groups.push({ title, fields, ...(description ? { description } : {}) });
const clinical = (field: Field, extraDeps: string[] = [], predicate: (data: Values) => boolean = () => true) =>
  conditional(
    field,
    [...(baseline ? clinicalVisibilityDeps : []), ...extraDeps],
    (data) => active(data) && predicate(data)
  );
const requiredWhen: { deps: string[]; key: string; predicate: (data: Values) => boolean }[] = [];

function addClinical(
  key: string,
  schema: z.ZodType<FormInstrument.Data[string]>,
  field: Field,
  fields: Fields,
  deps: string[] = [],
  predicate: (data: Values) => boolean = () => true
) {
  shape[key] = schema.optional();
  fields[key] = clinical({ ...field, label: requiredLabel(field.label) }, deps, predicate);
  requiredWhen.push({ key, deps, predicate: (data) => active(data) && predicate(data) });
}

if (!baseline) {
  shape.baseline_date = optionalDate;
  if (visit !== 'V1') {
    shape.first_visit_date = optionalDate;
  }
}

if (baseline) {
  shape.informed_consent = z.enum(['si', 'no']);
  shape.consent_date = optionalDate;
  addGroup('Consentimiento informado', {
    informed_consent: radio('¿La paciente ha firmado el consentimiento informado?'),
    consent_date: conditional(
      dateField('Fecha de firma del consentimiento'),
      ['informed_consent'],
      (data) => data.informed_consent === 'si'
    )
  });
  const inclusionLabels = [
    'El paciente presenta antecedentes de cáncer de mama hormonodependiente y está libre de enfermedad',
    'El paciente presenta un estado posmenopáusico natural o inducido, definido por criterios STRAW+10',
    'El paciente presenta atrofia vulvovaginal: índice de salud vaginal <15 o dispareunia y/o sequedad vaginal EVA ≥5',
    'El paciente tiene ≥18 años y ha firmado el consentimiento informado'
  ];
  const exclusionLabels = [
    'El paciente presenta una contraindicación o advertencia para el uso de complejos híbridos cooperativos de ácido hialurónico según la IFU (p.ej. inflamación, embarazo, lactancia, alergia)',
    'El paciente presenta lesiones vaginales, cervicales o genitales; sangrado genital no investigado; enfermedad cutánea en la zona a tratar; predisposición a cicatrices hipertróficas o queloides',
    'El paciente presenta trastornos de coagulación o cáncer cervical, de ovario o uterino en el momento de la inclusión',
    'El paciente presenta infección bacteriana, fúngica o vírica vulvovaginal o urinaria, o ha recibido tratamiento para dichas afecciones en el último mes',
    'El paciente ha recibido infiltraciones vaginales de ácido hialurónico, radiofrecuencia, PRP o láser vaginal en el último año',
    'El paciente no puede cumplir los procedimientos, no es candidato adecuado a juicio del investigador o participa en otro estudio relacionado'
  ];
  const consentGate = (field: Field) =>
    conditional(field, ['informed_consent'], (data) => data.informed_consent === 'si');
  const inclusionFields: Fields = {};
  const exclusionFields: Fields = {};
  THERA_INCLUSIONS.forEach((key, index) => {
    shape[key] = z.enum(['si', 'no']).optional();
    inclusionFields[key] = consentGate(radio(`${index + 1}. ${inclusionLabels[index]}`));
  });
  THERA_EXCLUSIONS.forEach((key, index) => {
    shape[key] = z.enum(['si', 'no']).optional();
    exclusionFields[key] = consentGate(radio(`${index + 1}. ${exclusionLabels[index]}`));
  });
  addGroup('Criterios de inclusión (todos deben ser SÍ)', inclusionFields);
  addGroup('Criterios de exclusión (todos deben ser NO)', exclusionFields);
  addGroup('Hospital', {
    site_hospital: {
      kind: 'string',
      variant: 'select',
      label: '¿En qué hospital se visita el paciente? *',
      options: {}
    }
  });
}

{
  const evaFields: Fields = {};
  for (const [key, label] of [
    ['eva_dryness', 'Sequedad vaginal'],
    ['eva_dyspareunia', 'Dispareunia (dolor)']
  ]) {
    shape[key!] = z.number().int().min(0).max(10).optional();
    const field: Field = {
      kind: 'number',
      variant: 'input',
      label: requiredLabel(`${label!} (0–10)`),
      description: 'Introduzca un número entero del 0 al 10. 0 = sin síntomas; 10 = máxima intensidad imaginable.',
      min: 0,
      max: 10
    };
    evaFields[key!] = baseline
      ? conditional(field, ['informed_consent'], (data) => data.informed_consent === 'si')
      : field;
  }
  addGroup(
    'Escala visual análoga para síndrome genitourinario',
    evaFields,
    'Escala del 0 al 10: marque el número que mejor describa la intensidad de la sequedad vaginal y el dolor genital. El 0 significa que no presenta síntomas y el 10 la máxima intensidad imaginable. De forma orientativa: 1-3 = leve, 4-6 = moderado y 7-10 = intenso.'
  );
  if (fullAssessment) {
    const vaginalFields: Fields = {};
    THERA_VAGINAL_ITEMS.forEach((key, index) => {
      shape[key] = z.number().int().min(1).max(5).optional();
      const [label, labels] = vaginalLabels[index]!;
      vaginalFields[key] = baseline
        ? conditional(score(label, optionsFrom(labels)), ['informed_consent'], (data) => data.informed_consent === 'si')
        : score(label, optionsFrom(labels));
    });
    addGroup(
      'Índice de salud vaginal (investigador)',
      vaginalFields,
      'El investigador deberá completar el índice de salud vaginal. Debe seleccionar el valor (1-5) correspondiente para cada uno de los cinco parámetros (elasticidad vaginal, secreciones, pH, integridad de la mucosa e hidratación) según la exploración ginecológica. La puntuación total (5-25) se obtiene sumando los ítems. Valores más bajos indican mayor atrofia vaginal y valores más altos mejor estado vaginal.'
    );
    const fsfiFields: Fields = {};
    fsfiQuestions.forEach((label, index) => {
      const options = index === 0 ? frequency : { sin_actividad: 'Sin actividad sexual', ...frequency };
      addClinical(
        `fsfi_${index + 1}`,
        z.enum(Object.keys(options) as [string, ...string[]]),
        radio(`${index + 1}. ${label}`, options),
        fsfiFields
      );
    });
    addGroup(
      'Función sexual femenina (FSFI-6)',
      fsfiFields,
      'Responda a cada pregunta pensando en su experiencia durante las últimas 4 semanas y marque la opción que mejor la describa. No existen preguntas correctas o incorrectas. Es importante contestar con sinceridad. Si no ha tenido actividad sexual en este periodo, seleccione la opción “Sin actividad sexual” cuando corresponda. Toda la información será tratada de forma confidencial.'
    );
    const vulvarFields: Fields = {};
    THERA_VULVAR_ITEMS.forEach((key, index) => {
      const [label, labels] = vulvarLabels[index]!;
      addClinical(key, z.number().int().min(0).max(3), score(label, optionsFrom(labels, 0)), vulvarFields);
    });
    addGroup(
      'Índice de salud vulvar (investigador)',
      vulvarFields,
      'El investigador deberá completar el índice de salud vulvar. Debe seleccionar la puntuación (0-3) para cada ítem (labios menores y mayores, clítoris, vestíbulo y elasticidad, color, y dolor) según la exploración ginecológica. La suma total indica el grado de afectación. Puntuaciones: 0-5 corresponde a atrofia leve; 5-10 moderada; >10 corresponde a atrofia severa.'
    );
  }
  if (cervantes) {
    const cervantesFields: Fields = {};
    cervantesQuestions.forEach((label, index) => {
      if (index === 11) {
        addClinical(
          'sexual_activity_4_weeks',
          z.enum(['si', 'no']),
          radio('¿Ha tenido actividad sexual en las últimas 4 semanas? (coito, masturbación, caricias, etc.)'),
          cervantesFields
        );
      }
      addClinical(
        `cervantes_${index + 1}`,
        z.number().int().min(1).max(5),
        score(
          `${index + 1}. ${label}`,
          optionsFrom([
            'En total desacuerdo',
            'En desacuerdo',
            'Ni en acuerdo ni en desacuerdo',
            'De acuerdo',
            'Totalmente de acuerdo'
          ])
        ),
        cervantesFields,
        index >= 11 ? ['sexual_activity_4_weeks'] : [],
        index >= 11 ? (data) => data.sexual_activity_4_weeks === 'si' : () => true
      );
    });
    addGroup(
      'Calidad de vida (Escala Cervantes-SGM)',
      cervantesFields,
      'Por favor lea atentamente cada una de las preguntas que vienen a continuación. Este cuestionario le pide que responda según una escala del 1 al 5, donde 1 significa “totalmente en desacuerdo” y 5 “totalmente de acuerdo”, con opciones intermedias. Las preguntas se refieren a posibles síntomas o molestias en la zona genital (vulva y/o vagina) durante las últimas 4 semanas. Algunas preguntas (12 a 15) tratan sobre la actividad sexual (relaciones, caricias o masturbación) y solo debe responderlas si ha tenido actividad sexual. Le pedimos que responda con sinceridad y sin pensarlo demasiado, ya que no hay respuestas correctas o incorrectas. El cuestionario es confidencial. Es importante contestar todas las preguntas que correspondan, ya que si alguna queda en blanco, el cuestionario podría no ser válido.'
    );
  }
  if (['V2', 'V3', 'V4'].includes(visit)) {
    const fields: Fields = {};
    const options = {
      no_evaluado: 'No evaluado',
      mucho_mejor: 'Mucho mejor',
      poco_mejor: 'Un poco mejor',
      igual: 'Igual',
      poco_peor: 'Un poco peor',
      bastante_peor: 'Bastante peor',
      mucho_peor: 'Mucho peor'
    };
    addClinical(
      'pgi_i',
      z.enum(Object.keys(options) as [string, ...string[]]),
      radio('¿Cómo se ha sentido en general desde que empezó el tratamiento?', options),
      fields
    );
    addGroup('Mejoría global del paciente (PGI-I)', fields);
  }
  if (visit === 'V2' || visit === 'V4') {
    const fields: Fields = {};
    const options = {
      no_evaluado: 'No evaluado',
      mucho_mejor: 'Mucho mejor',
      bastante_mejor: 'Bastante mejor',
      ligeramente_mejor: 'Ligeramente mejor',
      sin_cambios: 'Sin cambios',
      ligeramente_peor: 'Ligeramente peor',
      bastante_peor: 'Bastante peor',
      mucho_peor: 'Mucho peor'
    };
    addClinical(
      'cgi_i',
      z.enum(Object.keys(options) as [string, ...string[]]),
      radio('En comparación con su estado basal, ¿cuánto ha cambiado?', options),
      fields
    );
    addGroup(
      'Mejoría clínica (CGI-I, investigador)',
      fields,
      'Califique la mejoría global, independientemente de si, según su juicio clínico, se debe por completo al tratamiento farmacológico.'
    );
  }
}

if (baseline) {
  const fields: Fields = {};
  addClinical('age', z.number().int().min(18).max(120), numeric('Edad (años)', 18, 120), fields);
  addClinical('weight', z.number().min(20).max(300), numeric('Peso (kg)', 20, 300), fields);
  addClinical('height', z.number().min(100).max(250), numeric('Altura (cm)', 100, 250), fields);
  const single = (key: string, label: string, options: { [key: string]: string } = yesNo) =>
    addClinical(key, z.enum(Object.keys(options) as [string, ...string[]]), radio(label, options), fields);
  const dependentText = (key: string, label: string, dep: string, value = 'si') =>
    addClinical(key, requiredText, text(label), fields, [dep], (data) => data[dep] === value);
  const multi = (key: string, label: string, options: { [key: string]: string }, dep: string, value = 'si') =>
    addClinical(
      key,
      z.set(z.enum(Object.keys(options) as [string, ...string[]])).min(1),
      { kind: 'set', variant: 'listbox', label, options },
      fields,
      [dep],
      (data) => data[dep] === value
    );
  const otherText = (key: string, dep: string, parent: string) =>
    addClinical(key, requiredText, text('Otro: especificar'), fields, [dep, parent], (data) => {
      const selected = data[dep];
      return data[parent] === 'si' && selected instanceof Set && selected.has('otro');
    });
  const historicalDate = (key: string, label: string, deps: string[], predicate: (data: Values) => boolean) =>
    addClinical(key, dateSchema, dateField(label), fields, deps, predicate);
  single('ethnicity', 'Etnia', { caucasica: 'Caucásica', africana: 'Africana', asiatica: 'Asiática', otra: 'Otra' });
  dependentText('ethnicity_other', 'Otra etnia: especificar', 'ethnicity', 'otra');
  addGroup('Datos sociodemográficos', { ...fields });
  for (const key of Object.keys(fields)) delete fields[key];
  single('menopause_type', '¿Qué tipo de menopausia tuvo?', {
    natural: 'Natural',
    quirurgica: 'Quirúrgica',
    farmacoinducida: 'Farmacoinducida'
  });
  single('childbirth', '¿Ha tenido algún parto?');
  addClinical(
    'childbirth_types',
    z.enum(['vaginal_sin', 'vaginal_con', 'instrumental', 'cesarea']),
    radio('Tipo de parto', {
      vaginal_sin: 'Vaginal sin episiotomía',
      vaginal_con: 'Vaginal con episiotomía',
      instrumental: 'Vaginal con fórceps/ventosa',
      cesarea: 'Cesárea'
    }),
    fields,
    ['childbirth'],
    (data) => data.childbirth === 'si'
  );
  single('vaginal_surgery', '¿Ha tenido algún tipo de cirugía vaginal?');
  addGroup('Datos gineco-obstétricos', { ...fields });
  for (const key of Object.keys(fields)) delete fields[key];
  historicalDate('breast_cancer_diagnosis_date', 'Fecha del diagnóstico de cáncer de mama', [], () => true);
  single('breast_cancer_surgery', '¿Ha sido intervenida por su cáncer de mama?');
  single('chemotherapy', '¿Ha llevado a cabo tratamiento con quimioterapia?');
  historicalDate(
    'chemotherapy_end_date',
    'Fecha de finalización de quimioterapia',
    ['chemotherapy'],
    (data) => data.chemotherapy === 'si'
  );
  single('hormonal_treatment', '¿Ha llevado a cabo tratamiento hormonal?');
  multi(
    'hormonal_types',
    'Tipo de tratamiento hormonal',
    { tamoxifeno: 'Tamoxifeno', aromatasa: 'Inhibidores de la aromatasa', otro: 'Otro' },
    'hormonal_treatment'
  );
  otherText('hormonal_other', 'hormonal_types', 'hormonal_treatment');
  addClinical(
    'hormonal_ongoing',
    z.enum(['si', 'no']),
    radio('¿Actualmente sigue en tratamiento hormonal?'),
    fields,
    ['hormonal_treatment'],
    (data) => data.hormonal_treatment === 'si'
  );
  historicalDate(
    'hormonal_end_date',
    'Fecha de finalización del tratamiento hormonal',
    ['hormonal_treatment', 'hormonal_ongoing'],
    (data) => data.hormonal_treatment === 'si' && data.hormonal_ongoing === 'no'
  );
  single('pelvic_radiotherapy', '¿Ha recibido radioterapia genital/pélvica?');
  historicalDate(
    'radiotherapy_end_date',
    'Fecha de finalización de radioterapia',
    ['pelvic_radiotherapy'],
    (data) => data.pelvic_radiotherapy === 'si'
  );
  single('other_cancer', '¿Ha tenido algún otro cáncer además del cáncer de mama?');
  multi(
    'other_cancer_types',
    'Indique qué otro cáncer',
    {
      cervical: 'Cáncer de cuello uterino',
      ovario: 'Cáncer de ovario',
      utero: 'Cáncer de endometrio/útero',
      otro: 'Otros'
    },
    'other_cancer'
  );
  otherText('other_cancer_other', 'other_cancer_types', 'other_cancer');
  addGroup('Antecedentes oncológicos', { ...fields });
  for (const key of Object.keys(fields)) delete fields[key];
  historicalDate('genital_symptoms_diagnosis_date', 'Fecha del diagnóstico de los síntomas genitales', [], () => true);
  single(
    'oncology_symptoms_relation',
    '¿Los síntomas genitales están relacionados con el tratamiento oncológico recibido?',
    {
      no: 'No están relacionados',
      inducidos: 'Fueron inducidos por el tratamiento',
      empeorados: 'Empeoraron a consecuencia del tratamiento'
    }
  );
  single(
    'recent_genital_treatment',
    '¿Ha utilizado algún tratamiento para sus síntomas genitales en las últimas 4 semanas?'
  );
  multi(
    'genital_treatment_types',
    'Tipo de tratamiento',
    {
      lubricantes: 'Lubricantes vaginales',
      hidratantes: 'Cremas hidratantes',
      estrogenos: 'Estrógenos locales',
      ospemifeno: 'Ospemifeno',
      prasterona: 'Prasterona',
      otro: 'Otro'
    },
    'recent_genital_treatment'
  );
  otherText('genital_treatment_other', 'genital_treatment_types', 'recent_genital_treatment');
  addGroup('Síndrome genitourinario de la menopausia', { ...fields });
  for (const key of Object.keys(fields)) delete fields[key];
  single('currently_sexually_active', 'Actualmente, ¿es sexualmente activa?');
  addClinical(
    'vaginal_penetration',
    z.enum(['si', 'no']),
    radio('¿En su actividad sexual suele incluir penetración vaginal?'),
    fields,
    ['currently_sexually_active'],
    (data) => data.currently_sexually_active === 'si'
  );
  addGroup('Actividad sexual actual', { ...fields });
}

{
  const fields: Fields = {};
  if (hasDeviceQuestion) {
    addClinical(
      'device_deficiency',
      z.enum(['si', 'no']),
      radio('¿Se ha observado alguna deficiencia del producto?'),
      fields
    );
  }
  addClinical(
    'serious_adverse_event',
    z.enum(['si', 'no']),
    radio('¿Ha presentado algún acontecimiento adverso grave durante el periodo de estudio?'),
    fields
  );
  const eventSchema = z.object({
    onset_date: dateSchema,
    description: requiredText,
    clinical_signs: requiredText,
    action_evolution: requiredText,
    causality: requiredText,
    status: z.enum(['en_curso', 'resuelto']),
    status_detail: requiredText,
    resolution_date: optionalDate
  });
  const eventField: Field = {
    kind: 'record-array',
    label: 'Acontecimiento',
    fieldset: {
      onset_date: dateField('Fecha de inicio'),
      description: { kind: 'string', variant: 'textarea', label: 'Descripción del evento *' },
      clinical_signs: text('Signos y síntomas clínicos'),
      action_evolution: { kind: 'string', variant: 'textarea', label: 'Acción/tratamiento y evolución clínica *' },
      causality: text('Relación con el dispositivo (causalidad, texto libre)'),
      status: radio('Estado del evento', { en_curso: 'En curso', resuelto: 'Resuelto' }),
      status_detail: text('Detalle del estado del evento'),
      resolution_date: {
        kind: 'dynamic',
        render: (data) => (data.status === 'resuelto' ? dateField('Fecha de resolución') : null)
      }
    }
  };
  addClinical(
    'adverse_event_records',
    z.array(eventSchema).min(1),
    eventField,
    fields,
    ['serious_adverse_event'],
    (data) => data.serious_adverse_event === 'si'
  );
  if (hasDeviceQuestion) {
    addClinical(
      'device_deficiency_records',
      z.array(z.object({ onset_date: dateSchema, description: requiredText })).min(1),
      {
        kind: 'record-array',
        label: 'Deficiencia',
        fieldset: {
          onset_date: dateField('Fecha de inicio'),
          description: { kind: 'string', variant: 'textarea', label: 'Descripción de la deficiencia *' }
        }
      },
      fields,
      ['device_deficiency'],
      (data) => data.device_deficiency === 'si'
    );
  }
  const deviceFields: Fields = {};
  for (const key of ['device_deficiency', 'device_deficiency_records']) {
    if (fields[key]) {
      deviceFields[key] = fields[key];
      delete fields[key];
    }
  }
  if (hasDeviceQuestion) addGroup('Deficiencias del dispositivo', deviceFields);
  addGroup('Acontecimientos adversos graves', fields, 'Añada un registro por acontecimiento.');
}

if (hasDeviceQuestion) {
  const fields: Fields = {};
  addClinical('injections_performed', z.enum(['si', 'no']), radio('¿Se realizaron las inyecciones vaginales?'), fields);
  addClinical(
    'injections_not_performed_reason',
    requiredText,
    text('Si no, especifique el motivo'),
    fields,
    ['injections_performed'],
    (data) => data.injections_performed === 'no'
  );
  const deviceGroupIndex = groups.findIndex((group) => group.title === 'Deficiencias del dispositivo');
  if (deviceGroupIndex >= 0) {
    Object.assign(fields, groups[deviceGroupIndex]!.fields);
    groups.splice(deviceGroupIndex, 1);
  }
  const injected = (data: Values) => data.injections_performed === 'si';
  addClinical(
    'injection_count',
    z.number().int().min(1),
    numeric('Número total de inyecciones administradas', 1),
    fields,
    ['injections_performed'],
    injected
  );
  addClinical(
    'injection_sites',
    z.set(z.enum(['1', '2', '3', '4', '5', '6', 'otro'])).min(1),
    {
      kind: 'set',
      variant: 'listbox',
      label: 'Localización de las inyecciones',
      options: { '1': '1', '2': '2', '3': '3', '4': '4', '5': '5', '6': '6', otro: 'Otra localización' }
    },
    fields,
    ['injections_performed'],
    injected
  );
  addClinical(
    'injection_site_comment',
    requiredText,
    text('Especifique la otra localización'),
    fields,
    ['injections_performed', 'injection_sites'],
    (data) => injected(data) && data.injection_sites instanceof Set && data.injection_sites.has('otro')
  );
  addClinical(
    'injection_volume_ml',
    z.number().positive(),
    numeric('Volumen total de producto utilizado (mL)', 0),
    fields,
    ['injections_performed'],
    injected
  );
  addGroup(
    'Datos sobre la intervención',
    fields,
    '![Localización numerada de las inyecciones](data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAI8AAADQCAIAAACx2aXmAAAACXBIWXMAAA7EAAAOxAGVKw4bAABZbklEQVR4nM2dB3xU5bbFVVBABUERLFixoFiwXesTFWmKFxVsIErvJRBaCCWQRhqphPQeEmpCTQBF6UpXELGLqNjCtbz7rr5735v3n7PMeePMZDIzmRPv91N+yeTMKXvtvfba3/nKGTab7T+9a7/88stvv/1ms6b9z//8Dyf38k4av/36668WPTjtf//3fzn/3//+d8/3wJFn8P8PXrf/+q//suiO//nPf+IN33//vfc302iNu/rpp5/+9a9/WfTsoPWPf/yjpqbG8+PbhFaNF42jsaZ1d/zf//3fP/74ozd30viNZ//b3/6GQS16drWff/7Z823YfELLOhqkYQsuEQjbWtVwVusenwYZ4q8ejGDzHi2Qty6wSFqwdqDQOn36NI9NNPBDQE5YYzgr57To8dXgQ4wcGLQILE5n0Y1Cg55v1MuG+5ONT548uWfPnqNHj3JCnCAgBCsy5D4tsoAaBMNV6roHm5docQrc/8+6S28aXwend955Jy4u7oknnnjggQceeeSR0aNHL1++HPDArCEnVyNSEVnWuSwN9sLh6vJamzdocZc8raV32UBrcoegtWXLllGjRl1xxRXNmjXr3Llzx44dmzdvftttt8XExBw/fhxR10Bi5OsQgKV2sBnZq64bsNWLlhjAuoxl84Kv6zUi3925c2f37t3PPvvsG2+8MSQkZNOmTRUVFQTZGWecceGFF4aGhn722WenjebfVcxrWcoxNqOSqUsc2ryJLb5s6f2RDHB8/9CS9Y8dO9a1a1eA6dat24YNG/5mNM751VdfRUdHt2/fvkWLFjDk559/zod+XMXxcljTUmuo9nJrDZtntCSELC3jaSQDv5MWngQGM2bMaNq0aZ8+fQgpk/FEjyStjIyMyy67DMDWrl0rqvDvWmrcbSOEl1sOsNWLFknPaqautyqsq4nZNm/efPHFF1977bXFxcXcsGP08Ffu/7333ps2bRqRN378eIRiA3OkpZ0aangDisn10jbPaEkFWXpnPDnO7h8NAvMnn3wSGRkJEpMnT37//fddH1JV144dO66//vrLL7986dKlHNPA7GU1GdqM7OB6XZsHtLAg5rC6woBm/UYLfof67rnnngsuuABB6MhyjngQXl9//XVwcDCgTp06tYHZi6tYnRpsRvZyLRNtntGyWrhzcr89XXVFYmIiGKAGwUCBZQo/8wcg/O67715//fU2bdr07dt3+/btbnnG+8bXrSZDLAOrOVnG5gEtDrXaidx6kJeNL0pfUF0tWrToyy+/NE8FNp9++um3336rkNUzczBa4+677161apU6vP1uhGbjkKET69g8oAWBWH1PeKjfKYTb279//8CBA6HB9evXf/PNNxjx+++/f+edd4qLisIXLEhctGjNmjUfffQRRyp79ezZk0CcMGGC26zgU2sEMrS56C9bXWiJna2mQQ91e70Niy9fvrxz586tW7dG9dUYMfTali05OTmAlJi4aGlpaVZWVllZGfgJsJiYmFatWj399NPEWUN0/A9WvudzbE61jc1DbFkdWHXpVG+a+i+CgoLatm07YMAASO+nn3/esX17fl5ezMKFc+bMzsvLy8zMjIyMIMiWlZfDk3xl586dnTp16tKlCxW032VDjfWv+swGBI79Bra60GqEqoLz+520uL233377oYceQpSTh3DAzz77DAKMjoqaN3duWNi8N954g88XLUrg14T4+KqNGyFJ8tmzzz570UUXIfcxt99o1RhZs3HI0LGT11YXWuRhq4vi3377ze++QSIDZXHFFVc8+OCD0CDnqaiogPpmTJ8+b9489DoHYE3KrKTkxNDQWQB2/PhxHiotLa19+/Y33ngjMqTmj0Lf14YitdQ+ao7K0OYWLf7cCOU69+E3WqdOnbrzzjvPOuusadOmgTqBFRkRERcbW1xctGvXLrOc+vnnX0pKisePH1dcXLxixQqUyN69e/v06UN4LV68mFDzO3s1Ti+PzfBpkwxtbtEizK2+Dw89zZ6bRC3aoV27dl27dt26dSu/UiOvXLly9OhRS5YsIYeZzohBd+/ejdbIz8+HJBEXuEhcXFzLli2vvPLKjz/+2O/3y+riagQdDxDmW3WbK1qN8DbLZriMf2bCvl988QVlU4sWLebOnctJTn7xRV5u7ptvvjlp0kRQAQ/zYNzuww8/hCTj4+MgQxQ/+G3evPnRRx8955xz1q1bR7T5lzsbZ1yNmtklb3NCq3HeZ9v8HTODZQmdtWvXUjb9x3/8R3V1NYxNBooMD3/rrbdiY2MqKysc0RK0VVVV0VGRpSUlBOJXX3118uTJ+fPnc4bBgweDZUP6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)'
  );
}

const sectionOrder = [
  'Datos de la visita',
  'Consentimiento informado',
  'Criterios de inclusión (todos deben ser SÍ)',
  'Criterios de exclusión (todos deben ser NO)',
  'Hospital',
  'Datos sociodemográficos',
  'Datos gineco-obstétricos',
  'Antecedentes oncológicos',
  'Síndrome genitourinario de la menopausia',
  'Actividad sexual actual',
  'Escala visual análoga para síndrome genitourinario',
  'Función sexual femenina (FSFI-6)',
  'Calidad de vida (Escala Cervantes-SGM)',
  'Mejoría global del paciente (PGI-I)',
  'Mejoría clínica (CGI-I, investigador)',
  'Índice de salud vaginal (investigador)',
  'Índice de salud vulvar (investigador)',
  'Datos sobre la intervención',
  'Acontecimientos adversos graves'
];
groups.sort((a, b) => sectionOrder.indexOf(a.title ?? '') - sectionOrder.indexOf(b.title ?? ''));

const cleanInactive = (value: unknown) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const clean: Values = { ...value };
  requiredWhen.forEach(({ key, predicate }) => {
    if (!predicate(clean)) delete clean[key];
  });
  if (clean.childbirth_types instanceof Set && clean.childbirth_types.size === 1) {
    clean.childbirth_types = [...clean.childbirth_types][0];
  }
  if (baseline && clean.informed_consent !== 'si') {
    [
      'consent_date',
      'age',
      ...THERA_INCLUSIONS,
      ...THERA_EXCLUSIONS,
      'eva_dryness',
      'eva_dyspareunia',
      ...THERA_VAGINAL_ITEMS
    ].forEach((key) => delete clean[key]);
  }
  for (const key of ['adverse_event_records', 'device_deficiency_records']) {
    const events = clean[key];
    if (!Array.isArray(events)) continue;
    clean[key] = events.map((event: unknown) => {
      if (!event || typeof event !== 'object' || Array.isArray(event)) return event;
      const result: Values = { ...event };
      if (result.status !== 'resuelto') delete result.resolution_date;
      return result;
    });
  }
  delete clean.eligibility_info;
  return clean;
};
const parsedSchema = z
  .preprocess(
    cleanInactive,
    z.object(shape).superRefine((data, ctx) => {
      const visitDate = theraDateToISO(data.visit_date);
      const issue = (key: string, message: string) =>
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message });
      const dateError = theraVisitDateError(visit, data, true);
      if (dateError) issue('visit_date', dateError);
      const requireValue = (key: string) => {
        const value = data[key];
        if (value === undefined || value === '' || (value instanceof Set && value.size === 0))
          issue(key, 'Este campo es obligatorio');
      };
      if (baseline && data.informed_consent === 'no') {
        issue('informed_consent', 'No se puede continuar sin consentimiento informado firmado.');
      }
      if (baseline && data.informed_consent === 'si') {
        [
          'consent_date',
          'age',
          ...THERA_INCLUSIONS,
          ...THERA_EXCLUSIONS,
          'eva_dryness',
          'eva_dyspareunia',
          ...THERA_VAGINAL_ITEMS
        ].forEach(requireValue);
        THERA_INCLUSIONS.forEach((key) => {
          if (data[key] === 'no') issue(key, 'Este criterio de inclusión debe marcarse como "Sí".');
        });
        THERA_EXCLUSIONS.forEach((key) => {
          if (data[key] === 'si') issue(key, 'Este criterio de exclusión debe marcarse como "No".');
        });
        if (visitDate && typeof data.consent_date === 'string' && data.consent_date > visitDate)
          issue('consent_date', 'El consentimiento debe ser anterior o igual a la visita basal');
        if (typeof data.age === 'number' && data.age < 18) {
          issue('age', 'La paciente debe tener al menos 18 años.');
          if (data.inclusion_4 === 'si') issue('inclusion_4', 'La edad registrada es inferior a 18 años');
        }
        const vhi = theraSum(data, THERA_VAGINAL_ITEMS);
        if (
          data.inclusion_3 === 'si' &&
          vhi !== undefined &&
          !(vhi < 15 || Number(data.eva_dryness) >= 5 || Number(data.eva_dyspareunia) >= 5)
        )
          issue('inclusion_3', 'El índice vaginal y las EVA no cumplen este criterio');
      }
      requiredWhen.forEach(({ key, predicate }) => {
        if (predicate(data)) requireValue(key);
      });
      if (data.study_visit !== undefined && data.study_visit !== visit)
        issue('study_visit', 'El tipo de visita no coincide con este instrumento');
      if (!baseline) {
        ['eva_dryness', 'eva_dyspareunia', ...(fullAssessment ? THERA_VAGINAL_ITEMS : [])].forEach(requireValue);
      }
      for (const key of [
        'breast_cancer_diagnosis_date',
        'chemotherapy_end_date',
        'hormonal_end_date',
        'radiotherapy_end_date',
        'genital_symptoms_diagnosis_date'
      ]) {
        const rule = requiredWhen.find((item) => item.key === key);
        const value = data[key];
        if (visitDate && rule?.predicate(data) && typeof value === 'string' && value > visitDate)
          issue(key, 'La fecha no puede ser posterior a la visita');
      }
      for (const key of ['chemotherapy_end_date', 'hormonal_end_date', 'radiotherapy_end_date']) {
        const rule = requiredWhen.find((item) => item.key === key);
        const value = data[key];
        if (
          rule?.predicate(data) &&
          typeof value === 'string' &&
          typeof data.breast_cancer_diagnosis_date === 'string' &&
          value < data.breast_cancer_diagnosis_date
        )
          issue(key, 'La finalización no puede preceder al diagnóstico oncológico');
      }
      if (active(data)) {
        for (const table of ['adverse_event_records', 'device_deficiency_records']) {
          const events = data[table];
          if (!Array.isArray(events)) continue;
          const eventIssue = (index: number, key: string, message: string) =>
            ctx.addIssue({ code: z.ZodIssueCode.custom, path: [table, index, key], message });
          events.forEach((event, index) => {
            if (visitDate && typeof event.onset_date === 'string' && event.onset_date > visitDate)
              eventIssue(index, 'onset_date', 'El inicio no puede ser posterior a la visita');
            if (event.status === 'resuelto' && !event.resolution_date)
              eventIssue(index, 'resolution_date', 'Indique la fecha de resolución');
            if (
              typeof event.resolution_date === 'string' &&
              event.status === 'resuelto' &&
              ((typeof event.onset_date === 'string' && event.resolution_date < event.onset_date) ||
                (visitDate !== undefined && event.resolution_date > visitDate))
            )
              eventIssue(index, 'resolution_date', 'La resolución debe estar entre el inicio y la visita');
          });
        }
      }
    })
  )
  .transform((data) => ({ ...data, study_visit: visit, ...(visit === 'V4' ? { completed_study: true } : {}) }));

const validationSchema: z.ZodType<FormInstrument.Data, z.ZodTypeDef, unknown> = z.unknown().transform((value, ctx) => {
  const result = parsedSchema.safeParse(value, { errorMap: spanishValidationError });
  if (result.success) return result.data;
  const errors = new Map<string, { path: (string | number)[]; messages: Set<string> }>();
  for (const issue of result.error.issues) {
    const key = JSON.stringify(issue.path);
    const error = errors.get(key) ?? { path: issue.path, messages: new Set<string>() };
    error.messages.add(issue.message);
    errors.set(key, error);
  }
  for (const error of errors.values()) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: error.path, message: [...error.messages].join(' ') });
  }
  return z.NEVER;
});

for (const group of groups) {
  for (const [key, field] of Object.entries(group.fields)) {
    if (!field || ['patient_code', 'visit_date', 'baseline_date', 'first_visit_date'].includes(key)) continue;
    group.fields[key] = {
      kind: 'dynamic',
      deps: [
        ...new Set(['visit_date', 'baseline_date', 'first_visit_date', ...(field.kind === 'dynamic' ? field.deps : [])])
      ],
      render(data) {
        const rendered = field.kind === 'dynamic' ? field.render(data) : field;
        return rendered
          ? { ...rendered, disabled: Boolean(rendered.disabled || theraVisitDateError(visit, data, true)) }
          : null;
      }
    };
  }
}

export default defineInstrument({
  kind: 'FORM',
  language: 'en',
  internal: { name: THERA_NAMES[visit], edition: 11 },
  tags: ['THERA-SGM-2026', 'CRF', visit],
  clientDetails: {
    estimatedDuration: { V0: 40, V1: 25, V2: 25, V3: 10, V4: 25 }[visit],
    instructions: [
      [
        baseline
          ? 'Complete el formulario con la información disponible en la historia clínica y las respuestas de la paciente. Registre el consentimiento informado y compruebe los criterios de inclusión y exclusión.'
          : 'Complete la visita de seguimiento con la información de la historia clínica, las respuestas de la paciente y la exploración correspondiente.',
        'Complete los campos marcados con asterisco e introduzca las fechas en formato DD/MM/AAAA o selecciónelas en el calendario.',
        'Si no puede completar el formulario en una sola sesión, puede guardarlo como borrador y continuar en otro momento. Revise la información antes de enviarlo.'
      ].join(' ')
    ]
  },
  details: {
    title: `THERA-SGM-2026 · ${visitTitle}`,
    description: studyDescription,
    license: 'FREE-NOS',
    authors: ['Laura Baquedano Mainar']
  },
  content: groups,
  measures: {
    ...(visit === 'V4'
      ? { completed_study: { kind: 'computed', label: 'Estudio completado', value: () => true } }
      : {}),
    ...(fullAssessment
      ? {
          vaginal_health_total: {
            kind: 'computed',
            label: 'Índice de salud vaginal (5-25)',
            value: (data: Values) => theraSum(data, THERA_VAGINAL_ITEMS)
          },
          vulvar_health_total: {
            kind: 'computed',
            label: 'Índice de salud vulvar (0-15), sin categoría',
            value: (data: Values) => theraSum(data, THERA_VULVAR_ITEMS)
          }
        }
      : {}),
    ...(baseline
      ? {
          eligible: {
            kind: 'computed',
            label: 'Apta para seguimiento',
            value: (data: Values) => isTheraEligible(data)
          }
        }
      : {})
  },
  validationSchema
});
