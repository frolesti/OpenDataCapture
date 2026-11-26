import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';

import { replacer } from '@douglasneuroinformatics/libjs';
import { Button, Dialog, Heading, Spinner } from '@douglasneuroinformatics/libui/components';
import { useNotificationsStore, useTranslation } from '@douglasneuroinformatics/libui/hooks';
import { InstrumentRenderer } from '@opendatacapture/react-core';
import type { InstrumentSubmitHandler } from '@opendatacapture/react-core';
import { hospitalMatchesName } from '@opendatacapture/schemas/group';
import type { CreateInstrumentRecordData, InstrumentRecord } from '@opendatacapture/schemas/instrument-records';
import { isOrionPatientCode, normalizeOrionAdverseEventRecords } from '@opendatacapture/schemas/instrument-records';
import { encodeScopedSubjectId } from '@opendatacapture/subject-utils';
import {
  getTheraVisit,
  canOpenTheraVisit,
  canStartTheraVisit,
  formatTheraDate,
  isTheraPatientCode,
  theraPatientContext,
  theraDateToISO,
  theraToday,
  theraVisitWindow,
  theraVisitDateWarning,
  usesFlexibleTheraVisits
} from '@opendatacapture/schemas/thera';
import { createFileRoute, useLocation, useNavigate } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import axios from 'axios';
import { Save } from 'lucide-react';

import { PageHeader } from '@/components/PageHeader';
import { getHospitalCatalog } from '@/components/admin/groups/StudyHospitalFields';
import { useInstrumentBundle } from '@/hooks/useInstrumentBundle';
import { useInstrumentInfoQuery } from '@/hooks/useInstrumentInfoQuery';
import { INSTRUMENT_RECORDS_QUERY_KEY, useInstrumentRecords } from '@/hooks/useInstrumentRecords';
import { useAppStore } from '@/store';
import { deserializeInstrumentDraft, serializeInstrumentDraft } from '@/utils/instrument-draft';
import { ensureStudySession } from '@/utils/ensure-study-session';
import { getTheraStoredVisits } from '@/utils/thera-datahub';

const HOSPITAL_META_SEPARATOR = '|||';
const ORION_SELECTION_INTERNAL_NAME = 'ORION_PR_2026_SELECTION';
const ORION_FOLLOWUP_INTERNAL_NAME = 'ORION_PR_2026_FOLLOWUP';
const ORION_DATE_MIN = new Date(2026, 10, 1, 0, 0, 0, 0);
const ORION_DATE_MAX = new Date(2027, 11, 31, 23, 59, 59, 999);
const ORION_AGE_MIN = 18;
const ORION_AGE_MAX = 120;
const ORION_WEIGHT_MIN = 30;
const ORION_WEIGHT_MAX = 250;
const ORION_HEIGHT_MIN = 120;
const ORION_HEIGHT_MAX = 230;

function parseOrionDate(value: unknown): Date | null {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value;
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  if (value && typeof value === 'object') {
    const candidate = value as Record<string, unknown>;
    const wrapped = candidate.value ?? candidate.date ?? candidate.raw;
    if (wrapped !== undefined && wrapped !== value) {
      const parsedWrapped = parseOrionDate(wrapped);
      if (parsedWrapped) {
        return parsedWrapped;
      }
    }

    const day = Number(candidate.day ?? candidate.dd);
    const month = Number(candidate.month ?? candidate.mm);
    const year = Number(candidate.year ?? candidate.yyyy);
    if (Number.isInteger(day) && Number.isInteger(month) && Number.isInteger(year)) {
      const parsed = new Date(year, month - 1, day, 12, 0, 0, 0);
      if (
        !Number.isNaN(parsed.getTime()) &&
        parsed.getFullYear() === year &&
        parsed.getMonth() === month - 1 &&
        parsed.getDate() === day
      ) {
        return parsed;
      }
    }
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return null;
    }

    const ddmmyyyy = /^(\d{2})-(\d{2})-(\d{4})$/.exec(trimmed);
    if (ddmmyyyy) {
      const day = Number(ddmmyyyy[1]);
      const month = Number(ddmmyyyy[2]);
      const year = Number(ddmmyyyy[3]);
      const parsed = new Date(year, month - 1, day, 12, 0, 0, 0);
      if (
        Number.isNaN(parsed.getTime()) ||
        parsed.getFullYear() !== year ||
        parsed.getMonth() !== month - 1 ||
        parsed.getDate() !== day
      ) {
        return null;
      }
      return parsed;
    }

    const isoDateLike = /^\d{4}-\d{2}-\d{2}(?:[T\s].*)?$/.exec(trimmed);
    if (isoDateLike) {
      const parsed = new Date(trimmed.includes('T') ? trimmed : `${trimmed}T12:00:00`);
      if (!Number.isNaN(parsed.getTime())) {
        return parsed;
      }
    }

    const isoCandidate = new Date(trimmed);
    if (!Number.isNaN(isoCandidate.getTime())) {
      return isoCandidate;
    }

    return null;
  }

  return null;
}

function formatOrionDateForApi(value: unknown): string | undefined {
  const date = parseOrionDate(value);
  if (!date) return undefined;
  return `${String(date.getDate()).padStart(2, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${date.getFullYear()}`;
}

function serializeOrionDate(value: unknown): unknown {
  if (!hasMeaningfulValue(value)) return value;
  return formatOrionDateForApi(value) ?? value;
}

function serializeOrionRecordDates(
  data: Record<string, unknown>,
  instrumentName: 'followup' | 'selection'
): Record<string, unknown> {
  const dateFields = ['followup_date', 'dose_change_date', 'end_date'];
  if (instrumentName === 'selection') {
    dateFields.push('selection_visit_date', 'consent_signed_date', 'diagnosis_date');
    for (let index = 1; index <= 4; index++) {
      dateFields.push(`prev_treatment_start_${index}`, `prev_treatment_end_${index}`);
      dateFields.push(`current_treatment_start_${index}`, `concomitant_treatment_start_${index}`);
      dateFields.push(`comorbidity_${index}_diagnosis_date`);
    }
  }

  const serialized = { ...data };
  for (const field of dateFields) {
    if (field in serialized) {
      serialized[field] = serializeOrionDate(serialized[field]);
    }
  }
  if (Array.isArray(serialized.adverse_event_records)) {
    serialized.adverse_event_records = serialized.adverse_event_records.map((record) => {
      if (!record || typeof record !== 'object' || Array.isArray(record)) {
        return record;
      }
      const adverseEvent = record as Record<string, unknown>;
      return {
        ...adverseEvent,
        onset_date: serializeOrionDate(adverseEvent.onset_date),
        resolution_date: serializeOrionDate(adverseEvent.resolution_date)
      };
    });
  }
  return serialized;
}

function hasMeaningfulValue(value: unknown): boolean {
  if (value === undefined || value === null) {
    return false;
  }
  if (typeof value === 'string') {
    return value.trim().length > 0;
  }
  return true;
}

function mergeFormSnapshots(
  previous: Record<string, unknown> | null | undefined,
  incoming: Record<string, unknown>
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...(previous ?? {}) };
  for (const [key, value] of Object.entries(incoming)) {
    if (hasMeaningfulValue(value) || !hasMeaningfulValue(merged[key])) {
      merged[key] = value;
    }
  }
  return merged;
}

function getFirstDefinedFieldValue(values: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    const value = values[key];
    if (hasMeaningfulValue(value)) {
      return value;
    }
  }
  return undefined;
}

