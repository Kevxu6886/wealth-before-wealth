/*
 * Benchmark case (task 04): a fictional 23-year-old graduate in the first
 * year of a full-time job. Every figure is illustrative, not data about a
 * real person, and can be changed in the calculator.
 */
(function (root) {
  var baseCase = {
    profile: {
      monthlyIncome: 4800,      // take-home pay after tax
      incomeGrowth: 0,          // yearly raise, e.g. 0.03 for 3%
      essentialExpenses: 3000,  // rent, food, transport, insurance, phone
      debtPayment: 350,         // student loan minimum payment
      savings: 6000,            // cash already saved
      emergencyMonths: 3,       // safety floor, in months of essentials
      annualRate: 0,            // interest on savings, user's own assumption
      commitments: [
        { id: 'parents', amount: 200, startMonth: 7 } // monthly support for parents
      ]
    },
    goals: [
      { id: 'travel', dimension: 'life', amount: 3000, month: 12, priority: 1 },
      { id: 'parentsFund', dimension: 'family', kind: 'reserve', amount: 5000, month: 24, priority: 2 },
      { id: 'car', dimension: 'life', amount: 15000, month: 30, priority: 3 },
      { id: 'grad', dimension: 'development', amount: 10000, month: 36, priority: 4 },
      { id: 'house', dimension: 'wealth', amount: 40000, month: 60, priority: 5 }
    ],
    horizon: 120
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = baseCase;
  } else {
    root.LCFPBaseCase = baseCase;
  }
})(typeof self !== 'undefined' ? self : this);
