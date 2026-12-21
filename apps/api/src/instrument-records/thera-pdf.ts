import {
  THERA_EXCLUSIONS,
  THERA_INCLUSIONS,
  THERA_VAGINAL_ITEMS,
  THERA_VULVAR_ITEMS
} from '@opendatacapture/schemas/thera';
import type { TheraVisit } from '@opendatacapture/schemas/thera';

import { ClinicalPdfOverlay } from './clinical-pdf-overlay';

import type { Region } from './clinical-pdf-overlay';

const YES_NO = ['si', 'no'];
const NO_YES = ['no', 'si'];
const FSFI = ['siempre', 'mayoria', 'mitad', 'pocas', 'nunca'];
const FSFI_ACTIVITY = ['sin_actividad', ...FSFI];
const PGI = ['no_evaluado', 'mucho_mejor', 'poco_mejor', 'igual', 'poco_peor', 'bastante_peor', 'mucho_peor'];
const CGI = [
  'no_evaluado',
  'mucho_mejor',
  'bastante_mejor',
  'ligeramente_mejor',
  'sin_cambios',
  'ligeramente_peor',
  'bastante_peor',
  'mucho_peor'
];

function theraBaseline(pdf: ClinicalPdfOverlay) {
  pdf.date('consent_date', 2, 236.1);
  pdf.choice('informed_consent', YES_NO, [2, 214, 227]);
  THERA_INCLUSIONS.forEach((key, index) =>
    pdf.choice(key, NO_YES, [2, [306, 332, 365, 394][index]!, [320, 346, 379, 408][index]!, 470])
  );
  THERA_EXCLUSIONS.forEach((key, index) =>
    pdf.choice(key, NO_YES, [2, [455, 488, 514, 540, 566, 592][index]!, [469, 502, 528, 554, 580, 606][index]!, 470])
  );
  pdf.text('site_hospital', 2, 59, 698, 475);
  pdf.numeric('age', 3, 140);
  pdf.numeric('weight', 3, 162);
  pdf.numeric('height', 3, 184);
  pdf.choice('ethnicity', ['caucasica', 'africana', 'asiatica', 'otra'], [3, 207, 220]);
  pdf.text('ethnicity_other', 3, 318, 208, 215);
  pdf.choice('menopause_type', ['natural', 'quirurgica', 'farmacoinducida'], [3, 254, 268]);
  pdf.choice('childbirth', YES_NO, [3, 276, 290]);
  pdf.choice('childbirth_types', ['vaginal_sin', 'vaginal_con', 'instrumental', 'cesarea'], [3, 312, 326]);
  pdf.choice('vaginal_surgery', YES_NO, [3, 336, 351]);
  pdf.date('breast_cancer_diagnosis_date', 3, 395.1);
  pdf.choice('breast_cancer_surgery', YES_NO, [3, 419, 433]);
  pdf.choice('chemotherapy', YES_NO, [3, 443, 457]);
  pdf.date('chemotherapy_end_date', 3, 469.7);
  pdf.choice('hormonal_treatment', YES_NO, [3, 492, 506]);
  pdf.choice('hormonal_types', ['tamoxifeno', 'aromatasa', 'otro'], [3, 529, 543]);
  pdf.text('hormonal_other', 3, 313, 531, 105);
  pdf.choice('hormonal_ongoing', YES_NO, [3, 553, 567]);
  pdf.date('hormonal_end_date', 3, 579.6);
  pdf.choice('pelvic_radiotherapy', YES_NO, [3, 602, 617]);
  pdf.date('radiotherapy_end_date', 3, 628.2);
  pdf.choice('other_cancer', YES_NO, [3, 648, 663]);
  pdf.choice('other_cancer_types', ['cervical', 'ovario', 'utero', 'otro'], [3, 671, 696]);
  pdf.text('other_cancer_other', 3, 100, 685, 430);
  pdf.date('genital_symptoms_diagnosis_date', 4, 137.6);
  pdf.choice('oncology_symptoms_relation', ['no', 'inducidos', 'empeorados'], [4, 172, 187]);
  pdf.choice('recent_genital_treatment', YES_NO, [4, 195, 209]);
  pdf.choice(
    'genital_treatment_types',
    ['lubricantes', 'hidratantes', 'estrogenos', 'ospemifeno', 'prasterona', 'otro'],
    [4, 216, 243]
  );
  pdf.text('genital_treatment_other', 4, 250, 231, 280);
  pdf.choice('currently_sexually_active', YES_NO, [4, 276, 290]);
  pdf.choice('vaginal_penetration', YES_NO, [4, 300, 315]);
  pdf.signatures([2]);
}