function normalizeOrionBundle(bundle: string, mode: 'followup' | 'selection'): string {
  let patched = bundle;

  // Remove investigator initials from ORION forms.
  patched = patched.replace(
    /professional_initials:requiresEligibility\(\{kind:"string",variant:"input",label:"Iniciales \*"\}\),?/g,
    ''
  );
  patched = patched.replace(
    /professional_initials:\{kind:"string",label:"Iniciales del profesional sanitario que ha rellenado los datos",variant:"input"\},?/g,
    ''
  );
  patched = patched.replace(/professional_initials:z\.string\(\)\.min\(1,"Este campo es obligatorio"\),?/g, '');
  patched = patched.replace(/professional_initials:z\.string\(\)\.optional\(\),?/g, '');
  patched = patched.replace(/,"professional_initials"/g, '');

  if (mode === 'selection') {
    patched = patched.replace(/label:"Peso \(kg\)"/g, 'label:"Peso (kg) *"');
    patched = patched.replace(/label:"Altura \(cm\)"/g, 'label:"Altura (cm) *"');
    patched = patched.replace(/(['"]sex['"]),(['"]neuropathy_etiology['"])/g, '$1,"weight","height",$2');

    patched = patched.replace(
      /prev_treatment_name_1:requiresEligibility\(\{(?![^}]*placeholder:)([^}]*)\}\)/g,
      'prev_treatment_name_1:requiresEligibility({$1,placeholder:"Pregabalina IR"})'
    );
    patched = patched.replace(
      /current_treatment_name_1:requiresEligibility\(\{(?![^}]*placeholder:)([^}]*)\}\)/g,
      'current_treatment_name_1:requiresEligibility({$1,placeholder:"Pregabalina PR"})'
    );

    patched = patched.replace(
      /(user_code|patient_code):\{kind:"string",label:"[^"]*",variant:"input"\}/,
      'patient_code:{kind:"string",label:"Código del paciente *",variant:"input"}'
    );
    patched = patched.replace(/user_code:z\.string\(\)\.min\(1,"[^"]*"\),?/g, '');
    patched = patched.replace(
      /patient_code:z\.string\(\)\.min\(1,"[^"]*"\),?/,
      'patient_code:z.string().min(1,"El código del paciente es obligatorio"),'
    );

    // Singular phrasing for inclusion criteria.
    patched = patched.replace(
      'Pacientes con diagnóstico de dolor neuropático (periférico o central) documentado en su historia clínica',
      'El paciente tiene diagnóstico de dolor neuropático (periférico o central) documentado en su historia clínica'
    );
    patched = patched.replace(
      'Pacientes previamente tratados con pregabalina de liberación inmediata (IR) antes de iniciar tratamiento con pregabalina de liberación prolongada (PR)',
      'El paciente está previamente tratado con pregabalina de liberación inmediata (IR) antes de iniciar tratamiento con pregabalina de liberación prolongada (PR)'
    );
    patched = patched.replace(
      'Pacientes que hayan estado en tratamiento con pregabalina PR durante al menos 3 meses y hasta 6 meses',
      'El paciente ha estado en tratamiento con pregabalina PR durante al menos 3 meses y hasta 6 meses'
    );
    patched = patched.replace(
      'Pacientes que hayan recibido pregabalina PR durante al menos el último mes a una dosis terapéutica (165-660 mg), aunque el tratamiento puede haber comenzado con dosis inferiores en la práctica clínica habitual antes de la titulación a 165 mg o superior',
      'El paciente ha recibido pregabalina PR durante al menos el último mes a una dosis terapéutica (165-660 mg), aunque el tratamiento puede haber comenzado con dosis inferiores en la práctica clínica habitual antes de la titulación a 165 mg o superior'
    );
    patched = patched.replace(
      'Pacientes ≥ 18 años en el momento de la inclusión',
      'El paciente es ≥ 18 años en el momento de la inclusión'
    );
    patched = patched.replace(
      'Pacientes que hayan proporcionado consentimiento informado por escrito',
      'El paciente ha proporcionado consentimiento informado por escrito'
    );
  }

  return patched;
}

function formatHospitalLabel(raw: string) {
  if (raw.includes(HOSPITAL_META_SEPARATOR)) {
    const [name, locality, province] = raw.split(HOSPITAL_META_SEPARATOR).map((value) => value.trim());
    if (locality && province) {
      return `${name}, ${locality} (${province})`;
    }
    const location = locality || province;
    return location ? `${name}, ${location}` : name;
  }
  return raw.trim();
}

function buildGroupHospitalOptions(hospitals: string[]): string {
  const normalized = Array.from(new Set(hospitals.map((hospital) => hospital.trim()).filter(Boolean)));
  const optionsObject = Object.fromEntries(normalized.map((hospital) => [hospital, formatHospitalLabel(hospital)]));
  return JSON.stringify(optionsObject);
}

const DRAFT_PREFIX = 'instrument-draft:';

function getDraftKey(instrumentId: string, includeReset = true): string {
  const { currentGroup, currentUser } = useAppStore.getState();
  const username = currentUser?.username ?? 'anonymous';
  const reset =
    includeReset && currentGroup?.studyCode === 'OR' && currentGroup.dataResetAt
      ? `:reset:${new Date(currentGroup.dataResetAt).getTime()}`
      : '';
  return `${DRAFT_PREFIX}${instrumentId}:${username}${reset}`;
}

function loadDraft(instrumentId: string): Record<string, unknown> | null {
  try {
    const key = getDraftKey(instrumentId);
    const legacyKey = getDraftKey(instrumentId, false);
    if (key !== legacyKey) {
      for (const oldKey of Object.keys(localStorage)) {
        if (oldKey === legacyKey || (oldKey.startsWith(`${legacyKey}:reset:`) && oldKey !== key)) {
          localStorage.removeItem(oldKey);
        }
      }
    }
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = deserializeInstrumentDraft(raw);
    // Discard drafts older than 7 days
    if (Date.now() - parsed.timestamp > 7 * 24 * 60 * 60 * 1000) {
      localStorage.removeItem(getDraftKey(instrumentId));
      return null;
    }
    return parsed.data;
  } catch (error) {
    console.error('Failed to restore instrument draft', error);
    useNotificationsStore.getState().addNotification({
      message: 'No se ha podido recuperar el borrador guardado. No cierre el formulario.',
      type: 'error'
    });
    return null;
  }
}

function saveDraft(instrumentId: string, data: Record<string, unknown>): boolean {
  try {
    localStorage.setItem(getDraftKey(instrumentId), serializeInstrumentDraft(data));
    return true;
  } catch (error) {
    console.error('Failed to save instrument draft', error);
    useNotificationsStore.getState().addNotification({
      message: 'No se ha podido guardar el borrador en este navegador. No cierre el formulario.',
      type: 'error'
    });
    return false;
  }
}

function clearDraft(instrumentId: string): void {
  localStorage.removeItem(getDraftKey(instrumentId));
}

