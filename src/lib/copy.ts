export const COPY = {
  nav: {
    home: 'Home',
    expenses: 'Expenses',
    reports: 'Reports',
    add: 'Add',
    income: 'Income',
    settings: 'Settings',
  },
  actions: {
    addExpense: 'Add expense',
    takePhoto: 'Take photo',
    chooseGallery: 'Choose from gallery',
    addFromBankPdf: 'Add from bank PDF',
    addManually: 'Add expense manually',
    addIncome: 'Add income',
    moveMoney: 'Move money',
  },
  expenses: {
    title: 'Expenses',
    repeatingBills: 'Repeating bills',
    loans: 'Loans',
    thisMonth: 'This month',
    today: 'Today',
    yesterday: 'Yesterday',
    noExpenses: 'No expenses yet. Add one with the button in the middle.',
  },
  income: {
    title: 'Income',
    thisMonth: 'This month income',
    repeating: 'Repeating',
    oneOff: 'One-off',
    noIncome: 'No income added yet.',
  },
  reports: {
    title: 'Reports',
    cashFlow: 'Cash flow',
    income: 'Income',
    expenses: 'Expenses',
    leftOver: 'Left over',
    savingsRate: 'Savings rate',
    netCashFlow: 'Net cash flow',
    byCategory: 'By category',
  },
  receipt: {
    reading: 'Reading your receipt',
    items: 'Items',
    enhanced: 'Enhanced',
    readByAi: 'Read by AI',
    checkDetails: 'Check the details',
  },
  empty: {
    noData: 'Nothing here yet. Add your first entry to get started.',
  },
} as const;

export function countLabel(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}
