import { createAppAbility, getModelToken } from '@douglasneuroinformatics/libnest';
import type { Model } from '@douglasneuroinformatics/libnest';
import { MockFactory } from '@douglasneuroinformatics/libnest/testing';
import type { MockedInstance } from '@douglasneuroinformatics/libnest/testing';
import { Test } from '@nestjs/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { InstrumentsService } from '../../instruments/instruments.service';
import { renderClinicalStudyPdf } from '../clinical-study-pdf';
import { InstrumentRecordPdfService } from '../instrument-record-pdf.service';
import { InstrumentRecordsController } from '../instrument-records.controller';
import { InstrumentRecordsService } from '../instrument-records.service';
import { renderOmegaPatientPdf } from '../omega-pdf';

vi.mock('../omega-pdf', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../omega-pdf')>()),
  renderOmegaPatientPdf: vi.fn().mockResolvedValue(new Uint8Array([37, 80, 68, 70]))
}));
vi.mock('../clinical-study-pdf', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../clinical-study-pdf')>()),
  renderClinicalStudyPdf: vi.fn().mockResolvedValue(new Uint8Array([37, 80, 68, 70]))
}));

describe('Authorized OMEGA patient PDF downloads', () => {
  const ability = createAppAbility([
    { action: 'read', conditions: { groupId: 'group', session: { userId: 'author' } }, subject: 'InstrumentRecord' },
    { action: 'read', subject: 'Instrument' }
  ]);
  const user = { firstName: 'Ana', lastName: 'Investigadora', username: 'investigadora.original' };
  const selected = {
    data: { Investigator_initials: 'AI', patientID: 'same-code' },
    date: new Date('2026-01-08'),
    groupId: 'group',
    id: 'selected',
    instrumentId: 'old-omega',
    session: { user: null, userId: null },
    subjectId: 'group$investigadora.original'
  };
  let service: InstrumentRecordPdfService;
  let records: MockedInstance<Model<'InstrumentRecord'>>;
  let instruments: MockedInstance<InstrumentsService>;
  let users: MockedInstance<Model<'User'>>;
  let controller: InstrumentRecordsController;

  beforeEach(async () => {
    vi.clearAllMocks();
    const moduleRef = await Test.createTestingModule({
      controllers: [InstrumentRecordsController],
      providers: [
        InstrumentRecordPdfService,
        MockFactory.createForService(InstrumentRecordsService),
        MockFactory.createForService(InstrumentsService),
        MockFactory.createForModelToken(getModelToken('InstrumentRecord')),
        MockFactory.createForModelToken(getModelToken('User'))
      ]
    }).compile();
    service = moduleRef.get(InstrumentRecordPdfService);
    records = moduleRef.get(getModelToken('InstrumentRecord'));
    instruments = moduleRef.get(InstrumentsService);
    users = moduleRef.get(getModelToken('User'));
    controller = moduleRef.get(InstrumentRecordsController);
    records.findFirst.mockResolvedValue(selected);
    records.findMany.mockResolvedValue([
      selected,
      { ...selected, data: { patientID: 'different-code' }, id: 'other-patient' }
    ]);
    instruments.findById.mockResolvedValue({ internal: { edition: 1, name: 'ESTUDI_OSTEOPOROSIS' }, kind: 'FORM' });
    instruments.find.mockResolvedValue([
      { id: 'old-omega', internal: { edition: 1, name: 'ESTUDI_OSTEOPOROSIS' } },
      { id: 'new-omega', internal: { edition: 37, name: 'OMEGA_FF_AP_2025' } },
      { id: 'other-study', internal: { edition: 1, name: 'ORION_PR_2026_SELECTION' } }
    ]);
  });

  it('scopes every record read and uses the INVESTIGADOR column even for historical records without a session author or active account', async () => {
    await expect(service.downloadPatient('selected', ability)).resolves.toMatchObject({
      filename: 'OMEGA-same-code.pdf'
    });
    expect(records.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { AND: [expect.objectContaining({ OR: expect.any(Array) }), { id: 'selected' }] }
      })
    );
    expect(records.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: [{ date: 'asc' }, { id: 'asc' }],
        where: {
          AND: [
            expect.objectContaining({ OR: expect.any(Array) }),
            { groupId: 'group' },
            { subjectId: 'group$investigadora.original' },
            { instrumentId: { in: ['old-omega', 'new-omega'] } }
          ]
        }
      })
    );
    expect(renderOmegaPatientPdf).toHaveBeenCalledExactlyOnceWith([
      {
        data: selected.data,
        date: selected.date,
        investigator: { firstName: null, lastName: null, username: user.username }
      }
    ]);
    expect(records.update).not.toHaveBeenCalled();
    expect(records.create).not.toHaveBeenCalled();
    expect(records.delete).not.toHaveBeenCalled();
    expect(users.findMany).not.toHaveBeenCalled();
  });

  it('returns an attachment with PDF MIME type from the controller', async () => {
    const file = await controller.downloadPatientPdf('selected', ability);
    expect(file.getHeaders()).toMatchObject({
      disposition: 'attachment; filename="OMEGA-same-code.pdf"',
      type: 'application/pdf'
    });
  });

  it('rejects unauthorized records before reading other patient data', async () => {
    records.findFirst.mockResolvedValue(null);
    await expect(service.downloadPatient('selected', ability)).rejects.toThrow('autorizado');
    expect(records.findMany).not.toHaveBeenCalled();
    expect(renderOmegaPatientPdf).not.toHaveBeenCalled();
  });

  it.each(['missing-code', 'unsupported-study', 'missing-investigator'])(
    'fails explicitly for %s without generating a misleading PDF',
    async (scenario) => {
      if (scenario === 'missing-code') records.findFirst.mockResolvedValue({ ...selected, data: {} });
      if (scenario === 'unsupported-study')
        instruments.findById.mockResolvedValue({ internal: { name: 'OTHER' }, kind: 'FORM' });
      if (scenario === 'missing-investigator')
        records.findFirst.mockResolvedValue({ ...selected, subjectId: 'group$' });
      await expect(service.downloadPatient('selected', ability)).rejects.toThrow();
      expect(renderOmegaPatientPdf).not.toHaveBeenCalled();
    }
  );

  it('looks up names only to derive missing initials, while keeping the saved INVESTIGADOR as the signature', async () => {
    const data = { patientID: 'same-code' };
    records.findMany.mockResolvedValue([
      { ...selected, data, session: { user: { username: 'admin' }, userId: 'admin' } }
    ]);
    users.findMany.mockResolvedValue([{ firstName: user.firstName, lastName: user.lastName }]);
    await service.downloadPatient('selected', ability);
    expect(users.findMany).toHaveBeenCalledWith({
      select: { firstName: true, lastName: true },
      where: { groupIds: { has: 'group' }, username: user.username }
    });
    expect(renderOmegaPatientPdf).toHaveBeenCalledWith([{ data, date: selected.date, investigator: user }]);
  });

  it.each([
    ['ORION', 'ORION_PR_2026_SELECTION', 'ORION_PR_2026_FOLLOWUP', 'user_code'],
    ['THERA', 'THERA_SGM_2026_V0', 'THERA_SGM_2026_V4', 'patient_code']
  ])(
    'groups %s historical editions and visits without crossing study or investigator boundaries',
    async (study, firstName, lastName, codeKey) => {
      const first = { ...selected, data: { [codeKey]: 'same-code' } };
      const last = { ...selected, data: { patient_code: 'same-code' }, id: 'last', instrumentId: 'last-visit' };
      const content = { patient_code: { kind: 'string', label: 'Código', variant: 'input' } };
      records.findFirst.mockResolvedValue(first);
      records.findMany.mockResolvedValue([first, last, { ...last, data: { patient_code: 'OTHER' }, id: 'other' }]);
      users.findMany.mockResolvedValue([{ firstName: user.firstName, lastName: user.lastName }]);
      instruments.findById.mockResolvedValue({ internal: { name: firstName }, kind: 'FORM' });
      instruments.find.mockResolvedValue([
        { content, id: 'old-omega', internal: { name: firstName } },
        { content, id: 'last-visit', internal: { name: lastName } },
        { id: 'other-study', internal: { name: 'OMEGA_FF_AP_2025' } }
      ]);
      await expect(service.downloadPatient('selected', ability)).resolves.toMatchObject({
        filename: `${study}-same-code.pdf`
      });
      expect(renderClinicalStudyPdf).toHaveBeenCalledWith(study, [
        { content, data: first.data, date: first.date, instrumentName: firstName, investigator: user },
        { content, data: last.data, date: last.date, instrumentName: lastName, investigator: user }
      ]);
      expect(records.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              expect.objectContaining({ OR: expect.any(Array) }),
              { groupId: 'group' },
              { subjectId: 'group$investigadora.original' },
              { instrumentId: { in: ['old-omega', 'last-visit'] } }
            ]
          }
        })
      );
      expect(renderOmegaPatientPdf).not.toHaveBeenCalled();
    }
  );
});
