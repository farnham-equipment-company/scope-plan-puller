// The pull rules. One block per scope. This is the file to edit when a scope pulls too much or too little.
// Patterns are regular expressions matched against UPPER CASE sheet text and sheet titles.
//
//   direct      words and spec sections that name the scope outright
//   directMin   how many direct hits a sheet needs before it counts
//   roomsFrom   a pattern with one ( ) group that captures the room number straight from a schedule title
//   roomNames   room names the scope lives in, used to find the room number and to match view names
//   marks       schedule marks to follow (AE14 for the scoreboard). desc = description words,
//               wholeSchedule = take every mark in a schedule with this title
//   support     sheets to add by sheet title. "when" is one of:
//                 always  every sheet with that title
//                 area    only the unit / area / wing that holds the room, and the sheet shows the room
//                 room    the sheet shows the room number anywhere
//                 view    one of the views on the sheet is of the room
//                 direct  the sheet has a direct hit
//                 mark    the sheet carries one of the schedule marks
//               "disc" limits a rule to a discipline letter (A, S, M, E ...)
//   chase       items to follow from the detail that draws them to every sheet that points at that detail
//   chaseFrom   titles of the sheets where those details live
//   exclude     sheet titles never pulled for this scope

const ARCH = '^(A|AD|ID|I)$';

