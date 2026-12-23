/**
 * Tooth and condition codes, the same as `contracts/dental-codes.json` (a test compares them).
 * Conditions are those of SATUSEHAT, the Indonesian health data exchange, that a radiograph can show.
 */
export const TOOTH_SYSTEM = 'http://snomed.info/sct';
export const TOOTH_CODES = Object.freeze({
  11: '422653006', 12: '424877001', 13: '860767006', 14: '57826002', 15: '36492000', 16: '865995000', 17: '863902006', 18: '68085002',
  21: '424399000', 22: '423185002', 23: '860780009', 24: '61897005', 25: '23226009', 26: '865988009', 27: '863901004', 28: '87704003',
  31: '425106001', 32: '423331005', 33: '860782001', 34: '2400006', 35: '24573005', 36: '866006002', 37: '863898000', 38: '74344005',
  41: '424575004', 42: '423937004', 43: '860785004', 44: '80140008', 45: '8873007', 46: '866005003', 47: '863899008', 48: '38994002',
  51: '88824007', 52: '65624003', 53: '30618001', 54: '17505006', 55: '27855007',
  61: '51678005', 62: '43622005', 63: '73937000', 64: '45234009', 65: '51943008',
  71: '89552004', 72: '14770005', 73: '43281008', 74: '38896004', 75: '49330006',
  81: '67834006', 82: '22445006', 83: '6062009', 84: '58646007', 85: '61868007',
});
export const CONDITIONS = Object.freeze([
  { code: 'car', name: 'Karies', system: 'http://snomed.info/sct', value: '80967001' },
  { code: 'app', name: 'Periodontitis apikal', system: 'http://snomed.info/sct', value: '39273001' },
  { code: 'map', name: 'Periodontitis marginal', system: 'http://snomed.info/sct', value: '252283005' },
  { code: 'imv', name: 'Impaksi', system: 'http://snomed.info/sct', value: '129263008' },
  { code: 'une', name: 'Belum erupsi', system: 'http://snomed.info/sct', value: '278658009' },
  { code: 'pre', name: 'Erupsi sebagian', system: 'http://snomed.info/sct', value: '278660006' },
  { code: 'mis', name: 'Gigi hilang', system: 'http://snomed.info/sct', value: '234948008' },
  { code: 'rrx', name: 'Sisa akar', system: 'http://snomed.info/sct', value: '66569006' },
  { code: 'cfr', name: 'Fraktur mahkota', system: 'http://snomed.info/sct', value: '278590005' },
  { code: 'frx', name: 'Fraktur akar', system: 'http://snomed.info/sct', value: '109683005' },
  { code: 'rex', name: 'Resorpsi', system: 'http://snomed.info/sct', value: '70931000' },
  { code: 'cal', name: 'Kalkulus', system: 'http://snomed.info/sct', value: '17552000' },
  { code: 'dix', name: 'Dilaserasi', system: 'http://snomed.info/sct', value: '35452009' },
  { code: 'dex', name: 'Dentikel', system: 'http://snomed.info/sct', value: '57602001' },
  { code: 'ano', name: 'Anomali', system: 'http://terminology.kemkes.go.id/CodeSystem/clinical-term', value: 'OV000091' },
]);

export const isTooth = (tooth) => Object.hasOwn(TOOTH_CODES, tooth);
export const conditionOf = (code) => CONDITIONS.find((condition) => condition.code === code) || null;

/** What is stored next to an object, so other systems can read it without knowing ours. */
export function codesFor({ tooth, condition }) {
  const found = conditionOf(condition);
  return {
    tooth_number: isTooth(tooth) ? tooth : null,
    tooth_code: isTooth(tooth) ? { system: TOOTH_SYSTEM, code: TOOTH_CODES[tooth] } : null,
    condition_code: found?.code ?? null,
    condition: found ? { system: found.system, code: found.value } : null,
  };
}
