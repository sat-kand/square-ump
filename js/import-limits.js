// What an import may bring in: the one place these numbers are written (agreed with the owner, 26 December 2026).
// How each is counted, and how to change one: docs/security/SECURITY-ARCHITECTURE.md, 2.15.
const MB = 1024 * 1024;
export const LIMITS = Object.freeze({
  fileBytes: 5 * MB,                // the file as chosen, looked at before anything is read
  unzippedBytes: 50 * MB,           // everything taken out of an Excel file, counted while it comes out
  rows: 5000,                       // rows with something in them, below the headings
  columns: 100,                     // up to the last column with something in it
  cells: 250000,                    // cells with something in them, headings included
  // One import at a time for each person: oneImport (import-sheet.js) and import_turn (migration 0059).
});
// The longest text for each field, in characters. `any` is what one Excel cell can hold.
export const LENGTHS = Object.freeze({
  any: 32767, heading: 200,
  email: 254, firstName: 100, lastName: 100, name: 200, phone: 40, dob: 40, address: 300, accreditation: 100, accreditationProvider: 200, type: 100,
  answer: 2000,                     // one of the association's own fields; all of a member's together: answersBytes
  answersBytes: 45000,              // the database takes 50,000
  availability: 200,                // one answer for a round
  fixture: 200,                     // any cell of a fixture report that is kept
});