export const DEFAULT_RULES = {
  version: 1,
  scopes: [
    {
      id: 'bleachers', name: 'Bleachers', vendor: 'HSC', color: '#ffe14a', enabled: true, tested: 'Norwalk PK-8',
      direct: ['BLEACHER', 'TELESCOPIC (?:SEAT|STAND|GYM|PLATFORM)', '\\b12 66 \\d\\d', '\\b13 34 16', 'GRANDSTAND'],
      directMin: 1,
      roomsFrom: 'BLEACHER SCHEDULE - ROOM ([A-Z]{0,2}-?\\d{3,4}[A-Z]?)',
      roomNames: 'GYMNASIUM|\\bGYM\\b(?! STOR)|NATATORIUM|FIELD ?HOUSE',
      support: [
        { title: 'FLOOR PLAN.*OVERALL|OVERALL.*FLOOR PLAN', when: 'always', disc: ARCH },
        { title: '^(?:\\w+ )?FLOOR PLAN\\b(?!.*OVERALL)', when: 'area', disc: ARCH },
        { title: 'BUILDING SECTIONS?', when: 'room' },
        { title: 'EQUIPMENT PLAN', when: 'area' },
        { title: '^(?:ROOM )?FINISH (?:MATERIAL )?SCHEDULE$', when: 'always' },
        { title: 'FINISH(?:ES)? PLAN.*OVERALL', when: 'room' },
        { title: 'INTERIOR ELEVATIONS?', when: 'view' },
        { title: 'MECHANICAL PLAN|HVAC PLAN', when: 'area' },
        { title: 'MECHANICAL SECTIONS?', when: 'view' },
        { title: 'POWER PLAN', when: 'area' },
        { title: 'PANEL SCHEDULES?', when: 'direct' },
      ],
    },
    {
      id: 'athletic', name: 'Athletic equipment', vendor: 'GPSS', color: '#7fe3a0', enabled: true, tested: 'Norwalk PK-8',
      direct: ['\\b11 66 [12]\\d', 'BASKETBALL', 'BACKSTOP', 'BACKBOARD', 'VOLLEYBALL', 'DIVIDER CURTAIN', 'WALL PAD', 'GYM EQUIPMENT', 'ATHLETIC EQUIPMENT'],
      directMin: 1,
      roomNames: 'GYMNASIUM|\\bGYM\\b(?! STOR)',
      marks: { desc: 'BASKETBALL|VOLLEYBALL|BACKSTOP|DIVIDER CURTAIN|WALL PADDING|SCORER', wholeSchedule: 'ATHLETIC EQUIPMENT SCHEDULE' },
      support: [
        { title: 'FLOOR PLAN.*OVERALL|OVERALL.*FLOOR PLAN', when: 'always', disc: ARCH },
        { title: '^(?:\\w+ )?FLOOR PLAN\\b(?!.*OVERALL)', when: 'area', disc: ARCH },
        { title: 'BUILDING SECTIONS?', when: 'room' },
        { title: 'REFLECTED CEILING PLAN', when: 'area' },
        { title: 'EQUIPMENT PLAN', when: 'area' },
        { title: '^(?:ROOM )?FINISH (?:MATERIAL )?SCHEDULE$', when: 'always' },
        { title: 'FINISH(?:ES)? PLAN.*OVERALL', when: 'room' },
        { title: 'FINISH PLAN\\b(?!.*OVERALL)', when: 'area' },
        { title: 'COURT STRIPING|GAME LINES', when: 'direct' },
        { title: 'INTERIOR ELEVATIONS?', when: 'view' },
        { title: 'ROOF FRAMING', when: 'area' },
        { title: 'MECHANICAL PLAN|HVAC PLAN', when: 'area' },
        { title: 'MECHANICAL SECTIONS?', when: 'view' },
        { title: 'POWER PLAN', when: 'area' },
        { title: 'PANEL SCHEDULES?', when: 'direct' },
      ],
    },
    {
      id: 'scoreboards', name: 'Scoreboards', vendor: 'Nevco', color: '#ffb45c', enabled: true, tested: 'Norwalk PK-8',
      direct: ['SCOREBOARD', '\\b11 66 43', 'SHOT CLOCK'],
      directMin: 1,
      roomNames: 'GYMNASIUM|\\bGYM\\b(?! STOR)',
      marks: { desc: 'SCOREBOARD' },
      support: [
        { title: 'BUILDING SECTIONS?', when: 'room' },
        { title: 'EQUIPMENT PLAN', when: 'direct' },
        { title: '^(?:ROOM )?FINISH (?:MATERIAL )?SCHEDULE$', when: 'always' },
        { title: 'INTERIOR ELEVATIONS?', when: 'mark' },
        { title: 'POWER PLAN', when: 'direct' },
        { title: 'PANEL SCHEDULES?', when: 'direct' },
      ],
    },
    {
      id: 'casework', name: 'Casework', vendor: 'SII', color: '#6fd6ff', enabled: true, tested: 'Norwalk PK-8',
      direct: ['CASEWORK', 'MILLWORK', '\\b12 3\\d \\d\\d', '\\b06 4[01] \\d\\d', 'SOLID SURFAC', 'COUNTERTOP', 'PLASTIC LAMINATE', 'WINDOW STOOL', 'DISPLAY CASE', 'CUBB(?:Y|IES)'],
      directMin: 2,
      support: [
        { title: '^(?:\\w+ )?FLOOR PLAN', when: 'always', disc: ARCH },
        { title: 'EQUIPMENT PLAN|EUIPMENT PLAN|CASEWORK|MILLWORK', when: 'always' },
        { title: 'FINISH', when: 'always', disc: ARCH },
        { title: 'INTERIOR ELEVATIONS?', when: 'always' },
        { title: 'BUILDING SECTIONS?', when: 'always' },
      ],
      chase: ['SOLID SURFAC', '\\b12 3\\d \\d\\d', 'WINDOW STOOL'],
      chaseFrom: 'DETAILS|WALL SECTIONS',
      chaseTags: '^(?:SFE?|CW|W|WT|HM|AL|WIN)-?\\d{1,3}[A-Z]?$',
    },
    {
      id: 'auditorium', name: 'Auditorium seating', vendor: 'Seating', color: '#d9a6ff', enabled: false, tested: '',
      direct: ['\\b12 61 \\d\\d', 'FIXED AUDIENCE SEATING', 'AUDITORIUM SEAT', 'THEAT(?:ER|RE) SEAT', 'FIXED SEATING', 'LECTURE HALL SEAT'],
      directMin: 1,
      roomNames: 'AUDITORIUM|THEAT(?:ER|RE)|PERFORMING ARTS|LECTURE HALL',
      support: [
        { title: 'FLOOR PLAN.*OVERALL|OVERALL.*FLOOR PLAN', when: 'always', disc: ARCH },
        { title: '^(?:\\w+ )?FLOOR PLAN\\b(?!.*OVERALL)', when: 'area', disc: ARCH },
        { title: 'BUILDING SECTIONS?', when: 'room' },
        { title: 'EQUIPMENT PLAN|SEATING PLAN', when: 'area' },
        { title: '^(?:ROOM )?FINISH (?:MATERIAL )?SCHEDULE$', when: 'always' },
        { title: 'FINISH PLAN\\b(?!.*OVERALL)', when: 'area' },
        { title: 'INTERIOR ELEVATIONS?', when: 'view' },
        { title: 'POWER PLAN', when: 'area' },
        { title: 'PANEL SCHEDULES?', when: 'direct' },
      ],
    },
  ],
};

// A blank scope for the "Add scope" button.
export function blankScope(n) {
  return {
    id: `scope-${Date.now().toString(36)}`, name: `New scope ${n}`, vendor: 'Vendor', color: '#ffe14a', enabled: true, tested: '',
    direct: [], directMin: 1, roomNames: '',
    support: [
      { title: 'FLOOR PLAN.*OVERALL|OVERALL.*FLOOR PLAN', when: 'always', disc: ARCH },
      { title: '^(?:ROOM )?FINISH (?:MATERIAL )?SCHEDULE$', when: 'always' },
    ],
  };
}
