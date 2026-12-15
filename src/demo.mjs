const lifts = [
  {
    id: 'bench',
    short: 'Bench',
    name: 'Barbell Bench Press',
    muscle: 'Chest',
    pattern: 'push',
    tops: [
      [72.5, 5],
      [72.5, 6],
      [75, 6],
      [77.5, 5],
      [77.5, 6],
      [80, 6],
      [82.5, 5],
      [85, 5],
      [82.5, 6],
      [85, 5],
      [82.5, 6],
      [85, 5],
    ],
  },
  {
    id: 'squat',
    short: 'Squat',
    name: 'Barbell Back Squat',
    muscle: 'Quads',
    pattern: 'legs',
    tops: [
      [95, 5],
      [97.5, 5],
      [100, 5],
      [100, 6],
      [102.5, 5],
      [105, 5],
      [105, 6],
      [107.5, 5],
      [110, 5],
      [110, 6],
      [112.5, 5],
      [115, 5],
    ],
  },
  {
    id: 'deadlift',
    short: 'Deadlift',
    name: 'Barbell Deadlift',
    muscle: 'Posterior chain',
    pattern: 'legs',
    tops: [
      [110, 5],
      [112.5, 5],
      [117.5, 5],
      [120, 5],
      [117.5, 5],
      [122.5, 5],
      [125, 5],
      [127.5, 5],
      [130, 5],
      [132.5, 5],
      [135, 5],
      [137.5, 5],
    ],
  },
  {
    id: 'row',
    short: 'Row',
    name: 'Barbell Row',
    muscle: 'Upper back',
    pattern: 'pull',
    tops: [
      [52.5, 6],
      [55, 6],
      [55, 7],
      [57.5, 6],
      [57.5, 7],
      [60, 6],
      [60, 7],
      [62.5, 6],
      [62.5, 7],
      [65, 6],
      [65, 7],
      [67.5, 7],
    ],
  },
  {
    id: 'ohp',
    short: 'Overhead press',
    name: 'Barbell Overhead Press',
    muscle: 'Shoulders',
    pattern: 'push',
    tops: [
      [40, 5],
      [40, 6],
      [42.5, 5],
      [42.5, 6],
      [45, 6],
      [47.5, 5],
      [47.5, 5],
      [47.5, 6],
      [47.5, 6],
      [50, 4],
      [47.5, 6],
      [50, 4],
    ],
  },
];
const liftById = Object.fromEntries(lifts.map((lift) => [lift.id, lift]));
const demoSource = {
  mode: 'demo',
  getWorkouts() {
    return Array.from({ length: 12 }, (_, i) => {
      const week = i + 1;
      const recent = i >= 8;
      const offset = i - 8;
      function sets(lift, count, top = true) {
        const [kg, reps] = liftById[lift].tops[i];
        return Array.from({ length: count }, (_, n) =>
          n === 0 && top
            ? { lift, kg, reps, type: 'work' }
            : { lift, kg: kg - 7.5, reps: Math.min(reps + 1, 8), type: 'work' }
        );
      }
      return [
        {
          week,
          day: 1,
          sets: [
            ...sets('bench', recent ? [4, 5, 6, 5][offset] : 4),
            ...sets('squat', recent ? [4, 5, 5, 4][offset] : 4),
          ],
        },
        {
          week,
          day: 3,
          sets: [
            ...sets('deadlift', recent ? [3, 4, 3, 4][offset] : 3),
            ...sets('row', recent ? [4, 5, 6, 5][offset] : 5),
          ],
        },
        {
          week,
          day: 5,
          sets: [
            ...sets('ohp', recent ? [4, 4, 5, 3][offset] : 3),
            ...sets('bench', recent ? 3 : 2, false),
            ...sets('row', recent ? 3 : 2, false),
          ],
        },
      ];
    }).flat();
  },
};
const workouts = demoSource.getWorkouts();
export const demo = { lifts: lifts.map(({ tops, ...lift }) => ({...lift,weighted:true})), workouts, routineCount:null };
