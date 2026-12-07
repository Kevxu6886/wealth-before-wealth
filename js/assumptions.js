/*
 * Assumption library (methodology § 9). Every number that changes with time
 * or place lives here (there is no inflation rate: every amount is in today's
 * dollars, rule C-01), with its source, scope, as-of date and update cadence.
 * The engine never reads this file; the calculator uses it only for default
 * values, which the user can always change (rule A-05).
 *
 * status "approved": drafted by Claude from the sources below and reviewed by
 * Brian on 2026-12-05. Each item is updated as often as its source publishes
 * (rule A-02): the next figure is expected cadenceMonths after asOf, and
 * graceDays allow for the publication delay and the update itself. A source
 * that does not publish on a schedule (periodic: false) is checked again
 * cadenceMonths after verifiedOn. tests/assumptions.test.js fails once an
 * item is past that date.
 */
(function (root) {
  var assumptions = {
    version: '2026-12-05',
    status: 'approved',
    reviewedBy: 'Brian Xu',
    reviewedOn: '2026-12-05',
    items: [
      {
        id: 'car.salesTaxRate', value: 0.0753, unit: 'share of price', scope: 'US, population-weighted combined state and local rate',
        source: 'Tax Foundation, State and Local Sales Tax Rates, Midyear 2026',
        url: 'https://taxfoundation.org/data/all/state/2026-sales-tax-rates/',
        asOf: '2026-07-01', cadenceMonths: 6, graceDays: 60, cadence: 'twice a year (rates as of January 1 and July 1)',
        note: 'General sales tax. Several states tax vehicle purchases under separate rules; the estimate does not include title or dealer fees.'
      },
      {
        id: 'car.insuranceAnnual', value: 2098, unit: 'USD per year', scope: 'US average, full coverage, AAA standard driver',
        source: 'AAA, Your Driving Costs 2026', url: 'https://mwg.aaa.com/news/press-release/september-15-2026',
        asOf: '2026-09-15', cadenceMonths: 12, graceDays: 30, cadence: 'yearly, each September',
        note: 'Young drivers usually pay more than the AAA standard driver.'
      },
      {
        id: 'car.fuelPerMile', value: 0.173, unit: 'USD per mile', scope: 'US average, new vehicles',
        source: 'AAA, Your Driving Costs 2026', url: 'https://mwg.aaa.com/news/press-release/september-15-2026',
        asOf: '2026-09-15', cadenceMonths: 12, graceDays: 30, cadence: 'yearly, each September'
      },
      {
        id: 'car.maintenancePerMile', value: 0.117, unit: 'USD per mile', scope: 'US average, maintenance, repair and tires',
        source: 'AAA, Your Driving Costs 2026', url: 'https://mwg.aaa.com/news/press-release/september-15-2026',
        asOf: '2026-09-15', cadenceMonths: 12, graceDays: 30, cadence: 'yearly, each September'
      },
      {
        id: 'car.milesPerYear', value: 15000, unit: 'miles per year', scope: 'AAA study assumption',
        source: 'AAA, Your Driving Costs 2026', url: 'https://mwg.aaa.com/news/press-release/september-15-2026',
        asOf: '2026-09-15', cadenceMonths: 12, graceDays: 30, cadence: 'yearly, each September'
      },
      {
        id: 'car.depreciationAnnual', value: 0.15, unit: 'share of value per year', scope: 'US average for new cars, first five years',
        source: 'Kelley Blue Book, Car Depreciation (average new car: 84%, 72%, 61%, 52%, 45% of the price left after years 1 to 5)',
        url: 'https://www.kbb.com/car-depreciation', asOf: '2026-12-06', periodic: false, verifiedOn: '2026-12-06',
        cadenceMonths: 12, graceDays: 30, cadence: 'not published on a schedule; checked yearly',
        status: 'draft', reviewedBy: null,
        note: 'A constant rate that leaves 45% after five years: 1 − 0.45^(1/5) ≈ 14.8%, rounded to 15%. Real cars lose more in year one and less later; Carfax puts the five-year value higher, at about 66%. Added 2026-12-06 for the balance sheet (audit P1-05); not yet reviewed.'
      },
      {
        id: 'reserve.minMonths', value: 3, unit: 'months of essential outflow', scope: 'general guideline, households with a stable income',
        source: 'Citi, How Much Should You Save for an Emergency Fund? (3 months for a stable income and lower obligations; 6 or more for uneven income or dependents)',
        url: 'https://www.citi.com/banking/personal-banking-guide/savings/how-much-emergency-fund-should-i-have',
        asOf: '2026-12-06', periodic: false, verifiedOn: '2026-12-06', cadenceMonths: 12, graceDays: 30,
        cadence: 'not published on a schedule; checked yearly', status: 'draft', reviewedBy: null,
        note: 'The lower end of the common 3 to 6 month range, used as the minimum before any budget is called safe (rule C-23). Added 2026-12-06; not yet reviewed.'
      },
      {
        id: 'debt.burdenRenter', value: 0.20, unit: 'share of income', scope: 'US guideline for renters, all debt payments, rent excluded',
        source: 'Consumer Financial Protection Bureau, Your Money, Your Goals: Debt-to-income calculator (2018)',
        url: 'https://files.consumerfinance.gov/f/documents/cfpb_your-money-your-goals_debt_income_calc_tool_2018-11_ADA.pdf',
        asOf: '2018-11-01', periodic: false, verifiedOn: '2026-12-05', cadenceMonths: 12, graceDays: 30,
        cadence: 'not published on a schedule; checked yearly for a revision',
        note: 'The CFPB range is 15 to 20 percent; the upper end is used. CFPB divides by gross income; the calculator divides by take-home pay, so its share reads higher and the comparison is cautious.'
      },
      {
        id: 'debt.burdenHomeowner', value: 0.36, unit: 'share of income', scope: 'US guideline for homeowners, all debt payments including the mortgage',
        source: 'Consumer Financial Protection Bureau, Your Money, Your Goals: Debt-to-income calculator (2018)',
        url: 'https://files.consumerfinance.gov/f/documents/cfpb_your-money-your-goals_debt_income_calc_tool_2018-11_ADA.pdf',
        asOf: '2018-11-01', periodic: false, verifiedOn: '2026-12-05', cadenceMonths: 12, graceDays: 30,
        cadence: 'not published on a schedule; checked yearly for a revision',
        note: 'CFPB adds that some lenders go up to 43 percent or higher. Same gross versus take-home caveat as for renters.'
      }
    ]
  };

  function get(id) {
    for (var i = 0; i < assumptions.items.length; i++) {
      if (assumptions.items[i].id === id) return assumptions.items[i].value;
    }
    return null;
  }

  // Derived default: monthly cost of owning a car, excluding depreciation and
  // finance charges (the loan and asset mechanisms model those separately)
  // and excluding purchase taxes (charged once through the sales tax rate).
  function carOwnershipMonthly(milesPerYear) {
    var miles = milesPerYear == null ? get('car.milesPerYear') : milesPerYear;
    return Math.round((get('car.insuranceAnnual') + miles * (get('car.fuelPerMile') + get('car.maintenancePerMile'))) / 12);
  }

  assumptions.get = get;
  assumptions.carOwnershipMonthly = carOwnershipMonthly;

  if (typeof module === 'object' && module.exports) {
    module.exports = assumptions;
  } else {
    root.LCFPAssumptions = assumptions;
  }
})(typeof self !== 'undefined' ? self : this);
