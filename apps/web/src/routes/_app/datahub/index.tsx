import React, { useEffect, useMemo, useState } from 'react';

import { camelToSnakeCase, toBasicISOString } from '@douglasneuroinformatics/libjs';
import {
  AlertDialog,
  ActionDropdown,
  Button,
  ClientTable,
  Heading,
  SearchBar,
  Select
} from '@douglasneuroinformatics/libui/components';
import { useDownload, useNotificationsStore, useTranslation } from '@douglasneuroinformatics/libui/hooks';
import type { InstrumentRecordsExport } from '@opendatacapture/schemas/instrument-records';
import { removeSubjectIdScope } from '@opendatacapture/subject-utils';
import { createFileRoute, useNavigate } from '@tanstack/react-router';
import axios from 'axios';
import { ClipboardList, Edit, Trash2 } from 'lucide-react';
import { unparse } from 'papaparse';

import { PageHeader } from '@/components/PageHeader';
import { DownloadRecordPdfButton } from '@/components/DownloadRecordPdfButton';
import { SelectInstrument } from '@/components/SelectInstrument';
import { StudyVisitActions } from '@/components/StudyVisitActions';
import { useDeleteInstrumentRecordMutation } from '@/hooks/useDeleteInstrumentRecordMutation';
import { useGlobalInstrumentVisualization } from '@/hooks/useGlobalInstrumentVisualization';
import { useSubjectsQuery } from '@/hooks/useSubjectsQuery';
import { useAppStore } from '@/store';
import { downloadExcel } from '@/utils/excel';
import { createPatientPdfArchive } from '@/utils/record-pdf-download';
import { THERA_UNIFIED_OPTION_ID } from '@/utils/thera-datahub';

const SelectTrigger = Select.Trigger as unknown as React.ComponentType<React.PropsWithChildren<{ className?: string }>>;
const SelectContent = Select.Content as unknown as React.ComponentType<React.PropsWithChildren<unknown>>;
const SelectItem = Select.Item as unknown as React.ComponentType<React.PropsWithChildren<{ value: string }>>;

const formatDisplayDate = (value: Date) => {
  const isoDate = toBasicISOString(value);
  const [year, month, day] = isoDate.split('-');
  return `${day}-${month}-${year}`;
};

const normalizeSearchText = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