function theraAssessments(pdf: ClinicalPdfOverlay, visit: TheraVisit) {
  const page = { V0: 4, V1: 8, V2: 11, V3: 15, V4: 16 }[visit];
  const evaY = visit === 'V0' ? 412 : visit === 'V1' ? 283 : 288;
  pdf.text('eva_dryness', page, 341, evaY, 65);
  pdf.text('eva_dyspareunia', page, 341, evaY + (visit === 'V0' ? 17.5 : 18.6), 65);
  if (visit === 'V3') {
    pdf.choice('pgi_i', PGI, [15, 382, 396]);
    return;
  }
  const locations: { [key in Exclude<TheraVisit, 'V3'>]: Region[][] } = {
    V0: [
      [[4, 544, 608]],
      [[4, 631, 707]],
      [
        [4, 744, 770],
        [5, 122, 172]
      ],
      [[5, 208, 285]],
      [[5, 307, 384]],
      [[5, 406, 482]]
    ],
    V1: [
      [[8, 418, 482]],
      [[8, 501, 578]],
      [[8, 610, 687]],
      [
        [8, 719, 771],
        [9, 122, 148]
      ],
      [[9, 166, 243]],
      [[9, 262, 338]]
    ],
    V2: [
      [[11, 423, 488]],
      [[11, 506, 583]],
      [[11, 615, 693]],
      [
        [11, 724, 766],
        [12, 122, 160]
      ],
      [[12, 178, 255]],
      [[12, 274, 351]]
    ],
    V4: [
      [[16, 416, 481]],
      [[16, 499, 576]],
      [[16, 609, 685]],
      [
        [16, 718, 771],
        [17, 122, 148]
      ],
      [[17, 166, 243]],
      [[17, 262, 338]]
    ]
  };
  locations[visit].forEach((regions, index) =>
    pdf.choice(`fsfi_${index + 1}`, index === 0 ? FSFI : FSFI_ACTIVITY, ...regions)
  );
  if (visit !== 'V1') {
    const cervantes =
      visit === 'V0'
        ? [
            [5, 677.9],
            [5, 706.7],
            [5, 730.2],
            [5, 753],
            ...[142.2, 176.4, 205.2, 234, 261, 286.2, 310.9, 360.7, 382.3, 404, 429.1].map((y) => [6, y])
          ]
        : visit === 'V2'
          ? [
              ...[556.4, 585.3, 606.9, 627.9, 663.9, 699.3, 728.2, 756.4].map((y) => [12, y]),
              ...[135, 163.8, 192.6].map((y) => [13, y])
            ]
          : [
              ...[535.4, 563.6, 585.3, 606.9, 642.9, 678.3, 707.1, 735.4].map((y) => [17, y]),
              ...[135, 163.8, 192.6].map((y) => [18, y])
            ];
    const xs =
      visit === 'V0'
        ? [257.3, 316.8, 376.9, 436.3, 495.8]
        : visit === 'V2'
          ? [275.4, 335.4, 394.9, 454.4, 513.8]
          : [279, 338.4, 398.5, 457.9, 517.4];
    cervantes.forEach(([p, y], index) => pdf.circle(`cervantes_${index + 1}`, p!, xs, y!));
    if (visit === 'V0') {
      const active = pdf.value('sexual_activity_4_weeks');
      if (active === 'si' || active === 'no') {
        pdf.text('sexual_activity_4_weeks', 6, active === 'si' ? 259 : 408, 344, 110, 7);
      }
    } else {
      const p = visit === 'V2' ? 13 : 18;
      pdf.choice('pgi_i', PGI, [p, visit === 'V2' ? 258 : 255, visit === 'V2' ? 271 : 268]);
      pdf.choice('cgi_i', CGI, [p, 340, 442]);
    }
  }
  const vaginal = {
    V0: { page: 6, xs: [175, 257.3, 340.2, 423.1, 506.1], ys: [566.6, 588.3, 609.9, 631.5, 662.7] },
    V1: { page: 9, xs: [174, 257, 340, 423, 506], ys: [453.8, 475.4, 497, 518.6, 554] },
    V2: { page: 13, xs: [174, 257, 340, 423, 506], ys: [551.6, 573.3, 594.3, 615.9, 651.9] },
    V4: { page: 18, xs: [174, 257, 340, 423, 506], ys: [539.6, 561.2, 582.9, 604.5, 639.9] }
  }[visit];
  THERA_VAGINAL_ITEMS.forEach((key, index) => pdf.circle(key, vaginal.page, vaginal.xs, vaginal.ys[index]!, 1, 37, 9));
  const vulvar =
    visit === 'V0'
      ? [
          [7, 153],
          [7, 183.6],
          [7, 214.8],
          [7, 236.4],
          [7, 258]
        ]
      : visit === 'V1'
        ? [
            [9, 696.9],
            [9, 732.4],
            [10, 135],
            [10, 159],
            [10, 182.4]
          ]
        : visit === 'V2'
          ? [
              [14, 153.6],
              [14, 189],
              [14, 225],
              [14, 248.4],
              [14, 271.8]
            ]
          : [
              [19, 237],
              [19, 273],
              [19, 308.5],
              [19, 331.9],
              [19, 355.3]
            ];
  THERA_VULVAR_ITEMS.forEach((key, index) => {
    const [p, y] = vulvar[index]!;
    pdf.circle(key, p!, visit === 'V1' ? [195, 295, 395, 495] : [199.4, 298.4, 398.1, 497.6], y!, 0, 43, 9);
  });
}

