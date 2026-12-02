// Seeded driver for the layout sweep (qa/layout). Deliberately includes stress
// cases: long city / broker / expense names, a five-figure load, a losing load,
// deadhead, per-load extras, fuel history. Only ever called behind qaSignedIn().
import {
  initDatabase, setSetting, replaceUserExpenses, saveLoad, addFuelEntry, addGeneralExpense, localDateISO,
} from '../db/database';

export function seedQA(language: string): void {
  initDatabase();
  for (const [k, v] of [
    ['language', language], ['weekly_miles', '2500'], ['weekly_fuel_cost', '1500'], ['has_real_account', 'true'],
    ['data_owner_id', 'qa-user'], ['onboarding_completed:qa-user', 'true'], ['walkthrough_seen', 'true'],
    ['first_load_celebrated', 'true'], ['income_goal_amount', '6500'], ['income_goal_period', 'monthly'],
    ['profile_name', 'Carlos Hernández-Villanueva'], ['profile_equipment_type', 'dryVan'],
  ]) setSetting(k, v);
  replaceUserExpenses([
    ['Truck / Finance Payment', 'truck_payment', 2850], ['Commercial Insurance (Primary Liability)', 'insurance', 1450],
    ['ELD', 'eld', 45], ['Maintenance', 'maintenance', 900], ['Parking', 'parking', 250], ['Phone & internet', 'other', 120],
  ].map(([label, category, amount], i) => ({
    id: `qa-exp-${i}`, label: String(label), category: String(category), amount: Number(amount),
    frequency: 'monthly', monthly_equivalent: Number(amount),
  })));

  const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() - n); return localDateISO(d); };
  const lanes: [string, string, string, string, number, number, string][] = [
    ['Salt Lake City', 'UT', 'Oklahoma City', 'OK', 1190, 12345, 'C.H. Robinson Worldwide Logistics Inc.'],
    ['Atlanta', 'GA', 'Charlotte', 'NC', 245, 780, 'TQL'],
    ['Bakersfield', 'CA', 'Philadelphia', 'PA', 2770, 4100, 'Coyote Logistics'],
    ['Columbus', 'OH', 'Chicago', 'IL', 355, 1180, 'Echo Global'],
    ['Chicago', 'IL', 'Kansas City', 'MO', 510, 1350, 'TQL'],
    ['Kansas City', 'MO', 'Dallas', 'TX', 552, 1720, 'Coyote Logistics'],
    ['Dallas', 'TX', 'Phoenix', 'AZ', 1065, 3400, 'Echo Global'],
    ['Phoenix', 'AZ', 'Los Angeles', 'CA', 372, 1450, 'TQL'],
    ['Los Angeles', 'CA', 'Salt Lake City', 'UT', 689, 1650, 'C.H. Robinson'],
    ['Salt Lake City', 'UT', 'Denver', 'CO', 525, 1520, 'Coyote Logistics'],
    ['Denver', 'CO', 'Oklahoma City', 'OK', 616, 1480, 'Echo Global'],
    ['Oklahoma City', 'OK', 'Dallas', 'TX', 206, 650, 'TQL'],
  ];
  const fuelCPM = 0.6, fixedCPM = (2850 + 1450 + 45 + 900 + 250 + 120) / (2500 * 4.333);
  lanes.forEach(([pc, ps, dc, ds, mi, pay, broker], i) => {
    const deadhead = i % 3 === 0 ? 85 : 0;
    const driven = mi + deadhead;
    const fuel = driven * fuelCPM, fixed = driven * fixedCPM, net = pay - fuel - fixed;
    saveLoad({
      date: day(i * 3),
      pickup_address: `1200 Industrial Parkway, ${pc}, ${ps}`, pickup_city: pc, pickup_state: ps,
      delivery_address: `88 Distribution Center Blvd, ${dc}, ${ds}`, delivery_city: dc, delivery_state: ds,
      equipment_type: 'dry_van', total_miles: mi, deadhead_miles: deadhead, gross_pay: pay, is_backhaul: 0,
      status: i === 0 ? 'upcoming' : i === 1 ? 'in_progress' : 'completed',
      benchmark_fair_pay_min: mi * 2.1, benchmark_fair_pay_max: mi * 2.9,
      fuel_cost_for_load: fuel, fixed_cost_for_load: fixed, net_pay: net,
      gross_rate_per_mile: pay / mi, net_rate_per_mile: net / driven,
      verdict: net / driven >= 0.15 * (fuelCPM + fixedCPM) ? 'green' : net >= 0 ? 'amber' : 'red',
      broker_name: broker, broker_mc: '411443', bol_number: 'BOL-2026-000918273645',
      notes: 'Appointment 06:00, call receiver 1 hr ahead. Lumper paid by carrier, keep receipt.',
    },
    [{ state: ps, miles: Math.round(driven * 0.55) }, { state: ds, miles: driven - Math.round(driven * 0.55) }],
    i <= 2 ? [
      { label: 'Lumper fee — warehouse unloading', category: 'lumper', amount: 150 },
      { label: 'Tolls', category: 'toll', amount: 42.5 },
    ] : []);
  });

  let odo = 612000;
  for (let i = 12; i >= 0; i--) {
    odo += 1100 + (i % 3) * 120;
    addFuelEntry({
      date: day(i * 3), dollars_spent: 640 + (i % 4) * 35, gallons: 165 + (i % 4) * 8, miles_driven: 0,
      cost_per_mile: 0, price_per_gallon: 3.89, mpg: 0, odometer_reading: odo,
      state_purchased: ['TX', 'OK', 'NM', 'AZ', 'GA'][i % 5],
    });
  }
  addGeneralExpense({ label: 'Tire repair — roadside service call', category: 'repair', amount: 1385, date: day(4) });
}
