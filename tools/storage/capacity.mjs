// Illustrative IDR inputs, not provider prices. Sizes in MiB unless specified.
const mix = { cbct: [0.2, 300], panoramic: [0.3, 8], periapical: [0.4, 2], other: [0.1, 4] };
const extras = { captures: 2, reports: 1, database: 0.5, logs: 0.1 };
const cacheGiB = 8, concurrent = 4, stagingGiB = concurrent * 1, usersPerClinic = 5;
const prices = { compute: 120000, ram: 50000, disk: 1000, snapshot: 200,
  backup: 400, requestsPerStudy: 5, egress: 300 };
const budgets = [250000, 500000, 750000, 1000000, 1250000];
if (Math.abs(Object.values(mix).reduce((s, [p]) => s + p, 0) - 1) > 1e-8)
  throw Error('Mix must sum to 1');
const clinical = Object.fromEntries(Object.entries(mix).map(([k, [p, size]]) => [k, p * size]));
const sizes = { ...clinical, ...extras };
const sum = obj => Object.values(obj).reduce((a, b) => a + b, 0);
const round = n => +n.toFixed(3);
let count = 0;
for (const users of [10, 25, 50, 100, 250, 500, 1000])
  for (const rate of [5, 10, 20])
    for (const months of [1, 3, 6, 12, 24, 36]) {
      const studies = users * rate;
      const retained = studies * months;
      const growth = studies * sum(sizes) / 1024;
      const persistent = growth * months;
      const backup = persistent + cacheGiB;
      const disk = Math.ceil((backup + stagingGiB) / 0.8);
      const ingress = studies * sum(clinical) / 1024;
      const egress = ingress * 2;
      const monthly = Math.ceil(prices.compute + prices.ram + disk * prices.disk +
        backup * (prices.snapshot + prices.backup) + studies * prices.requestsPerStudy +
        egress * prices.egress);
      const row = { users, rate, months, studies, retained, ...Object.fromEntries(
        Object.entries(sizes).map(([k, v]) => [k + 'GiB', v * retained / 1024])),
        studyMiB: sum(sizes), userGiB: persistent / users, clinicGiB: persistent * usersPerClinic / users,
        monthlyGiB: growth, yearlyGiB: growth * 12, cacheGiB, stagingGiB, diskGiB: disk,
        reserveGiB: disk - backup - stagingGiB, backupGiB: backup, ingressGiB: ingress,
        egressGiB: egress, monthly, yearly: monthly * 12, perUser: monthly / users,
        perStudy: monthly / studies, perClinic: monthly * usersPerClinic / users,
        budget: budgets.find(b => b >= monthly) ?? 0 };
      if (!count++) console.log(Object.keys(row).join(','));
      console.log(Object.values(row).map(round).join(','));
    }
if (count !== 126) throw Error('Incomplete grid');