const RouteComponent = () => {
  const currentGroup = useAppStore((store) => store.currentGroup);
  const currentSession = useAppStore((store) => store.currentSession);
  const currentUser = useAppStore((store) => store.currentUser);
  const endSession = useAppStore((store) => store.endSession);
  const startSession = useAppStore((store) => store.startSession);
  const setIsCurrentSessionSubmitted = useAppStore((store) => store.setIsCurrentSessionSubmitted);

  const params = Route.useParams();
  const search = Route.useSearch();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const notifications = useNotificationsStore();
  const location = useLocation();
  const { t } = useTranslation();

  const instrumentTitle = (location.state as any)?.instrumentTitle as string | undefined;
  const initialData = (location.state as any)?.initialData as Record<string, unknown> | undefined;
  // Fallback to state recordId if search param is missing (e.g. navigation timing issues)
  const recordId = search.recordId ?? ((location.state as any)?.recordId as string | undefined);
  const recordSubjectId =
    typeof location.state.recordSubjectId === 'string' ? location.state.recordSubjectId : undefined;

  // Draft management
  const [draftData, setDraftData] = useState<Record<string, unknown> | null>(() => {
    // Only load draft for new records (not when editing existing ones)
    if (recordId) return null;
    return loadDraft(params.id);
  });
  const [draftDiscarded, setDraftDiscarded] = useState(false);
  const latestDataRef = useRef<Record<string, unknown> | null>(null);
  // Key to force InstrumentRenderer remount when discarding draft
  const [rendererKey, setRendererKey] = useState(0);
  // Track which step the InstrumentRenderer is on (0=overview, 1=form, 2=summary)
  const [currentStep, setCurrentStep] = useState(0);
  // Hide draft button after successful submit
  const [formSubmitted, setFormSubmitted] = useState(false);
  const [submittedPatientCode, setSubmittedPatientCode] = useState<string>();
  const isDiscardingDraftRef = useRef(false);
  // Edit confirmation dialog state
  const [showEditConfirmation, setShowEditConfirmation] = useState(false);
  const pendingSubmitRef = useRef<{ data: unknown; instrumentId: string } | null>(null);

  const recordsQuery = useInstrumentRecords({
    // Enable fetching if we have a recordId but no valid initial data
    enabled: Boolean(recordId) && (!initialData || Object.keys(initialData).length === 0),
    params: {
      instrumentId: params.id,
      groupId: currentGroup?.id
    }
  });

  const fetchedRecord = recordsQuery.data?.find((r) => r.id === recordId);
  const effectiveInitialData =
    initialData && Object.keys(initialData).length > 0
      ? initialData
      : recordId
        ? (fetchedRecord?.data as Record<string, unknown> | undefined)
        : draftDiscarded
          ? undefined
          : (draftData ?? undefined);

  const instrumentBundleQuery = useInstrumentBundle(params.id);
  const instrumentInfoQuery = useInstrumentInfoQuery();
  const instrumentInfo = (instrumentInfoQuery.data ?? []).find((instrument) => instrument.id === params.id);
  const flexibleThera = usesFlexibleTheraVisits(instrumentInfo?.internal);
  const studyAssignment = currentUser?.studyHospitals?.find((entry) => entry.groupId === currentGroup?.id);
  const assignedHospital = currentGroup
    ? getHospitalCatalog(currentGroup).find((entry) => entry.id === studyAssignment?.hospitalId)
    : undefined;
  const availableHospitals =
    currentUser?.basePermissionLevel === 'ADMIN' || flexibleThera
      ? (currentGroup?.hospitals ?? [])
      : assignedHospital
        ? [assignedHospital.name]
        : !currentGroup?.hospitalIds?.length
          ? (currentGroup?.hospitals ?? [])
          : [];
  const storedHospital =
    effectiveInitialData?.site_hospital ??
    effectiveInitialData?.CAP ??
    effectiveInitialData?.centro_sanitario ??
    effectiveInitialData?.centroAtencionPrimaria;
  const historicalHospital =
    typeof storedHospital === 'string'
      ? currentGroup &&
        getHospitalCatalog(currentGroup).find(
          (hospital) =>
            (Boolean(recordId) || availableHospitals.includes(hospital.name)) &&
            hospitalMatchesName(hospital, storedHospital)
        )
      : undefined;
  const groupHospitalOptions = buildGroupHospitalOptions([
    ...availableHospitals.map((name) =>
      historicalHospital?.name === name && typeof storedHospital === 'string' ? storedHospital : name
    ),
    ...(historicalHospital && typeof storedHospital === 'string' ? [storedHospital] : [])
  ]);

  const orionSelectionInstrumentId = (instrumentInfoQuery.data ?? [])
    .filter((instrument) => instrument.internal?.name === ORION_SELECTION_INTERNAL_NAME)
    .sort((first, second) => (second.internal?.edition ?? 0) - (first.internal?.edition ?? 0))[0]?.id;
  const scopedSubjectId =
    (recordId ? (recordSubjectId ?? fetchedRecord?.subjectId) : undefined) ??
    currentSession?.subject.id ??
    (currentUser && currentGroup
      ? encodeScopedSubjectId(currentUser.username, { groupName: currentGroup.name })
      : undefined);

  // Fall back to the bundle's own internal name so revalidateOnBlur/scroll-to-error don't miss
  // a render where instrumentInfoQuery hasn't resolved yet.
  const bundleInternalName = (instrumentBundleQuery.data as { internal?: { name?: string } } | undefined)?.internal
    ?.name;
  const isOrionFollowup =
    instrumentInfo?.internal?.name === ORION_FOLLOWUP_INTERNAL_NAME ||
    bundleInternalName === ORION_FOLLOWUP_INTERNAL_NAME;
  const isOrionSelection =
    instrumentInfo?.internal?.name === ORION_SELECTION_INTERNAL_NAME ||
    bundleInternalName === ORION_SELECTION_INTERNAL_NAME;
  const theraVisit = getTheraVisit(instrumentInfo?.internal?.name ?? bundleInternalName ?? '');
  const isThera = Boolean(theraVisit);
  const [selectedTheraPatient, setSelectedTheraPatient] = useState('');
  const [theraEnteredVisitDate, setTheraEnteredVisitDate] = useState<null | string>();
  const theraRecordsQuery = useInstrumentRecords({
    enabled: isThera && Boolean(currentGroup?.id && scopedSubjectId),
    params: { groupId: currentGroup?.id, subjectId: scopedSubjectId },
    throwOnError: false
  });
  const theraRecords = getTheraStoredVisits(theraRecordsQuery.data ?? [], instrumentInfoQuery.data ?? []);
  const theraPatientCode = recordId
    ? String(effectiveInitialData?.patient_code ?? '')
    : selectedTheraPatient || String(effectiveInitialData?.patient_code ?? '');
  const theraPatients = theraRecords.filter((record) => {
    return (
      (flexibleThera || record.visit === 'V0') &&
      theraVisit &&
      typeof record.data.patient_code === 'string' &&
      (flexibleThera
        ? canStartTheraVisit(theraVisit, theraRecords, record.data.patient_code, true)
        : currentUser?.basePermissionLevel === 'ADMIN'
          ? canStartTheraVisit(theraVisit, theraRecords, record.data.patient_code)
          : canOpenTheraVisit(theraVisit, theraRecords, record.data.patient_code))
    );
  });
  const theraContext = theraPatientContext(theraRecords, theraPatientCode);
  const theraVisitReferenceDate =
    theraVisit === 'V1' ? theraContext.baseline?.data.visit_date : theraContext.first?.data.visit_date;
  const theraVisitWindowInfo =
    isThera && theraVisit && theraVisit !== 'V0' && typeof theraVisitReferenceDate === 'string'
      ? theraVisitWindow(theraVisit, theraVisitReferenceDate)
      : undefined;
  const theraPatientOptionsJson = JSON.stringify(
    Object.fromEntries(
      theraPatients.map((record) => [String(record.data.patient_code), String(record.data.patient_code)])
    )
  );
  const theraVisitReferencesJson = JSON.stringify(
    Object.fromEntries(
      [...new Set(theraRecords.map((record) => String(record.data.patient_code ?? '')))].map((code) => {
        const context = theraPatientContext(theraRecords, code);
        return [
          code,
          {
            baseline_date: context.baseline?.data.visit_date,
            first_visit_date: context.first?.data.visit_date
          }
        ];
      })
    )
  );
  const theraAccessRedirected = useRef(false);
  const noOpenTheraVisit = Boolean(
    isThera &&
      !flexibleThera &&
      theraVisit !== 'V0' &&
      !recordId &&
      currentUser?.basePermissionLevel !== 'ADMIN' &&
      !theraRecordsQuery.isLoading &&
      !theraRecordsQuery.isError &&
      !instrumentInfoQuery.isLoading &&
      theraRecordsQuery.data &&
      theraPatients.length === 0
  );
  useEffect(() => {
    if (!noOpenTheraVisit || theraAccessRedirected.current) return;
    theraAccessRedirected.current = true;
    notifications.addNotification({
      type: 'info',
      message: t({
        en: 'No hi ha cap pacient amb aquesta visita pendent dins del termini permes avui.',
        fr: 'No hay pacientes con esta visita pendiente dentro del periodo permitido hoy.'
      })
    });
    void navigate({ to: '/instruments/accessible-instruments' });
  }, [noOpenTheraVisit, navigate, notifications, t]);

  const orionSelectionRecordsQuery = useInstrumentRecords({
    enabled: Boolean(isOrionFollowup && orionSelectionInstrumentId && scopedSubjectId),
    params: {
      groupId: currentGroup?.id,
      instrumentId: orionSelectionInstrumentId,
      subjectId: scopedSubjectId
    }
  });
  const orionFollowupRecordsQuery = useInstrumentRecords({
    enabled: Boolean(isOrionFollowup && scopedSubjectId),
    params: {
      groupId: currentGroup?.id,
      instrumentName: ORION_FOLLOWUP_INTERNAL_NAME,
      subjectId: scopedSubjectId
    }
  });
  const completedOrionFollowupCodes = useMemo(() => {
    const codes = new Set<string>();
    for (const record of orionFollowupRecordsQuery.data ?? []) {
      const recordData = record.data as Record<string, unknown>;
      const value = recordData.patient_code ?? recordData.user_code;
      if (isOrionPatientCode(value)) {
        const code = value.trim();
        const editingCode = effectiveInitialData?.patient_code ?? effectiveInitialData?.user_code;
        if (!(recordId && typeof editingCode === 'string' && editingCode.trim() === code)) {
          codes.add(code);
        }
      }
    }
    return codes;
  }, [effectiveInitialData?.patient_code, effectiveInitialData?.user_code, orionFollowupRecordsQuery.data, recordId]);

  const orionFollowupUserCodeOptions = useMemo(() => {
    if (!isOrionFollowup) {
      return {} as Record<string, string>;
    }
    const codes = new Set<string>();
    for (const record of orionSelectionRecordsQuery.data ?? []) {
      const recordData = record.data as Record<string, unknown>;
      const value = recordData?.patient_code ?? recordData?.user_code;
      if (
        typeof value === 'string' &&
        isOrionPatientCode(value) &&
        !completedOrionFollowupCodes.has(value.trim()) &&
        formatOrionDateForApi(recordData.selection_visit_date)
      ) {
        codes.add(value.trim());
      }
    }
    return Object.fromEntries(
      Array.from(codes)
        .sort()
        .map((code) => [code, code])
    );
  }, [completedOrionFollowupCodes, isOrionFollowup, orionSelectionRecordsQuery.data]);

  const orionSelectionVisitDateByCode = useMemo(() => {
    const datesByCode: Record<string, string> = {};
    if (!isOrionFollowup) {
      return datesByCode;
    }
    for (const record of orionSelectionRecordsQuery.data ?? []) {
      const recordData = record.data as Record<string, unknown>;
      const value = recordData?.patient_code ?? recordData?.user_code;
      const selectionVisitDate = formatOrionDateForApi(recordData.selection_visit_date);
      if (
        typeof value === 'string' &&
        isOrionPatientCode(value) &&
        !completedOrionFollowupCodes.has(value.trim()) &&
        selectionVisitDate
      ) {
        datesByCode[value.trim()] = selectionVisitDate;
      }
    }
    return datesByCode;
  }, [completedOrionFollowupCodes, isOrionFollowup, orionSelectionRecordsQuery.data]);

  const orionFollowupUserCodeOptionsJson = JSON.stringify(orionFollowupUserCodeOptions);
  const orionSelectionVisitDateByCodeJson = JSON.stringify(orionSelectionVisitDateByCode);

  const instrumentBundleWithOverrides = useMemo(() => {
    if (!instrumentBundleQuery.data || instrumentBundleQuery.data.kind === 'SERIES') {
      return instrumentBundleQuery.data;
    }

    let bundle = instrumentBundleQuery.data.bundle;
    if (isOrionSelection) {
      bundle = normalizeOrionBundle(bundle, 'selection');
    }
    if (isOrionFollowup) {
      bundle = normalizeOrionBundle(bundle, 'followup');
      bundle = bundle.replace(
        /(user_code|patient_code):\{kind:"string",label:"[^"]*",variant:"input"\}/,
        'patient_code:{kind:"string",label:"Código del paciente *",variant:"select",options:globalThis.__ODC_ORION_USER_CODE_OPTIONS__},selection_visit_date_info:{kind:"dynamic",deps:["patient_code"],render(data){const date=globalThis.__ODC_ORION_SELECTION_VISIT_DATE_BY_CODE__?.[data.patient_code];return date?{kind:"string",label:`Fecha de la primera visita: ${date}`,variant:"input",disabled:true}:null}}'
      );
    }

    return {
      ...instrumentBundleQuery.data,
      // IMPORTANT: `evaluateInstrument` wraps this string with `return ${bundle}`.
      // Any bare assignment prepended here becomes `return X = Y`, which returns Y
      // and skips the instrument IIFE. Wrap in an arrow so the IIFE is what gets returned.
      bundle: `(async()=>{
        const runtimeCacheBust = globalThis.__ODC_RUNTIME_CACHE_BUST__ ??= Date.now().toString(36);
        globalThis.__resolveImport = (specifier) => specifier.startsWith('/runtime/') ? specifier + (specifier.includes('?') ? '&' : '?') + 'v=' + runtimeCacheBust : specifier;
        const hospitalOptions = ${groupHospitalOptions};
        globalThis.__ODC_GROUP_HOSPITAL_OPTIONS__ = hospitalOptions;
        globalThis.__ODC_ORION_USER_CODE_OPTIONS__ = ${orionFollowupUserCodeOptionsJson};
        globalThis.__ODC_ORION_SELECTION_VISIT_DATE_BY_CODE__ = ${orionSelectionVisitDateByCodeJson};
        const instrument = await ${bundle};
        // Legacy published bundles can contain fixed options instead of reading the group options.
        const restrictHospitalField = (field) => {
          if (!field) return field;
          if (field.kind === 'dynamic') {
            return {
              ...field,
              render(...args) {
                return restrictHospitalField(field.render.apply(this, args));
              }
            };
          }
          return field.kind === 'string' && field.variant === 'select'
            ? { ...field, options: hospitalOptions }
            : field;
        };
        const sections = Array.isArray(instrument.content) ? instrument.content : [{ fields: instrument.content }];
        const theraVisitReferences = ${theraVisitReferencesJson};
        for (const section of sections) {
          if (!section.fields) continue;
          for (const name of ['CAP', 'site_hospital', 'centro_sanitario', 'centroAtencionPrimaria']) {
            if (section.fields[name]) section.fields[name] = restrictHospitalField(section.fields[name]);
          }
          if (${isOrionSelection} && section.fields.patient_code) {
            section.fields.patient_code = {
              kind: 'string', variant: 'input', label: 'Código del paciente *', disabled: ${Boolean(recordId)}
            };
          }
          if (${Boolean(isThera && theraVisit !== 'V0' && !flexibleThera)}) {
            if (section.fields.patient_code) section.fields.patient_code = {
              kind: 'string', variant: 'select', label: 'Código de paciente *',
              options: ${theraPatientOptionsJson}, disabled: ${Boolean(recordId)}
            };
          }
          if (${Boolean(isThera && (instrumentInfo?.internal?.edition ?? 0) >= 11)} && section.fields.visit_date?.kind === 'dynamic') {
            const dateField = section.fields.visit_date;
            section.fields.visit_date = {
              ...dateField,
              render(data) {
                const references = theraVisitReferences[String(data.patient_code ?? '').trim()] ?? {};
                return dateField.render({ ...data, baseline_date: references.baseline_date, first_visit_date: references.first_visit_date });
              }
            };
          }
        }
        return instrument;
      })()`
    };
  }, [
    groupHospitalOptions,
    instrumentBundleQuery.data,
    isOrionFollowup,
    isOrionSelection,
    orionSelectionVisitDateByCodeJson,
    orionFollowupUserCodeOptionsJson,
    isThera,
    theraVisit,
    recordId,
    theraPatientOptionsJson,
    theraVisitReferencesJson,
    instrumentInfo?.internal?.edition,
    flexibleThera
  ]);

  const instrumentTarget = instrumentBundleWithOverrides;
  const normalizedInitialData =
    (isOrionSelection || isOrionFollowup) &&
    effectiveInitialData &&
    !effectiveInitialData.patient_code &&
    typeof effectiveInitialData.user_code === 'string'
      ? { ...effectiveInitialData, patient_code: effectiveInitialData.user_code }
      : effectiveInitialData;
  const assignedInitialData =
    assignedHospital && !recordId
      ? {
          ...normalizedInitialData,
          [isOrionSelection || isOrionFollowup || isThera ? 'site_hospital' : 'CAP']:
            normalizedInitialData?.[isOrionSelection || isOrionFollowup || isThera ? 'site_hospital' : 'CAP'] ??
            assignedHospital.name
        }
      : normalizedInitialData;
  const originalFormInitialData =
    isOrionSelection && !recordId && !normalizedInitialData?.patient_code && !normalizedInitialData?.user_code
      ? {
          prev_treatment_name_1: 'Pregabalina IR',
          current_treatment_name_1: 'Pregabalina PR',
          ...assignedInitialData
        }
      : assignedInitialData;
  const formInitialData = isThera
    ? {
        ...(!recordId ? { visit_date: theraToday() } : {}),
        ...(selectedTheraPatient && selectedTheraPatient !== effectiveInitialData?.patient_code
          ? {}
          : originalFormInitialData),
        _thera_test_dates: !flexibleThera && currentUser?.basePermissionLevel === 'ADMIN',
        ...(theraVisit === 'V0'
          ? {}
          : {
              patient_code: theraPatientCode,
              ...(flexibleThera
                ? {}
                : {
                    baseline_date: theraContext.baseline?.data.visit_date,
                    first_visit_date: theraContext.first?.data.visit_date,
                    site_hospital: theraContext.baseline?.data.site_hospital
                  })
            })
      }
    : originalFormInitialData;

  const title = instrumentTitle;

  const isLoadingData = Boolean(recordId) && !effectiveInitialData && recordsQuery.isLoading;

  // Auto-save form data to localStorage as draft
  const handleDataChange = useCallback(
    (data: Record<string, unknown>) => {
      if (
        !flexibleThera &&
        isThera &&
        theraVisit !== 'V0' &&
        !recordId &&
        typeof data.patient_code === 'string' &&
        data.patient_code !== theraPatientCode
      ) {
        setSelectedTheraPatient(data.patient_code);
        latestDataRef.current = { patient_code: data.patient_code };
        saveDraft(params.id, latestDataRef.current);
        setDraftDiscarded(true);
        setDraftData(null);
        setRendererKey((key) => key + 1);
        return;
      }
      if (flexibleThera && typeof data.patient_code === 'string') {
        setSelectedTheraPatient(data.patient_code.trim());
        setTheraEnteredVisitDate(theraDateToISO(data.visit_date) ?? null);
      }
      const nextData = mergeFormSnapshots(latestDataRef.current ?? effectiveInitialData, data);
      latestDataRef.current = nextData;
      // Only auto-save for new records, not when editing existing ones
      if (!recordId && !isDiscardingDraftRef.current) {
        saveDraft(params.id, nextData);
      }
    },
    [
      isOrionFollowup,
      isOrionSelection,
      params.id,
      recordId,
      isThera,
      theraVisit,
      theraPatientCode,
      flexibleThera,
      effectiveInitialData
    ]
  );

  useEffect(() => {
    if ((!isOrionSelection && !isOrionFollowup) || currentStep !== 1) {
      return;
    }

    const styledElements: HTMLElement[] = [];
    const coloredElements: HTMLElement[] = [];
    const linkedDescriptions: { element: HTMLElement; originalNodes: Node[] }[] = [];
    // Groups are detected via keywords already present in the ORION instrument's section
    // titles (pregabalina IR/retrospectiva vs. pregabalina PR/prospectiva), so this only
    // ever matches sections belonging to this specific form.
    const groups = [
      {
        markers: ['PREGABALINA IR', 'RETROSPECTIVA'],
        headingColor: '#6b21a8',
        background: 'rgba(142, 136, 255, 0.08)',
        border: 'rgba(107, 33, 168, 0.45)'
      },
      {
        markers: ['PREGABALINA PR', 'PROSPECTIVA'],
        headingColor: '#1d4ed8',
        background: 'rgba(59, 130, 246, 0.08)',
        border: 'rgba(29, 78, 216, 0.45)'
      }
    ];

    for (const heading of document.querySelectorAll<HTMLElement>('h4')) {
      const sectionText = (heading.textContent ?? '').toUpperCase();
      const group = groups.find(({ markers }) => markers.some((marker) => sectionText.includes(marker)));
      if (!group) {
        continue;
      }

      heading.style.color = group.headingColor;
      heading.style.fontWeight = '700';
      coloredElements.push(heading);

      const section = heading.closest('.flex.flex-col.gap-6') as HTMLElement | null;
      const description = section?.querySelector<HTMLElement>('p.italic');
      const descriptionText = description?.textContent?.toUpperCase() ?? '';
      if (group.markers.some((marker) => descriptionText.includes(marker))) {
        description!.style.color = group.headingColor;
        description!.style.fontWeight = '600';
        coloredElements.push(description!);
      }

      if (!section || section.dataset.orionTreatmentBand) {
        continue;
      }
      section.dataset.orionTreatmentBand = 'true';
      section.style.backgroundColor = group.background;
      section.style.borderInlineStart = `2px solid ${group.border}`;
      section.style.borderRadius = '8px';
      section.style.padding = '16px';
      styledElements.push(section);
    }

    const adverseEventsHeading = Array.from(document.querySelectorAll<HTMLElement>('h4')).find((heading) =>
      (heading.textContent ?? '').toUpperCase().includes('ACONTECIMIENTOS ADVERSOS')
    );
    const adverseEventsSection = adverseEventsHeading?.closest('.flex.flex-col.gap-6');
    const pharmacovigilanceDescription = adverseEventsSection?.querySelector<HTMLElement>('p.italic');
    const pharmacovigilanceText = pharmacovigilanceDescription?.textContent ?? '';
    const email = 'farmacovigilancia@gebro.es';
    const emailIndex = pharmacovigilanceText.indexOf(email);
    if (pharmacovigilanceDescription && emailIndex >= 0) {
      const originalNodes = Array.from(pharmacovigilanceDescription.childNodes).map((node) => node.cloneNode(true));
      const emailLink = document.createElement('a');
      const subject = encodeURIComponent('Notificación de reacción adversa');
      const body = encodeURIComponent(
        'Estimado departamento de farmacovigilancia,\n\nNotificación de reacción adversa:\n\nCódigo del paciente:\nReacción adversa:\nFecha de inicio:\nDescripción:\n\nAtentamente,'
      );
      emailLink.href = `mailto:${email}?subject=${subject}&body=${body}`;
      emailLink.textContent = email;
      emailLink.style.textDecoration = 'underline';

      linkedDescriptions.push({ element: pharmacovigilanceDescription, originalNodes });
      pharmacovigilanceDescription.replaceChildren(
        document.createTextNode(pharmacovigilanceText.slice(0, emailIndex)),
        emailLink,
        document.createTextNode(pharmacovigilanceText.slice(emailIndex + email.length))
      );
      pharmacovigilanceDescription.style.color = '#b91c1c';
      pharmacovigilanceDescription.style.fontWeight = '600';
      coloredElements.push(pharmacovigilanceDescription);
    }

    return () => {
      for (const section of styledElements) {
        section.removeAttribute('data-orion-treatment-band');
        section.removeAttribute('style');
      }
      for (const element of coloredElements) {
        element.style.removeProperty('color');
        element.style.removeProperty('font-weight');
      }
      for (const { element, originalNodes } of linkedDescriptions) {
        element.replaceChildren(...originalNodes);
      }
    };
  }, [currentStep, isOrionFollowup, isOrionSelection, rendererKey]);

  // Discard draft and restart form
  const handleDiscardDraft = useCallback(() => {
    clearDraft(params.id);
    setDraftData(null);
    setDraftDiscarded(true);
    isDiscardingDraftRef.current = false;
    latestDataRef.current = null;
    setSelectedTheraPatient('');
    setTheraEnteredVisitDate(undefined);
    setRendererKey((k) => k + 1);
    setCurrentStep(0);
    notifications.addNotification({
      message: t({
        en: 'Esborrany descartat. Formulari reiniciat.',
        fr: 'Borrador descartado. Formulario reiniciado.'
      } as any),
      type: 'info'
    });
  }, [params.id, notifications, t]);

  // Save draft
  const handleSaveDraft = useCallback(() => {
    if (recordId) {
      return;
    }

    const snapshot = latestDataRef.current ?? effectiveInitialData;
    if (!snapshot || !saveDraft(params.id, snapshot)) {
      if (!snapshot)
        notifications.addNotification({ message: 'No hay respuestas para guardar como borrador.', type: 'info' });
      return;
    }

    notifications.addNotification({
      message: t({
        en: 'Esborrany desat. Tornant a seleccionar estudi.',
        fr: 'Borrador guardado. Volviendo a seleccionar estudio.'
      } as any),
      type: 'success'
    });

    endSession();
    void navigate({ to: '/instruments/accessible-instruments' });
  }, [endSession, navigate, notifications, params.id, recordId, t, effectiveInitialData]);

  // Auto-save draft when session expires
  useEffect(() => {
    const handleSessionExpiring = () => {
      if (latestDataRef.current && !recordId) {
        saveDraft(params.id, latestDataRef.current);
      }
    };
    window.addEventListener('session-expiring', handleSessionExpiring);
    return () => window.removeEventListener('session-expiring', handleSessionExpiring);
  }, [params.id, recordId]);

  useEffect(() => {
    const handleSaveDraftBeforeClose = () => {
      isDiscardingDraftRef.current = false;
      if (latestDataRef.current && !recordId) {
        saveDraft(params.id, latestDataRef.current);
      }
    };

    const handleDiscardDraftBeforeClose = () => {
      isDiscardingDraftRef.current = true;
      if (!recordId) {
        clearDraft(params.id);
      }
    };

    window.addEventListener('odc-save-draft-before-close', handleSaveDraftBeforeClose);
    window.addEventListener('odc-discard-draft-before-close', handleDiscardDraftBeforeClose);
    return () => {
      window.removeEventListener('odc-save-draft-before-close', handleSaveDraftBeforeClose);
      window.removeEventListener('odc-discard-draft-before-close', handleDiscardDraftBeforeClose);
    };
  }, [params.id, recordId]);

  useEffect(() => {
    // If we have a recordId, we are editing, so we don't need a session
    if (!currentSession?.id && !recordId) {
      const urlParams = new URLSearchParams(window.location.search);
      if (!urlParams.get('recordId')) {
        void navigate({ to: '/instruments/accessible-instruments' });
      }
    }
  }, [currentSession?.id, recordId]);

  const handleSubmit: InstrumentSubmitHandler = async ({ data, instrumentId }) => {
    // The renderer's onSubmit payload can drop values entered on earlier pages of a
    // multi-page form once their dynamic field condition is no longer being evaluated.
    // latestDataRef tracks cumulative snapshots seen via onDataChange, so we merge both
    // payloads while preserving previously entered non-empty values.
    const mergedData = mergeFormSnapshots(latestDataRef.current, data as Record<string, unknown>);
    if (flexibleThera) {
      const context = theraPatientContext(theraRecords, String(mergedData.patient_code ?? '').trim());
      delete mergedData.baseline_date;
      delete mergedData.first_visit_date;
      delete mergedData._thera_test_dates;
      if (theraVisit !== 'V0' && context.baseline) mergedData.baseline_date = context.baseline.data.visit_date;
      if (theraVisit !== 'V0' && theraVisit !== 'V1' && context.first) {
        mergedData.first_visit_date = context.first.data.visit_date;
      }
    }
    if (isOrionSelection || isOrionFollowup) {
      const normalized = normalizeOrionAdverseEventRecords(
        mergedData,
        isOrionFollowup ? ORION_FOLLOWUP_INTERNAL_NAME : ORION_SELECTION_INTERNAL_NAME
      );
      if (normalized !== mergedData) delete mergedData.adverse_event_records;
    }
    if (isOrionFollowup && mergedData.continues_study === 'no') {
      for (const field of [
        'followup_date',
        'eq5d_mobility',
        'eq5d_selfcare',
        'eq5d_activities',
        'eq5d_pain',
        'eq5d_anxiety',
        'eq5d_vas',
        'sleep_onset',
        'sleep_maintenance',
        'sleep_quality',
        'sleep_daytime',
        'mmas_forget',
        'mmas_remember',
        'mmas_better',
        'mmas_worse',
        'cgi_improvement',
        'objective_achieved',
        'dose_change',
        'dose_change_date',
        'new_dose',
        'concomitant_treatment_changes',
        'concomitant_treatment_changes_detail',
        'adverse_events',
        'adverse_event_records'
      ]) {
        delete mergedData[field];
      }
    }

    const rejectSubmit = (message: string): never => {
      notifications.addNotification({ message, type: 'error' });
      throw new Error(message);
    };

    if (isOrionSelection) {
      const values = mergedData;
      const inclusionKeys = ['inclusion_1', 'inclusion_2', 'inclusion_3', 'inclusion_4', 'inclusion_5', 'inclusion_6'];
      const exclusionKeys = ['exclusion_1', 'exclusion_2', 'exclusion_3', 'exclusion_4', 'exclusion_5', 'exclusion_6'];

      // NOTE: these guards must throw (not return) on failure. The renderer treats a
      // resolved onSubmit promise as a successful save and advances to the summary
      // step, so returning normally here would show "completed" without persisting data.
      if (values.informed_consent !== 'si') {
        return rejectSubmit('No se puede continuar sin consentimiento informado firmado.');
      }

      const eligible =
        inclusionKeys.every((key) => values[key] === 'si') && exclusionKeys.every((key) => values[key] === 'no');
      if (!eligible) {
        return rejectSubmit(
          'No se puede continuar: el paciente no cumple los criterios de selección del estudio. Para continuar, todos los criterios de inclusión deben estar marcados como "Sí" y todos los criterios de exclusión como "No".'
        );
      }

      const age = typeof values.age === 'number' ? values.age : undefined;
      if (typeof age === 'number' && age < 18) {
        return rejectSubmit('No se puede continuar: el paciente debe ser mayor de edad (≥ 18 años).');
      }

      const selectionVisitRaw = getFirstDefinedFieldValue(values, [
        'selection_visit_date',
        'selectionVisitDate',
        'visit_selection_date',
        'selectionDate'
      ]);
      const consentSignedRaw = getFirstDefinedFieldValue(values, [
        'consent_signed_date',
        'consentSignedDate',
        'signed_consent_date',
        'consentDate'
      ]);

      const selectionVisitDate = parseOrionDate(selectionVisitRaw);
      const consentSignedDate = parseOrionDate(consentSignedRaw);
      if (!selectionVisitDate || !consentSignedDate) {
        return rejectSubmit('Debe indicar la fecha de visita de selección y la fecha de firma del consentimiento.');
      }

      if (
        selectionVisitDate.getTime() < ORION_DATE_MIN.getTime() ||
        selectionVisitDate.getTime() > ORION_DATE_MAX.getTime() ||
        consentSignedDate.getTime() < ORION_DATE_MIN.getTime() ||
        consentSignedDate.getTime() > ORION_DATE_MAX.getTime()
      ) {
        return rejectSubmit('Las fechas deben estar entre noviembre de 2026 y diciembre de 2027.');
      }

      if (consentSignedDate.getTime() > selectionVisitDate.getTime()) {
        return rejectSubmit('La firma del consentimiento no puede ser posterior a la visita de selección.');
      }

      for (const prefix of ['prev', 'current', 'concomitant']) {
        for (let treatmentNumber = 1; treatmentNumber <= 4; treatmentNumber++) {
          const startDate = parseOrionDate(values[`${prefix}_treatment_start_${treatmentNumber}`]);
          const endDate = parseOrionDate(values[`${prefix}_treatment_end_${treatmentNumber}`]);
          if (startDate && endDate && startDate.getTime() > endDate.getTime()) {
            return rejectSubmit(
              `La fecha de inicio del tratamiento no puede ser posterior a la fecha de fin (tratamiento ${treatmentNumber}).`
            );
          }
        }
      }
    }

    if (isOrionFollowup) {
      const values = mergedData;
      const patientCode = typeof values.patient_code === 'string' ? values.patient_code.trim() : '';
      const selectionVisitDate = parseOrionDate(orionSelectionVisitDateByCode[patientCode]);
      const followupDate = parseOrionDate(values.followup_date);
      if (!patientCode) {
        return rejectSubmit('Debe seleccionar el código del paciente.');
      }
      if (!selectionVisitDate) {
        return rejectSubmit('No se ha podido recuperar la fecha de la visita de selección para este paciente.');
      }
      if (values.continues_study === 'si') {
        if (!followupDate) {
          return rejectSubmit('Debe indicar la fecha de visita de seguimiento.');
        }
        const elapsedDays = (followupDate.getTime() - selectionVisitDate.getTime()) / (24 * 60 * 60 * 1000);
        if (elapsedDays < 76 || elapsedDays > 104) {
          const formatDate = (date: Date) =>
            `${String(date.getDate()).padStart(2, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${date.getFullYear()}`;
          const earliestDate = new Date(selectionVisitDate);
          earliestDate.setDate(earliestDate.getDate() + 76);
          const latestDate = new Date(selectionVisitDate);
          latestDate.setDate(latestDate.getDate() + 104);
          return rejectSubmit(
            `La fecha debe estar entre ${formatDate(earliestDate)} y ${formatDate(latestDate)} para ser compatible con la visita de selección.`
          );
        }
      }
    }

    const recordData =
      isOrionSelection || isOrionFollowup
        ? serializeOrionRecordDates(mergedData, isOrionFollowup ? 'followup' : 'selection')
        : mergedData;
    // Earlier-page snapshots can reintroduce native Sets after the renderer serialized its payload.
    const payloadData = JSON.parse(JSON.stringify(recordData, replacer)) as CreateInstrumentRecordData['data'];

    if (recordId) {
      // For edits, show confirmation dialog first
      pendingSubmitRef.current = { data: payloadData, instrumentId };
      setShowEditConfirmation(true);
      return;
    }
    try {
      if (!currentSession) {
        throw new Error(
          t({
            en: 'No hi ha cap sessió activa. Les dades del formulari es conserven.',
            fr: 'No hay ninguna sesión activa. Los datos del formulario se conservan.'
          })
        );
      }
      const session = await ensureStudySession({ session: currentSession, group: currentGroup, user: currentUser });
      if (session.id !== currentSession.id) startSession(session);
      const response = await axios.post<InstrumentRecord>(
        '/v1/instrument-records',
        {
          data: payloadData,
          date: new Date(),
          groupId: currentGroup?.id,
          instrumentId,
          sessionId: session.id,
          subjectId: session.subject.id
        } satisfies CreateInstrumentRecordData,
        { suppressErrorNotification: true }
      );
      const savedData = response.data?.data;
      if (
        (isOrionSelection || theraVisit === 'V0') &&
        savedData &&
        typeof savedData === 'object' &&
        'patient_code' in savedData &&
        typeof savedData.patient_code === 'string' &&
        (theraVisit === 'V0' ? isTheraPatientCode(savedData.patient_code) : isOrionPatientCode(savedData.patient_code))
      ) {
        setSubmittedPatientCode(savedData.patient_code);
      }
    } catch (error) {
      const responseData = axios.isAxiosError(error) ? error.response?.data : undefined;
      const issue = responseData?.issues?.[0];
      const message =
        issue?.message ??
        responseData?.message ??
        (error instanceof Error
          ? error.message
          : t({
              en: 'No s’ha pogut desar el formulari. Les dades es conserven.',
              fr: 'No se ha podido guardar el formulario. Los datos se conservan.'
            }));
      saveDraft(params.id, mergedData);
      const field = issue?.path?.[0];
      if (typeof field === 'string') {
        const fieldElement = document.querySelector<HTMLElement>(`[name="${field}"]`);
        fieldElement?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        fieldElement?.focus();
      }
      notifications.addNotification({ message, type: 'error' });
      throw error;
    }
    // Clear draft on successful submit
    clearDraft(params.id);
    setFormSubmitted(true);
    setIsCurrentSessionSubmitted(true);
    notifications.addNotification({
      message: t({
        en: 'Formulari desat correctament',
        fr: 'Formulario guardado correctamente'
      } as any),
      type: 'success'
    });
  };

  const handleConfirmEdit = async () => {
    if (!pendingSubmitRef.current || !recordId) return;
    try {
      await axios.patch(
        `/v1/instrument-records/${recordId}`,
        {
          data: pendingSubmitRef.current.data
        },
        { suppressErrorNotification: true }
      );
      await queryClient.invalidateQueries({ queryKey: [INSTRUMENT_RECORDS_QUERY_KEY] });
      notifications.addNotification({
        message: t({
          en: 'Registre actualitzat correctament. Els canvis han quedat registrats.',
          fr: 'Registro actualizado correctamente. Los cambios han quedado registrados.'
        } as any),
        type: 'success'
      });
    } catch (error) {
      console.error(error);
      notifications.addNotification({
        message:
          axios.isAxiosError(error) && typeof error.response?.data?.message === 'string'
            ? error.response.data.message
            : t({
                en: 'Error en actualitzar el registre',
                fr: 'Error al actualizar el registro'
              } as any),
        type: 'error'
      });
    } finally {
      setShowEditConfirmation(false);
      pendingSubmitRef.current = null;
    }
  };

  if (isThera && (!currentGroup || !scopedSubjectId || theraRecordsQuery.isError)) {
    const error = theraRecordsQuery.error;
    const message =
      axios.isAxiosError<{ message?: unknown }>(error) && typeof error.response?.data?.message === 'string'
        ? error.response.data.message
        : undefined;
    return (
      <div className="mx-auto max-w-3xl p-6" role="alert">
        <Heading variant="h2">No se ha podido preparar THERA</Heading>
        <p>{message ?? 'Seleccione el grupo THERA, compruebe la asignación del hospital y la conexión.'}</p>
        <p>El borrador guardado se conserva.</p>
        <Button
          onClick={() => {
            void theraRecordsQuery.refetch();
          }}
        >
          Reintentar
        </Button>
        {currentUser?.basePermissionLevel === 'ADMIN' ? (
          <Button variant="outline" onClick={() => void navigate({ to: '/admin/groups' })}>
            Configurar estudio
          </Button>
        ) : null}
        <Button variant="outline" onClick={() => void navigate({ to: '/instruments/accessible-instruments' })}>
          Volver a los formularios
        </Button>
      </div>
    );
  }
  if (!instrumentTarget || isLoadingData || instrumentInfoQuery.isLoading || (isThera && theraRecordsQuery.isLoading)) {
    if (instrumentBundleQuery.isError) {
      return (
        <div className="flex grow items-center justify-center px-6">
          <p className="text-muted-foreground text-center text-sm">
            {t({
              en: "No s'ha pogut carregar l'instrument. Torna-ho a provar en uns segons.",
              fr: 'No se pudo cargar el instrumento. Inténtelo de nuevo en unos segundos.'
            } as any)}
          </p>
        </div>
      );
    }
    return <Spinner />;
  }

  if (noOpenTheraVisit) return <Spinner />;

  return (
    <div className="flex grow flex-col">
      <PageHeader>
        <Heading className="text-center" variant="h2">
          {title ?? t('core.instrument')}
        </Heading>
      </PageHeader>
      {formSubmitted && submittedPatientCode ? (
        <p className="mx-auto mb-4 rounded-md border p-3 text-center font-medium" role="status">
          {t({ en: 'Codi de pacient desat', fr: 'Código de paciente guardado' })}: {submittedPatientCode}
        </p>
      ) : null}
      {flexibleThera && (instrumentInfo?.internal?.edition ?? 0) < 11 && theraVisit && theraVisit !== 'V0' ? (
        <p className="mx-auto mb-4 max-w-3xl text-sm font-medium" role="status">
          {theraVisitDateWarning(theraVisit, {
            visit_date: theraEnteredVisitDate === undefined ? formInitialData?.visit_date : theraEnteredVisitDate,
            baseline_date: theraContext.baseline?.data.visit_date,
            first_visit_date: theraContext.first?.data.visit_date
          })}
        </p>
      ) : !flexibleThera && theraVisitWindowInfo ? (
        <p className="mx-auto mb-4 max-w-3xl text-sm font-medium">
          Ventana permitida: {formatTheraDate(theraVisitWindowInfo.min)} a {formatTheraDate(theraVisitWindowInfo.max)}{' '}
          (ambos incluidos).
        </p>
      ) : null}
      {isThera && !flexibleThera && currentUser?.basePermissionLevel === 'ADMIN' ? (
        <p className="mx-auto mb-4 max-w-3xl text-sm font-medium" role="status">
          Modo de prueba de administrador: se permiten fechas futuras o fuera de ventana. Se mantienen el
          consentimiento, los criterios clínicos y la secuencia de visitas.
        </p>
      ) : null}
      {currentStep === 1 && !recordId && !formSubmitted ? (
        <div className="fixed right-6 top-6 z-[70]">
          <Button
            className="gap-2 bg-[#8f8df2] text-white shadow-md hover:bg-[#7f7de4]"
            size="sm"
            type="button"
            variant="primary"
            onClick={handleSaveDraft}
          >
            <Save className="h-4 w-4" />
            {t({
              en: 'Desar esborrany',
              fr: 'Guardar borrador'
            } as any)}
          </Button>
        </div>
      ) : null}
      <div className="grow">
        <InstrumentRenderer
          key={rendererKey}
          className="mx-auto max-w-3xl"
          initialData={formInitialData}
          initialStep={isThera && currentStep === 1 ? 1 : 0}
          isAdmin={currentUser?.basePermissionLevel === 'ADMIN'}
          isEditing={Boolean(recordId)}
          isResuming={Boolean(recordId) || Boolean(effectiveInitialData)}
          subject={currentSession?.subject}
          target={instrumentTarget}
          onDataChange={handleDataChange}
          onDiscardDraft={draftData && !recordId && !draftDiscarded ? handleDiscardDraft : undefined}
          onStepChange={setCurrentStep}
          onSubmit={handleSubmit}
          revalidateOnChange={isOrionSelection || isOrionFollowup || isThera}
        />
      </div>
      {/* Edit confirmation dialog */}
      <Dialog open={showEditConfirmation} onOpenChange={setShowEditConfirmation}>
        <Dialog.Content>
          <Dialog.Header>
            <Dialog.Title>
              {t({
                en: 'Confirmar modificació',
                fr: 'Confirmar modificación'
              } as any)}
            </Dialog.Title>
            <Dialog.Description>
              {t({
                en: 'Està a punt de modificar un registre mèdic. Tots els canvis quedaran registrats amb traçabilitat completa (camps modificats, valors anteriors i nous, data i usuari). Voleu continuar?',
                fr: 'Está a punto de modificar un registro médico. Todos los cambios quedarán registrados con trazabilidad completa (campos modificados, valores anteriores y nuevos, fecha y usuario). ¿Desea continuar?'
              } as any)}
            </Dialog.Description>
          </Dialog.Header>
          <div className="flex justify-end gap-3 pt-4">
            <Button
              variant="outline"
              onClick={() => {
                setShowEditConfirmation(false);
                pendingSubmitRef.current = null;
              }}
            >
              {t({
                en: 'Cancel·lar',
                fr: 'Cancelar'
              } as any)}
            </Button>
            <Button variant="primary" onClick={() => void handleConfirmEdit()}>
              {t({
                en: 'Confirmar i desar',
                fr: 'Confirmar y guardar'
              } as any)}
            </Button>
          </div>
        </Dialog.Content>
      </Dialog>
    </div>
  );
};

export const Route = createFileRoute('/_app/instruments/render/$id')({
  component: RouteComponent,
  validateSearch: (search: Record<string, unknown>) => {
    return {
      recordId: search.recordId as string | undefined
    };
  }
});
