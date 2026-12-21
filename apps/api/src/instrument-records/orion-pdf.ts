import { ClinicalPdfOverlay } from './clinical-pdf-overlay';

import type { Region } from './clinical-pdf-overlay';

const LEVELS = ['1', '2', '3', '4', '5'];
const YES_NO = ['si', 'no'];
const NO_YES = ['no', 'si'];

function orionScales(pdf: ClinicalPdfOverlay, prefix: string, followup = false) {
  const eq: Region[][] = followup
    ? [[[9, 296, 358]], [[9, 394, 456]], [[9, 504, 566]], [[9, 602, 664]], [[9, 699, 762]]]
    : prefix === 'retro_'
      ? [[[4, 605, 668]], [[4, 703, 766]], [[5, 170, 233]], [[5, 268, 331]], [[5, 366, 429]]]
      : [
          [[6, 414, 477]],
          [[6, 512, 575]],
          [[6, 622, 685]],
          [
            [6, 719, 770],
            [7, 122, 135]
          ],
          [[7, 170, 233]]
        ];
  ['mobility', 'selfcare', 'activities', 'pain', 'anxiety'].forEach((key, index) =>
    pdf.choice(`${prefix}eq5d_${key}`, LEVELS, ...eq[index]!)
  );
  const sleep: Region[][] = followup
    ? [[[10, 234, 297]], [[10, 332, 395]], [[10, 430, 493]], [[10, 540, 603]]]
    : prefix === 'retro_'
      ? [
          [[5, 540, 603]],
          [[5, 637, 700]],
          [
            [5, 735, 762],
            [6, 122, 160]
          ],
          [[6, 183, 246]]
        ]
      : [[[7, 344, 407]], [[7, 442, 505]], [[7, 540, 603]], [[7, 637, 700]]];
  ['onset', 'maintenance', 'quality', 'daytime'].forEach((key, index) =>
    pdf.choice(`${prefix}sleep_${key}`, LEVELS, ...sleep[index]!)
  );
  pdf.text(
    `${prefix}eq5d_vas`,
    followup ? 10 : prefix === 'retro_' ? 5 : 7,
    132,
    followup ? 171.8 : prefix === 'retro_' ? 476.9 : 281.6,
    28
  );
  if (prefix === 'retro_' || followup) {
    ['forget', 'remember', 'better', 'worse'].forEach((key, index) => {
      const top = (followup ? [632, 644, 656, 668] : [275, 287, 299, 311])[index]!;
      pdf.choice(`${prefix}mmas_${key}`, YES_NO, [followup ? 10 : 6, top, top + 13]);
    });
  }
}

function orionSelection(pdf: ClinicalPdfOverlay) {
  pdf.date('selection_visit_date', 2, 176.1);
  pdf.choice('informed_consent', NO_YES, [2, 211, 226]);
  pdf.date('consent_signed_date', 2, 232.3);
  [290, 315, 340, 365, 402, 422].forEach((top, index) =>
    pdf.choice(`inclusion_${index + 1}`, NO_YES, [2, top, top + 14, 470])
  );
  [484, 504, 529, 554, 579, 616].forEach((top, index) =>
    pdf.choice(`exclusion_${index + 1}`, NO_YES, [2, top, top + 14, 470])
  );
  pdf.text('site_hospital', 2, 352, 695, 180);
  pdf.numeric('age', 3, 184);
  pdf.numeric('weight', 3, 233);
  pdf.numeric('height', 3, 257);
  pdf.choice('sex', ['femenino', 'masculino'], [3, 207, 221]);
  pdf.choice(
    'neuropathy_etiology',
    [
      'spinal_injury',
      'post_stroke',
      'ms_associated',
      'trigeminal_neuralgia',
      'postherpetic',
      'diabetic',
      'nerve_injury',
      'post_amputation',
      'polyneuropathy',
      'radiculopathy',
      'hiv_associated',
      'other'
    ],
    [3, 310, 459]
  );
  pdf.text('neuropathy_etiology_other', 3, 142, 446, 195);
  pdf.choice('neuropathy_location', ['central', 'peripheral'], [3, 477, 504]);
  pdf.date('diagnosis_date', 3, 528);
  for (const [prefix, page, y] of [
    ['prev', 3, 584],
    ['current', 3, 695],
    ['concomitant', 4, 329]
  ] as const) {
    for (let i = 1; i <= 4; i++) {
      const top = y + (i - 1) * 17.5;
      pdf.text(`${prefix}_treatment_name_${i}`, page, 57, top, 126, 8);
      pdf.text(`${prefix}_treatment_dose_mg_${i}`, page, 191, top, 105, 8);
      pdf.text(`${prefix}_treatment_start_${i}`, page, 305, top, 103, 8);
      pdf.text(`${prefix}_treatment_end_${i}`, page, 418, top, 116, 8);
    }
  }
  ['adherence', 'efficacy', 'tolerability', 'patient_pref', 'investigator_pref', 'other_checked'].forEach(
    (key, index) => {
      const top = [207, 220, 232, 244, 256, 268][index]!;
      pdf.choice(`change_reason_${key}`, ['si'], [4, top, top + 13]);
    }
  );
  pdf.text('change_reason_other', 4, 151, 269, 225);
  [448.4, 464, 482.1, 499.7].forEach((y, index) => {
    pdf.text(`comorbidity_${index + 1}`, 4, 57, 449 + index * 17.8, 236, 8);
    pdf.date(`comorbidity_${index + 1}_diagnosis_date`, 4, y);
  });
  orionScales(pdf, 'retro_');
  orionScales(pdf, 'prosp_');
  pdf.choice('cgi_improvement', ['1', '2', '3', '4', '5', '6', '7', '8'], [8, 146, 245]);
  pdf.choice('baseline_adverse_events', NO_YES, [8, 290, 304]);
  pdf.signatures([2, 8]);
}

function orionFollowup(pdf: ClinicalPdfOverlay, historical = false) {
  const date = pdf.value('followup_date');
  if (typeof date === 'string' && date.trim()) {
    pdf.date('followup_date', 9, 193.4);
    orionScales(pdf, historical ? 'followup_' : '', true);
    pdf.choice(
      historical ? 'followup_cgi_improvement' : 'cgi_improvement',
      ['1', '2', '3', '4', '5', '6', '7', '8'],
      [11, 122, 221]
    );
    pdf.choice('objective_achieved', YES_NO, [11, 256, 270]);
    pdf.choice('dose_change', NO_YES, [11, 312, 326]);
    pdf.date('dose_change_date', 11, 362.3);
    pdf.text('new_dose', 11, 119, 386, 65);
    pdf.choice('adverse_events', NO_YES, [11, 437, 452]);
    pdf.signatures([11]);
  }
  if (pdf.value('end_date') !== undefined || pdf.value('study_completed') !== undefined) {
    pdf.date('end_date', 12, 192);
    if (pdf.value('study_completed') !== undefined) {
      pdf.choice('study_completed', YES_NO, [12, 245, 280]);
    } else if (pdf.value('continues_study') === 'no') {
      pdf.choice('continues_study', YES_NO, [12, 245, 280]);
    }
    pdf.choice('reason_not_completed', ['investigator', 'patient', 'other'], [12, 307, 373]);
    pdf.text('reason_not_completed_other', 12, 330, 359, 200);
    pdf.signatures([12]);
  }
}

function overlayOrion(pdf: ClinicalPdfOverlay, followup: boolean, includeHistoricalFollowup = true) {
  if (!followup) orionSelection(pdf);
  if (followup || includeHistoricalFollowup) orionFollowup(pdf, !followup);
}

export { overlayOrion };
