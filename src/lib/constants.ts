import type { AccountType, AppSettings, Category, Frequency, ProjectStatus, RecurringKind } from '../types';

export { APP_NAME, APP_TAGLINE, APP_DESCRIPTION, APP_MARK, backupFileName } from './brand';
export const BASE_CURRENCY = 'EUR';
export const TIME_ZONE = 'Europe/Berlin';
export const DATE_LOCALE = 'en-GB';

export const CURRENCIES = [
  { code: 'EUR', label: 'Euro', symbol: '€' },
  { code: 'INR', label: 'Indian Rupee', symbol: '₹' },
  { code: 'USD', label: 'US Dollar', symbol: '$' },
  { code: 'GBP', label: 'British Pound', symbol: '£' },
  { code: 'CHF', label: 'Swiss Franc', symbol: 'CHF' },
  { code: 'PLN', label: 'Polish Zloty', symbol: 'zł' },
  { code: 'CZK', label: 'Czech Koruna', symbol: 'Kč' },
  { code: 'DKK', label: 'Danish Krone', symbol: 'kr' },
  { code: 'SEK', label: 'Swedish Krona', symbol: 'kr' },
  { code: 'NOK', label: 'Norwegian Krone', symbol: 'kr' },
  { code: 'TRY', label: 'Turkish Lira', symbol: '₺' },
  { code: 'AED', label: 'UAE Dirham', symbol: 'د.إ' },
] as const;

export const PAYMENT_METHODS = [
  'Cash',
  'Girocard',
  'Debit card',
  'Credit card',
  'PayPal',
  'Bank transfer',
  'SEPA direct debit',
  'Apple Pay',
  'Google Pay',
  'UPI',
  'Standing order',
  'Other',
] as const;

export const PAYMENT_METHOD_ALIASES: Record<string, string> = {
  Bar: 'Cash',
  ECKarte: 'Girocard',
  'EC-Karte': 'Girocard',
  Debitkarte: 'Debit card',
  Kreditkarte: 'Credit card',
  Überweisung: 'Bank transfer',
  Lastschrift: 'SEPA direct debit',
  'Direct debit': 'SEPA direct debit',
  Dauerauftrag: 'Standing order',
  Sonstiges: 'Other',
};

export function availablePaymentMethods(settings: Pick<AppSettings, 'customPaymentMethods' | 'hiddenPaymentMethods'>): string[] {
  const hidden = new Set(settings.hiddenPaymentMethods ?? []);
  return Array.from(new Set([...PAYMENT_METHODS, ...(settings.customPaymentMethods ?? [])]))
    .filter((method) => !hidden.has(method));
}

export const VAT_RATES = [0, 7, 19] as const;

export const ACCOUNT_TYPES: { value: AccountType; label: string; icon: string }[] = [
  { value: 'bank', label: 'Checking account', icon: 'Landmark' },
  { value: 'cash', label: 'Cash', icon: 'Banknote' },
  { value: 'savings', label: 'Savings account', icon: 'PiggyBank' },
  { value: 'credit', label: 'Credit card', icon: 'CreditCard' },
  { value: 'investment', label: 'Investment account', icon: 'TrendingUp' },
  { value: 'other', label: 'Other account', icon: 'Wallet' },
];

export const FREQUENCIES: { value: Frequency; label: string; months: number }[] = [
  { value: 'weekly', label: 'Weekly', months: 12 / 52 },
  { value: 'monthly', label: 'Monthly', months: 1 },
  { value: 'quarterly', label: 'Quarterly', months: 3 },
  { value: 'yearly', label: 'Yearly', months: 12 },
];

export const RECURRING_KINDS: { value: RecurringKind; label: string }[] = [
  { value: 'rent', label: 'Rent' },
  { value: 'bill', label: 'Bill' },
  { value: 'subscription', label: 'Subscription' },
  { value: 'income', label: 'Income' },
  { value: 'other', label: 'Other' },
];

export const PROJECT_STATUSES: { value: ProjectStatus; label: string }[] = [
  { value: 'active', label: 'Active' },
  { value: 'completed', label: 'Completed' },
  { value: 'archived', label: 'Archived' },
];

export const CATEGORY_ICON_OPTIONS = [
  'ShoppingBasket',
  'Home',
  'Zap',
  'Wifi',
  'Bus',
  'HeartPulse',
  'Ticket',
  'UtensilsCrossed',
  'Shirt',
  'Sparkles',
  'ShieldCheck',
  'GraduationCap',
  'Plane',
  'Repeat',
  'Gift',
  'Landmark',
  'MoreHorizontal',
  'Wallet',
  'Undo2',
  'PiggyBank',
  'Car',
  'Coffee',
  'Smartphone',
  'Baby',
  'PawPrint',
] as const;