function overlayThera(pdf: ClinicalPdfOverlay, visit: TheraVisit) {
  const firstPage = { V0: 2, V1: 8, V2: 11, V3: 15, V4: 16 }[visit];
  pdf.date('visit_date', firstPage, visit === 'V0' ? 177.3 : visit === 'V1' ? 178.5 : 182.7);
  if (visit === 'V0') theraBaseline(pdf);
  theraAssessments(pdf, visit);
  if (visit === 'V0' || visit === 'V1') {
    const page = visit === 'V0' ? 7 : 10;
    const offset = visit === 'V0' ? 0 : -75.1;
    pdf.choice('injections_performed', YES_NO, [page, 312 + offset, 327 + offset]);
    pdf.text('injections_not_performed_reason', page, 175, 313 + offset, 140);
    pdf.choice('device_deficiency', NO_YES, [page, 336 + offset, 351 + offset]);
    const deficiencies = pdf.value('device_deficiency_records');
    if (Array.isArray(deficiencies) && deficiencies.length) {
      pdf.write(page, 60, 350 + offset, 185, 'Ver anexo: deficiencias', 'Deficiencias');
    }
    pdf.text('injection_count', page, 315, 375 + offset, 30);
    pdf.text('injection_volume_ml', page, 273, 436 + offset, 24);
    if (pdf.value('injection_sites') !== undefined) {
      pdf.write(page, 60, 422 + offset, 475, 'Localizaciones de las inyecciones: ver anexo', 'Localizaciones', 8);
    }
  }
  const safety = {
    V0: [7, 477, 492],
    V1: [10, 399, 414],
    V2: [14, 314, 329],
    V3: [15, 422, 437],
    V4: [19, 394, 409]
  } as const;
  pdf.choice('serious_adverse_event', NO_YES, safety[visit]);
  pdf.signatures([{ V0: 7, V1: 10, V2: 14, V3: 15, V4: 19 }[visit]]);
  if (pdf.value('study_completed') !== undefined || pdf.value('end_date') !== undefined) overlayTheraEnd(pdf);
}

function overlayTheraEnd(pdf: ClinicalPdfOverlay) {
  pdf.date(['end_date', 'completion_date', 'visit_date'], 20, 193.5);
  pdf.choice('study_completed', YES_NO, [20, 240, 281]);
  pdf.choice('reason_not_completed', ['investigator', 'patient', 'other'], [20, 291, 351]);
  pdf.text('reason_not_completed_other', 20, 286, 351, 245);
  pdf.signatures([20]);
}

export { overlayThera, overlayTheraEnd };
