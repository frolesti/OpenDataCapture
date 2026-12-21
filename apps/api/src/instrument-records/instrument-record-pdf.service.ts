import { accessibleQuery, InjectModel } from '@douglasneuroinformatics/libnest';
import type { AppAbility, Model } from '@douglasneuroinformatics/libnest';
import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { removeSubjectIdScope } from '@opendatacapture/subject-utils';

import { InstrumentsService } from '@/instruments/instruments.service';

import { storedClinicalInitials } from './clinical-pdf-overlay';
import { getClinicalPatientCode, getPdfStudy, renderClinicalStudyPdf } from './clinical-study-pdf';
import { isOmegaData, renderOmegaPatientPdf } from './omega-pdf';

@Injectable()
export class InstrumentRecordPdfService {
  constructor(
    @InjectModel('InstrumentRecord') private readonly records: Model<'InstrumentRecord'>,
    @InjectModel('User') private readonly users: Model<'User'>,
    private readonly instruments: InstrumentsService
  ) {}

  async downloadPatient(id: string, ability: AppAbility) {
    const selected = await this.records.findFirst({
      where: { AND: [accessibleQuery(ability, 'read', 'InstrumentRecord'), { id }] }
    });
    if (!selected) throw new NotFoundException('No se ha encontrado un registro autorizado para descargar.');
    const instrument = await this.instruments.findById(selected.instrumentId, { ability });
    const study = instrument.kind === 'FORM' ? getPdfStudy(instrument.internal.name) : undefined;
    if (!study) {
      throw new UnprocessableEntityException('La descarga del CRF en PDF está disponible para OMEGA, ORION y THERA.');
    }
    if (!isOmegaData(selected.data))
      throw new UnprocessableEntityException('Las respuestas del registro no son válidas.');
    const code = getClinicalPatientCode(selected.data, study);
    const username = removeSubjectIdScope(selected.subjectId);
    if (!username.trim()) {
      throw new UnprocessableEntityException('El campo INVESTIGADOR del registro está vacío.');
    }
    const editions = await this.instruments.find({ kind: 'FORM', subjectId: selected.subjectId }, { ability });
    const studyEditions = editions.filter((item) => getPdfStudy(item.internal.name) === study);
    const definitions = new Map(studyEditions.map((item) => [item.id, item]));
    const instrumentIds = studyEditions.map((item) => item.id);
    const candidates = await this.records.findMany({
      orderBy: [{ date: 'asc' }, { id: 'asc' }],
      where: {
        AND: [
          accessibleQuery(ability, 'read', 'InstrumentRecord'),
          { groupId: selected.groupId },
          { subjectId: selected.subjectId },
          { instrumentId: { in: instrumentIds } }
        ]
      }
    });
    const records = candidates.filter((record) => {
      const data = record.data;
      if (!isOmegaData(data)) return false;
      const keys =
        study === 'OMEGA' ? ['patientID'] : study === 'ORION' ? ['patient_code', 'user_code'] : ['patient_code'];
      const key = keys.find((key) => typeof data[key] === 'string' && data[key].trim());
      return key !== undefined && data[key] === code;
    });
    if (!records.some((record) => record.id === id)) {
      throw new UnprocessableEntityException('No se han podido recuperar todos los formularios del paciente.');
    }
    let names: { firstName: null | string; lastName: null | string } = { firstName: null, lastName: null };
    if (
      records.some(
        (record) =>
          isOmegaData(record.data) &&
          (study === 'OMEGA'
            ? typeof record.data.Investigator_initials !== 'string' || !record.data.Investigator_initials.trim()
            : !storedClinicalInitials(record.data))
      )
    ) {
      const accounts = await this.users.findMany({
        select: { firstName: true, lastName: true },
        where: { username, ...(selected.groupId ? { groupIds: { has: selected.groupId } } : {}) }
      });
      if (accounts.length !== 1) {
        throw new UnprocessableEntityException(
          'Faltan las iniciales guardadas y no se puede identificar de forma única el nombre del investigador.'
        );
      }
      names = accounts[0]!;
    }
    const pdfRecords = records.map((record) => {
      if (!isOmegaData(record.data))
        throw new UnprocessableEntityException('Las respuestas del registro no son válidas.');
      return { data: record.data, date: record.date, investigator: { ...names, username } };
    });
    const bytes =
      study === 'OMEGA'
        ? await renderOmegaPatientPdf(pdfRecords)
        : await renderClinicalStudyPdf(
            study,
            pdfRecords.map((record, index) => {
              const definition = definitions.get(records[index]!.instrumentId);
              if (!definition)
                throw new UnprocessableEntityException('No se ha podido recuperar la edición del formulario.');
              return { ...record, content: definition.content, instrumentName: definition.internal.name };
            })
          );
    const safeCode = code
      .normalize('NFKD')
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .slice(0, 64);
    return { bytes, filename: `${study}-${safeCode}.pdf` };
  }
}