export const ACCOUNT_ICON_OPTIONS = ['Landmark', 'Banknote', 'PiggyBank', 'CreditCard', 'TrendingUp', 'Wallet'] as const;

export const DEFAULT_BACKUP_REMINDER_DAYS = 14;

export const RECEIPT_ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif';

export const MAX_DOCUMENT_BYTES = 15 * 1024 * 1024;

const expense = (
  id: string,
  name: string,
  group: string,
  icon: string,
  color: string,
  keywords: string[],
): Omit<Category, 'archived' | 'isSeed'> => ({ id, name, type: 'expense', group, icon, color, keywords });

const income = (
  id: string,
  name: string,
  group: string,
  icon: string,
  color: string,
  keywords: string[],
): Omit<Category, 'archived' | 'isSeed'> => ({ id, name, type: 'income', group, icon, color, keywords });

export const SEED_CATEGORIES: Omit<Category, 'archived' | 'isSeed'>[] = [
  expense('cat-food', 'Groceries', 'Everyday', 'ShoppingBasket', '#2f9e44', [
    'REWE', 'EDEKA', 'ALDI', 'LIDL', 'NETTO', 'KAUFLAND', 'PENNY', 'NORMA', 'SUPERMARKT', 'LEBENSMITTEL',
    'OBST', 'GEMÜSE', 'SUPERMARKET', 'GROCERY', 'GROCERIES', 'FOOD', 'किराना', 'खाना', 'सब्जी',
  ]),
  expense('cat-rent', 'Rent', 'Housing', 'Home', '#e8590c', [
    'MIETE', 'VERMIETUNG', 'HAUSVERWALTUNG', 'NEBENKOSTEN', 'RENT', 'LEASE', 'LANDLORD', 'किराया',
  ]),
  expense('cat-energy', 'Utilities', 'Housing', 'Zap', '#f08c00', [
    'STADTWERKE', 'N-ERGIE', 'VATTENFALL', 'ENBW', 'E.ON', 'NATURSTROM', 'GAS', 'STROM',
    'ELECTRICITY', 'WATER', 'ENERGY', 'POWER', 'बिजली', 'पानी',
  ]),
  expense('cat-internet', 'Internet & Phone', 'Housing', 'Wifi', '#1c7ed6', [
    'TELEKOM', 'VODAFONE', 'O2', '1&1', 'PYUR', 'INTERNET', 'DSL', 'MOBILFUNK', 'PHONE', 'BROADBAND', 'इंटरनेट',
  ]),
  expense('cat-transport', 'Transport', 'Mobility', 'Bus', '#0ca678', [
    'DEUTSCHE BAHN', 'DB ', 'VGN', 'BVG', 'MVG', 'DEUTSCHLANDTICKET', 'TANKSTELLE', 'ARAL', 'SHELL', 'ESSO', 'JET',
    'PARKHAUS', 'PARKEN', 'TAXI', 'UBER', 'FAHRKARTE', 'TRAIN', 'FUEL', 'PETROL', 'TRANSIT', 'BUS', 'METRO',
    'यात्रा', 'बस', 'ट्रेन',
  ]),
  expense('cat-health', 'Health', 'Health', 'HeartPulse', '#e03131', [
    'APOTHEKE', 'ARZT', 'ÄRZT', 'DENTAL', 'ZAHNARZT', 'KRANKENKASSE', 'KLINIK', 'HOSPITAL', 'MEDIKAMENT',
    'PHARMACY', 'DOCTOR', 'DENTIST', 'MEDICINE', 'CLINIC', 'दवा', 'अस्पताल', 'डॉक्टर',
  ]),
  expense('cat-leisure', 'Leisure', 'Leisure', 'Ticket', '#9c36b5', [
    'KINO', 'THEATER', 'MUSEUM', 'FITNESS', 'GYM', 'STEAM', 'EVENTIM', 'KONZERT', 'SCHWIMMBAD',
    'CINEMA', 'MOVIE', 'CONCERT', 'SPORT', 'मनोरंजन', 'सिनेमा',
  ]),
  expense('cat-restaurant', 'Restaurant & Cafe', 'Everyday', 'UtensilsCrossed', '#d6336c', [
    'RESTAURANT', 'CAFE', 'CAFÉ', 'BÄCKEREI', 'BACKHAUS', 'MCDONALD', 'BURGER KING', 'LIEFERANDO', 'PIZZA',
    'DOENER', 'DÖNER', 'KIOSK', 'COFFEE', 'BAKERY', 'FOOD DELIVERY', 'रेस्टोरेंट', 'कैफे', 'भोजन',
  ]),
  expense('cat-clothing', 'Clothing', 'Everyday', 'Shirt', '#7048e8', [
    'ZARA', 'H&M', 'C&A', 'PRIMARK', 'FASHION', 'SCHUHE', 'JEANS', 'KLEIDUNG', 'CLOTHING', 'SHOES', 'कपड़े', 'जूते',
  ]),
  expense('cat-household', 'Household & Personal Care', 'Everyday', 'Sparkles', '#1098ad', [
    'DM', 'ROSSMANN', 'IKEA', 'MÜLLER', 'DROGERIE', 'REINIGUNG', 'WASCHMITTEL', 'HAUSHALT',
    'HOUSEHOLD', 'CLEANING', 'DETERGENT', 'PERSONAL CARE', 'सफाई', 'घरेलू',
  ]),
  expense('cat-insurance', 'Insurance', 'Finances', 'ShieldCheck', '#495057', [
    'VERSICHERUNG', 'HUK', 'ALLIANZ', 'DEVK', 'AXA', 'HAFTPFLICHT', 'HAUSRAT', 'INSURANCE', 'LIABILITY', 'बीमा',
  ]),
  expense('cat-education', 'Education', 'Everyday', 'GraduationCap', '#4263eb', [
    'UNIVERSITÄT', 'UNIVERSITAET', 'HOCHSCHULE', 'SEMESTER', 'BUCH', 'VHS', 'KURS', 'UDEMY', 'COURSERA',
    'UNIVERSITY', 'COLLEGE', 'BOOK', 'COURSE', 'TUITION', 'पढ़ाई', 'किताब', 'स्कूल',
  ]),
  expense('cat-travel', 'Travel', 'Leisure', 'Plane', '#0b7285', [
    'FLUG', 'AIRLINE', 'LUFTHANSA', 'RYANAIR', 'HOTEL', 'BOOKING', 'AIRBNB', 'REISE', 'BAHNFAHRT',
    'FLIGHT', 'TRAVEL', 'TRIP', 'यात्रा', 'होटल', 'टिकट',
  ]),
  expense('cat-subscriptions', 'Subscriptions', 'Leisure', 'Repeat', '#ae3ec9', [
    'NETFLIX', 'SPOTIFY', 'DISNEY', 'APPLE', 'GOOGLE', 'AMAZON PRIME', 'ABO', 'MITGLIEDSCHAFT', 'CHATGPT',
    'ADOBE', 'SUBSCRIPTION', 'MEMBERSHIP', 'STREAMING', 'सदस्यता',
  ]),
  expense('cat-gifts', 'Gifts', 'Everyday', 'Gift', '#f76707', [
    'GESCHENK', 'PRESENT', 'GEBURTSTAG', 'GIFT', 'BIRTHDAY', 'उपहार', 'जन्मदिन',
  ]),
  expense('cat-fees', 'Fees & Banking', 'Finances', 'Landmark', '#868e96', [
    'GEBÜHR', 'GEBUEHR', 'KONTOFÜHRUNG', 'BANK', 'ZINSEN', 'DEPOT', 'TRANSFER', 'AUSLANDSENTGELT',
    'FEE', 'CHARGE', 'INTEREST', 'BANKING', 'शुल्क', 'बैंक',
  ]),
  expense('cat-other', 'Other', 'Everyday', 'MoreHorizontal', '#adb5bd', []),
  income('cat-salary', 'Salary', 'Income', 'Wallet', '#2b8a3e', [
    'GEHALT', 'LOHN', 'ARBEITGEBER', 'PAYROLL', 'BONUS', 'SALARY', 'WAGE', 'EMPLOYER', 'वेतन', 'तनख्वाह',
  ]),
  income('cat-benefits', 'Refunds', 'Income', 'Undo2', '#2f9e44', [
    'ERSTATTUNG', 'RÜCKZAHLUNG', 'RUECKZAHLUNG', 'REFUND', 'KRANKENGELD', 'KINDERGELD',
    'REIMBURSEMENT', 'BENEFIT', 'वापसी', 'रिफंड',
  ]),
  income('cat-other-income', 'Other income', 'Income', 'PiggyBank', '#37b24d', [
    'ZINSEN', 'VERKAUF', 'EINNAHME', 'INTEREST', 'SALE', 'OTHER INCOME', 'अन्य आय',
  ]),
];

export const SEED_ACCOUNTS = [
  { id: 'acc-giro', name: 'Checking account', type: 'bank' as AccountType, color: '#12594e' },
  { id: 'acc-cash', name: 'Cash', type: 'cash' as AccountType, color: '#b7791f' },
];
