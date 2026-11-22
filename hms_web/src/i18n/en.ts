import type { Messages } from './id';

export const en: Messages = {
  app: { name: 'Kovalen HMS', by: 'HMS by Kovalen Teknologi', tagline: 'Connecting. Integrating. Empowering.' },
  common: {
    save: 'Save', cancel: 'Cancel', reload: 'Reload', close: 'Close', loading: 'Loading…', search: 'Search',
    all: 'All', yes: 'Yes', no: 'No', retry: 'Retry', logout: 'Sign out', none: '—',
  },
  login: {
    title: 'Welcome', subtitle: 'Sign in with the account your manager gave you.', username: 'Username', password: 'Password',
    submit: 'Sign in', submitting: 'Checking…', capsLock: 'Caps Lock is on',
    forgot: 'Forgot your password? Ask the Front Office Manager or GM to reset it from the User menu.',
    server: 'Local server', license: 'License',
  },
  changePassword: {
    title: 'Change password', subtitle: 'You must change your password before continuing.', current: 'Current password', next: 'New password',
    confirm: 'Repeat new password', mismatch: 'New passwords do not match', rules: 'At least 10 characters, letters and digits, must not contain your username.',
    submit: 'Save password',
  },
  selectProperty: { title: 'Choose a property', subtitle: '{{org}} · {{count}} properties you can access', code: 'Code', hotel: 'Property', role: 'Your role', open: 'Open', hint: 'select', hintOpen: 'open' },
  nav: {
    frontOffice: 'Front office', operations: 'Operations', backOffice: 'Back office', roomRack: 'Room rack', rooms: 'Rooms',
    appearance: 'Appearance', switchHotel: 'Switch property', soon: 'soon',
    dashboard: 'Dashboard', reservations: 'Reservations', cashier: 'Cashier', housekeeping: 'Housekeeping', nightAudit: 'Night audit', accounting: 'Accounting',
  },
  header: { businessDate: 'Business date', searchPlaceholder: 'Search guests, rooms, reservation no.', realtime: 'Live', reconnecting: 'Reconnecting…', offline: 'Disconnected' },
  license: {
    EXPIRING: 'License expires in {{days}} days ({{date}}). A grace period follows before the system becomes read-only.',
    GRACE: 'The license has expired. Grace period running; install a new license soon.',
    READ_ONLY: 'Read-only mode: license is not active ({{status}}). Data can still be viewed and exported.',
    MAINTENANCE_EXPIRED: 'Maintenance has ended. The system keeps running; updates and support have stopped.',
    active: 'Active until {{date}}', inactive: 'Inactive',
  },
  rack: {
    title: 'Room rack', summary: '{{total}} rooms · {{occ}} occupied', occupancy: 'Current occupancy', ofRooms: '{{n}} of {{total}} rooms',
    ready: 'Rooms ready to sell', waitingHk: '{{n}} waiting for housekeeping', dirty: 'Vacant dirty', ooo: 'Out of order / service', oooSub: 'not for sale',
    floor: 'Floor {{code}}', noFloor: 'No floor', floorSummary: '{{occ}}/{{total}} occupied', empty: 'No rooms with this status.',
    noRooms: 'No rooms yet. Add them from Rooms.', updated: 'Room {{number}} updated', added: '{{count}} rooms added',
    legend: 'VC vacant clean · VD vacant dirty · OC/OD occupied clean/dirty · INS inspected · OOO/OOS not for sale',
  },
  hk: {
    VACANT_CLEAN: 'Vacant clean', VACANT_DIRTY: 'Vacant dirty', OCCUPIED_CLEAN: 'Occupied clean', OCCUPIED_DIRTY: 'Occupied dirty',
    INSPECTED: 'Inspected', OUT_OF_ORDER: 'Out of order', OUT_OF_SERVICE: 'Out of service',
    filter: { ALL: 'All', READY: 'Vacant clean', DIRTY: 'Vacant dirty', OCC: 'Occupied', OOO: 'Not for sale' },
  },
  rooms: {
    title: 'Rooms', breadcrumb: 'Master data / Rooms', number: 'Number', type: 'Type', floor: 'Floor', hk: 'HK status', notes: 'Notes', active: 'Active',
    searchNumber: 'Search number', allTypes: 'All types', showInactive: 'Show inactive', count: '{{count}} rooms', edit: 'Edit room {{number}}',
    activeLabel: 'Active (for sale)', version: 'Version {{v}}', saved: 'Room {{number}} saved', conflict: 'Someone else changed this data. Reload to see the latest, then save again.',
    readOnly: 'You have view access only.', inactiveTag: 'inactive',
  },
  appearance: {
    title: 'Color theme', breadcrumb: 'Settings / Appearance',
    subtitle: 'Applies to every user of this property, instantly. Room status, warning and danger colors never change.',
    preview: 'Preview', apply: 'Apply theme', applied: 'Theme {{name}} applied', current: 'In use', noPermission: 'Only users allowed to change settings can switch the theme.',
  },
  errors: { generic: 'Something went wrong. Please try again.', network: 'The server cannot be reached. Check the hotel network.' },
};
