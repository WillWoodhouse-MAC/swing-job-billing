/*
 * Swing Job Billing – settings
 * ----------------------------
 * Paste the API key from your Trello Power-Up admin page below
 * (trello.com/power-ups/admin → Swing Job Billing → API key).
 * The key is not a secret; Trello is designed for it to be public.
 * Use a NEW key for this Power-Up, not the planter one.
 */
window.SWING_CONFIG = {
  appKey: 'PASTE_YOUR_TRELLO_API_KEY_HERE',
  appName: 'Swing Job Billing',

  // Words of the link written into the card description (opens the sheet on a phone)
  phoneLinkText: 'Swing Job Billing Sheet',
  writeSummaryToDescription: true,

  // Which cards get the Power-Up: the card's "Cost Code" custom field must be one of these
  costCodeField: 'Cost Code',
  costCodes: ['3900', '3940', '9900', '2250', '7900', '3000', '2000',
              '10062', '10060', '10991', '12020', '8900', '10310'],

  // "Unit" dropdown (Custom… is always added; custom units people type are remembered)
  units: ['Yards', 'Bags', 'Rolls', 'Pieces', 'Flats', 'Gallons', 'Tons', 'Pallets', 'Sq Ft', 'Linear Ft', 'Hours'],

  // Material suggestions offered while typing. Starts empty: every material that is
  // imported from a contract or typed in is remembered for the whole workspace.
  materials: [],

  // Reading the contract PDF attached to the card.
  // Words in the contract that mean each unit (lower case). Add any your contracts use.
  unitWords: {
    'Yards':     ['yd', 'yds', 'yard', 'yards', 'cu yd', 'cu yds', 'cy', 'cubic yard', 'cubic yards'],
    'Bags':      ['bag', 'bags', 'bg'],
    'Rolls':     ['roll', 'rolls', 'rl'],
    'Pieces':    ['pc', 'pcs', 'piece', 'pieces', 'ea', 'each'],
    'Flats':     ['flat', 'flats'],
    'Gallons':   ['gal', 'gals', 'gallon', 'gallons'],
    'Tons':      ['ton', 'tons', 'tn'],
    'Pallets':   ['pallet', 'pallets', 'plt'],
    'Sq Ft':     ['sq ft', 'sqft', 'sf', 'square feet', 'square foot'],
    'Linear Ft': ['ln ft', 'lin ft', 'lf', 'linear feet', 'linear foot', 'linear ft'],
    'Hours':     ['hr', 'hrs', 'hour', 'hours', 'man hours', 'man hrs']
  },
  // Contract lines containing any of these words are never offered as materials
  ignoreWords: ['total', 'subtotal', 'tax', 'deposit', 'balance', 'payment', 'signature', 'signed',
                'date', 'phone', 'email', 'page', 'invoice', 'estimate #', 'job #', 'proposal #', 'terms']
};