const RouteComponent = () => {
  const [searchTerm, setSearchTerm] = useState('');
  const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState(false);
  const [entriesPerPage, setEntriesPerPage] = useState(15);
  const [selectedRecordId, setSelectedRecordId] = useState<null | string>(null);
  const [deleteAllVisits, setDeleteAllVisits] = useState(false);
  const [selection, setSelection] = useState<{ ids: string[]; scope: string }>({ ids: [], scope: '' });
  const [pdfProgress, setPdfProgress] = useState<null | number>(null);

  const currentGroup = useAppStore((store) => store.currentGroup);
  const currentUser = useAppStore((store) => store.currentUser);
  const changeGroup = useAppStore((store) => store.changeGroup);

  const download = useDownload();
  const addNotification = useNotificationsStore((store) => store.addNotification);
  const { t } = useTranslation();
  const navigate = useNavigate();
  const deleteInstrumentRecordMutation = useDeleteInstrumentRecordMutation();

  const {
    dl,
    filterOptions,
    filters,
    formatFieldLabel,
    instrument,
    instrumentId,
    instrumentOptions,
    records,
    setFilter,
    setInstrumentId,
    setMinDate
  } = useGlobalInstrumentVisualization();
  const { data: subjects } = useSubjectsQuery({ params: { groupId: currentGroup?.id } });

  const subjectNameById = useMemo(() => {
    const map = new Map<string, string>();
    (subjects ?? []).forEach((subject) => {
      const fullName = `${subject.firstName ?? ''} ${subject.lastName ?? ''}`.trim();
      map.set(subject.id, `${fullName} ${removeSubjectIdScope(subject.id)}`);
    });
    return map;
  }, [subjects]);

  const visibleRecords = useMemo(() => {
    const normalizedQuery = normalizeSearchText(searchTerm.trim());
    if (!normalizedQuery) {
      return records;
    }
    return records.filter((record) =>
      normalizeSearchText(subjectNameById.get(record.__subjectId__) ?? record.__subjectId__).includes(normalizedQuery)
    );
  }, [records, searchTerm, subjectNameById]);

  const isStandardUser = currentUser?.basePermissionLevel === 'STANDARD';
  const isAdminUser = currentUser?.basePermissionLevel === 'ADMIN';
  const canViewAudit =
    currentUser?.basePermissionLevel === 'ADMIN' || currentUser?.basePermissionLevel === 'GROUP_MANAGER';
  const selectionScope = JSON.stringify([currentGroup?.id, instrumentId, filters, searchTerm]);
  useEffect(() => {
    setSelection({ ids: [], scope: selectionScope });
  }, [selectionScope]);
  const selectedIds =
    selection.scope === selectionScope
      ? selection.ids.filter((id) => visibleRecords.some((record) => record.__id__ === id))
      : [];
  const downloadRecords = selectedIds.length
    ? visibleRecords.filter((record) => selectedIds.includes(record.__id__))
    : visibleRecords;
  const supportsPdf =
    instrumentId === THERA_UNIFIED_OPTION_ID ||
    instrumentId === '__ORION_PR_2026__' ||
    instrument?.internal?.name === 'OMEGA_FF_AP_2025' ||
    instrument?.internal?.name === 'ESTUDI_OSTEOPOROSIS';
  const toggleSelected = (id: string) =>
    setSelection({
      ids: selectedIds.includes(id) ? selectedIds.filter((selected) => selected !== id) : [...selectedIds, id],
      scope: selectionScope
    });
  const handlePatientDownload = async (option: 'CSV' | 'Excel' | 'PDF (ZIP)') => {
    if (option !== 'PDF (ZIP)') {
      dl(
        option,
        downloadRecords.map((record) => record.__id__)
      );
      return;
    }
    setPdfProgress(0);
    try {
      const archive = await createPatientPdfArchive(downloadRecords, setPdfProgress);
      await download(`CRF-${new Date().toISOString().replaceAll(':', '-')}.zip`, archive, {
        blobType: 'application/zip'
      });
    } catch (error) {
      console.error('Cannot download the selected patient PDFs', error);
      addNotification({
        message: t({
          en: "No s'han pogut descarregar tots els PDF. No s'ha generat cap ZIP incomplet. Torneu-ho a intentar.",
          fr: 'No se han podido descargar todos los PDF. No se ha generado ningún ZIP incompleto. Vuelva a intentarlo.'
        }),
        type: 'error'
      });
    } finally {
      setPdfProgress(null);
    }
  };

  const selectedRecord = selectedRecordId
    ? records
        .flatMap<{ __id__: string; __subjectId__: string; label?: string }>((record) => record.__visits__ ?? [record])
        .find((record) => record.__id__ === selectedRecordId)
    : undefined;

  const getExportRecords = async () => {
    const response = await axios.get<InstrumentRecordsExport>('/v1/instrument-records/export', {
      params: {
        groupId: currentGroup?.id
      }
    });
    return response.data;
  };

  const handleExportSelection = (option: 'CSV' | 'Excel' | 'JSON') => {
    const baseFilename = `${currentUser!.username}_${new Date().toISOString()}`;
    addNotification({
      message: t({
        en: 'Exportant entrades, si us plau, espereu...',
        fr: 'Exportando entradas, por favor espere...'
      }),
      type: 'info'
    });
    getExportRecords()
      .then((data): any => {
        switch (option) {
          case 'CSV':
            void download('README.txt', t('datahub.index.table.exportHelpText'));
            void download(`${baseFilename}.csv`, unparse(data));
            break;
          case 'Excel':
            return downloadExcel(`${baseFilename}.xlsx`, data);
          case 'JSON':
            return download(`${baseFilename}.json`, JSON.stringify(data, null, 2));
        }
      })
      .then(() => {
        addNotification({
          message: t('datahub.index.table.exportSuccess'),
          type: 'success'
        });
      })
      .catch((err) => {
        console.error(err);
        addNotification({
          message: t('datahub.index.table.exportFailed'),
          type: 'error'
        });
      });
  };

  const handleDeleteRecord = async () => {
    if (!selectedRecordId) {
      return;
    }
    await deleteInstrumentRecordMutation.mutateAsync({ id: selectedRecordId, allVisits: deleteAllVisits });
    setIsDeleteConfirmOpen(false);
    setSelectedRecordId(null);
  };

  const fields: { field: string; label: string }[] = [];
  if (records.length > 0) {
    const allKeys = new Set<string>();
    records.forEach((record) => {
      Object.keys(record).forEach((key) => allKeys.add(key));
    });

    Array.from(allKeys).forEach((subItem) => {
      if (subItem.startsWith('__')) {
        return;
      }
      // The ORION instrument persists only the aggregate inclusion/exclusion outcome;
      // the individual criterion answers are ghost keys padded with undefined and must
      // not appear as columns in the final table.
      if (/^(inclusion|exclusion)_[1-6]$/.test(subItem)) {
        return;
      }
      fields.push({
        field: subItem,
        label: formatFieldLabel?.(subItem) ?? camelToSnakeCase(subItem).toUpperCase()
      });
    });
  }

  return (
    <React.Fragment>
      <PageHeader>
        <Heading className="text-center" variant="h2">
          {t('datahub.index.title')}
        </Heading>
        <div className="mt-2 flex flex-wrap items-center justify-center gap-3" data-testid="datahub-header-actions">
          {canViewAudit && (
            <Button className="gap-2" variant="outline" onClick={() => void navigate({ to: '/datahub/audit-log' })}>
              <ClipboardList className="h-4 w-4" />
              {t({
                en: 'Registre de canvis',
                fr: 'Registro de cambios'
              } as any)}
            </Button>
          )}
          {instrumentId ? (
            <ActionDropdown
              className="w-auto"
              data-testid="datahub-download-dropdown"
              disabled={downloadRecords.length === 0 || pdfProgress !== null}
              options={supportsPdf ? ['CSV', 'Excel', 'PDF (ZIP)'] : ['CSV', 'Excel']}
              title={pdfProgress !== null ? `${pdfProgress} / ${downloadRecords.length}` : t('core.download')}
              onSelection={(option: 'CSV' | 'Excel' | 'PDF (ZIP)') => void handlePatientDownload(option)}
            />
          ) : (
            !isStandardUser && (
              <ActionDropdown
                className="w-auto"
                data-testid="datahub-export-dropdown"
                options={['CSV', 'Excel']}
                title={t('datahub.index.table.export')}
                onSelection={handleExportSelection}
              />
            )
          )}
        </div>
      </PageHeader>
      <div className="flex min-w-0 max-w-full grow flex-col">
        <div
          className="mb-3 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:auto-cols-fr lg:grid-flow-col lg:grid-cols-none [&>*]:min-w-0"
          data-testid="datahub-filters"
        >
          <SearchBar
            className="[&>input]:text-foreground [&>input]:placeholder-muted-foreground min-w-0 [&>input]:min-w-0"
            data-testid="datahub-subject-search-bar"
            id="subject-search-bar"
            placeholder={t({
              en: 'Cerca pacient per nom…',
              fr: 'Buscar paciente por nombre…'
            })}
            value={searchTerm}
            onValueChange={setSearchTerm}
          />
          <React.Fragment>
            <div className="min-w-0 [&_button>span]:truncate [&_button]:w-full [&_button]:min-w-0">
              <SelectInstrument options={instrumentOptions} value={instrumentId} onSelect={setInstrumentId} />
            </div>
            <React.Fragment>
              {instrumentId ? (
                <React.Fragment>
                  {(() => {
                    // Collapse duplicate health-center filters (there can be multiple keys
                    // that conceptually represent the same health centre). We keep the
                    // first encountered health-center key and skip subsequent ones.
                    const seenHealthCenter = { value: false };
                    // Only admins should see subject / health-center / doctor filters
                    const isAdmin = currentUser?.basePermissionLevel === 'ADMIN';

                    const rawEntries = Object.entries(filterOptions);

                    // Build entries list but skip subject/healthcenter/doctor filters for non-admins
                    const entries = rawEntries.filter(([key]) => {
                      if (isAdmin) return true;
                      if (key === '__subjectId__') return false;
                      const normalizedKey = key.toUpperCase();
                      if (
                        normalizedKey === 'CENTRO_ATENCION_PRIMARIA' ||
                        normalizedKey === 'CENTRO_SANITARIO' ||
                        (normalizedKey.includes('CENTRO') && normalizedKey.includes('PRIMARIA')) ||
                        normalizedKey.includes('MEDICO') ||
                        normalizedKey.includes('DOCTOR') ||
                        normalizedKey.includes('PROFESIONAL')
                      ) {
                        return false;
                      }
                      return true;
                    });

                    // Further deduplicate health-center-like selectors by option set.
                    const seenOptionSets = new Set<string>();
                    return entries
                      .filter(([key, options]) => {
                        const normalizedOptions = Array.from(options).slice().sort();
                        const keyForSet = JSON.stringify(normalizedOptions);
                        if (seenOptionSets.has(keyForSet)) return false;
                        seenOptionSets.add(keyForSet);
                        return true;
                      })
                      .map(([key, options]) => {
                        const normalizedKey = key.toUpperCase();
                        const isHealthCenter =
                          normalizedKey === 'SITE_HOSPITAL' ||
                          normalizedKey === 'CENTRO_ATENCION_PRIMARIA' ||
                          normalizedKey === 'CENTRO_SANITARIO' ||
                          (normalizedKey.includes('CENTRO') && normalizedKey.includes('PRIMARIA'));

                        let label = key;
                        if (key === '__subjectId__') {
                          label = t({
                            en: 'INVESTIGATOR',
                            fr: 'INVESTIGADORES'
                          }).toUpperCase();
                        } else if (isHealthCenter) {
                          label = t({
                            en: 'Centre Sanitari',
                            fr: 'Centro Sanitario'
                          }).toUpperCase();
                        }

                        return (
                          <Select
                            key={key}
                            value={filters[key] ?? 'ALL'}
                            onValueChange={(val) => setFilter(key, val === 'ALL' ? null : val)}
                          >
                            <SelectTrigger className="w-full min-w-0 [&>span]:truncate">
                              <Select.Value placeholder={label} />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="ALL">
                                {key === '__subjectId__'
                                  ? t({
                                      en: 'All investigators',
                                      fr: 'Todos los investigadores'
                                    })
                                  : isHealthCenter
                                    ? t('datahub.filters.allHealthCenters')
                                    : `${t('datahub.filters.all')} ${key}`}
                              </SelectItem>
                              {(() => {
                                const visibleOptions =
                                  key === '__subjectId__'
                                    ? Array.from(
                                        new Map(
                                          Array.from(options).map((opt) => [removeSubjectIdScope(opt), opt])
                                        ).entries()
                                      )
                                    : Array.from(options).map((opt) => [opt, opt] as const);

                                return visibleOptions.map(([label, value]) => (
                                  <SelectItem key={value} value={value}>
                                    {label}
                                  </SelectItem>
                                ));
                              })()}
                            </SelectContent>
                          </Select>
                        );
                      });
                  })()}
                </React.Fragment>
              ) : null}
            </React.Fragment>
          </React.Fragment>
        </div>
        {instrumentId && (
          <div className="mb-3 flex flex-wrap items-center gap-3" data-testid="datahub-selection">
            <label className="flex items-center gap-2 text-sm">
              <input
                aria-label={t({
                  en: 'Seleccionar tots els resultats filtrats',
                  fr: 'Seleccionar todos los resultados filtrados'
                })}
                checked={visibleRecords.length > 0 && selectedIds.length === visibleRecords.length}
                disabled={visibleRecords.length === 0 || pdfProgress !== null}
                ref={(element) => {
                  if (element)
                    element.indeterminate = selectedIds.length > 0 && selectedIds.length < visibleRecords.length;
                }}
                type="checkbox"
                onChange={(event) =>
                  setSelection({
                    ids: event.target.checked ? visibleRecords.map((record) => record.__id__) : [],
                    scope: selectionScope
                  })
                }
              />
              {t({ en: 'Seleccionar tots els resultats filtrats', fr: 'Seleccionar todos los resultados filtrados' })}
            </label>
            <span className="text-sm" role="status">
              {t({
                en: `${selectedIds.length} seleccionats de ${visibleRecords.length}`,
                fr: `${selectedIds.length} seleccionados de ${visibleRecords.length}`
              })}
            </span>
            {selectedIds.length > 0 && (
              <Button
                disabled={pdfProgress !== null}
                variant="ghost"
                onClick={() => setSelection({ ids: [], scope: selectionScope })}
              >
                {t({ en: 'Netejar selecció', fr: 'Limpiar selección' })}
              </Button>
            )}
            {selectedIds.length === 0 && (
              <span className="text-muted-foreground text-sm">
                {t({
                  en: 'Sense selecció, es descarreguen tots els resultats filtrats.',
                  fr: 'Sin selección, se descargan todos los resultados filtrados.'
                })}
              </span>
            )}
          </div>
        )}
        {instrumentId ? (
          <ClientTable
            noWrap
            className="w-full min-w-0 max-w-full [&>div:first-child]:min-w-0 [&>div:first-child]:max-w-full"
            columns={[
              {
                field: '__id__',
                // @ts-expect-error - Formatter can return a React Node
                formatter: (id: string) => {
                  const record = records.find((r) => r.__id__ === id);
                  if (!record) {
                    return <div className="w-16" />;
                  }

                  const canEditRecord = removeSubjectIdScope(record.__subjectId__ as string) === currentUser?.username;
                  const canDeleteRecord =
                    isAdminUser || removeSubjectIdScope(record.__subjectId__ as string) === currentUser?.username;
                  const patientCode = record.patientID ?? record.patient_code ?? record.user_code;
                  const patientLabel =
                    typeof patientCode === 'string' || typeof patientCode === 'number' ? patientCode : id;
                  const selectionCheckbox = (
                    <input
                      aria-label={t({
                        en: `Seleccionar pacient ${patientLabel}`,
                        fr: `Seleccionar paciente ${patientLabel}`
                      })}
                      checked={selectedIds.includes(id)}
                      disabled={pdfProgress !== null}
                      type="checkbox"
                      onChange={() => toggleSelected(id)}
                    />
                  );

                  if (record.__visits__) {
                    return (
                      <div className="flex items-center gap-2">
                        {selectionCheckbox}
                        <StudyVisitActions
                          canEdit={!isAdminUser && canEditRecord}
                          canDelete={canDeleteRecord}
                          visits={record.__visits__}
                          onEdit={(visit) => {
                            const group = currentUser?.groups.find((entry) => entry.id === visit.__groupId__);
                            if (!group) {
                              addNotification({
                                type: 'error',
                                message: t({
                                  en: "No s'ha pogut recuperar l'estudi d'aquesta visita. Actualitzeu la sessio.",
                                  fr: 'No se ha podido recuperar el estudio de esta visita. Actualice la sesión.'
                                })
                              });
                              return;
                            }
                            changeGroup(group);
                            void navigate({
                              params: { id: visit.__instrumentId__ },
                              search: { recordId: visit.__id__ },
                              state: {
                                initialData: visit.__data__,
                                recordId: visit.__id__,
                                recordSubjectId: visit.__subjectId__
                              },
                              to: '/instruments/render/$id'
                            });
                          }}
                          onDelete={(id, allVisits) => {
                            setSelectedRecordId(id);
                            setDeleteAllVisits(allVisits);
                            setIsDeleteConfirmOpen(true);
                          }}
                        />
                      </div>
                    );
                  }

                  return (
                    <div className="flex items-center gap-1">
                      {selectionCheckbox}
                      {(instrument?.internal?.name === 'OMEGA_FF_AP_2025' ||
                        instrument?.internal?.name === 'ESTUDI_OSTEOPOROSIS') && (
                        <DownloadRecordPdfButton recordId={id} />
                      )}
                      <Button
                        aria-label="Editar registro"
                        disabled={isAdminUser || !canEditRecord}
                        size="icon"
                        variant="ghost"
                        onClick={() => {
                          const rawData = record && typeof record === 'object' ? record.__data__ : undefined;
                          const initialData = rawData && Object.keys(rawData).length > 0 ? rawData : undefined;

                          void navigate({
                            params: { id: record.__instrumentId__ },
                            search: { recordId: id },
                            state: {
                              instrumentTitle: instrument?.clientDetails?.title ?? instrument?.details?.title,
                              initialData: initialData,
                              recordId: id,
                              recordSubjectId: record.__subjectId__
                            },
                            to: '/instruments/render/$id'
                          });
                        }}
                      >
                        <Edit className="h-4 w-4" />
                      </Button>
                      <Button
                        aria-label="Eliminar registro"
                        disabled={!canDeleteRecord}
                        size="icon"
                        variant="ghost"
                        onClick={() => {
                          setSelectedRecordId(id);
                          setDeleteAllVisits(false);
                          setIsDeleteConfirmOpen(true);
                        }}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  );
                },
                label: t({
                  en: 'Accions',
                  fr: 'Acciones'
                })
              },
              {
                field: '__date__',
                formatter: formatDisplayDate,
                label:
                  instrumentId === THERA_UNIFIED_OPTION_ID
                    ? 'date_collected'
                    : formatFieldLabel
                      ? 'FECHA DE REGISTRO'
                      : 'DATE_COLLECTED'
              },
              {
                field: '__subjectId__',
                formatter: (value: string) => removeSubjectIdScope(value),
                label:
                  instrumentId === THERA_UNIFIED_OPTION_ID
                    ? 'subject_id'
                    : formatFieldLabel
                      ? 'INVESTIGADOR'
                      : t({
                          en: 'INVESTIGATOR',
                          fr: 'INVESTIGADOR'
                        })
              },
              ...fields
            ]}
            data={visibleRecords}
            data-testid="instrument-table"
            entriesPerPage={entriesPerPage}
            paginationContent={
              <label className="flex shrink-0 items-center gap-2 text-sm">
                Número de filas
                <select
                  className="bg-background text-foreground rounded-md border px-2 py-2"
                  value={entriesPerPage}
                  onChange={(event) => setEntriesPerPage(Number(event.target.value))}
                >
                  {[15, 25, 50, 100].map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </label>
            }
          />
        ) : (
          <div className="flex grow flex-col items-center justify-center gap-2 text-slate-500">
            <p>
              {t({
                en: "Seleccioneu un instrument per veure'n les dades",
                fr: 'Seleccione un instrumento para ver sus datos'
              })}
            </p>
          </div>
        )}
      </div>

      <AlertDialog
        open={isDeleteConfirmOpen}
        onOpenChange={(open) => {
          setIsDeleteConfirmOpen(open);
          if (!open) {
            setSelectedRecordId(null);
            setDeleteAllVisits(false);
          }
        }}
      >
        <AlertDialog.Content>
          <AlertDialog.Header>
            <AlertDialog.Title>
              {t({
                en: "Eliminar entrada d'informe?",
                fr: '¿Eliminar entrada de informe?'
              })}
            </AlertDialog.Title>
            <AlertDialog.Description>
              {deleteAllVisits && selectedRecord
                ? t({
                    en: `S'eliminaran totes les visites del pacient d'aquesta fila. Aquesta acció no es pot desfer.`,
                    fr: 'Se eliminarán todas las visitas del paciente de esta fila. Esta acción no se puede deshacer.'
                  })
                : selectedRecord?.label
                  ? t({
                      en: `S'eliminarà només la visita "${selectedRecord.label}" de l'investigador "${removeSubjectIdScope(selectedRecord.__subjectId__)}". Aquesta acció no es pot desfer.`,
                      fr: `Se eliminará únicamente la visita "${selectedRecord.label}" del investigador "${removeSubjectIdScope(selectedRecord.__subjectId__)}". Esta acción no se puede deshacer.`
                    })
                  : selectedRecord
                    ? t({
                        en: `S'eliminarà la fila del subjecte "${removeSubjectIdScope(
                          selectedRecord.__subjectId__
                        )}". Aquesta acció no es pot desfer.`,
                        fr: `Se eliminará la fila del sujeto "${removeSubjectIdScope(
                          selectedRecord.__subjectId__
                        )}". Esta acción no se puede deshacer.`
                      })
                    : t({
                        en: 'Aquesta acció no es pot desfer.',
                        fr: 'Esta acción no se puede deshacer.'
                      })}
            </AlertDialog.Description>
          </AlertDialog.Header>
          <AlertDialog.Footer>
            <AlertDialog.Cancel disabled={deleteInstrumentRecordMutation.isPending}>
              {t('core.cancel')}
            </AlertDialog.Cancel>
            <AlertDialog.Action
              className="bg-destructive text-destructive-foreground hover:bg-destructive/80"
              disabled={deleteInstrumentRecordMutation.isPending || !selectedRecordId}
              onClick={() => void handleDeleteRecord()}
            >
              {t('core.delete')}
            </AlertDialog.Action>
          </AlertDialog.Footer>
        </AlertDialog.Content>
      </AlertDialog>
    </React.Fragment>
  );
};

export const Route = createFileRoute('/_app/datahub/')({
  component: RouteComponent
});
